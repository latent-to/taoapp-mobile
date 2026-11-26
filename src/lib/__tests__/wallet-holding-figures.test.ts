import { balancePartsFromRao, formatBalanceParts, splitBalanceAmount } from '../format-utils';
import { valueHoldings, type HoldingsValuation } from '../holdings-valuation';
import {
    RAO_PER_TAO,
    formatRaoDown,
    formatRaoFixedDown,
    raoToExactTaoString,
} from '../swap/amount';
import { resolveSpotPrices } from '../swap/spot-prices';
import { USD_META, fiatMeta } from '../fiat-currencies';
import { ONE, ratioOfNumber } from '../swap/rational';
import { holdingWorthText } from '../swap/usd-mode';
import { netuidSide } from '../swap/sides';
import {
    alphaHoldingFigures,
    taoHoldingFigures,
    accountMetricFigures,
    walletBalanceReadings,
    walletHoldingFigures,
} from '../wallet/holding-figures';

const ungroup = (text: string) => text.replace(/,/g, '');

/** Exactly `decimals` places of rao, cut — the oracle, digit by digit. */
function floorOracle(rao: bigint, decimals: number): string {
    const whole = rao / RAO_PER_TAO;
    const fraction = (rao % RAO_PER_TAO).toString().padStart(9, '0').slice(0, decimals);
    return decimals === 0 ? `${whole}` : `${whole}.${fraction}`;
}

