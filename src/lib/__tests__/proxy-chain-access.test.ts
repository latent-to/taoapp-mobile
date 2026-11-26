import { publicKeyOf } from '../proxy-relations';
import { collectRouteSnapshot } from '../route-snapshot';
import { isFeePaymentRefusal, SubtensorWSClient } from '../subtensor-ws-client';
import { callHashOf, deriveMultisigAddress } from '../wallet-recovery';
import { WRAPPER_VECTORS } from './fixtures/call-vectors';
import dump from './fixtures/proxy-filter-api-478-479.json';
import onchain from './fixtures/onchain-wrapper-calls-479.json';
import onchainExtrinsics from './fixtures/onchain-extrinsics-479.json';

const onchainRecords = onchain.records;
import { subtensorMetadata479, subtensorMetadataV15Hex479 } from './fixtures/subtensor-metadata';

const GENESIS = `0x${'2f'.repeat(32)}`;
const HEAD = dump['479'].blockHash;
const FINALIZED = `0x${'f1'.repeat(32)}`;

/**
 * A client whose node is scripted: the runtime per block, and every `state_call` answer.
 * Nothing goes over a socket.
 */
function scriptedClient(options: {
    liveSpec: () => number;
    specAt?: (blockHash: string) => number;
    stateCall?: (method: string) => unknown;
}) {
    const client = new SubtensorWSClient({
        endpoints: ['ws://127.0.0.1:9944'],
        expectedGenesisHash: null,
        metadataPersistence: 'memory-only',
        redactEndpointLogs: true,
    });
    const internal = client as any;
    internal.verifiedGenesisHash = GENESIS;
    internal.ensureConnected = jest.fn(async () => undefined);
    internal.getRuntimeVersion = jest.fn(async (at?: string) => ({
        specVersion: at ? (options.specAt ?? options.liveSpec)(at) : options.liveSpec(),
        transactionVersion: 1,
        specName: 'node-subtensor',
    }));
    internal.runtimeMetadata = jest.fn(async () => subtensorMetadataV15Hex479());
    internal.call = jest.fn(async (method: string, params: unknown[]) => {
        if (method === 'chain_getFinalizedHead') return FINALIZED;
        if (method === 'chain_getBlockHash') return HEAD;
        if (method === 'state_call') {
            const name = params[0] as string;
            if (options.stateCall) return options.stateCall(name);
            if (name === 'ProxyFilterRuntimeApi_get_proxy_types') return dump['479'].getProxyTypes;
            if (name === 'ProxyFilterRuntimeApi_get_proxy_filters') {
                return dump['479'].getProxyFilters;
            }
        }
        throw new Error(`unscripted ${method}`);
    });
    return { client, internal };
}

const answerOf = (name: string): string =>
    name === 'ProxyFilterRuntimeApi_get_proxy_types'
        ? dump['479'].getProxyTypes
        : dump['479'].getProxyFilters;

const stateCalls = (internal: any) =>
    internal.call.mock.calls.filter(([method]: [string]) => method === 'state_call');

