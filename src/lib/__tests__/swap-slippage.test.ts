import { buildSwapRoute } from '../swap/route';
import { FREE_TAO_SIDE, netuidSide } from '../swap/sides';
import {
    clampSlippagePercent,
    deviationPercentToRate,
    getLimitPriceDescriptor,
    MAX_SLIPPAGE_PERCENT,
    MIN_SLIPPAGE_PERCENT,
    SLIPPAGE_PRESETS,
} from '../swap/slippage';
import { ROOT_NETUID } from '../swap/types';

const PRICES = { '0': 1, '5': 0.5, '9': 0.25 };

const descriptorFor = (
    source: Parameters<typeof buildSwapRoute>[0]['source'],
    dest: Parameters<typeof buildSwapRoute>[0]['dest'],
    extra: Partial<Parameters<typeof buildSwapRoute>[0]> = {}
) => {
    const args = { source, dest, ...extra };
    const route = buildSwapRoute(args)!;
    const operation = route.operation;
    return getLimitPriceDescriptor({
        route,
        operation,
        selectedNetuid: route.selectedNetuid,
        destNetuid: route.destinationNetuid,
        alphaPrices: PRICES,
    });
};

describe('getLimitPriceDescriptor', () => {
    it('is unavailable on Root, which has no pool', () => {
        expect(descriptorFor(FREE_TAO_SIDE, netuidSide(ROOT_NETUID)).available).toBe(false);
    });

    it('guards upward when staking', () => {
        const descriptor = descriptorFor(FREE_TAO_SIDE, netuidSide(5));
        expect(descriptor.available).toBe(true);
        expect(descriptor.direction).toBe('ceiling');
        expect(descriptor.currentRate).toBe(0.5);
        // The currency's letter, each symbol bidi-fenced so an RTL glyph cannot
        // shuffle the fraction wherever the label is printed.
        expect(descriptor.unitLabel).toBe('\u2068τ\u2069/\u2068α\u2069');
    });

    it('guards downward when unstaking', () => {
        const descriptor = descriptorFor(netuidSide(5), FREE_TAO_SIDE);
        expect(descriptor.direction).toBe('floor');
        expect(descriptor.currentRate).toBe(0.5);
    });

    it('guards a swap out of Root as swap_stake_limit reads it: alpha per τ, a floor', () => {
        const descriptor = descriptorFor(netuidSide(ROOT_NETUID), netuidSide(9));
        expect(descriptor.direction).toBe('floor');
        // Root's own price is 1, so the ratio is 1/destPrice — never the τ/α ceiling,
        // whose raw value the chain's Root corner would read as its reciprocal.
        expect(descriptor.currentRate).toBe(4);
        expect(descriptor.unitLabel).toBe('\u2068α\u2069/\u2068τ\u2069');
    });

    it('treats a swap into Root as a one-sided sell', () => {
        const descriptor = descriptorFor(netuidSide(5), netuidSide(ROOT_NETUID));
        expect(descriptor.direction).toBe('floor');
        expect(descriptor.currentRate).toBe(0.5);
    });

    it('quotes a cross-subnet swap as destination per source', () => {
        const descriptor = descriptorFor(netuidSide(5), netuidSide(9));
        expect(descriptor.direction).toBe('floor');
        expect(descriptor.currentRate).toBe(2);
    });

    it('has no rate when the price is missing', () => {
        const route = buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(42) })!;
        const descriptor = getLimitPriceDescriptor({
            route,
            operation: 'stake',
            selectedNetuid: 42,
            destNetuid: null,
            alphaPrices: PRICES,
        });
        expect(descriptor.currentRate).toBeNull();
    });

    it('is unavailable for a validator move, which has no guard at all', () => {
        expect(
            descriptorFor(netuidSide(5), netuidSide(9), { hotkey: 'A', destHotkey: 'B' }).available
        ).toBe(false);
    });
});

describe('the guard price a percentage becomes', () => {
    it('sits above the price for a ceiling and below it for a floor', () => {
        expect(deviationPercentToRate(1, 0.5, 'ceiling')).toBeCloseTo(0.505);
        expect(deviationPercentToRate(1, 0.5, 'floor')).toBeCloseTo(0.495);
    });
});

describe('the band', () => {
    it('holds untrusted percentages to it, ends included', () => {
        expect(clampSlippagePercent(MIN_SLIPPAGE_PERCENT)).toBe(MIN_SLIPPAGE_PERCENT);
        expect(clampSlippagePercent(MAX_SLIPPAGE_PERCENT)).toBe(MAX_SLIPPAGE_PERCENT);
        expect(clampSlippagePercent(MIN_SLIPPAGE_PERCENT / 2)).toBeNull();
        expect(clampSlippagePercent(MAX_SLIPPAGE_PERCENT + 0.01)).toBeNull();
        expect(clampSlippagePercent(Number.NaN)).toBeNull();
    });

    it('keeps every detent inside itself, the default among them', () => {
        for (const preset of SLIPPAGE_PRESETS) {
            expect(clampSlippagePercent(preset)).toBe(preset);
        }
        expect(SLIPPAGE_PRESETS).toContain(0.3);
    });

    it('pins the detents to its own ends — the anchored track stands on this', () => {
        expect(SLIPPAGE_PRESETS[0]).toBe(MIN_SLIPPAGE_PERCENT);
        expect(SLIPPAGE_PRESETS[SLIPPAGE_PRESETS.length - 1]).toBe(MAX_SLIPPAGE_PERCENT);
    });
});
