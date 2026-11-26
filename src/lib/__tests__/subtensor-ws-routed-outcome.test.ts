/**
 * A routed signature's verdict is the call its route carried: proxy, multisig and the envelope
 * succeed as extrinsics while reporting that call in their own events, read layer by layer from
 * the outermost — never the intent's own. Real event records are built here from the live 479
 * metadata, so the shapes read are the ones the node sends.
 */
import { Metadata, TypeRegistry } from '@polkadot/types';
import { compactToU8a, u8aConcat } from '@polkadot/util';
import { blake2AsHex } from '@polkadot/util-crypto';
import type { TransactionMethod } from '@/src/types/wallet';
import { derivativeAccount } from '../call-dispatch';
import { publicKeyOf, type ProxyRelation, type PublicKeyHex } from '../proxy-relations';
import type { RouteLayer } from '../route-calls';
import { resolveRoutes } from '../route-resolver';
import { deriveMultisigAddress } from '../wallet-recovery';
import { filterTable, hashOf, key, read, relation, snapshotOf } from './fixtures/proxy-test-kit';
import { SubtensorWSClient } from '../subtensor-ws-client';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const registry = new TypeRegistry();
const metadata = new Metadata(registry, subtensorMetadata479());
registry.setMetadata(metadata);

const EXTRINSICS = ['0x0a01', '0x0b02', '0x0c03'];
const TARGET = blake2AsHex(new Uint8Array([0x0c, 0x03]), 256);
const BLOCK_HASH = `0x${'22'.repeat(32)}`;
const ACCOUNT = new Uint8Array(32).fill(7);
const HASH = new Uint8Array(32).fill(9);

/** The indices a pallet's event carries, read from the metadata itself. */
function eventIndex(pallet: string, name: string): [number, number] {
    const entry = metadata.asLatest.pallets.find(
        candidate => candidate.name.toString() === pallet
    )!;
    const type = metadata.asLatest.lookup.getSiType(entry.events.unwrap().type);
    const variant = type.def.asVariant.variants.find(
        candidate => candidate.name.toString() === name
    )!;
    return [entry.index.toNumber(), variant.index.toNumber()];
}

/** One event of extrinsic 2, in the bytes `System.Events` stores. */
function record(pallet: string, name: string, data: Uint8Array): Uint8Array {
    const [palletIndex, variantIndex] = eventIndex(pallet, name);
    const phase = u8aConcat(new Uint8Array([0]), new Uint8Array([2, 0, 0, 0]));
    return u8aConcat(phase, new Uint8Array([palletIndex, variantIndex]), data, new Uint8Array([0]));
}

const OK = new Uint8Array([0]);
/** `Err(DispatchError::Module { index: 0, error: [5, 0, 0, 0] })`: System's CallFiltered. */
const CALL_FILTERED = new Uint8Array([1, 3, 0, 5, 0, 0, 0]);
const NO_DISPATCH_INFO = new Uint8Array(4 * 8 + 2);
const success = () => record('System', 'ExtrinsicSuccess', NO_DISPATCH_INFO);
const timepoint = u8aConcat(new Uint8Array([1, 0, 0, 0]), new Uint8Array([2, 0, 0, 0]));

function decoded(records: Uint8Array[]) {
    const bytes = u8aConcat(compactToU8a(records.length), ...records);
    return [...(registry.createType('Vec<EventRecord>', bytes) as unknown as unknown[])];
}

function instrument(records: Uint8Array[]) {
    const client = new SubtensorWSClient();
    const internal = client as any;
    internal.ensureConnected = jest.fn(async () => undefined);
    internal.getBlockInfo = jest.fn(async () => ({ blockNumber: 10 }));
    internal.getSubtensorPalletIndex = jest.fn(async () => 7);
    internal.readExtrinsicEventRecords = jest.fn(async () => decoded(records));
    internal.call = jest.fn(async (method: string) => {
        if (method === 'chain_getBlockHash') return BLOCK_HASH;
        if (method === 'chain_getBlock') return { block: { extrinsics: EXTRINSICS } };
        throw new Error(`unexpected ${method}`);
    });
    return client;
}

const proxyExecuted = (result: Uint8Array) => record('Proxy', 'ProxyExecuted', result);
const multisigExecuted = (result: Uint8Array) =>
    record('Multisig', 'MultisigExecuted', u8aConcat(ACCOUNT, timepoint, ACCOUNT, HASH, result));