describe('the proxy filter table from the live runtime', () => {
    it('reads both methods on one block of the live runtime and serves the table for it', async () => {
        const { client, internal } = scriptedClient({ liveSpec: () => 479 });
        const table = await client.getProxyFilterTable();
        expect(table).toMatchObject({
            genesisHash: GENESIS,
            specVersion: 479,
            blockHash: HEAD,
        });
        expect(table.types).toHaveLength(19);
        for (const [, params] of stateCalls(internal)) expect(params[2]).toBe(HEAD);
        expect(
            stateCalls(internal).map(([, params]: [string, string[]]) => params.slice(0, 2))
        ).toEqual([
            ['ProxyFilterRuntimeApi_get_proxy_types', '0x'],
            ['ProxyFilterRuntimeApi_get_proxy_filters', '0x00'],
        ]);
    });

    it('reads once for everyone asking meanwhile, and not again for the same runtime', async () => {
        const { client, internal } = scriptedClient({ liveSpec: () => 479 });
        const [a, b] = await Promise.all([
            client.getProxyFilterTable(),
            client.getProxyFilterTable(),
        ]);
        expect(a).toBe(b);
        // A reconnect to the same runtime keeps the table.
        internal.connectionGeneration += 1;
        await expect(client.getProxyFilterTable()).resolves.toBe(a);
        expect(stateCalls(internal)).toHaveLength(2);
    });

    it('never serves the table of another runtime', async () => {
        let spec = 479;
        const { client, internal } = scriptedClient({ liveSpec: () => spec });
        const first = await client.getProxyFilterTable();
        spec = 480;
        const second = await client.getProxyFilterTable();
        expect(second).not.toBe(first);
        expect(second.specVersion).toBe(480);
        expect(stateCalls(internal)).toHaveLength(4);
    });

    it.each([
        ['the node has no filter API', () => Promise.reject(new Error('method not found'))],
        ['an empty answer', () => '0x'],
        ['bytes that are not the answer', () => '0x0400'],
        // Strict: the table is decided by every byte, so an answer with more is not the table.
        [
            'the types with a trailing byte',
            (name: string) => `${answerOf(name)}${name.endsWith('types') ? '00' : ''}`,
        ],
        [
            'the filters with a trailing byte',
            (name: string) => `${answerOf(name)}${name.endsWith('filters') ? '00' : ''}`,
        ],
    ])('fails closed when %s', async (_name, answer) => {
        const { client, internal } = scriptedClient({
            liveSpec: () => 479,
            stateCall: name => (name.startsWith('ProxyFilterRuntimeApi') ? answer(name) : null),
        });
        await expect(client.getProxyFilterTable()).rejects.toThrow();
        expect(internal.proxyFilterTable).toBeNull();
    });

    it('fails closed when no block of the live runtime can be read', async () => {
        const { client } = scriptedClient({ liveSpec: () => 480, specAt: () => 479 });
        await expect(client.getProxyFilterTable()).rejects.toThrow('between two runtimes');
    });

    it('reads the new table right after an upgrade, while finality is still on the old runtime', async () => {
        let spec = 479;
        const { client, internal } = scriptedClient({
            liveSpec: () => spec,
            specAt: hash => (hash === FINALIZED ? 479 : spec),
        });
        await client.getProxyFilterTable();
        spec = 480;
        internal.proxyFiltersOnRuntime(480);
        await new Promise(resolve => setTimeout(resolve, 0));
        await internal.proxyFilterLoad?.promise;
        expect(internal.proxyFilterTable).toMatchObject({ specVersion: 480, blockHash: HEAD });
    });

    it('fails closed when the runtime changes while the table is read', async () => {
        let reads = 0;
        // Live spec reads: the request's own, then one after each attempt's load.
        const { client, internal } = scriptedClient({
            liveSpec: () => (reads++ === 0 ? 479 : 480),
            specAt: () => 479,
        });
        await expect(client.getProxyFilterTable()).rejects.toThrow();
        expect(internal.proxyFilterTable).toBeNull();
    });

    it('drops the table on an upgrade and reads the new one ahead only once it was used', async () => {
        let spec = 479;
        const unused = scriptedClient({ liveSpec: () => spec });
        await unused.client.getProxyFilterTable();
        unused.internal.proxyFiltersInUse = false;
        spec = 480;
        unused.internal.proxyFiltersOnRuntime(480);
        await Promise.resolve();
        expect(unused.internal.proxyFilterTable).toBeNull();
        expect(stateCalls(unused.internal)).toHaveLength(2);

        spec = 479;
        const used = scriptedClient({ liveSpec: () => spec });
        await used.client.getProxyFilterTable();
        spec = 480;
        used.internal.proxyFiltersOnRuntime(480);
        await new Promise(resolve => setTimeout(resolve, 0));
        await used.internal.proxyFilterLoad?.promise;
        expect(used.internal.proxyFilterTable.specVersion).toBe(480);

        // The same runtime again: nothing dropped, nothing read.
        const before = stateCalls(used.internal).length;
        used.internal.proxyFiltersOnRuntime(480);
        expect(used.internal.proxyFilterTable.specVersion).toBe(480);
        expect(stateCalls(used.internal)).toHaveLength(before);
    });
});

