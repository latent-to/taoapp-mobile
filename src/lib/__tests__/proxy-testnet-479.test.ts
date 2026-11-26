import type { TransactionMethod } from '@/src/types/wallet';
import { resolveFeePayer } from '../fee-payer';
import { judgeDispatch } from '../proxy-filter-evaluator';
import { publicKeyOf, type ProxyRelation, type PublicKeyHex } from '../proxy-relations';
import { leafPaysEnvelope, routeStages } from '../route-calls';
import { createSubtensorCallDecoder, type CallStructure } from '../subtensor-call-decoder';
import spot from './fixtures/proxy-spot-479.json';
import { contextOf, encode, hashOf, read, relation } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

// What the live Testnet runtime (spec 479) did with real extrinsics, against what this code says.
const decoder = createSubtensorCallDecoder(subtensorMetadata479());
const pk = Object.fromEntries(
    Object.entries(spot.accounts).map(([name, address]) => [name, publicKeyOf(address)])
) as Record<keyof typeof spot.accounts, PublicKeyHex>;
const { A, B, C, D, D1, D2, D5, E, F, R } = pk;

type Step = (typeof spot.scenarios)[number]['steps'][number];
const step = (scenario: string, label: string): Step => {
    const found = spot.scenarios
        .find(entry => entry.name === scenario)
        ?.steps.find(entry => entry.label.startsWith(label));
    if (!found) throw new Error(`No step ${scenario} / ${label}`);
    return found;
};
const callOf = (entry: Step): CallStructure => {
    const result = decoder.readCall(entry.callHex);
    if (result.status !== 'read') throw new Error(`unreadable ${entry.label}`);
    return result.call;
};
const signerOf = (entry: Step) => pk[entry.signer as keyof typeof pk];
/** The chain ran every proxied dispatch of the step without an error. */
const allOk = (entry: Step) =>
    'proxyExecuted' in entry && (entry.proxyExecuted as unknown[]).every(result => result === 'ok');

/** The relations on chain when each scenario ran (setup steps of the fixture). */
const relations: Record<PublicKeyHex, ProxyRelation[]> = {
    [A]: [
        relation(D1, 'Staking'),
        relation(D2, 'SmallTransfer'),
        relation(B, 'NonTransfer'),
        relation(R, 'Transfer'),
        relation(D5, 'NonCritical'),
    ],
    [B]: [relation(C, 'NonCritical')],
    [R]: [relation(D, 'NonTransfer')],
    [E]: [relation(F, 'NonCritical')],
};
const ctx = contextOf(relations, { announcedAndMature: () => true });

/** A proxy call read from the chain, back as the method that encodes it. */
function intentOfItem(call: CallStructure): TransactionMethod {
    const real = call.args.find(arg => arg.name === 'real')!.value;
    const force = call.args.find(arg => arg.name === 'force_proxy_type')!.value;
    return {
        moduleName: 'Proxy',
        callName: 'proxy',
        args: {
            real:
                real.kind === 'variant' && real.value?.kind === 'account'
                    ? real.value.publicKey
                    : '',
            force_proxy_type:
                force.kind === 'some' && force.value.kind === 'variant' ? force.value.name : null,
            call: intentOf(call),
        },
    };
}

/** The innermost call a step carries, as a method to build routes from. */
function intentOf(call: CallStructure): TransactionMethod {
    let current = call;
    for (;;) {
        const inner = current.args.find(arg => arg.name === 'call')?.value;
        if (inner?.kind !== 'call') break;
        current = inner.call;
    }
    const args: Record<string, string> = {};
    for (const arg of current.args) {
        const value = arg.value;
        if (value.kind === 'bytes') args[arg.name] = value.hex;
        else if (value.kind === 'int') args[arg.name] = value.value.toString();
        else if (value.kind === 'account') args[arg.name] = value.publicKey;
        else if (value.kind === 'variant' && value.value?.kind === 'account') {
            args[arg.name] = value.value.publicKey;
        } else throw new Error(`no test shape for ${arg.name}`);
    }
    return { moduleName: current.pallet, callName: current.call, args };
}

describe('Testnet 479: the evaluator agrees with what the chain dispatched', () => {
    it.each([
        ['1-staking-filters-batch', 'D1 proxy(A, Staking'],
        [
            '2-small-transfer-limit',
            'D2 proxy(A, SmallTransfer, transfer_keep_alive(D2, 499_999_999))',
        ],
        [
            '2-small-transfer-limit',
            'D2 proxy(A, SmallTransfer, transfer_keep_alive(D2, 500_000_000))',
        ],
        ['3-nested-chain', 'C proxy(B, NonCritical, proxy(A, NonTransfer, system.remark))'],
        ['3-nested-chain', 'C proxy(B, NonCritical, proxy(A, NonTransfer, transfer_keep_alive'],
        ['4-announce-bypass', 'D proxy(R, NonTransfer, proxy.announce'],
        ['4-announce-bypass', 'D proxy_announced'],
        ['5-real-pays-fee', 'D5 proxy(A, NonCritical, system.remark)'],
        ['5-real-pays-fee', 'D5 utility.batch_all'],
        ['6-drained-real', 'F utility.batch_all'],
    ])('%s: %s', (scenario, label) => {
        const entry = step(scenario, label);
        const verdict = judgeDispatch(callOf(entry), signerOf(entry), ctx);
        expect([entry.label, verdict.allowed]).toEqual([entry.label, allOk(entry)]);
    });
});

