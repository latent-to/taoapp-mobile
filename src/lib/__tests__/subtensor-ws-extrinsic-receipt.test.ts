/**
 * Where an extrinsic landed and what it did. A block that holds the extrinsic is the end of
 * looking for it — but its verdict is read from the events, and an events read that could
 * not be finished is not a verdict: it throws, so nothing downstream announces a failure
 * (and frees a nonce) for a transaction that may have gone through.
 */
import { blake2AsHex } from '@polkadot/util-crypto';
import { SubtensorWSClient } from '../subtensor-ws-client';

const EXTRINSICS = ['0x0a01', '0x0b02', '0x0c03'];
const TARGET = blake2AsHex(new Uint8Array([0x0c, 0x03]), 256);
const BLOCK_HASH = `0x${'22'.repeat(32)}`;

const event = (section: string, method: string, data: string[] = []) => ({
    phase: { isApplyExtrinsic: true, asApplyExtrinsic: { toNumber: () => 2 } },
    event: {
        section: { toString: () => section },
        method: { toString: () => method },
        data: data.map(value => ({ toString: () => value })),
    },
});

function instrument(records: () => Promise<unknown[]>) {
    const client = new SubtensorWSClient();
    const internal = client as any;
    internal.ensureConnected = jest.fn(async () => undefined);
    internal.getBlockInfo = jest.fn(async () => ({ blockNumber: 10 }));
    internal.getSubtensorPalletIndex = jest.fn(async () => 7);
    internal.readExtrinsicEventRecords = jest.fn(records);
    internal.call = jest.fn(async (method: string) => {
        if (method === 'chain_getBlockHash') return BLOCK_HASH;
        if (method === 'chain_getBlock') return { block: { extrinsics: EXTRINSICS } };
        throw new Error(`unexpected ${method}`);
    });
    return { client, internal };
}

describe('an included extrinsic', () => {
    it('says where it landed: the block and its place in it', async () => {
        const { client } = instrument(async () => [event('system', 'ExtrinsicSuccess')]);
        await expect(client.findExtrinsicInRange(TARGET, 10, 10)).resolves.toEqual({
            status: 'included',
            dispatchSuccess: true,
            blockNumber: 10,
            blockHash: BLOCK_HASH,
            extrinsicIndex: 2,
        });
    });

    it('is not called failed when its events could not be read', async () => {
        const { client } = instrument(async () => {
            throw new Error('state already discarded');
        });
        await expect(client.findExtrinsicInRange(TARGET, 10, 10)).rejects.toThrow(
            /state already discarded/
        );
    });

    it('is not called failed when its events carry no verdict', async () => {
        const { client } = instrument(async () => [event('subtensorModule', 'StakeAdded')]);
        await expect(client.findExtrinsicInRange(TARGET, 10, 10)).rejects.toThrow(/no verdict/);
    });

    it('hands back what it emitted, fields as the chain wrote them', async () => {
        const { client, internal } = instrument(async () => [
            event('subtensorModule', 'BasketStakedIn', ['5Hot', '5Cold', '18446744073709551615']),
            event('system', 'ExtrinsicSuccess'),
        ]);
        await expect(
            client.getExtrinsicEvents({ blockHash: BLOCK_HASH, extrinsicIndex: 2 })
        ).resolves.toEqual([
            {
                section: 'subtensorModule',
                method: 'BasketStakedIn',
                data: ['5Hot', '5Cold', '18446744073709551615'],
            },
            { section: 'system', method: 'ExtrinsicSuccess', data: [] },
        ]);
        expect(internal.readExtrinsicEventRecords).toHaveBeenCalledWith(BLOCK_HASH, 2);
    });
});