describe('storage reads pinned to one block', () => {
    function readerClient(
        specAt: number,
        answer: (keys: string[]) => [string, string | null][] = keys =>
            keys.map(key => [key, null]),
        block = FINALIZED
    ) {
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.verifiedGenesisHash = GENESIS;
        internal.getBlockNumberForHash = jest.fn(async () => 9_000_000);
        internal.getRuntimeVersion = jest.fn(async (at?: string) => ({
            specVersion: at ? specAt : 479,
            transactionVersion: 1,
            specName: 'node-subtensor',
        }));
        internal.ensureMetadataLoaded = jest.fn(async () => ({
            metadataBytes: subtensorMetadata479(),
            specVersion: 479,
        }));
        internal.call = jest.fn(async (method: string, params: unknown[]) =>
            // A live node answers an empty key list with no change set at all.
            method === 'state_queryStorageAt'
                ? (params[0] as string[]).length === 0
                    ? []
                    : [{ block, changes: answer(params[0] as string[]) }]
                : []
        );
        return { client, internal };
    }

    it('carries the height of its block, and refuses a block whose height it cannot read', async () => {
        const { client, internal } = readerClient(479);
        expect((await client.pinnedStateReader(FINALIZED)).blockNumber).toBe(9_000_000);
        internal.getBlockNumberForHash = jest.fn(async () => null);
        // Another block: the height read for one block answers for that block only.
        await expect(client.pinnedStateReader(`0x${'f2'.repeat(32)}`)).rejects.toThrow(
            'block height'
        );
        // Not read is not kept: asked again, it is asked of the node again.
        await expect(client.pinnedStateReader(`0x${'f2'.repeat(32)}`)).rejects.toThrow(
            'block height'
        );
        expect(internal.getBlockNumberForHash).toHaveBeenCalledTimes(2);
    });

    describe('what was read at a block', () => {
        const OTHER = `0x${'f3'.repeat(32)}`;
        const reads = (internal: any) =>
            internal.call.mock.calls.filter(
                ([method]: [string]) => method === 'state_queryStorageAt'
            );

        it('answers a read there again without asking the node, one read at a time', async () => {
            const { client, internal } = readerClient(479, keys => keys.map(key => [key, '0x01']));
            const [first, second] = await Promise.all([
                client.pinnedStateReader(FINALIZED),
                client.pinnedStateReader(FINALIZED),
            ]);
            // Asked by two readers at once: the node is asked once.
            const [a, b] = await Promise.all([
                first.getStorageBatch(['0xAA', '0xbb']),
                second.getStorageBatch(['0xaa']),
            ]);
            expect(a.get('0xAA')).toBe('0x01');
            expect(b.get('0xaa')).toBe('0x01');
            expect(reads(internal)).toEqual([
                ['state_queryStorageAt', [['0xaa', '0xbb'], FINALIZED]],
            ]);
            // And again later: from what was read, the height and runtime of the block too.
            const third = await client.pinnedStateReader(FINALIZED);
            await third.getStorageBatch(['0xbb']);
            expect(reads(internal)).toHaveLength(1);
            expect(
                internal.getRuntimeVersion.mock.calls.filter((args: unknown[]) => args.length > 0)
            ).toHaveLength(1);
        });

        it('reads another block anew, and keeps only the most recent blocks', async () => {
            const { client, internal } = readerClient(479);
            // Each block answered as itself.
            internal.call = jest.fn(async (method: string, params: unknown[]) =>
                method === 'state_queryStorageAt'
                    ? [
                          {
                              block: params[1],
                              changes: (params[0] as string[]).map(key => [key, null]),
                          },
                      ]
                    : []
            );
            const at = async (block: string) =>
                (await client.pinnedStateReader(block)).getStorageBatch(['0x01']);
            await at(FINALIZED);
            await at(OTHER);
            expect(reads(internal)).toHaveLength(2);
            for (const n of [4, 5, 6, 7]) await at(`0x${String(n).repeat(64)}`);
            // The first block is let go after four newer ones: read again.
            await at(FINALIZED);
            expect(reads(internal)).toHaveLength(7);
        });

        it('keeps nothing of a read that failed, and asks again', async () => {
            const { client, internal } = readerClient(479);
            const reader = await client.pinnedStateReader(FINALIZED);
            internal.call.mockRejectedValueOnce(new Error('node down'));
            await expect(reader.getStorageBatch(['0x01'])).rejects.toThrow('node down');
            await expect(reader.getStorageBatch(['0x01'])).resolves.toEqual(
                new Map([['0x01', null]])
            );
            expect(reads(internal)).toHaveLength(2);
        });

        it('never keeps a bulk read, and forgets everything on disconnect', async () => {
            const { client, internal } = readerClient(479);
            const bulk = await client.pinnedStateReader(FINALIZED, { bulk: true });
            await bulk.getStorageBatch(['0x01']);
            await bulk.getStorageBatch(['0x01']);
            expect(reads(internal)).toHaveLength(2);
            const kept = await client.pinnedStateReader(FINALIZED);
            await kept.getStorageBatch(['0x02']);
            client.disconnect();
            internal.verifiedGenesisHash = GENESIS;
            await (await client.pinnedStateReader(FINALIZED)).getStorageBatch(['0x02']);
            expect(reads(internal)).toHaveLength(4);
        });

        it('reads a block’s number once, and not a number it could not read', async () => {
            const { client, internal } = readerClient(479);
            delete internal.getBlockNumberForHash;
            internal.call = jest.fn(async (method: string, params: unknown[]) =>
                method === 'chain_getHeader'
                    ? params[0] === FINALIZED
                        ? { number: '0x10' }
                        : null
                    : []
            );
            await expect(client.getBlockNumberForHash(FINALIZED)).resolves.toBe(16);
            await expect(client.getBlockNumberForHash(FINALIZED)).resolves.toBe(16);
            await expect(client.getBlockNumberForHash(OTHER)).resolves.toBeNull();
            await expect(client.getBlockNumberForHash(OTHER)).resolves.toBeNull();
            expect(internal.call).toHaveBeenCalledTimes(3);
        });

        it('keeps another network apart', async () => {
            const { client, internal } = readerClient(479);
            await (await client.pinnedStateReader(FINALIZED)).getStorageBatch(['0x01']);
            internal.verifiedGenesisHash = `0x${'9e'.repeat(32)}`;
            await (await client.pinnedStateReader(FINALIZED)).getStorageBatch(['0x01']);
            expect(reads(internal)).toHaveLength(2);
        });
    });

    it('sends every read to the block it was built for', async () => {
        const { client, internal } = readerClient(479);
        const reader = await client.pinnedStateReader(FINALIZED);
        await reader.getStorageBatch(['0x01', '0x02']);
        await reader.getKeysPaged('0x03', 10, '0x03');
        expect(internal.call.mock.calls).toEqual([
            ['state_queryStorageAt', [['0x01', '0x02'], FINALIZED]],
            ['state_getKeysPaged', ['0x03', 10, '0x03', FINALIZED]],
        ]);
    });

    it('reads a block of a runtime newer than the hint by that runtime, once the node says it runs', async () => {
        const { client, internal } = readerClient(480);
        // The hint still says 479; the block and the node run 480.
        internal.runtimeHint = () => ({ specVersion: 479, transactionVersion: 1 });
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 480,
            transactionVersion: 1,
            specName: 'node-subtensor',
        }));
        const codecs = jest.spyOn(internal, 'getStorageCodec');
        const reader = await client.pinnedStateReader(FINALIZED);
        expect(reader.specVersion).toBe(480);
        expect(codecs).toHaveBeenCalledWith(480);
    });

    it('refuses a block from the other side of an upgrade', async () => {
        const { client } = readerClient(478);
        await expect(client.pinnedStateReader(FINALIZED)).rejects.toThrow('between two runtimes');
    });

    it('carries the verified chain, and refuses to read one not verified', async () => {
        const { client, internal } = readerClient(479);
        expect((await client.pinnedStateReader(FINALIZED)).genesisHash).toBe(GENESIS);
        internal.verifiedGenesisHash = null;
        await expect(client.pinnedStateReader(FINALIZED)).rejects.toThrow('not verified');
    });

    it('collects a snapshot for an account with no relations, and for a multisig, end to end', async () => {
        const { client } = readerClient(479);
        const reader = await client.pinnedStateReader(FINALIZED);
        const own = `0x${'0a'.repeat(32)}`;
        const alone = await collectRouteSnapshot(reader, { target: own, multisigs: new Map() });
        expect(alone.proxies.get(own)).toEqual({ relations: [], depositRao: 0n });
        expect(alone.consents.size).toBe(0);
        const [a, b] = [`0x${'0b'.repeat(32)}`, `0x${'0c'.repeat(32)}`];
        const multisig = publicKeyOf(deriveMultisigAddress([a, b], 2));
        const shared = await collectRouteSnapshot(reader, {
            target: multisig,
            multisigs: new Map([[multisig, { signatories: [a, b], threshold: 2 }]]),
        });
        expect([...shared.multisigs]).toEqual([multisig]);
        expect([...shared.guards.coldkeySwap.keys()].sort()).toEqual([multisig, a, b].sort());
    });

    it('asked for no key, reads nothing and answers nothing', async () => {
        const { client, internal } = readerClient(479);
        const reader = await client.pinnedStateReader(FINALIZED);
        expect((await reader.getStorageBatch([])).size).toBe(0);
        expect(internal.call).not.toHaveBeenCalled();
    });

    it('an answer for another block is an error', async () => {
        const other = readerClient(479, undefined, `0x${'0e'.repeat(32)}`);
        const reader = await other.client.pinnedStateReader(FINALIZED);
        await expect(reader.getStorageBatch(['0x01'])).rejects.toThrow('another block');
    });

    it('an answer that leaves a requested key out is an error, never an absent value', async () => {
        const dropping = readerClient(479, keys => keys.slice(1).map(key => [key, '0x01']));
        const reader = await dropping.client.pinnedStateReader(FINALIZED);
        await expect(reader.getStorageBatch(['0x01', '0x02'])).rejects.toThrow(
            'left a requested key out'
        );
        // The node may spell keys in another case; each key is still found.
        const shouting = readerClient(479, keys =>
            keys.map(key => [key.toUpperCase().replace('0X', '0x'), null])
        );
        const loud = await shouting.client.pinnedStateReader(FINALIZED);
        expect([...(await loud.getStorageBatch(['0xab'])).entries()]).toEqual([['0xab', null]]);
    });
});