describe('Testnet 479: the fee payer is who TransactionFeePaid charged', () => {
    const consentsAt = (pairs: [PublicKeyHex, PublicKeyHex][]) => {
        const set = new Set(pairs.map(([real, delegate]) => `${real}:${delegate}`));
        return {
            consents: (real: PublicKeyHex, delegate: PublicKeyHex) =>
                set.has(`${real}:${delegate}`),
        };
    };

    it.each([
        ['3-nested-chain', 'C proxy(B, NonCritical, proxy(A, NonTransfer, system.remark))', []],
        ['4-announce-bypass', 'D proxy_announced', []],
        ['5-real-pays-fee', 'D5 proxy(A, NonCritical, system.remark)', [[A, D5]]],
        ['5-real-pays-fee', 'D5 utility.batch_all', [[A, D5]]],
        ['6-drained-real', 'F utility.batch_all', [[E, F]]],
    ] as [string, string, [PublicKeyHex, PublicKeyHex][]][])(
        '%s: %s',
        (scenario, label, consents) => {
            const entry = step(scenario, label);
            const fee = resolveFeePayer(callOf(entry), signerOf(entry), consentsAt(consents));
            expect(fee.payer).toBe(publicKeyOf((entry as { feePaidBy: string }).feePaidBy));
        }
    );

    it('the drained real the pool refused (1010) is the payer this code names, never the signer', () => {
        const entry = step('6-drained-real', 'F proxy(E, NonCritical, system.remark)');
        expect(entry).toMatchObject({ poolRefusal: { code: 1010 } });
        expect(resolveFeePayer(callOf(entry), F, consentsAt([[E, F]]))).toMatchObject({
            payer: E,
            rule: 'real-consent',
        });
    });
});

describe('Testnet 479: the calls a route builds are the bytes the chain accepted', () => {
    const stagesFor = (
        intent: TransactionMethod,
        hops: Parameters<typeof routeStages>[0]['hops'],
        leaf: PublicKeyHex
    ) =>
        routeStages({ intent, hops, leaf, multisigs: new Map(), hashOf }).map(stage =>
            encode(stage.method)
        );

    it('one hop: proxy(A, SmallTransfer, transfer)', () => {
        const entry = step(
            '2-small-transfer-limit',
            'D2 proxy(A, SmallTransfer, transfer_keep_alive(D2, 499_999_999))'
        );
        const hops = [
            { kind: 'proxy' as const, real: A, delegate: D2, proxyType: 'SmallTransfer', delay: 0 },
        ];
        expect(stagesFor(intentOf(callOf(entry)), hops, D2)).toEqual([entry.callHex]);
    });

    it('proxy of a proxy: C → B (NonCritical) → A (NonTransfer)', () => {
        const entry = step(
            '3-nested-chain',
            'C proxy(B, NonCritical, proxy(A, NonTransfer, system.remark))'
        );
        const hops = [
            { kind: 'proxy' as const, real: A, delegate: B, proxyType: 'NonTransfer', delay: 0 },
            { kind: 'proxy' as const, real: B, delegate: C, proxyType: 'NonCritical', delay: 0 },
        ];
        expect(stagesFor(intentOf(callOf(entry)), hops, C)).toEqual([entry.callHex]);
    });

    it('a delayed relation: announce through the hop beyond, then proxy_announced, by the same key', () => {
        const announced = step('4-announce-bypass', 'D proxy(R, NonTransfer, proxy.announce');
        const executed = step('4-announce-bypass', 'D proxy_announced');
        const hops = [
            // The delay does not enter the bytes: the same two calls for any delay above zero.
            { kind: 'proxy' as const, real: A, delegate: R, proxyType: 'Transfer', delay: 1 },
            { kind: 'proxy' as const, real: R, delegate: D, proxyType: 'NonTransfer', delay: 0 },
        ];
        expect(stagesFor(intentOf(callOf(executed)), hops, D)).toEqual([
            announced.callHex,
            executed.callHex,
        ]);
        expect(hashOf(intentOf(callOf(executed)))).toBe(
            '0x3eb1eb0a9389e9b35658b8515c72d8277cdf34a4a0d140ba1933a1846256e6e1'
        );
    });

    it('the envelope the drained real’s delegate paid for itself', () => {
        const entry = step('5-real-pays-fee', 'D5 utility.batch_all');
        const direct = step('5-real-pays-fee', 'D5 proxy(A, NonCritical, system.remark)');
        const hops = [
            { kind: 'proxy' as const, real: A, delegate: D5, proxyType: 'NonCritical', delay: 0 },
        ];
        const stageFor = (intent: TransactionMethod) =>
            routeStages({ intent, hops, leaf: D5, multisigs: new Map(), hashOf })[0];
        expect(encode(stageFor(intentOf(callOf(direct))).method)).toBe(direct.callHex);
        const calls = callOf(entry).args.find(arg => arg.name === 'calls')!.value;
        const item = calls.kind === 'list' ? calls.items[0] : null;
        if (item?.kind !== 'call') throw new Error('not a one-item batch');
        const stage = stageFor(intentOf(item.call));
        // The proxy call inside is byte for byte the one the chain took.
        expect(encode(stage.method)).toBe(encode(intentOfItem(item.call)));
        // The live envelope was batch_all; the wallet's is a one-item batch, which the fee
        // wrapper treats the same (only a top-level proxy is redirected) without batch_all's
        // filter. Both name the leaf as payer; the live one charged it.
        const consent = { consents: () => true };
        expect(resolveFeePayer(callOf(entry), D5, consent).payer).toBe(D5);
        expect(publicKeyOf((entry as { feePaidBy: string }).feePaidBy)).toBe(D5);
        const envelope = leafPaysEnvelope(stage.method);
        expect(envelope).toMatchObject({ moduleName: 'Utility', callName: 'batch' });
        expect(resolveFeePayer(read(envelope), D5, consent)).toMatchObject({
            payer: D5,
            rule: 'signer',
        });
    });
});
