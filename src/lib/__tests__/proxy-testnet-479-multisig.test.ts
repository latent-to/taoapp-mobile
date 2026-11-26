import type { TransactionArg, TransactionMethod } from '@/src/types/wallet';
import { resolveFeePayer } from '../fee-payer';
import { judgeDispatch } from '../proxy-filter-evaluator';
import { readProxyConstants } from '../proxy-constants';
import { publicKeyOf, type PublicKeyHex } from '../proxy-relations';
import { leafPaysEnvelope, routeStages } from '../route-calls';
import { routeCosts } from '../route-costs';
import { resolveRoutes } from '../route-resolver';
import type { MultisigDefinition } from '../route-snapshot';
import {
    createSubtensorCallDecoder,
    type CallStructure,
    type CallValue,
} from '../subtensor-call-decoder';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import spot from './fixtures/proxy-spot-479-multisig.json';
import {
    contextOf,
    encode,
    filterTable,
    hashOf,
    read,
    relation,
    snapshotOf,
} from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

// What the live Testnet runtime (spec 479) did with multisig calls, against what this code says.
const decoder = createSubtensorCallDecoder(subtensorMetadata479());
const constants = readProxyConstants(createSubtensorStorageCodec(subtensorMetadata479()));
const pk = Object.fromEntries(
    Object.entries(spot.accounts).map(([name, address]) => [name, publicKeyOf(address)])
) as Record<keyof typeof spot.accounts, PublicKeyHex>;
const { S1, S2, S3, M, M1, X, E, F } = pk;

