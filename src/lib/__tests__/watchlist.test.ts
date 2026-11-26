let mockAsyncStorageData: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockAsyncStorageData[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockAsyncStorageData[key] ?? null),
    },
    __esModule: true,
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { loadSubnetWatchlist, sameWatchlist, toggleSubnetWatchlist } from '../watchlist';

beforeEach(() => {
    mockAsyncStorageData = {};
    (AsyncStorage.getItem as jest.Mock).mockImplementation(
        async (key: string) => mockAsyncStorageData[key] ?? null
    );
});

describe('subnet watchlist repository', () => {
    it('returns an empty watchlist when nothing is stored', async () => {
        await expect(loadSubnetWatchlist()).resolves.toEqual([]);
    });

    it('round-trips the shared subnet watchlist key', async () => {
        await toggleSubnetWatchlist(1);
        await toggleSubnetWatchlist(7);
        await toggleSubnetWatchlist(42);

        await expect(loadSubnetWatchlist()).resolves.toEqual([1, 7, 42]);
    });

    it('reads after a star tap still on its way, and sees what it wrote', async () => {
        const tap = toggleSubnetWatchlist(9);
        const read = loadSubnetWatchlist();
        await expect(read).resolves.toEqual([9]);
        await tap;
    });

    it('rejects reads when storage fails', async () => {
        (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('read failed'));

        await expect(loadSubnetWatchlist()).rejects.toThrow('read failed');
    });

    it('rejects malformed watchlists', async () => {
        mockAsyncStorageData.subnet_watchlist = '{not-json';

        await expect(loadSubnetWatchlist()).rejects.toBeInstanceOf(SyntaxError);
    });
});

describe('sameWatchlist', () => {
    it('is true only for the same netuids in the same order', () => {
        expect(sameWatchlist([], [])).toBe(true);
        expect(sameWatchlist([64, 4], [64, 4])).toBe(true);
        // Order is the user's pinning order; a reorder is a real change.
        expect(sameWatchlist([64, 4], [4, 64])).toBe(false);
        expect(sameWatchlist([64], [64, 4])).toBe(false);
    });
});