describe('the pool refusing a transaction its fee payer cannot pay', () => {
    function refusal(error: { code: number; message: string; data?: unknown }) {
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        let caught: unknown = null;
        internal.pendingRequests.set(7, {
            resolve: () => undefined,
            reject: (thrown: unknown) => (caught = thrown),
            timeout: setTimeout(() => undefined, 0),
            method: 'author_submitExtrinsic',
        });
        internal.handleResponse({ id: 7, jsonrpc: '2.0', error });
        return caught;
    }

    it("is told apart from any other refusal by the node's own reason", () => {
        expect(
            isFeePaymentRefusal(
                refusal({
                    code: 1010,
                    message: 'Invalid Transaction',
                    data: 'Inability to pay some fees (e.g. account balance too low)',
                })
            )
        ).toBe(true);
        expect(
            isFeePaymentRefusal(
                refusal({
                    code: 1010,
                    message: 'Invalid Transaction',
                    data: 'Transaction is outdated',
                })
            )
        ).toBe(false);
        expect(
            isFeePaymentRefusal(
                refusal({ code: 1012, message: 'Transaction is temporarily banned' })
            )
        ).toBe(false);
        expect(isFeePaymentRefusal(new Error('Inability to pay some fees'))).toBe(false);
    });
});

describe('the calls of the snapshot’s own runtime', () => {
    function codecClient(live: number) {
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.verifiedGenesisHash = GENESIS;
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: live,
            transactionVersion: 1,
            specName: 'node-subtensor',
        }));
        internal.ensureMetadataLoaded = jest.fn(async () => ({
            metadataBytes: subtensorMetadata479(),
            specVersion: 479,
        }));
        return client;
    }

    it('encodes, reads back and hashes by that runtime, the bytes the golden vectors pin', async () => {
        const codec = await codecClient(479).getRouteCodec(479);
        for (const [, method, hex] of WRAPPER_VECTORS) {
            expect(codec.encodeHex(method)).toBe(hex);
            expect(codec.hashOf(method)).toBe(callHashOf(hex));
            expect(codec.read(method)).toMatchObject({
                pallet: method.moduleName,
                call: method.callName,
            });
        }
    });

    it('refuses while the chain runs another runtime', async () => {
        await expect(codecClient(480).getRouteCodec(479)).rejects.toThrow('between two runtimes');
    });
});

