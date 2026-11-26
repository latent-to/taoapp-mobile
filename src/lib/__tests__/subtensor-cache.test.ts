import { SubtensorWSClient } from '../subtensor-ws-client';

describe('Subtensor call indices', () => {
    it('fails closed when verified runtime metadata cannot be loaded', async () => {
        const client = new SubtensorWSClient();
        const internal = client as any;
        internal.getRuntimeVersion = jest.fn(async () => ({
            specVersion: 447,
            transactionVersion: 1,
        }));
        internal.ensureMetadataLoaded = jest.fn(async () => {
            throw new Error('metadata unavailable');
        });
        await expect(internal.getCallIndices()).rejects.toThrow('metadata unavailable');
        expect(internal.callIndicesCache).toBeNull();
    });

    it('fails closed when no Subtensor pallet index exists', async () => {
        const client = new SubtensorWSClient();
        const internal = client as any;
        internal.getCallIndices = jest.fn(async () => new Map());
        await expect(internal.getSubtensorPalletIndex()).rejects.toThrow(
            'pallet index is unavailable'
        );
    });
});
