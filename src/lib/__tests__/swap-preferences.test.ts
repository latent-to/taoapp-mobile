import {
    DEFAULT_SWAP_MEV_PREFERENCE,
    resolveStoredMevPreference,
    resolveStoredSlippage,
} from '../swap/preferences';
import {
    DEFAULT_SLIPPAGE_PERCENT,
    MAX_SLIPPAGE_PERCENT,
    MIN_SLIPPAGE_PERCENT,
} from '../swap/slippage';

describe('resolveStoredSlippage', () => {
    it('reads the stored number', () => {
        expect(resolveStoredSlippage(0.5)).toBe(0.5);
    });

    it('falls back to the default for anything else, band breaches included', () => {
        expect(resolveStoredSlippage(null)).toBe(DEFAULT_SLIPPAGE_PERCENT);
        expect(resolveStoredSlippage('0.3')).toBe(DEFAULT_SLIPPAGE_PERCENT);
        expect(resolveStoredSlippage({ mode: 'percent', percent: 1 })).toBe(
            DEFAULT_SLIPPAGE_PERCENT
        );
        expect(resolveStoredSlippage(MIN_SLIPPAGE_PERCENT / 2)).toBe(DEFAULT_SLIPPAGE_PERCENT);
        expect(resolveStoredSlippage(MAX_SLIPPAGE_PERCENT + 1)).toBe(DEFAULT_SLIPPAGE_PERCENT);
        expect(resolveStoredSlippage(Number.NaN)).toBe(DEFAULT_SLIPPAGE_PERCENT);
    });
});

describe('one set of preferences for both levels', () => {
    it('reads the stored MEV preference as stored', () => {
        expect(
            resolveStoredMevPreference({
                enabled: false,
                mode: 'direct',
                personalRelayWalletId: 'w1',
            })
        ).toEqual({ enabled: false, mode: 'direct', personalRelayWalletId: 'w1' });
        expect(resolveStoredMevPreference(null)).toEqual(DEFAULT_SWAP_MEV_PREFERENCE);
    });
    // A hand-picked validator is not a preference: the controller keeps it for one trade and
    // stores nothing (swap-controller.test.ts, "a hand-picked validator").
});
