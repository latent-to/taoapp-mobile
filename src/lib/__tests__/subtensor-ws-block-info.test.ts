/**
 * The best block in one read: the header, its hash computed here — checked against
 * the hash the node itself gives for real headers of Testnet and Finney.
 */
import { SubtensorWSClient } from '../subtensor-ws-client';
import headers from './fixtures/chain-headers.json';

describe('the best block, read once', () => {
    it.each(Object.entries(headers))(
        'hashes a real %s header as the node does',
        async (_network, { header, hash }) => {
            const client = new SubtensorWSClient();
            const internal = client as any;
            internal.call = jest.fn(async (method: string) => {
                if (method === 'chain_getHeader') return header;
                throw new Error(`Unexpected RPC: ${method}`);
            });
            await expect(client.getBlockInfo()).resolves.toEqual({
                blockHash: hash,
                blockNumber: parseInt(header.number, 16),
            });
            expect(internal.call).toHaveBeenCalledTimes(1);
            expect(internal.call).toHaveBeenCalledWith('chain_getHeader', []);
        }
    );

    it('refuses a header without a readable height', async () => {
        const client = new SubtensorWSClient();
        (client as any).call = jest.fn(async () => ({ number: 'nope' }));
        await expect(client.getBlockInfo()).rejects.toThrow('block height');
    });
});