interface Step {
    readonly label: string;
    readonly signer: string;
    readonly callHex: string;
    readonly callHash: string | null;
    readonly proxyExecuted: readonly { readonly result: string; readonly error?: string }[];
    readonly multisigExecuted: readonly { readonly result: string; readonly error?: string }[];
    readonly feePaidBy: string;
    readonly reservedDelta: Readonly<Record<string, string>>;
}
const step = (scenario: string, label: string): Step => {
    const found = (spot.scenarios as unknown as { name: string; steps: Step[] }[])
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
const innerOf = (call: CallStructure): CallStructure => {
    const inner = call.args.find(arg => arg.name === 'call')?.value;
    if (inner?.kind !== 'call') throw new Error('no inner call');
    return inner.call;
};
/** Every proxied dispatch of a step came out Ok. */
const proxiedOk = (entry: Step) => entry.proxyExecuted.every(result => result.result === 'Ok');

/** A call read from the chain, back as the wallet method that encodes it. */
function methodOf(call: CallStructure): TransactionMethod {
    const value = (item: CallValue): TransactionArg => {
        switch (item.kind) {
            case 'int':
                return item.value.toString();
            case 'bool':
                return item.value;
            case 'bytes':
                return item.hex;
            case 'account':
                return item.publicKey;
            case 'none':
                return null;
            case 'call':
                return methodOf(item.call);
            case 'list':
                return item.items.map(value);
            case 'some':
                return item.value.kind === 'variant' ? item.value.name : value(item.value);
            case 'variant':
                if (item.name === 'Id' && item.value?.kind === 'account') {
                    return item.value.publicKey;
                }
                return item.name;
            default:
                throw new Error(`no test shape for ${item.kind}`);
        }
    };
    return {
        moduleName: call.pallet,
        callName: call.call,
        args: Object.fromEntries(call.args.map(arg => [arg.name, value(arg.value)])),
    };
}

const definitions = new Map<PublicKeyHex, MultisigDefinition>([
    [M, { signatories: [S1, S2, S3], threshold: 2 }],
    [M1, { signatories: [S1, S2], threshold: 1 }],
]);

describe('Testnet 479: a multisig opening is the bytes the chain took, its deposit on the opener', () => {
    const open = step('1-multisig-2of3', 's1: S1 as_multi');

    it('builds the opening as_multi byte for byte: others sorted, no timepoint, zero weight', () => {
        const [stage] = routeStages({
            intent: methodOf(innerOf(callOf(open))),
            hops: [{ kind: 'multisig', multisig: M, signatory: S1 }],
            leaf: S1,
            multisigs: definitions,
            hashOf,
        });
        expect(stage.kind).toBe('open-multisig');
        expect(encode(stage.method)).toBe(open.callHex);
        expect(hashOf(methodOf(innerOf(callOf(open))))).toBe(open.callHash);
    });

    it('prices the deposit on the signatory that opened it, exactly what the chain reserved', () => {
        const snapshot = snapshotOf({ target: M, known: [S1, S2, S3], walked: [M] });
        const resolution = resolveRoutes({
            target: M,
            intent: methodOf(innerOf(callOf(open))),
            snapshot,
            table: filterTable('479'),
            constants,
            multisigs: definitions,
            leaves: new Map([[S1, 'in-app']]),
            preference: null,
            read,
            hashOf,
        });
        if (!resolution.ok || resolution.defaultIndex === null) throw new Error('no route');
        const route = resolution.routes[resolution.defaultIndex];
        const costs = routeCosts({
            route,
            stageFees: [0n],
            constants,
            snapshot,
            balances: new Map([[S1, { free: 10_000_000_000n, reserved: 0n, frozen: 0n }]]),
            intentSpendRao: 0n,
        });
        const deposit = costs.lines.find(line => line.kind === 'multisig-deposit');
        expect(deposit).toMatchObject({ account: S1 });
        expect(deposit!.rao).toBe(BigInt(open.reservedDelta.S1!));
    });

    it('the execution released the deposit the opening took', () => {
        const executed = step('1-multisig-2of3', 's1: S2 as_multi');
        expect(BigInt(executed.reservedDelta.S1!)).toBe(-BigInt(open.reservedDelta.S1!));
        expect(executed.multisigExecuted).toEqual([expect.objectContaining({ result: 'Ok' })]);
    });
});

describe('Testnet 479: a 1-of-N multisig dispatches at once', () => {
    it('builds as_multi_threshold_1 byte for byte', () => {
        const entry = step('2-as-multi-threshold-1', 'S2 as_multi_threshold_1');
        const [stage] = routeStages({
            intent: methodOf(innerOf(callOf(entry))),
            hops: [{ kind: 'multisig', multisig: M1, signatory: S2 }],
            leaf: S2,
            multisigs: definitions,
            hashOf,
        });
        expect(stage.kind).toBe('submit');
        expect(encode(stage.method)).toBe(entry.callHex);
        expect(publicKeyOf(entry.feePaidBy)).toBe(S2);
    });
});

describe('Testnet 479: the proxy filter behind a multisig hop', () => {
    const ctx = contextOf({ [X]: [relation(M, 'NonTransfer')] });

    it.each([
        ['s3a', 'remark'],
        ['s3b', 'transfer'],
    ])(
        '%s (%s): the route opens with the same bytes, and the judge agrees with the outcome',
        scenario => {
            const opened = step('3-multisig-hop-proxy-filter', `${scenario}: S1 as_multi`);
            const executed = step('3-multisig-hop-proxy-filter', `${scenario}: S2 as_multi`);
            const intent = methodOf(innerOf(innerOf(callOf(opened))));
            const [stage] = routeStages({
                intent,
                hops: [
                    { kind: 'proxy', real: X, delegate: M, proxyType: 'NonTransfer', delay: 0 },
                    { kind: 'multisig', multisig: M, signatory: S1 },
                ],
                leaf: S1,
                multisigs: definitions,
                hashOf,
            });
            expect(encode(stage.method)).toBe(opened.callHex);
            // The opening's own judgement reaches the call the multisig will dispatch.
            expect(judgeDispatch(callOf(opened), S1, ctx).allowed).toBe(proxiedOk(executed));
            // And the chain ran the multisig itself either way: the filter failed inside it.
            expect(executed.multisigExecuted).toEqual([expect.objectContaining({ result: 'Ok' })]);
        }
    );
});

describe('Testnet 479: the leaf-pays envelope is a one-item batch, paid by the delegate', () => {
    const ctx = contextOf({ [E]: [relation(F, 'NonCritical')] });

    it('the envelope is byte for byte what the chain took, and the delegate paid it', () => {
        const entry = step(
            '4-d3-batch-envelope',
            'F utility.batch([proxy(E, NonCritical, proxy.set_real_pays_fee'
        );
        const calls = callOf(entry).args.find(arg => arg.name === 'calls')!.value;
        const item = calls.kind === 'list' ? calls.items[0] : null;
        if (item?.kind !== 'call') throw new Error('not a one-item batch');
        const envelope = leafPaysEnvelope(methodOf(item.call));
        expect(encode(envelope)).toBe(entry.callHex);
        const consent = {
            consents: (real: PublicKeyHex, delegate: PublicKeyHex) => real === E && delegate === F,
        };
        expect(resolveFeePayer(read(envelope), F, consent)).toMatchObject({
            payer: F,
            rule: 'signer',
        });
        expect(publicKeyOf(entry.feePaidBy)).toBe(F);
        expect(judgeDispatch(callOf(entry), F, ctx).allowed).toBe(proxiedOk(entry));
    });

    it('a batch adds no filter against a batch_all below it, on chain and here', () => {
        const entry = step(
            '4-d3-batch-envelope',
            'F utility.batch([proxy(E, NonCritical, utility.batch_all'
        );
        expect(proxiedOk(entry)).toBe(true);
        expect(judgeDispatch(callOf(entry), F, ctx)).toEqual({ allowed: true });
    });
});
