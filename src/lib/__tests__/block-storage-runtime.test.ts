/**
 * A block's state and extrinsics, read with the block's own runtime: a creation is followed
 * through blocks of past runtimes, so their storage and calls are decoded by the metadata each
 * ran — read once per runtime, and shared with its events.
 */
import { Binary } from '@polkadot-api/substrate-bindings';
import { TypeRegistry } from '@polkadot/types';
import { u8aToHex } from '@polkadot/util';
import { SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS } from '../subtensor-signed-extensions';
import { SubtensorWSClient } from '../subtensor-ws-client';
import { encode, key, ss58 } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const GENESIS = `0x${'2f'.repeat(32)}`;
const OLD_BLOCK = `0x${'a1'.repeat(32)}`;
const HASH = `0x${'c3'.repeat(32)}`;
const MULTISIG = ss58(key('block storage multisig'));
const DEPOSITOR = ss58(key('block storage depositor'));
const metadataHex = u8aToHex(subtensorMetadata479());

const registry = new TypeRegistry();
registry.setMetadata(
    registry.createType('Metadata', metadataHex),
    undefined,
    SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS
);

/** A `Multisig.Multisigs` value as the 479 runtime stores it. */
function operationHex(): string {
    const pallet = registry.metadata.pallets.find(entry => entry.name.eq('Multisig'))!;
    const item = pallet.storage.unwrap().items.find(entry => entry.name.eq('Multisigs'))!;
    const type = registry.lookup.getTypeDef(item.type.asMap.value).type;
    return registry
        .createType(type, {
            when: { height: 4_242, index: 7 },
            deposit: 1_000,
            depositor: DEPOSITOR,
            approvals: [DEPOSITOR],
        })
        .toHex();
}

const create = {
    moduleName: 'Proxy',
    callName: 'create_pure',
    args: { proxy_type: 'Any', delay: 0, index: 0 },
};

/** A client whose live runtime is 480 and whose `OLD_BLOCK` ran 479: nothing over a socket. */
function scriptedClient(stored: string | null = operationHex()) {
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
    internal.call = jest.fn(async (method: string) => {
        if (method === 'state_getMetadata') return metadataHex;
        if (method === 'state_getStorage') return stored;
        if (method === 'chain_getBlock') {
            const extrinsic = registry.createType('Extrinsic', { method: encode(create) }).toHex();
            return { block: { extrinsics: ['0x00', extrinsic] } };
        }
        throw new Error(`unscripted ${method}`);
    });
    return { client, internal };
}

const metadataReads = (internal: any) =>
    internal.call.mock.calls.filter(([method]: [string]) => method === 'state_getMetadata');

describe("a block's state, read with the block's own runtime", () => {
    it('decodes an operation of a past runtime by that runtime, at that block', async () => {
        const { client, internal } = scriptedClient();
        const value = (await client.readStorageAtBlock(
            OLD_BLOCK,
            'Multisig',
            'Multisigs',
            MULTISIG,
            Binary.fromHex(HASH)
        )) as { when: { height: number; index: number } };
        expect(value.when).toEqual({ height: 4_242, index: 7 });
        const read = internal.call.mock.calls.find(
            ([method]: [string]) => method === 'state_getStorage'
        );
        expect(read[1][1]).toBe(OLD_BLOCK);
        expect(metadataReads(internal)).toEqual([['state_getMetadata', [OLD_BLOCK], 120_000]]);
    });

    it('says an operation is not there when the block holds none', async () => {
        const { client } = scriptedClient(null);
        await expect(
            client.readStorageAtBlock(
                OLD_BLOCK,
                'Multisig',
                'Multisigs',
                MULTISIG,
                Binary.fromHex(HASH)
            )
        ).resolves.toBeUndefined();
    });

    it('reads that runtime once, for its state and its extrinsics alike', async () => {
        const { client, internal } = scriptedClient();
        await client.readStorageAtBlock(
            OLD_BLOCK,
            'Multisig',
            'Multisigs',
            MULTISIG,
            Binary.fromHex(HASH)
        );
        const call = await client.extrinsicCallTreeAt(OLD_BLOCK, 1);
        expect(call).toMatchObject({ pallet: 'Proxy', call: 'create_pure', hex: encode(create) });
        await expect(client.extrinsicCallTreeAt(OLD_BLOCK, 5)).resolves.toBeNull();
        expect(metadataReads(internal)).toHaveLength(1);
    });
});
