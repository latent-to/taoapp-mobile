let mockStorage: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        setItem: jest.fn(),
        getItem: jest.fn(),
    },
    __esModule: true,
}));

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
    decodeUsdMode,
    effectiveUsdMode,
    formatCompactTaoUsdPresentation,
    formatTaoUsdPresentation,
    USD_TOGGLE_STORAGE_KEY,
    usdModeStore,
} from '../currency-preference';
import { USD_META } from '../fiat-currencies';
import { toggleSubnetWatchlist } from '../watchlist';
import { calculateHistoricalPortfolioChange } from '../portfolio-change';

const mockSetItem = AsyncStorage.setItem as jest.MockedFunction<typeof AsyncStorage.setItem>;
const mockGetItem = AsyncStorage.getItem as jest.MockedFunction<typeof AsyncStorage.getItem>;

beforeEach(() => {
    mockStorage = {};
    mockSetItem.mockClear();
    mockSetItem.mockImplementation(async (key: string, value: string) => {
        mockStorage[key] = value;
    });
    mockGetItem.mockImplementation(async key => mockStorage[key] ?? null);
});

describe('Lite data foundations', () => {
    it('decodes and formats currency without false zero values', async () => {
        expect(decodeUsdMode('true')).toBe(true);
        expect(decodeUsdMode(false)).toBe(false);
        const savedUsdPreference = true;
        expect(effectiveUsdMode(savedUsdPreference, false)).toBe(false);
        expect(savedUsdPreference).toBe(true);
        expect(effectiveUsdMode(savedUsdPreference, true)).toBe(true);
        expect(
            formatTaoUsdPresentation({
                taoAmount: 2,
                taoUsdPrice: 10,
                isUsdMode: true,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('$20.00');
        expect(
            formatTaoUsdPresentation({
                taoAmount: 2,
                taoUsdPrice: 0,
                isUsdMode: true,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('—');
        expect(
            formatTaoUsdPresentation({
                taoAmount: Number.NaN,
                taoUsdPrice: 10,
                isUsdMode: false,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('—');
        expect(
            formatCompactTaoUsdPresentation({
                taoAmount: 236_384.26,
                taoUsdPrice: 10,
                isUsdMode: true,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('$2.36M');
        expect(
            formatCompactTaoUsdPresentation({
                taoAmount: 236_384.26,
                taoUsdPrice: 10,
                isUsdMode: false,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('236.38K τ');
        expect(
            formatCompactTaoUsdPresentation({
                taoAmount: 0,
                taoUsdPrice: 10,
                isUsdMode: true,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('$0');
        // A dead tao/usd feed shows the τ figure we do know, matching the price
        // header's fallback — one screen must not answer '—' and 'τ' at once.
        expect(
            formatCompactTaoUsdPresentation({
                taoAmount: 1,
                taoUsdPrice: 0,
                isUsdMode: true,
                fiat: USD_META,
                fxNumber: 1,
            })
        ).toBe('1.00 τ');

        // One value for the whole app: saved as the plain boolean every build has read.
        await expect(usdModeStore.set(false)).resolves.toBe(true);
        expect(mockStorage[USD_TOGGLE_STORAGE_KEY]).toBe('false');
        expect(usdModeStore.getCached()).toBe(false);

        // A write the disk refuses is not kept on screen.
        mockSetItem.mockRejectedValueOnce(new Error('disk unavailable'));
        await expect(usdModeStore.set(true)).resolves.toBe(false);
        expect(usdModeStore.getCached()).toBe(false);
    });

    it('reads the saved currency once, and keeps dollars when nothing or garbage is saved', async () => {
        const fresh = async (stored: string | null) => {
            mockStorage = stored === null ? {} : { [USD_TOGGLE_STORAGE_KEY]: stored };
            let store!: typeof usdModeStore;
            jest.isolateModules(() => {
                store = require('../currency-preference').usdModeStore;
            });
            expect(store.isLoaded()).toBe(false);
            const value = await store.load();
            expect(store.isLoaded()).toBe(true);
            return value;
        };
        await expect(fresh('false')).resolves.toBe(false);
        await expect(fresh('true')).resolves.toBe(true);
        await expect(fresh(null)).resolves.toBe(true);
        await expect(fresh('"yes"')).resolves.toBe(true);
    });

    it('keeps the historical TAO delta independent from the current TAO price', () => {
        const change = calculateHistoricalPortfolioChange([
            {
                timestamp: '2026-08-13T00:00:00.000Z',
                netuid: 0,
                stake: 10,
                value_tao: 10,
                value_usd: 100,
            },
            {
                timestamp: '2026-08-14T00:00:00.000Z',
                netuid: 0,
                stake: 12,
                value_tao: 12,
                value_usd: 150,
            },
        ]);
        expect(change).toEqual({
            deltaUsd: 50,
            deltaTao: 2,
            percentUsd: 50,
            percentTao: 20,
        });
    });

    it('reports no TAO change when only the historical TAO price rises', () => {
        const change = calculateHistoricalPortfolioChange([
            {
                timestamp: '2026-08-13T00:00:00.000Z',
                netuid: 0,
                stake: 10,
                value_tao: 10,
                value_usd: 100,
            },
            {
                timestamp: '2026-08-14T00:00:00.000Z',
                netuid: 0,
                stake: 10,
                value_tao: 10,
                value_usd: 150,
            },
        ]);
        expect(change).toMatchObject({
            deltaUsd: 50,
            percentUsd: 50,
            deltaTao: 0,
            percentTao: 0,
        });
    });

    it('serializes back-to-back watchlist toggles and returns write failures', async () => {
        const [first, second] = await Promise.all([
            toggleSubnetWatchlist(1),
            toggleSubnetWatchlist(2),
        ]);
        expect(first).toMatchObject({ ok: true, netuids: [1], isWatched: true });
        expect(second).toMatchObject({ ok: true, netuids: [1, 2], isWatched: true });

        mockSetItem.mockRejectedValueOnce(new Error('disk unavailable'));
        await expect(toggleSubnetWatchlist(3)).resolves.toMatchObject({
            ok: false,
            netuids: [1, 2],
            isWatched: false,
        });
    });

    it('does not write when strict watchlist storage read fails', async () => {
        mockGetItem.mockRejectedValueOnce(new Error('read unavailable'));
        await expect(toggleSubnetWatchlist(1)).resolves.toMatchObject({ ok: false });
        expect(mockSetItem).not.toHaveBeenCalled();
    });
});
