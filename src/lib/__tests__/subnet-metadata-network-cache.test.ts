jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: { getItem: jest.fn(), setItem: jest.fn() },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    createSubnetMetadataPersistence,
    SubnetMetadataLaunchClient,
    type SubnetMetadataSnapshot,
} from '../subnet-metadata';

const genesisA = `0x${'11'.repeat(32)}`;
const genesisB = `0x${'22'.repeat(32)}`;
const snapshot: SubnetMetadataSnapshot = new Map([[1, { netuid: 1, logoUrl: null }]]);

describe('genesis-scoped subnet metadata persistence', () => {
    const getItem = AsyncStorage.getItem as jest.Mock;
    const setItem = AsyncStorage.setItem as jest.Mock;

    beforeEach(() => {
        getItem.mockReset();
        setItem.mockReset();
    });

    it('writes a timestamped envelope under the selected genesis only', async () => {
        const client = new SubnetMetadataLaunchClient(
            jest.fn(async () => snapshot),
            createSubnetMetadataPersistence(genesisA)
        );
        await client.refreshForLaunch(new Map());

        expect(setItem).toHaveBeenCalledTimes(1);
        expect(setItem.mock.calls[0][0]).toContain(genesisA);
        expect(JSON.parse(setItem.mock.calls[0][1])).toMatchObject({
            genesisHash: genesisA,
            updatedAt: expect.any(Number),
        });
    });

    it('never reads the legacy Finney key for another genesis and hides a mismatch', async () => {
        getItem.mockResolvedValueOnce(
            JSON.stringify({
                version: 1,
                genesisHash: genesisA,
                updatedAt: 123,
                entries: [{ netuid: 1, logoUrl: null }],
            })
        );
        const result = await new SubnetMetadataLaunchClient(
            jest.fn(),
            createSubnetMetadataPersistence(genesisB)
        ).loadLastGood();

        expect(getItem).toHaveBeenCalledTimes(1);
        expect(result.snapshot.size).toBe(0);
        expect(result.updatedAt).toBeNull();
        expect(result.error?.message).toContain('genesis mismatch');
    });
});