describe('the weight a call is charged', () => {
    it('reads both dimensions of query_call_info for the call’s own bytes and length', async () => {
        const { TypeRegistry } = jest.requireActual('@polkadot/types') as {
            TypeRegistry: new () => {
                createType(type: string, value: unknown): { toHex(): string };
            };
        };
        const answer = new TypeRegistry()
            .createType(
                '{"weight": {"refTime": "Compact<u64>", "proofSize": "Compact<u64>"}, "class": "u8", "partialFee": "u128"}',
                { weight: { refTime: 61_684_280, proofSize: 4_198 }, class: 0, partialFee: 1 }
            )
            .toHex();
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.verifiedGenesisHash = GENESIS;
        internal.getRuntimeVersion = jest.fn(async () => ({ specVersion: 479 }));
        internal.ensureMetadataLoaded = jest.fn(async () => ({
            metadataBytes: subtensorMetadata479(),
            specVersion: 479,
        }));
        internal.call = jest.fn(async () => answer);
        const remark = { moduleName: 'System', callName: 'remark', args: { remark: '0x01' } };
        expect(await client.queryCallWeight(remark)).toEqual({
            refTime: 61_684_280n,
            proofSize: 4_198n,
        });
        const [method, [argument]] = internal.call.mock.calls[0];
        expect(method).toBe('state_call');
        expect(argument).toBe('TransactionPaymentCallApi_query_call_info');
        internal.call = jest.fn(async () => '0x');
        expect(await client.queryCallWeight(remark)).toBeNull();
    });
});

