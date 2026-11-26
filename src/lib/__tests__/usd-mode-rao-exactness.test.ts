/**
 * The rao invariant for the swap's money: every amount is exact rao, every dollar figure
 * is presentation. Each check below is held against an independent exact rational oracle
 * (BigInt over micro-dollar rates), over thousands of seeded samples.
 */
import { formatRaoDown, raoToTaoString, taoStringToRao } from '../swap/amount';
import {
    formatUsdAmount,
    holdingWorthText,
    minimumStakeFill,
    raoWorthDown,
    resolveUsdEntry,
    tokenRaoCoveringTao,
    usdStringToTokenString,
} from '../swap/usd-mode';
import { groupThousands } from '../group-thousands';
import { ratioOfNumber } from '../swap/rational';
import { USD_META } from '../fiat-currencies';

const RAO = 1_000_000_000n;
/** A shown figure read back: the grouping is presentation, not part of the number. */
const ungrouped = (text: string) => text.replace(/,/g, '');
const MICRO = 1_000_000n;

/** Deterministic samples: the same numbers on every run. */
function lcg(seed: number) {
    let state = BigInt(seed);
    return (bound: bigint) => {
        state = (state * 6364136223846793005n + 1442695040888963407n) % 2n ** 64n;
        return state % bound;
    };
}
const SAMPLES = 2000;

/** A rate the JS number carries exactly as a short decimal: k micro-dollars per token. */
const rateOf = (micro: bigint) => Number(micro) / 1_000_000;