const newMultisig = () => record('Multisig', 'NewMultisig', u8aConcat(ACCOUNT, ACCOUNT, HASH));
const approval = () =>
    record('Multisig', 'MultisigApproval', u8aConcat(ACCOUNT, timepoint, ACCOUNT, HASH));
const announcedEvent = () => record('Proxy', 'Announced', u8aConcat(ACCOUNT, ACCOUNT, HASH));
/** A deposit taken on the way (who, u64 amount): an event of no route's, between the layers'. */
const reserved = () =>
    record('Balances', 'Reserved', u8aConcat(ACCOUNT, new Uint8Array(8).fill(0)));
const interrupted = () =>
    record(
        'Utility',
        'BatchInterrupted',
        u8aConcat(new Uint8Array([0, 0, 0, 0]), CALL_FILTERED.slice(1))
    );
const itemCompleted = () => record('Utility', 'ItemCompleted', new Uint8Array());
const batchCompleted = () => record('Utility', 'BatchCompleted', new Uint8Array());

const find = (records: Uint8Array[], route?: readonly RouteLayer[]) =>
    instrument(records).findExtrinsicInRange(TARGET, 10, 10, ...(route ? [route] : []));

describe('an existing multisig execution derives the verdict its intent requires', () => {
    const phone = key('phone');
    const cosigner = key('cosigner');
    const pure = key('pure');
    const middle = key('middle');
    const multisig = publicKeyOf(deriveMultisigAddress([phone, cosigner], 2));
    const innerMultisig = publicKeyOf(deriveMultisigAddress([multisig, cosigner], 1));
    const derivative = derivativeAccount(multisig, 7);
    const transfer: TransactionMethod = {
        moduleName: 'Balances',
        callName: 'transfer_keep_alive',
        args: { dest: phone, value: '1' },
    };
    const proxy = (real: PublicKeyHex, call = transfer): TransactionMethod => ({
        moduleName: 'Proxy',
        callName: 'proxy',
        args: { real, force_proxy_type: 'Any', call },
    });
    const cases: {
        name: string;
        intent: TransactionMethod;
        proxies: Record<PublicKeyHex, ProxyRelation[]>;
        layers: RouteLayer[];
    }[] = [
        {
            name: 'a pure',
            intent: proxy(pure),
            proxies: { [pure]: [relation(multisig, 'Any')] },
            layers: ['multisig', 'proxy'],
        },
        {
            name: 'nested proxies',
            intent: proxy(middle, proxy(pure)),
            proxies: {
                [middle]: [relation(multisig, 'Any')],
                [pure]: [relation(middle, 'Any')],
            },
            layers: ['multisig', 'proxy', 'proxy'],
        },
        {
            name: 'a derivative followed by a proxy',
            intent: {
                moduleName: 'Utility',
                callName: 'as_derivative',
                args: { index: 7, call: proxy(pure) },
            },
            proxies: { [pure]: [relation(derivative, 'Any')] },
            layers: ['multisig', 'proxy'],
        },
        {
            name: 'a threshold-1 multisig followed by a proxy',
            intent: {
                moduleName: 'Multisig',
                callName: 'as_multi_threshold_1',
                args: { other_signatories: [cosigner], call: proxy(pure) },
            },
            proxies: { [pure]: [relation(innerMultisig, 'Any')] },
            layers: ['multisig', 'multisig', 'proxy'],
        },
    ];
    const stageFor = (
        intent: TransactionMethod,
        proxies: Record<PublicKeyHex, ProxyRelation[]>,
        kind:
            | 'multisig-execute'
            | 'multisig-approve'
            | 'multisig-cancel'
            | 'open' = 'multisig-execute',
        leaf = phone
    ) => {
        const resolution = resolveRoutes({
            target: multisig,
            intent,
            snapshot: snapshotOf({ target: multisig, known: [phone, cosigner], proxies }),
            table: filterTable('479'),
            constants: { maxSignatories: 100, maxPending: 75, maxProxies: 20 },
            multisigs: new Map([[multisig, { threshold: 2, signatories: [phone, cosigner] }]]),
            leaves: new Map([[leaf, 'in-app']]),
            preference: null,
            read,
            hashOf,
            ...(kind === 'open'
                ? {}
                : {
                      existing: {
                          kind,
                          multisig,
                          callHash: hashOf(intent),
                          timepoint: { height: 1, index: 1 },
                          callKnown: true,
                          maxWeight: { ref_time: '1000', proof_size: '10' },
                      },
                  }),
        });
        if (!resolution.ok) throw new Error(JSON.stringify(resolution.refusal));
        if (resolution.defaultIndex === null) throw new Error('No signable execution route');
        const route = resolution.routes[resolution.defaultIndex];
        expect(route.block).toBeNull();
        return route.stages[0];
    };

    it.each(cases)('reads success and inner failure through $name', async test => {
        const stage = stageFor(test.intent, test.proxies);
        expect(stage.layers).toEqual(test.layers);
        for (const result of [OK, CALL_FILTERED]) {
            // All wrappers return Ok after the innermost proxy's own verdict.
            const records = stage.layers
                .slice()
                .reverse()
                .map((layer, index) =>
                    layer === 'proxy'
                        ? proxyExecuted(index === 0 ? result : OK)
                        : multisigExecuted(OK)
                );
            await expect(find([...records, success()], stage.layers)).resolves.toMatchObject({
                dispatchSuccess: result === OK,
            });
        }
    });

    it.each(cases)(
        'leaves a missing or mismatched inner event unresolved through $name',
        async test => {
            const stage = stageFor(test.intent, test.proxies);
            const outer = stage.layers
                .slice(0, -1)
                .reverse()
                .map(layer => (layer === 'proxy' ? proxyExecuted(OK) : multisigExecuted(OK)));
            for (const inner of [[], [newMultisig()]]) {
                await expect(find([...inner, ...outer, success()], stage.layers)).rejects.toThrow(
                    /not the events its route leaves/
                );
            }
        }
    );

    it('keeps a route-owned proxy once, outside the multisig and its intent', async () => {
        const test = cases[0];
        const stage = stageFor(
            test.intent,
            { ...test.proxies, [phone]: [relation(middle, 'Any')] },
            'multisig-execute',
            middle
        );
        expect(stage.layers).toEqual(['proxy', 'multisig', 'proxy']);
        await expect(
            find(
                [proxyExecuted(CALL_FILTERED), multisigExecuted(OK), proxyExecuted(OK), success()],
                stage.layers
            )
        ).resolves.toMatchObject({ dispatchSuccess: false });
    });

    it.each(['batch', 'batch_all', 'force_batch', 'if_else'])(
        '%s is a boundary: sibling verdicts are not a single operation spine',
        async callName => {
            const wrapped = proxy(pure);
            const intent: TransactionMethod = {
                moduleName: 'Utility',
                callName,
                args:
                    callName === 'if_else'
                        ? { main: wrapped, fallback: wrapped }
                        : { calls: [wrapped, wrapped] },
            };
            const stage = stageFor(intent, cases[0].proxies);
            expect(stage.layers).toEqual(['multisig']);
            await expect(
                find(
                    [
                        proxyExecuted(CALL_FILTERED),
                        ...(callName === 'if_else' ? [] : [proxyExecuted(OK)]),
                        multisigExecuted(OK),
                        success(),
                    ],
                    stage.layers
                )
            ).resolves.toMatchObject({ dispatchSuccess: true });
        }
    );

    it('opening, approval and cancellation do not execute the intent spine', () => {
        const test = cases[0];
        for (const [kind, layers] of [
            ['open', ['multisig-open']],
            ['multisig-approve', ['multisig-approve']],
            ['multisig-cancel', ['multisig-cancel']],
        ] as const) {
            expect(stageFor(test.intent, test.proxies, kind).layers).toEqual(layers);
        }
    });
});

