/**
 * Fixtures mirror the browser extension's `limit-price.test.ts` so the two wallets are
 * demonstrably computing the same guard.
 */
import {
    LIMIT_PRICE_NONE,
    calcLimitPriceFallbackStake,
    hasPriceGuard,
    calcLimitPriceFallbackSwap,
    calcLimitPriceFallbackUnstake,
    calcLimitPriceStake,
    calcLimitPriceSwap,
    calcLimitPriceSwapFromRoot,
    calcLimitPriceUnstake,
    formatLimitPrice,
    limitPriceAt,
    protectionRows,
} from '../swap/limit-price';

const RAO_PER_TAO = 1_000_000_000;

describe('calcLimitPriceStake (TAO into alpha)', () => {
    it('applies the quadratic correction when the effective price matches spot', () => {
        const result = calcLimitPriceStake(100_000_000_000n, 200_000_000_000n, 500_000_000n, 1);
        const expected = Math.floor(0.5 * (0.5 / 0.5) * (1 + 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('raises the ceiling when price impact is high', () => {
        const result = calcLimitPriceStake(100_000_000_000n, 150_000_000_000n, 500_000_000n, 1);
        const effPrice = 100 / 150;
        const expected = Math.floor(effPrice * (effPrice / 0.5) * (1 + 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
        expect(Number(result)).toBeGreaterThan(
            Number(calcLimitPriceFallbackStake(500_000_000n, 1))
        );
    });

    it('falls back to spot when the simulation returned nothing', () => {
        const result = calcLimitPriceStake(100_000_000_000n, 0n, 500_000_000n, 1);
        const expected = Math.floor(0.5 * (0.5 / 0.5) * (1 + 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('has no guard to offer without a spot price', () => {
        expect(calcLimitPriceStake(100_000_000_000n, 200_000_000_000n, 0n, 1)).toBe(
            LIMIT_PRICE_NONE
        );
    });
});

describe('calcLimitPriceUnstake (alpha into TAO)', () => {
    it('applies the quadratic correction when the effective price matches spot', () => {
        const result = calcLimitPriceUnstake(200_000_000_000n, 100_000_000_000n, 500_000_000n, 1);
        const expected = Math.floor(0.5 * (0.5 / 0.5) * (1 - 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('lowers the floor when price impact is high', () => {
        const result = calcLimitPriceUnstake(200_000_000_000n, 80_000_000_000n, 500_000_000n, 1);
        const effPrice = 80 / 200;
        const expected = Math.floor(effPrice * (effPrice / 0.5) * (1 - 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
        expect(Number(result)).toBeLessThan(Number(calcLimitPriceFallbackUnstake(500_000_000n, 1)));
    });

    it('falls back to spot when the simulation returned nothing', () => {
        expect(calcLimitPriceUnstake(200_000_000_000n, 0n, 500_000_000n, 1)).toBe(
            Math.floor(0.5 * (1 - 1 / 100) * RAO_PER_TAO).toString()
        );
    });

    it('has no guard to offer without a spot price', () => {
        expect(calcLimitPriceUnstake(200_000_000_000n, 100_000_000_000n, 0n, 1)).toBe(
            LIMIT_PRICE_NONE
        );
    });
});

describe('calcLimitPriceSwapFromRoot (Root alpha into alpha)', () => {
    it('sends the inverse of the buy ceiling, as the Root corner of swap_stake_limit reads it', () => {
        const sent = calcLimitPriceSwapFromRoot(
            100_000_000_000n,
            200_000_000_000n,
            500_000_000n,
            1
        );
        const ceiling = 0.5 * (0.5 / 0.5) * (1 + 1 / 100);
        expect(sent).toBe(Math.floor((1 / ceiling) * RAO_PER_TAO).toString());
        // The runtime reconstructs the destination ceiling as 1e18 / limit_price;
        // round-tripped, that must land on the ceiling a plain stake would set.
        expect(1e18 / Number(sent) / RAO_PER_TAO).toBeCloseTo(ceiling, 6);
    });

    it('mirrors the chain fixture: at spot with no slippage the guard sits at the current price', () => {
        // Subtensor's test_max_amount_move_stable_dynamic: dest price 0.5 → a sent
        // limit of 2.0e9 leaves zero headroom, while the old τ/α value (0.5e9) was
        // read back as a ceiling of 2 τ/α — four times spot, a guard that never fires.
        expect(calcLimitPriceSwapFromRoot(1_000_000_000n, 2_000_000_000n, 500_000_000n, 0)).toBe(
            '2000000000'
        );
    });

    it('falls back to spot when the simulation returned nothing', () => {
        const sent = calcLimitPriceSwapFromRoot(100_000_000_000n, 0n, 500_000_000n, 1);
        expect(sent).toBe(Math.floor((1 / (0.5 * 1.01)) * RAO_PER_TAO).toString());
    });

    it('has no guard to offer without a spot price', () => {
        expect(calcLimitPriceSwapFromRoot(100_000_000_000n, 200_000_000_000n, 0n, 1)).toBe(
            LIMIT_PRICE_NONE
        );
    });
});

describe('calcLimitPriceSwap (alpha into alpha)', () => {
    it('guards the destination-per-source ratio without a spot correction', () => {
        const result = calcLimitPriceSwap(100_000_000_000n, 250_000_000_000n, 1);
        const expected = Math.floor((250 / 100) * (1 - 1 / 100) * RAO_PER_TAO);
        expect(result).toBe(expected.toString());
    });

    it('has no guard to offer without a source amount', () => {
        expect(calcLimitPriceSwap(0n, 250_000_000_000n, 1)).toBe(LIMIT_PRICE_NONE);
    });
});

describe('spot-only fallbacks', () => {
    it('puts the stake guard above spot and the unstake guard below it', () => {
        expect(calcLimitPriceFallbackStake(500_000_000n, 1)).toBe(
            Math.floor(0.5 * 1.01 * RAO_PER_TAO).toString()
        );
        expect(calcLimitPriceFallbackUnstake(500_000_000n, 1)).toBe(
            Math.floor(0.5 * 0.99 * RAO_PER_TAO).toString()
        );
    });

    it('uses the price ratio for a cross-subnet swap', () => {
        expect(calcLimitPriceFallbackSwap(500_000_000n, 250_000_000n, 1)).toBe(
            Math.floor((0.5 / 0.25) * 0.99 * RAO_PER_TAO).toString()
        );
    });

    it('refuses to invent a guard from a missing price', () => {
        expect(calcLimitPriceFallbackStake(0n, 1)).toBe(LIMIT_PRICE_NONE);
        expect(calcLimitPriceFallbackUnstake(0n, 1)).toBe(LIMIT_PRICE_NONE);
        expect(calcLimitPriceFallbackSwap(500_000_000n, 0n, 1)).toBe(LIMIT_PRICE_NONE);
        expect(calcLimitPriceFallbackSwap(0n, 250_000_000n, 1)).toBe(LIMIT_PRICE_NONE);
    });
});

describe('hasPriceGuard', () => {
    it('accepts a real limit price', () => {
        expect(hasPriceGuard('7796000')).toBe(true);
    });

    it('rejects the sentinel, which the chain reads as "any price"', () => {
        // '0' is a string, so a bare `!== null` check lets a sell with no spot price go to
        // the chain with no floor at all.
        expect(hasPriceGuard(LIMIT_PRICE_NONE)).toBe(false);
        expect(hasPriceGuard('0')).toBe(false);
    });

    it('rejects a missing price', () => {
        expect(hasPriceGuard(null)).toBe(false);
    });

    it('agrees with what the helpers return when spot is unknown', () => {
        expect(hasPriceGuard(calcLimitPriceUnstake(1_000_000_000n, 5_000_000_000n, 0n, 0.5))).toBe(
            false
        );
        expect(hasPriceGuard(calcLimitPriceStake(1_000_000_000n, 5_000_000_000n, 0n, 0.5))).toBe(
            false
        );
    });
});

describe('protectionRows', () => {
    const base = {
        priceProtection: 'required' as const,
        slippagePercent: 0.3,
        limitPriceRao: '6900000',
        unit: 'τ/α',
        settled: true,
    };

    it('states the limit with its unit first, then the slippage it was made from', () => {
        expect(protectionRows(base)).toEqual([
            { key: 'limit', label: 'Limit price', value: '0.0069 τ/α' },
            { key: 'slippage', label: 'Max slippage', value: '0.3%' },
        ]);
    });

    it('never shows the no-guard sentinel as a price', () => {
        const limit = (settled: boolean) =>
            protectionRows({ ...base, limitPriceRao: LIMIT_PRICE_NONE, settled })[0].value;
        expect(limit(true)).toBe('—');
        expect(limit(false)).toBe('…');
    });

    it('says once that a move has no guard, and has no card without a pool', () => {
        expect(protectionRows({ ...base, priceProtection: 'unavailable' })).toEqual([
            {
                key: 'slippage',
                label: 'Price protection',
                value: 'None on this route',
                warning: 'swap-move-stake-risk',
            },
        ]);
        expect(protectionRows({ ...base, priceProtection: 'not_applicable' })).toEqual([]);
    });
});

/**
 * The amount invariant for the signed guard: each formula against an independent BigInt
 * oracle — the same algebra solved for one numerator over one denominator, floored once.
 */
describe('limit prices are exact to the rao', () => {
    const decimal = (x: number): [bigint, bigint] => {
        const m = x.toString().match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i)!;
        const f = m[2] ?? '';
        const e = Number(m[3] ?? '0') - f.length;
        const d = BigInt(m[1] + f);
        return e >= 0 ? [d * 10n ** BigInt(e), 1n] : [d, 10n ** BigInt(-e)];
    };
    const floorDiv = (n: bigint, d: bigint) => (n % d !== 0n && n < 0n ? n / d - 1n : n / d);
    const R = 1_000_000_000n;
    let seed = 11n;
    const next = (bound: bigint) => {
        seed = (seed * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
        return seed % bound;
    };
    const sample = () => {
        const amount = next(10n ** 13n) + 1_000n;
        // The spot as the chain quotes it: TAO rao per whole alpha.
        const spot = next(10n ** 12n) + 1n;
        const [sn, sd] = [spot, R];
        const out = next(10n ** 14n) + 1n;
        const slip = [0.1, 0.3, 0.5, 1, 2][Number(next(5n))];
        const [pn, pd] = decimal(slip);
        return { amount, out, spot, sn, sd, slip, pn, pd };
    };

    it('pins the case float got wrong by a rao', () => {
        expect(calcLimitPriceStake(4_331_866_783_154n, 21_466_287_591_460n, 181_618_740n, 2)).toBe(
            '228705080'
        );
    });

    it('stakes: (amount/out)² / spot · (1 + s) — floored once', () => {
        for (let i = 0; i < 2000; i++) {
            const { amount, out, spot, sn, sd, slip, pn, pd } = sample();
            const n = amount * amount * sd * (100n * pd + pn) * R;
            const d = out * out * sn * 100n * pd;
            expect(calcLimitPriceStake(amount, out, spot, slip)).toBe(floorDiv(n, d).toString());
        }
    });

    it('unstakes: (out/amount)² / spot · (1 − s) — floored once', () => {
        for (let i = 0; i < 2000; i++) {
            const { amount, out, spot, sn, sd, slip, pn, pd } = sample();
            const n = out * out * sd * (100n * pd - pn) * R;
            const d = amount * amount * sn * 100n * pd;
            expect(calcLimitPriceUnstake(amount, out, spot, slip)).toBe(floorDiv(n, d).toString());
        }
    });

    it('swaps: out / amount · (1 − s), and from Root the inverse stake ceiling', () => {
        for (let i = 0; i < 2000; i++) {
            const { amount, out, spot, sn, sd, slip, pn, pd } = sample();
            expect(calcLimitPriceSwap(amount, out, slip)).toBe(
                floorDiv(out * (100n * pd - pn) * R, amount * 100n * pd).toString()
            );
            // 1 / ((amount/out)² / spot · (1 + s))
            const n = out * out * sn * 100n * pd * R;
            const d = amount * amount * sd * (100n * pd + pn);
            expect(calcLimitPriceSwapFromRoot(amount, out, spot, slip)).toBe(
                floorDiv(n, d).toString()
            );
        }
    });

    it('falls back on spot alone, exactly', () => {
        for (let i = 0; i < 2000; i++) {
            const { spot, sn, sd, slip, pn, pd } = sample();
            const other = sample();
            expect(calcLimitPriceFallbackStake(spot, slip)).toBe(
                floorDiv(sn * (100n * pd + pn) * R, sd * 100n * pd).toString()
            );
            expect(calcLimitPriceFallbackUnstake(spot, slip)).toBe(
                floorDiv(sn * (100n * pd - pn) * R, sd * 100n * pd).toString()
            );
            expect(calcLimitPriceFallbackSwap(spot, other.spot, slip)).toBe(
                floorDiv(sn * other.sd * (100n * pd - pn) * R, sd * other.sn * 100n * pd).toString()
            );
        }
    });
});

describe('limitPriceAt: the gear and the signed call read one limit', () => {
    const base = {
        inputRao: 1_000_000_000n,
        outputRao: 95_000_000_000n,
        sourcePriceRao: 20_000_000n,
        destPriceRao: 10_300_000n,
    };

    it.each([0.1, 0.5, 2, 5])('picks the route’s own formula at %s%%', slippage => {
        expect(
            limitPriceAt({ ...base, source: null, dest: 5, swapFromRoot: false }, slippage)
        ).toBe(calcLimitPriceStake(base.inputRao, base.outputRao, base.destPriceRao, slippage));
        expect(limitPriceAt({ ...base, source: null, dest: 5, swapFromRoot: true }, slippage)).toBe(
            calcLimitPriceSwapFromRoot(base.inputRao, base.outputRao, base.destPriceRao, slippage)
        );
        expect(
            limitPriceAt({ ...base, source: 5, dest: null, swapFromRoot: false }, slippage)
        ).toBe(calcLimitPriceUnstake(base.inputRao, base.outputRao, base.sourcePriceRao, slippage));
        expect(limitPriceAt({ ...base, source: 5, dest: 7, swapFromRoot: false }, slippage)).toBe(
            calcLimitPriceSwap(base.inputRao, base.outputRao, slippage)
        );
    });

    it('sits past spot by more than the percentage on a trade that moves the pool', () => {
        // 1 τ buys 95 α at a spot of 0.0103 τ/α: the fill moved the price ~2.2% already.
        const limit = BigInt(
            limitPriceAt({ ...base, source: null, dest: 5, swapFromRoot: false }, 0.5)
        );
        const spotMovedByPercentOnly = (base.destPriceRao * 1005n) / 1000n;
        expect(limit > spotMovedByPercentOnly).toBe(true);
    });

    it('writes the limit as the review does: six places, rounded down, grouped', () => {
        expect(formatLimitPrice('1234567891234')).toBe('1,234.567891');
        expect(formatLimitPrice('10642000')).toBe('0.010642');
    });
});