describe('dollar figures are exact roundings of the rao amount', () => {
    it('rounds down, up and to nearest exactly — never a cent astray', () => {
        const next = lcg(1);
        for (let i = 0; i < SAMPLES; i++) {
            const rao = next(10n ** 14n);
            const micro = next(10n ** 9n) + 1n; // $0.000001 … $1000 per token
            const scaled = rao * micro * 100n; // cents × RAO × MICRO
            const divisor = RAO * MICRO;
            const cents = (value: bigint) =>
                `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
            const token = raoToTaoString(rao);
            const rate = ratioOfNumber(rateOf(micro))!;
            expect(formatUsdAmount(token, rate, 'down', 2)).toBe(cents(scaled / divisor));
            expect(formatUsdAmount(token, rate, 'up', 2)).toBe(
                cents((scaled + divisor - 1n) / divisor)
            );
            expect(formatUsdAmount(token, rate, 'nearest', 2)).toBe(
                cents((2n * scaled + divisor) / (2n * divisor))
            );
        }
    });

    it('typing back a shown balance never asks for a rao more than there is', () => {
        const next = lcg(2);
        for (let i = 0; i < SAMPLES; i++) {
            const rao = next(10n ** 14n) + 1n;
            const rate = ratioOfNumber(rateOf(next(10n ** 9n) + 1n))!;
            const shown = formatUsdAmount(raoToTaoString(rao), rate, 'down', 2)!;
            const back = taoStringToRao(usdStringToTokenString(shown, rate)!);
            expect(back <= rao).toBe(true);
        }
    });

    it('typed dollars buy the most rao they cover, and never a rao more', () => {
        const next = lcg(3);
        for (let i = 0; i < SAMPLES; i++) {
            const typedCents = next(10n ** 9n);
            const micro = next(10n ** 9n) + 1n;
            const typed = `${typedCents / 100n}.${(typedCents % 100n).toString().padStart(2, '0')}`;
            const rao = taoStringToRao(
                usdStringToTokenString(typed, ratioOfNumber(rateOf(micro))!)!
            );
            // worth(rao) = rao · micro / (RAO · MICRO) dollars; typed = typedCents / 100.
            const worth = (r: bigint) => r * micro * 100n;
            const budget = typedCents * RAO * MICRO;
            expect(worth(rao) <= budget).toBe(true);
            expect(worth(rao + 1n) > budget).toBe(true);
        }
    });
});

describe('the amount does not move unless the person moved it', () => {
    it('a keystroke that leaves the field as it read changes nothing', () => {
        expect(resolveUsdEntry('0.62', '0.62', ratioOfNumber(312.5)!)).toBe('unchanged');
        expect(resolveUsdEntry('', '', ratioOfNumber(312.5)!)).toBe('unchanged');
        expect(resolveUsdEntry('0.62', '0.6', ratioOfNumber(312.5)!)).toEqual({
            usdValue: '0.6',
            tokenValue: '0.00192',
        });
    });
});

describe('a tapped minimum is the minimum, in rao', () => {
    it('fills free TAO with exactly the minimum, in dollars too — the figure is only shown', () => {
        const next = lcg(4);
        for (let i = 0; i < SAMPLES; i++) {
            const minStakeRao = next(10n ** 12n) + 1n;
            const fill = minimumStakeFill({
                source: { kind: 'freeTao' },
                minStakeRao,
                priceRao: undefined,
                slippagePercent: 0.3,
                usdFigure: '0.63',
            })!;
            expect(taoStringToRao(fill.tokenValue)).toBe(minStakeRao);
            expect(fill.usdValue).toBe('0.63');
        }
    });

    it('fills alpha with the fewest rao whose worth covers the minimum and the cushion', () => {
        const next = lcg(5);
        for (const cushionPercent of [0, 0.3, 0.5, 5]) {
            // cushion = cn / 1000 percent, exact
            const cn = BigInt(Math.round(cushionPercent * 1000));
            for (let i = 0; i < SAMPLES / 4; i++) {
                const minStakeRao = next(10n ** 12n) + 1n;
                const priceRao = next(10n ** 11n) + 1n; // TAO rao per whole alpha
                const alphaRao = tokenRaoCoveringTao(minStakeRao, priceRao, cushionPercent)!;
                // worth(α) = α · priceRao / RAO τ; needed = min · (100000 + cn) / 100000.
                const worth = (a: bigint) => a * priceRao * 100_000n;
                const needed = minStakeRao * (100_000n + cn) * RAO;
                expect(worth(alphaRao) >= needed).toBe(true);
                expect(worth(alphaRao - 1n) < needed).toBe(true);
            }
        }
    });

    it('fills nothing for alpha without a price', () => {
        expect(
            minimumStakeFill({
                source: { kind: 'netuid', netuid: 5 },
                minStakeRao: 2_000_000n,
                priceRao: undefined,
                slippagePercent: 0.3,
                usdFigure: null,
            })
        ).toBeNull();
    });
});

describe('held amounts shown in tokens', () => {
    it('never reads more than is held, and drops at most the digits past the sixth', () => {
        const next = lcg(6);
        for (let i = 0; i < SAMPLES; i++) {
            const rao = next(10n ** 17n);
            const shown = taoStringToRao(ungrouped(formatRaoDown(rao)));
            expect(shown <= rao).toBe(true);
            // Six decimals shown: at most 999 rao below; tiny holdings keep all nine.
            expect(rao - shown < 1000n || rao < 1000n).toBe(true);
            if (rao > 0n) expect(shown > 0n).toBe(true);
        }
    });

    it("values a holding at a subnet's price exactly, rounded down", () => {
        const next = lcg(7);
        for (let i = 0; i < SAMPLES; i++) {
            const rao = next(10n ** 15n);
            const micro = next(10n ** 8n) + 1n;
            expect(raoWorthDown(rao, ratioOfNumber(rateOf(micro))!)).toBe((rao * micro) / MICRO);
        }
    });
});

describe("a picker's second line: what a holding is worth", () => {
    const cents = (value: bigint) =>
        `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;

    it('in τ: the holding times the spot, from rao, rounded down', () => {
        const next = lcg(8);
        for (let i = 0; i < SAMPLES; i++) {
            const rao = next(10n ** 15n) + 1n;
            const priceRao = next(10n ** 10n) + 1n;
            const text = holdingWorthText({
                side: { kind: 'netuid', netuid: 5 },
                rao,
                usdRate: null,
                fiat: USD_META,
                priceRao,
            })!;
            expect(text.endsWith(' τ')).toBe(true);
            const shown = taoStringToRao(ungrouped(text.slice(0, -2)));
            const exact = (rao * priceRao) / RAO;
            expect(shown <= exact && exact - shown < 1000n).toBe(true);
        }
    });

    it('in dollars: to the cent, rounded down, from the same rao', () => {
        const next = lcg(9);
        for (let i = 0; i < SAMPLES; i++) {
            const rao = next(10n ** 15n) + 1n;
            const micro = next(10n ** 9n) + 1n;
            const text = holdingWorthText({
                side: { kind: 'netuid', netuid: 5 },
                rao,
                usdRate: ratioOfNumber(rateOf(micro))!,
                fiat: USD_META,
                priceRao: 1n,
            })!;
            expect(text).toBe(`$${groupThousands(cents((rao * micro * 100n) / (RAO * MICRO)))}`);
        }
    });

    it('says nothing for TAO in τ, and "—" for an alpha without a price', () => {
        expect(
            holdingWorthText({
                side: { kind: 'freeTao' },
                rao: 5n,
                usdRate: null,
                fiat: USD_META,
                priceRao: undefined,
            })
        ).toBeNull();
        expect(
            holdingWorthText({
                side: { kind: 'netuid', netuid: 5 },
                rao: 5n,
                usdRate: null,
                fiat: USD_META,
                priceRao: undefined,
            })
        ).toBe('—');
    });
});
