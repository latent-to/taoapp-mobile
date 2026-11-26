/**
 * The fiat leg of the amount invariant, pinned against a BigInt oracle: the TAO/USD feed
 * times the USD→currency rate is one exact fraction, a shown figure is that fraction
 * rounded once in the currency's own minor unit — 0 (JPY), 2 (USD), 3 (KWD) — and a typed
 * fiat amount never buys more rao than it states.
 */
import { fiatMeta } from '../fiat-currencies';
import { publicWatchObservation } from '../watch-sync';
import { ONE, ratioOfNumber } from '../swap/rational';
import { RAO_PER_TAO, taoStringToRao } from '../swap/amount';
import { formatUsdAmount, usdPerTao, usdStringToTokenString } from '../swap/usd-mode';

/** The exact decimal a plain string spells, as numerator over a power of ten. */
function decimalRatio(value: string): { n: bigint; d: bigint } {
    const [whole, fraction = ''] = value.split('.');
    return { n: BigInt(`${whole}${fraction}`), d: 10n ** BigInt(fraction.length) };
}

/** The oracle: token string × price × fx in minor units, with one named rounding. */
function oracleMinorUnits(
    tokenValue: string,
    priceUsd: string,
    fx: string,
    minorUnits: number,
    rounding: 'down' | 'up' | 'nearest'
): bigint {
    const rao = taoStringToRao(tokenValue);
    const price = decimalRatio(priceUsd);
    const rate = decimalRatio(fx);
    const scale = 10n ** BigInt(minorUnits);
    const numerator = rao * price.n * rate.n * scale;
    const denominator = RAO_PER_TAO * price.d * rate.d;
    if (rounding === 'down') return numerator / denominator;
    if (rounding === 'up') return (numerator + denominator - 1n) / denominator;
    return (2n * numerator + denominator) / (2n * denominator);
}

function shownMinorUnits(figure: string, minorUnits: number): bigint {
    const plain = figure.replace('.', '');
    expect(figure.includes('.')).toBe(minorUnits > 0);
    if (minorUnits > 0) expect(figure.split('.')[1]).toHaveLength(minorUnits);
    return BigInt(plain);
}

const CASES: { tokenValue: string; priceUsd: string; fx: string }[] = [
    { tokenValue: '1', priceUsd: '432.55', fx: '1' },
    { tokenValue: '0.000000001', priceUsd: '432.55', fx: '0.9177' },
    { tokenValue: '123456.789123456', priceUsd: '432.55', fx: '151.3' },
    { tokenValue: '0.1', priceUsd: '0.07', fx: '0.30612' },
    { tokenValue: '999999999.999999999', priceUsd: '1234.5678', fx: '97.4321' },
    { tokenValue: '2.5', priceUsd: '432.55', fx: '0.000123' },
];

describe('formatUsdAmount in minor units against the oracle', () => {
    it.each(['down', 'up', 'nearest'] as const)('rounds %s exactly', rounding => {
        for (const { tokenValue, priceUsd, fx } of CASES) {
            for (const code of ['jpy', 'usd', 'kwd'] as const) {
                const { minorUnits } = fiatMeta(code);
                const rate = usdPerTao(Number(priceUsd), ratioOfNumber(Number(fx)));
                expect(rate).not.toBeNull();
                const figure = formatUsdAmount(tokenValue, rate!, rounding, minorUnits);
                expect(figure).not.toBeNull();
                expect(shownMinorUnits(figure!, minorUnits)).toBe(
                    oracleMinorUnits(tokenValue, priceUsd, fx, minorUnits, rounding)
                );
            }
        }
    });

    it('a yen figure carries no decimal point at all', () => {
        const rate = usdPerTao(432.55, ratioOfNumber(151.3));
        expect(formatUsdAmount('1', rate!, 'down', 0)).toMatch(/^\d+$/);
    });
});

describe('usdPerTao folds fx exactly once', () => {
    it('is the feed unchanged for USD (fx = 1/1)', () => {
        const bare = usdPerTao(432.55, ONE);
        expect(bare).toEqual(ratioOfNumber(432.55));
    });

    it('refuses a missing or non-positive fx', () => {
        expect(usdPerTao(432.55, null)).toBeNull();
        expect(usdPerTao(432.55, { n: 0n, d: 1n })).toBeNull();
    });
});

describe('typed fiat never buys more rao than it states', () => {
    it.each(CASES)('truncates toward the payer: $priceUsd × $fx', ({ priceUsd, fx }) => {
        const rate = usdPerTao(Number(priceUsd), ratioOfNumber(Number(fx)))!;
        for (const typed of ['1', '0.01', '12.34', '0.001', '7']) {
            const tokenValue = usdStringToTokenString(typed, rate);
            expect(tokenValue).not.toBeNull();
            const rao = taoStringToRao(tokenValue!);
            // rao's worth at the exact rate must not exceed the typed fiat amount.
            const price = decimalRatio(priceUsd);
            const fxr = decimalRatio(fx);
            const typedDecimal = decimalRatio(typed);
            const worthNumerator = rao * price.n * fxr.n * typedDecimal.d;
            const typedNumerator = typedDecimal.n * RAO_PER_TAO * price.d * fxr.d;
            expect(worthNumerator <= typedNumerator).toBe(true);
            // And one more rao would overshoot it (exactness, not just a bound) —
            // unless the division was exact.
            const oneMore = (rao + 1n) * price.n * fxr.n * typedDecimal.d;
            expect(oneMore > typedNumerator || worthNumerator === typedNumerator).toBe(true);
        }
    });
});

describe('the watch price in the chosen currency', () => {
    it('is the feed times the rate, and absent without a rate — never dollars', () => {
        const observation = { priceUsd: 400, change24hPercent: 1, observedAt: 1 };
        const fx = ratioOfNumber(0.9177)!;
        expect(publicWatchObservation(observation, { code: 'eur', fx }).values.taoPriceUsd).toBe(
            400 * 0.9177
        );
        expect(
            publicWatchObservation(observation, { code: 'usd', fx: ONE }).values.taoPriceUsd
        ).toBe(400);
        expect(
            publicWatchObservation(observation, { code: 'eur', fx: null }).values.taoPriceUsd
        ).toBeUndefined();
    });
});
