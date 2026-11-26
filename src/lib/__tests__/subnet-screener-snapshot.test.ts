let mockGenesis = '0xfinney';
jest.mock('../network-cache-scope', () => ({
    ...jest.requireActual('../network-cache-scope'),
    captureNetworkCacheScope: () => ({
        generation: 1,
        genesisHash: mockGenesis,
        backendIdentity: 'api',
        customSessionId: null,
        persistence: 'persistent',
    }),
}));

import type { SubnetScreenerItem } from '@/src/types/api';
import {
    heldSubnetScreenerSnapshot,
    publishSubnetScreenerSnapshot,
} from '../subnet-screener-snapshot';

describe('the held screener', () => {
    it('is read back only on the network it was published on', () => {
        const items = [{ netuid: 1 }] as unknown as SubnetScreenerItem[];
        publishSubnetScreenerSnapshot(items);
        expect(heldSubnetScreenerSnapshot()).toBe(items);
        mockGenesis = '0xtestnet';
        expect(heldSubnetScreenerSnapshot()).toEqual([]);
    });
});
