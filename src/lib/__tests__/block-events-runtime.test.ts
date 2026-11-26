import { TypeRegistry } from '@polkadot/types';
import { u8aToHex } from '@polkadot/util';
import { SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS } from '../subtensor-signed-extensions';
import { SubtensorWSClient } from '../subtensor-ws-client';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const GENESIS = `0x${'2f'.repeat(32)}`;
const OLD_BLOCK = `0x${'a1'.repeat(32)}`;
const LIVE_BLOCK = `0x${'b2'.repeat(32)}`;
const PURE = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const SPAWNER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

const metadataHex = u8aToHex(subtensorMetadata479());

/** A block's `System.Events` holding one `Proxy.PureCreated`, encoded by the 479 runtime. */
function pureCreatedEventsHex(extrinsicIndex: number): string {
    const registry = new TypeRegistry();
    registry.setMetadata(
        registry.createType('Metadata', metadataHex),
        undefined,
        SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS
    );
    const proxy = registry.metadata.pallets.find(pallet => pallet.name.eq('Proxy'));
    if (!proxy || proxy.events.isNone) throw new Error('no proxy events in the fixture');
    const variants = registry.lookup.getSiType(proxy.events.unwrap().type).def.asVariant.variants;
    const pureCreated = variants.find(variant => variant.name.eq('PureCreated'));
    if (!pureCreated) throw new Error('no PureCreated in the fixture');
    const data = registry.createType('(AccountId32, AccountId32, u8, u16)', [PURE, SPAWNER, 0, 0]);
    const record = registry.createType('EventRecord', {
        phase: { ApplyExtrinsic: extrinsicIndex },
        event: new Uint8Array([
            proxy.index.toNumber(),
            pureCreated.index.toNumber(),
            ...data.toU8a(),
        ]),
        topics: [],
    });
    return registry.createType('Vec<EventRecord>', [record]).toHex();
}

/** A client whose live runtime is 480 and whose `OLD_BLOCK` ran 479: nothing over a socket. */
function scriptedClient() {
    const client = new SubtensorWSClient({
        endpoints: ['ws://127.0.0.1:9944'],
        expectedGenesisHash: null,
        metadataPersistence: 'memory-only',
        redactEndpointLogs: true,
    });
    const internal = client as any;
    internal.verifiedGenesisHash = GENESIS;
    internal.ensureConnected = jest.fn(async () => undefined);
    internal.ensureMetadataLoaded = jest.fn(async () => ({ specVersion: 480 }));
    internal.getRuntimeVersion = jest.fn(async (at?: string) => ({
        specVersion: at === OLD_BLOCK ? 479 : 480,
        transactionVersion: 1,
        specName: 'node-subtensor',
    }));
    internal.call = jest.fn(async (method: string, params: unknown[]) => {
        if (method === 'state_getMetadata') return metadataHex;
        if (method === 'state_getStorage') return pureCreatedEventsHex(3);
        throw new Error(`unscripted ${method} ${JSON.stringify(params)}`);
    });
    return { client, internal };
}

const metadataReads = (internal: any) =>
    internal.call.mock.calls.filter(([method]: [string]) => method === 'state_getMetadata');

describe("a block's events, read with the block's own runtime", () => {
    it('reads a block from before an upgrade with the metadata of its runtime, at that block', async () => {
        const { client, internal } = scriptedClient();
        const events = await client.getBlockEvents(OLD_BLOCK);
        expect(metadataReads(internal)).toEqual([['state_getMetadata', [OLD_BLOCK], 120_000]]);
        expect(events).toEqual([
            {
                extrinsicIndex: 3,
                event: {
                    section: 'proxy',
                    method: 'PureCreated',
                    data: [PURE, SPAWNER, 'Any', '0'],
                },
            },
        ]);
    });

    it('reads that runtime once per network', async () => {
        const { client, internal } = scriptedClient();
        await client.getBlockEvents(OLD_BLOCK);
        await client.getBlockEvents(OLD_BLOCK);
        expect(metadataReads(internal)).toHaveLength(1);
        internal.verifiedGenesisHash = `0x${'3e'.repeat(32)}`;
        await client.getBlockEvents(OLD_BLOCK);
        expect(metadataReads(internal)).toHaveLength(2);
    });

    it('reads a block of the live runtime with the loaded types, asking for no metadata', async () => {
        const { client, internal } = scriptedClient();
        internal.ensureMetadataLoaded = jest.fn(async () => ({ specVersion: 479 }));
        internal.registry.setMetadata(
            internal.registry.createType('Metadata', metadataHex),
            undefined,
            SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS
        );
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 479,
            transactionVersion: 1,
            specName: 'node-subtensor',
        }));
        const events = await client.getBlockEvents(LIVE_BLOCK);
        expect(metadataReads(internal)).toHaveLength(0);
        expect(events[0].event.method).toBe('PureCreated');
    });

    it('forgets a metadata read that failed, so the next lookup asks again', async () => {
        const { client, internal } = scriptedClient();
        const answer = internal.call;
        internal.call = jest.fn(async (method: string, params: unknown[]) => {
            if (method === 'state_getMetadata' && metadataReads(internal).length === 1) {
                throw new Error('State already discarded');
            }
            return answer(method, params);
        });
        await expect(client.getBlockEvents(OLD_BLOCK)).rejects.toThrow('State already discarded');
        await expect(client.getBlockEvents(OLD_BLOCK)).resolves.toHaveLength(1);
    });
});