describe('an operation’s call, read from the block its timepoint names', () => {
    it('reads the extrinsic at that index, gated by the hash; a body not served is null', async () => {
        const { Metadata, TypeRegistry } = jest.requireActual('@polkadot/types');
        const { u8aToHex, compactAddLength, hexToU8a, u8aConcat } =
            jest.requireActual('@polkadot/util');
        const registry = new TypeRegistry();
        registry.setMetadata(new Metadata(registry, u8aToHex(subtensorMetadata479())));
        const opening = onchainRecords.find(entry => entry.name === 'Multisig.as_multi opening')!;
        // An unsigned v4 extrinsic carrying the opening the chain took.
        const extrinsic = u8aToHex(
            compactAddLength(u8aConcat(new Uint8Array([0x04]), hexToU8a(opening.callHex)))
        );
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.registry = registry;
        internal.getRuntimeVersion = jest.fn(async () => ({ specVersion: 479 }));
        internal.ensureMetadataLoaded = jest.fn(async () => undefined);
        let served = true;
        internal.call = jest.fn(async (method: string, params: unknown[]) => {
            if (method === 'chain_getBlockHash') return `0x${'cd'.repeat(32)}`;
            expect(params).toEqual([`0x${'cd'.repeat(32)}`]);
            return served ? { block: { extrinsics: ['0x00', extrinsic] } } : null;
        });
        const remarkHex = '0x0000247431206d73206f6e65';
        const hash = callHashOf(remarkHex);
        expect(await client.readOpeningCall({ height: 8_224_699, index: 1 }, hash)).toEqual({
            status: 'found',
            callHex: remarkHex,
        });
        expect(internal.call.mock.calls[0]).toEqual(['chain_getBlockHash', ['0x7d7fbb']]);
        expect(
            await client.readOpeningCall({ height: 8_224_699, index: 1 }, `0x${'00'.repeat(32)}`)
        ).toEqual({ status: 'not-found' });
        expect(await client.readOpeningCall({ height: 8_224_699, index: 5 }, hash)).toBeNull();
        served = false;
        expect(await client.readOpeningCall({ height: 8_224_699, index: 1 }, hash)).toBeNull();
    });
});

