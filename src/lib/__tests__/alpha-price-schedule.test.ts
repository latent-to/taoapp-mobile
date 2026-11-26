import {
    ALPHA_PRICE_FAST_POLL_MS,
    ALPHA_PRICE_SLOW_POLL_MS,
    CHAIN_PRICE_FRESH_MS,
    alphaPricePollMs,
    currentChainPrices,
    isChainPriceLive,
    shouldReadNow,
} from '../alpha-price-schedule';

describe('the chain price schedule', () => {
    it('reads fast on the swap form and slowly everywhere else', () => {
        expect(alphaPricePollMs(true)).toBe(ALPHA_PRICE_FAST_POLL_MS);
        expect(alphaPricePollMs(false)).toBe(ALPHA_PRICE_SLOW_POLL_MS);
    });

    it('calls a read live for one missed fast poll plus slack, never a slow period', () => {
        expect(CHAIN_PRICE_FRESH_MS).toBe(90_000);
        expect(isChainPriceLive(1_000, 1_000 + CHAIN_PRICE_FRESH_MS)).toBe(true);
        expect(isChainPriceLive(1_000, 1_001 + CHAIN_PRICE_FRESH_MS)).toBe(false);
        expect(isChainPriceLive(null, 0)).toBe(false);
        // A slow read is not kept live by its cadence: it outlasts the live window.
        expect(CHAIN_PRICE_FRESH_MS).toBeLessThan(ALPHA_PRICE_SLOW_POLL_MS);
    });

    it('hands out only the selected network’s prices', () => {
        const record = { generation: 3, prices: { '1': 5n }, observedAt: 10 };
        expect(currentChainPrices(record, 3)).toBe(record);
        expect(currentChainPrices(record, 4)).toBeNull();
        expect(currentChainPrices(null, 3)).toBeNull();
    });

    it('reads at once on the swap form, and elsewhere only when aged or owed', () => {
        const slow = { fast: false, owed: false };
        expect(shouldReadNow({ fast: true, owed: false, observedAt: 1_000, now: 1_001 })).toBe(
            true
        );
        expect(shouldReadNow({ ...slow, observedAt: null, now: 0 })).toBe(true);
        expect(
            shouldReadNow({ ...slow, observedAt: 1_000, now: 1_000 + ALPHA_PRICE_SLOW_POLL_MS })
        ).toBe(false);
        expect(
            shouldReadNow({ ...slow, observedAt: 1_000, now: 1_001 + ALPHA_PRICE_SLOW_POLL_MS })
        ).toBe(true);
        // A read the app was away for is owed, however fresh the last one is.
        expect(shouldReadNow({ fast: false, owed: true, observedAt: 1_000, now: 1_001 })).toBe(
            true
        );
    });
});