describe('a routed signature is judged by the call its route carried', () => {
    it('a filtered call inside a proxy fails the signature, though the extrinsic succeeded', async () => {
        const outcome = await find([proxyExecuted(CALL_FILTERED), success()], ['proxy']);
        expect(outcome).toMatchObject({ status: 'included', dispatchSuccess: false });
        expect((outcome as { errorName?: string }).errorName).toMatch(/CallFiltered/);
    });

    it('the innermost layer says it: an inner proxy failed, the outer one ran', async () => {
        await expect(
            find([proxyExecuted(CALL_FILTERED), proxyExecuted(OK), success()], ['proxy', 'proxy'])
        ).resolves.toMatchObject({ dispatchSuccess: false });
    });

    it('a proxy failing inside a multisig fails it, though the multisig itself ran', async () => {
        await expect(
            find(
                [proxyExecuted(CALL_FILTERED), multisigExecuted(OK), success()],
                ['multisig', 'proxy']
            )
        ).resolves.toMatchObject({ dispatchSuccess: false });
    });

    it('a 1-of-N multisig whose call failed returns its error: the layer above carries it', async () => {
        // `as_multi_threshold_1` fails with its call, so its own event is rolled back.
        await expect(
            find([proxyExecuted(CALL_FILTERED), success()], ['proxy', 'multisig'])
        ).resolves.toMatchObject({ dispatchSuccess: false });
    });

    it('the leaf-pays envelope: an interrupted item fails, a completed one reads on below it', async () => {
        await expect(
            find([interrupted(), success()], ['envelope', 'proxy'])
        ).resolves.toMatchObject({ dispatchSuccess: false });
        await expect(
            find(
                [proxyExecuted(OK), itemCompleted(), batchCompleted(), success()],
                ['envelope', 'proxy']
            )
        ).resolves.toMatchObject({ dispatchSuccess: true });
        await expect(
            find(
                [proxyExecuted(CALL_FILTERED), itemCompleted(), batchCompleted(), success()],
                ['envelope', 'proxy']
            )
        ).resolves.toMatchObject({ dispatchSuccess: false });
    });

    it('the intent’s own batch and proxy events are its own: read as they are unrouted', async () => {
        // A non-atomic batch interrupted after earlier items ran is a success of the batch,
        // routed or not — reading it as a failure invites signing those items twice.
        await expect(
            find([interrupted(), proxyExecuted(OK), success()], ['proxy'])
        ).resolves.toMatchObject({ dispatchSuccess: true });
        await expect(
            find([proxyExecuted(CALL_FILTERED), proxyExecuted(OK), success()], ['proxy'])
        ).resolves.toMatchObject({ dispatchSuccess: true });
    });

    it('an opened multisig and an announcement succeed, saying what they left behind', async () => {
        await expect(
            find(
                [reserved(), newMultisig(), proxyExecuted(OK), success()],
                ['proxy', 'multisig-open', 'proxy']
            )
        ).resolves.toMatchObject({ dispatchSuccess: true, routedEffect: 'opened' });
        await expect(
            find([reserved(), newMultisig(), success()], ['multisig-open'])
        ).resolves.toMatchObject({ dispatchSuccess: true, routedEffect: 'opened' });

        await expect(
            find(
                [reserved(), announcedEvent(), proxyExecuted(OK), success()],
                ['proxy', 'announce']
            )
        ).resolves.toMatchObject({ dispatchSuccess: true, routedEffect: 'announced' });
    });

    it('a routed call that simply ran succeeds, with nothing left behind', async () => {
        await expect(find([proxyExecuted(OK), success()], ['proxy'])).resolves.toEqual({
            status: 'included',
            dispatchSuccess: true,
            blockNumber: 10,
            blockHash: BLOCK_HASH,
            extrinsicIndex: 2,
        });
    });

    it('a route whose events do not have the shape its layers promise is not read, never guessed', async () => {
        await expect(find([proxyExecuted(OK), success()], ['proxy', 'proxy'])).rejects.toThrow(
            /not the events its route leaves/
        );
        await expect(find([newMultisig(), success()], ['announce'])).rejects.toThrow(
            /not the events its route leaves/
        );
        await expect(find([announcedEvent(), success()], ['proxy'])).rejects.toThrow(
            /not the events its route leaves/
        );
        // An opening names no timepoint, so it never approves another's operation.
        await expect(
            find([approval(), proxyExecuted(OK), success()], ['proxy', 'multisig-open'])
        ).rejects.toThrow(/not the events its route leaves/);
    });

    it('a failed extrinsic is its own verdict, whatever its layers', async () => {
        const failed = record(
            'System',
            'ExtrinsicFailed',
            u8aConcat(CALL_FILTERED.slice(1), NO_DISPATCH_INFO)
        );
        await expect(find([failed], ['multisig'])).resolves.toMatchObject({
            dispatchSuccess: false,
        });
    });

    it('an unrouted extrinsic keeps today’s verdict: its own success', async () => {
        await expect(find([proxyExecuted(CALL_FILTERED), success()])).resolves.toMatchObject({
            dispatchSuccess: true,
        });
        expect(
            await instrument([proxyExecuted(CALL_FILTERED), success()]).waitForExtrinsicOutcome(
                TARGET,
                { fromBlockNumber: 10, route: ['proxy'] }
            )
        ).toMatchObject({ dispatchSuccess: false });
    });
});