describe('an operation’s call in a block from before a runtime upgrade', () => {
    const setUp = () => {
        const { Metadata, TypeRegistry } = jest.requireActual('@polkadot/types');
        const { u8aToHex, compactAddLength, hexToU8a, u8aConcat } =
            jest.requireActual('@polkadot/util');
        const blockTypes = new TypeRegistry();
        blockTypes.setMetadata(new Metadata(blockTypes, u8aToHex(subtensorMetadata479())));
        const opening = onchainRecords.find(entry => entry.name === 'Multisig.as_multi opening')!;
        const extrinsic = u8aToHex(
            compactAddLength(u8aConcat(new Uint8Array([0x04]), hexToU8a(opening.callHex)))
        );
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.getRuntimeVersion = jest.fn(async () => ({ specVersion: 480 }));
        internal.ensureMetadataLoaded = jest.fn(async () => undefined);
        internal.call = jest.fn(async (method: string) =>
            method === 'chain_getBlockHash'
                ? `0x${'cd'.repeat(32)}`
                : { block: { extrinsics: ['0x00', extrinsic] } }
        );
        return { client, internal, blockTypes, TypeRegistry };
    };
    const remarkHex = '0x0000247431206d73206f6e65';

    it('reads it with that block’s own types, not the live runtime’s', async () => {
        const { client, internal, blockTypes, TypeRegistry } = setUp();
        // The live types cannot read this block at all.
        internal.registry = new TypeRegistry();
        internal.registryAtBlock = jest.fn(async () => blockTypes);
        expect(
            await client.readOpeningCall({ height: 8_224_699, index: 1 }, callHashOf(remarkHex))
        ).toEqual({ status: 'found', callHex: remarkHex });
        expect(internal.registryAtBlock).toHaveBeenCalledWith(`0x${'cd'.repeat(32)}`);
    });

    it('tries the live types where the node cannot say the block’s runtime, never failing the read', async () => {
        const { client, internal, blockTypes } = setUp();
        internal.registry = blockTypes;
        internal.registryAtBlock = jest.fn(async () => {
            throw new Error('state pruned');
        });
        expect(
            await client.readOpeningCall({ height: 8_224_699, index: 1 }, callHashOf(remarkHex))
        ).toEqual({ status: 'found', callHex: remarkHex });
    });
});

describe('a transaction’s verdict in a block from before a runtime upgrade', () => {
    it('reads its events with that block’s own types, not the live runtime’s', async () => {
        const { Metadata, TypeRegistry } = jest.requireActual('@polkadot/types');
        const { u8aToHex } = jest.requireActual('@polkadot/util');
        const blockTypes = new TypeRegistry();
        blockTypes.setMetadata(new Metadata(blockTypes, u8aToHex(subtensorMetadata479())));
        // One record: extrinsic 1's System.ExtrinsicSuccess, zero weight, Normal, paid.
        const eventsHex = '0x04000100000000000000000000';
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.ensureConnected = jest.fn(async () => undefined);
        // The live types cannot read this block at all.
        internal.registry = new TypeRegistry();
        internal.registryAtBlock = jest.fn(async () => blockTypes);
        internal.call = jest.fn(async () => eventsHex);
        const block = `0x${'cd'.repeat(32)}`;
        expect(await client.getExtrinsicEvents({ blockHash: block, extrinsicIndex: 1 })).toEqual([
            { section: 'system', method: 'ExtrinsicSuccess', data: [expect.any(String)] },
        ]);
        expect(internal.registryAtBlock).toHaveBeenCalledWith(block);
    });
});