function lcg(seed: bigint): () => bigint {
    let state = seed;
    return () => {
        state = (state * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
        return state;
    };
}

describe('the wallet’s figures from rao', () => {
    it('cuts a held amount to a fixed precision, zeros kept, thousands grouped', () => {
        expect(formatRaoFixedDown(0n, 4)).toBe('0.0000');
        // A rao is a holding, but it is below the last place shown: cut, never rounded up.
        expect(formatRaoFixedDown(1n, 4)).toBe('0.0000');
        expect(formatRaoFixedDown(99_999n, 4)).toBe('0.0000');
        expect(formatRaoFixedDown(1_999_999_999n, 4)).toBe('1.9999');
        expect(formatRaoFixedDown(1_234_567_890_123n, 4)).toBe('1,234.5678');
        expect(formatRaoFixedDown(1_234_567_890_123n, 2)).toBe('1,234.56');
        expect(formatRaoFixedDown(1_234_567_890_123n, 0)).toBe('1,234');
        const next = lcg(7n);
        for (let i = 0; i < 500; i += 1) {
            const rao = next() % 10n ** 16n;
            for (const decimals of [0, 2, 4, 9]) {
                expect(ungroup(formatRaoFixedDown(rao, decimals))).toBe(floorOracle(rao, decimals));
            }
        }
        expect(formatRaoFixedDown(123n, 9)).toBe(raoToExactTaoString(123n));
    });

    it('states a balance in τ or in cents, rounded down, and nothing without a rate', () => {
        expect(balancePartsFromRao(1_999_999_999n, null, false, USD_META)).toEqual({
            digits: '1.9999',
            symbol: 'τ',
            symbolFirst: false,
        });
        // 1.999999999 τ at $1 is $1.999999999: cents cut, not $2.00.
        expect(balancePartsFromRao(1_999_999_999n, ratioOfNumber(1)!, true, USD_META)).toEqual({
            digits: '1.99',
            symbol: '$',
            symbolFirst: true,
        });
        expect(
            formatBalanceParts(
                balancePartsFromRao(4_000n * RAO_PER_TAO, ratioOfNumber(312.5)!, true, USD_META)
            )
        ).toBe('$1,250,000.00');
        expect(balancePartsFromRao(RAO_PER_TAO, null, true, USD_META)).toBeNull();
        expect(formatBalanceParts(null)).toBe('—');
        const next = lcg(11n);
        for (let i = 0; i < 300; i += 1) {
            const rao = next() % 10n ** 15n;
            const cents = (next() % 100_000n) + 1n; // a TAO/USD rate with cents
            const rate = { n: cents, d: 100n };
            const oracle = (rao * cents) / RAO_PER_TAO; // whole cents, cut
            const parts = balancePartsFromRao(rao, rate, true, USD_META);
            expect(ungroup(parts!.digits)).toBe(
                `${oracle / 100n}.${(oracle % 100n).toString().padStart(2, '0')}`
            );
        }
    });

    it('states a held balance to the minor unit of whichever fiat it is read in, cut', () => {
        const rate = ratioOfNumber(1)!;
        // 1.999999999 τ at 1 per τ: no minor unit for the yen, three places for the dinar.
        expect(balancePartsFromRao(1_999_999_999n, rate, true, fiatMeta('jpy'))!.digits).toBe('1');
        expect(balancePartsFromRao(1_999_999_999n, rate, true, fiatMeta('kwd'))!.digits).toBe(
            '1.999'
        );
        expect(balancePartsFromRao(0n, rate, true, USD_META)!.digits).toBe('0.00');
        expect(balancePartsFromRao(0n, null, false, USD_META)!.digits).toBe('0.0000');
    });

    it('swaps the two readings of a TAO holding, and dashes the dollar one without a rate', () => {
        expect(taoHoldingFigures(1_500_000_000n, ratioOfNumber(2)!, false, USD_META)).toEqual({
            value: '1.5000 τ',
            secondary: '$3.00',
        });
        expect(taoHoldingFigures(1_500_000_000n, ratioOfNumber(2)!, true, USD_META)).toEqual({
            value: '$3.00',
            secondary: '1.5000 τ',
        });
        expect(taoHoldingFigures(1_500_000_000n, null, true, USD_META)).toEqual({
            value: '—',
            secondary: '1.5000 τ',
        });
    });

    it('values alpha at its spot, with the alpha itself under it', () => {
        const pricesRao = { '0': RAO_PER_TAO, '7': 250_000_000n };
        const base = {
            netuid: 7,
            alphaRao: 10_999_999_999n,
            pricesRao,
            taoUsdPrice: 400,
            fx: ONE,
            fiat: USD_META,
            tokenSymbol: 'ζ',
        };
        // 10.999999999 α × 0.25 = 2.74999999975 τ, cut to four places.
        expect(alphaHoldingFigures({ ...base, isUsd: false })).toEqual({
            value: '2.7499 τ',
            secondary: '10.99 ζ',
        });
        // × $400 = $1,099.9999999: cents cut.
        expect(alphaHoldingFigures({ ...base, isUsd: true }).value).toBe('$1,099.99');
        // No price: no worth in either money — never a τ figure under a $ page.
        const unpriced = { ...base, pricesRao: { '0': RAO_PER_TAO } };
        expect(alphaHoldingFigures({ ...unpriced, isUsd: false }).value).toBe('—');
        expect(alphaHoldingFigures({ ...unpriced, isUsd: true }).value).toBe('—');
        // A price but no TAO/USD: the dollar reading is a dash too.
        expect(alphaHoldingFigures({ ...base, taoUsdPrice: 0, isUsd: true }).value).toBe('—');
    });

    it('reads a subnet row as the swap picker does, to the places the row shows', () => {
        const next = lcg(23n);
        for (let i = 0; i < 300; i += 1) {
            const priceRao = (next() % 10n ** 10n) + 1n;
            const stakes = [
                { netuid: 9, hotkey: 'a', stakeRao: next() % 10n ** 14n },
                { netuid: 9, hotkey: 'b', stakeRao: next() % 10n ** 14n },
            ];
            const spot = resolveSpotPrices({}, { '9': priceRao }, true);
            const [subnet] = valueHoldings({
                basketRao: 0n,
                minStakeRao: 1n,
                unstakedRao: 0n,
                stakes,
                spot,
                chainPricesObservedAt: 1,
                screenerObservedAt: 1,
                walletObservedAt: 1,
            }).subnets;
            const row = alphaHoldingFigures({
                netuid: 9,
                alphaRao: subnet.alphaRao,
                pricesRao: spot.rao,
                taoUsdPrice: 0,
                fx: ONE,
                fiat: USD_META,
                isUsd: false,
                tokenSymbol: 'α',
            });
            const picker = holdingWorthText({
                side: netuidSide(9),
                rao: subnet.alphaRao,
                usdRate: null,
                fiat: USD_META,
                priceRao,
            });
            // One worth in rao behind both: the row cuts it to four places, the picker
            // shows it as it shows every held amount.
            expect(ungroup(row.value)).toBe(`${floorOracle(subnet.taoValueRao!, 4)} τ`);
            expect(picker).toBe(`${formatRaoDown(subnet.taoValueRao!)} τ`);
        }
    });

    it('reads Root as the TAO it is, and every other subnet in its alpha', () => {
        const base = {
            alphaRao: 2_500_000_000n,
            pricesRao: { '0': RAO_PER_TAO, '3': 100_000_000n },
            taoUsdRate: ratioOfNumber(2)!,
            taoUsdPrice: 2,
            fx: ONE,
            fiat: USD_META,
            isUsd: false,
            tokenSymbol: 'γ',
        };
        expect(walletHoldingFigures({ ...base, netuid: 0 })).toEqual(
            taoHoldingFigures(2_500_000_000n, ratioOfNumber(2)!, false, USD_META)
        );
        expect(walletHoldingFigures({ ...base, netuid: 3 })).toEqual({
            value: '0.2500 τ',
            secondary: '2.50 γ',
        });
    });
});

describe('the wallet’s balance card', () => {
    const base = {
        totalRao: 12_345_678_901n as bigint | null,
        knownRao: 12_345_678_901n,
        snapshotCurrent: true,
        moment: null,
        taoUsdRate: ratioOfNumber(2)!,
        isUsd: false,
        fiat: USD_META,
    };

    it('states the total from rao, the other unit under it', () => {
        expect(walletBalanceReadings(base)).toEqual({
            headline: { digits: '12.3456', symbol: 'τ', symbolFirst: false },
            second: '$24.69',
            unpriced: false,
        });
        expect(walletBalanceReadings({ ...base, isUsd: true })).toEqual({
            headline: { digits: '24.69', symbol: '$', symbolFirst: true },
            second: '12.3456 τ',
            unpriced: false,
        });
        // No TAO/USD: no dollar figure, never "$0".
        expect(
            walletBalanceReadings({ ...base, isUsd: true, taoUsdRate: null }).headline
        ).toBeNull();
        expect(walletBalanceReadings({ ...base, taoUsdRate: null }).second).toBe('—');
    });

    it('says what is known, in τ, when a holding has no price', () => {
        const unpriced = { ...base, totalRao: null, knownRao: 1_500_000_000n };
        for (const isUsd of [false, true]) {
            expect(walletBalanceReadings({ ...unpriced, isUsd })).toEqual({
                headline: null,
                second: 'Known: 1.5000 τ',
                unpriced: true,
            });
        }
    });

    it('states nothing for figures that belong to another account', () => {
        expect(walletBalanceReadings({ ...base, snapshotCurrent: false })).toEqual({
            headline: null,
            second: '—',
            unpriced: false,
        });
        expect(
            walletBalanceReadings({ ...base, totalRao: null, snapshotCurrent: false }).unpriced
        ).toBe(false);
    });

    it('states a moment on the line exactly as before, both units from the history', () => {
        const moment = { price: 1234.56789, tao: 1234.56789, usd: 98765.4321 };
        expect(walletBalanceReadings({ ...base, moment })).toEqual({
            headline: splitBalanceAmount(1234.56789, false, USD_META),
            second: formatBalanceParts(splitBalanceAmount(98765.4321, true, USD_META)),
            unpriced: false,
        });
        const inUsd = walletBalanceReadings({
            ...base,
            moment: { ...moment, price: 98765.4321 },
            isUsd: true,
        });
        expect(inUsd.headline).toEqual(splitBalanceAmount(98765.4321, true, USD_META));
        expect(inUsd.second).toBe(
            formatBalanceParts(splitBalanceAmount(1234.56789, false, USD_META))
        );
        // The history's fixed precision: four places of τ, cents of $, grouped.
        expect(splitBalanceAmount(1234.56789, false, USD_META)).toEqual({
            digits: '1,234.5678',
            symbol: 'τ',
            symbolFirst: false,
        });
        expect(splitBalanceAmount(98765.4321, true, USD_META)).toEqual({
            digits: '98,765.43',
            symbol: '$',
            symbolFirst: true,
        });
        expect(splitBalanceAmount(0, true, USD_META).digits).toBe('0.00');
    });
});

describe('the precision of a wallet balance', () => {
    it('gives both wallet balances the same fixed precision, whatever the figure', () => {
        // Four places of τ and the fiat's minor unit, at every magnitude: a precision picked
        // by size would print an empty account as "$0" beside "$13,433.00".
        const digits = (value: number, isUsd: boolean, fiat = USD_META) =>
            splitBalanceAmount(value, isUsd, fiat).digits;
        expect([0, 0.5, 13_433, 250_000].map(value => digits(value, false))).toEqual([
            '0.0000',
            '0.5000',
            '13,433.0000',
            '250,000.0000',
        ]);
        expect([0, 0.5, 13_433, 250_000].map(value => digits(value, true))).toEqual([
            '0.00',
            '0.50',
            '13,433.00',
            '250,000.00',
        ]);
        expect(digits(0, true, fiatMeta('jpy'))).toBe('0');
        // Cut down, never rounded up: a past balance reads no more than was held.
        expect(digits(13_433.6, true, fiatMeta('jpy'))).toBe('13,433');
        expect(digits(13_433.6, true, fiatMeta('kwd'))).toBe('13,433.600');
        expect(splitBalanceAmount(13_433, false, fiatMeta('jpy')).symbol).toBe('τ');
    });

    it('cuts a moment on the line down to its places, never up, whatever floating point says', () => {
        const digits = (value: number, isUsd: boolean, fiat = USD_META) =>
            splitBalanceAmount(value, isUsd, fiat).digits;
        expect(digits(98765.4399, true)).toBe('98,765.43');
        expect(digits(1.99999, false)).toBe('1.9999');
        // 0.29 × 100 is 28.999… in floating point: the cut reads the spelling, not the product.
        expect(digits(0.29, true)).toBe('0.29');
        expect(digits(1.005, true)).toBe('1.00');
        expect(digits(4.35, false)).toBe('4.3500');
        expect(digits(1e-7, false)).toBe('0.0000');
        expect(digits(9.9999999e-7, true)).toBe('0.00');
        expect(digits(1e21, true, fiatMeta('jpy'))).toBe('1,000,000,000,000,000,000,000');
        expect(digits(0.999, true, fiatMeta('jpy'))).toBe('0');
        expect(digits(1234567.8912, true, fiatMeta('kwd'))).toBe('1,234,567.891');
    });

    it('states a moment on the line at the same precision in either unit', () => {
        const readings = (isUsd: boolean) =>
            walletBalanceReadings({
                totalRao: 0n,
                knownRao: 0n,
                snapshotCurrent: true,
                moment: { price: isUsd ? 0 : 13_433, tao: 13_433, usd: 0 },
                taoUsdRate: ratioOfNumber(1)!,
                isUsd,
                fiat: USD_META,
            });
        expect(readings(false)).toMatchObject({
            headline: { digits: '13,433.0000', symbol: 'τ' },
            second: '$0.00',
        });
        expect(readings(true)).toMatchObject({
            headline: { digits: '0.00', symbol: '$' },
            second: '13,433.0000 τ',
        });
    });
});

describe('an account’s balance and stake, in the portfolio and on its page', () => {
    // Only what is read: the free balance, the positions' τ worth and the Root claim.
    const row = (unstakedRao: bigint, positions: (bigint | null)[], basketRao = 0n) => ({
        kind: 'ready' as const,
        snapshot: {
            stakeInfo: [],
            unstakedRao,
            basket: { redeemableRao: basketRao, validators: 0 },
            observedAt: 1,
        },
        valuation: {
            positions: positions.map(taoValueRao => ({ taoValueRao })),
        } as unknown as HoldingsValuation,
    });

    it('states the free balance and the stake, each rounded down, as the extension does', () => {
        const figures = row(1_999_999_999n, [10_000_000_000n, 345_678_902n]);
        expect(accountMetricFigures(figures, ratioOfNumber(1)!, false, USD_META)).toEqual({
            balance: '1.9999 τ',
            stake: '10.3456 τ',
        });
        expect(accountMetricFigures(figures, ratioOfNumber(1)!, true, USD_META)).toEqual({
            balance: '$1.99',
            stake: '$10.34',
        });
        expect(accountMetricFigures(figures, null, true, USD_META)).toEqual({
            balance: '—',
            stake: '—',
        });
    });

    it('never counts the Root claim as stake, nor waits on it', () => {
        expect(
            accountMetricFigures(
                row(0n, [1_000_000_000n], 5_000_000_000n),
                ratioOfNumber(1)!,
                false,
                USD_META
            )?.stake
        ).toBe('1.0000 τ');
    });

    it('says the stake is unknown when a position has no price, never a partial figure', () => {
        expect(
            accountMetricFigures(
                row(1_500_000_000n, [1n, null]),
                ratioOfNumber(1)!,
                false,
                USD_META
            )
        ).toEqual({
            balance: '1.5000 τ',
            stake: '—',
        });
    });

    it('has no figure while loading or after a failed read', () => {
        expect(
            accountMetricFigures({ kind: 'loading' }, ratioOfNumber(1)!, false, USD_META)
        ).toBeNull();
        expect(
            accountMetricFigures({ kind: 'failed' }, ratioOfNumber(1)!, false, USD_META)
        ).toBeNull();
    });
});