describe('a runtime upgrade under the client', () => {
    it('is told once per change of runtime, not on a first load or a reload of the same', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        let live = 478;
        internal.getRuntimeVersion = jest.fn(async () => ({ specVersion: live }));
        // Stop the load right after the check: only whether listeners were told matters here.
        internal.verifiedGenesisHash = null;
        const told: number[] = [];
        const stop = client.onRuntimeChange(spec => told.push(spec));
        await internal.ensureMetadataLoadedNow().catch(() => undefined);
        expect(told).toEqual([]);
        internal.cachedMetadata = { specVersion: 478 };
        await internal.ensureMetadataLoadedNow().catch(() => undefined);
        expect(told).toEqual([]);
        live = 479;
        await internal.ensureMetadataLoadedNow().catch(() => undefined);
        expect(told).toEqual([479]);
        // A reconnect drops the loaded metadata; an upgrade seen after it is still told.
        internal.cachedMetadata = null;
        live = 481;
        await internal.ensureMetadataLoadedNow().catch(() => undefined);
        expect(told).toEqual([479, 481]);
        stop();
        internal.cachedMetadata = { specVersion: 479 };
        live = 482;
        await internal.ensureMetadataLoadedNow().catch(() => undefined);
        // No longer listening: not told.
        expect(told).toEqual([479, 481]);
    });
});

describe('an operation’s call, from the signed extrinsics the chain took (Testnet 479)', () => {
    it('reads a signed opening, and says an approval by hash opens with no call', async () => {
        const { Metadata, TypeRegistry } = jest.requireActual('@polkadot/types');
        const { u8aToHex } = jest.requireActual('@polkadot/util');
        const {
            extractSubtensorSignedExtensionMetadata,
            SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS,
            validateSubtensorSignedExtensionMetadata,
        } = jest.requireActual('../subtensor-signed-extensions');
        const registry = new TypeRegistry();
        const metadata = new Metadata(registry, u8aToHex(subtensorMetadata479()));
        // As the client sets it: the runtime's own signed extensions, read from its metadata.
        registry.setMetadata(
            metadata,
            validateSubtensorSignedExtensionMetadata(
                extractSubtensorSignedExtensionMetadata(metadata)
            ),
            SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS
        );
        const extrinsic = (name: string) =>
            onchainExtrinsics.extrinsics.find(entry => entry.name === name)!;
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const internal = client as any;
        internal.registry = registry;
        internal.getRuntimeVersion = jest.fn(async () => ({ specVersion: 479 }));
        internal.ensureMetadataLoaded = jest.fn(async () => undefined);
        let serving = extrinsic('Multisig.as_multi opening');
        internal.call = jest.fn(async (method: string) =>
            method === 'chain_getBlockHash'
                ? serving.blockHash
                : {
                      block: {
                          extrinsics: Array.from({ length: serving.extIndex + 1 }, (_, at) =>
                              at === serving.extIndex ? serving.extrinsic : '0x00'
                          ),
                      },
                  }
        );
        const remarkHex = '0x0000247431206d73206f6e65';
        expect(
            await client.readOpeningCall(
                { height: serving.block, index: serving.extIndex },
                callHashOf(remarkHex)
            )
        ).toEqual({ status: 'found', callHex: remarkHex });
        serving = extrinsic('Multisig.approve_as_multi');
        expect(
            await client.readOpeningCall(
                { height: serving.block, index: serving.extIndex },
                '0x111661a25cc68799ab2271c43748fb1ea22dd1a57bc93ed51b7ceb0d9aa0e216'
            )
        ).toEqual({ status: 'share-only' });
    });
});
