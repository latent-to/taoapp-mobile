import { formatFiatParts, type FiatMeta } from '../fiat-currencies';
import { groupThousands } from '../group-thousands';
import { TAO_USD_POLL_MS, type StrictTaoUsdObservation } from '@/src/lib/watch-price-source';
import {
    RAO_PER_TAO,
    formatRaoDown,
    formatRaoFixedDown,
    raoToTaoString,
    taoStringToRao,
} from './amount';
import { ROOT_NETUID, type SwapSide } from './types';
import { ratioOfNumber, type Ratio } from './rational';

/** One minor unit of each shape the currency table carries, as a divisor of the whole. */
const MINOR_UNIT_SCALE = { 0: 1n, 2: 100n, 3: 1000n } as const;

/** Two missed polls plus scheduling slack before a cached rate loses entry authority. */
export const TAO_USD_ENTRY_FRESH_MS = TAO_USD_POLL_MS * 2 + 30_000;

export type UsdDraftCard = 'source' | 'dest';

export interface UsdDraft {
    readonly card: UsdDraftCard;
    /** The asset this fiat value sized; a carried number under another token is not it. */
    readonly side: SwapSide;
    /** Exactly what the person typed in the fiat field. */
    readonly usdValue: string;
    /** The native-unit string written to the swap reducer from that fiat value. */
    readonly tokenValue: string;
    /** The currency it was typed in: "12.50" typed as dollars is not 12.50 of anything else. */
    readonly fiatCode: string;
}

/**
 * A fiat rate: an exact fraction — the chosen currency per whole token. Always a Ratio:
 * a bare JS number is not a rate at the type level, so no call site can slip the raw
 * TAO/USD feed past the fx fold.
 */
export type UsdRate = Ratio;

/**
 * The chosen fiat per TAO as an exact fraction: the TAO/USD feed times the USD→currency
 * rate, folded here and nowhere else. Null where either leg is unusable — fx is exactly
 * 1/1 for USD, so the default path is the feed unchanged.
 */
export function usdPerTao(taoUsdPrice: number, fx: Ratio | null): Ratio | null {
    if (fx === null || fx.n <= 0n || fx.d <= 0n) return null;
    const rate = ratioOfNumber(taoUsdPrice);
    return rate !== null && rate.n > 0n ? { n: rate.n * fx.n, d: rate.d * fx.d } : null;
}

/**
 * The fiat value of one whole native unit on this side, as an exact fraction: the alpha's
 * price in rao times TAO/USD times fx, never a product of floats. Null when any leg is
 * absent.
 */
export function sideUsdRate(
    side: SwapSide,
    alphaPricesRao: Readonly<Record<string, bigint>>,
    taoUsdPrice: number,
    fx: Ratio | null
): Ratio | null {
    const taoUsd = usdPerTao(taoUsdPrice, fx);
    if (!taoUsd) return null;
    if (side.kind === 'freeTao' || side.netuid === ROOT_NETUID) return taoUsd;
    const priceRao = alphaPricesRao[String(side.netuid)];
    if (priceRao === undefined || priceRao <= 0n) return null;
    return { n: priceRao * taoUsd.n, d: RAO_PER_TAO * taoUsd.d };
}

interface DecimalRatio {
    numerator: bigint;
    denominator: bigint;
}

/**
 * The exact decimal ratio represented by a positive finite JS number's round-trip string,
 * or a Ratio passed through. Numbers remain only for internal callers (a percent, a raw
 * price); a rate always arrives as a Ratio already.
 */
function numberRatio(value: number | Ratio): DecimalRatio | null {
    if (typeof value !== 'number') {
        return value.n > 0n && value.d > 0n ? { numerator: value.n, denominator: value.d } : null;
    }
    if (!Number.isFinite(value) || value <= 0) return null;
    const match = value.toString().match(/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
    if (!match) return null;
    const fraction = match[2] ?? '';
    const exponent = Number(match[3] ?? '0') - fraction.length;
    const digits = BigInt(`${match[1]}${fraction}`);
    return exponent >= 0
        ? { numerator: digits * 10n ** BigInt(exponent), denominator: 1n }
        : { numerator: digits, denominator: 10n ** BigInt(-exponent) };
}

function plainDecimalRatio(value: string): DecimalRatio | null {
    const match = value.match(/^(\d*)(?:\.(\d*))?$/);
    if (!match || (!match[1] && !match[2])) return null;
    const fraction = match[2] ?? '';
    return {
        numerator: BigInt(`${match[1] || '0'}${fraction}`),
        denominator: 10n ** BigInt(fraction.length),
    };
}

/**
 * Converts a fiat field string to the side's native unit exactly relative to the
 * received JS rate. Integer division deliberately truncates: the signed amount can never
 * exceed what the typed fiat buys at that rate.
 */
export function usdStringToTokenString(usdValue: string, usdPerToken: UsdRate): string | null {
    if (usdValue === '') return '';
    const dollars = plainDecimalRatio(usdValue);
    const rate = numberRatio(usdPerToken);
    if (!dollars || !rate) return null;
    const rao =
        (dollars.numerator * rate.denominator * RAO_PER_TAO) /
        (dollars.denominator * rate.numerator);
    return raoToTaoString(rao);
}

/**
 * How a fiat figure meets its minor unit. `nearest` for an estimate beside a binding amount;
 * `down` for a limit or an editable figure, so typing back what is shown never asks for
 * more than there is; `up` for a floor the amount must reach.
 */
export type UsdRounding = 'nearest' | 'down' | 'up';

/**
 * The typed fiat field after a keystroke, as a native amount — or `unchanged` when the
 * field reads exactly what it read before. A keystroke the two-decimal cap swallows, or
 * one on a figure the eye already sees, must not re-derive the amount from a rounded
 * display: the amount is rao, the fiat is only how it is shown.
 */
export function resolveUsdEntry(
    shownUsd: string,
    typedUsd: string,
    usdPerToken: UsdRate
): { usdValue: string; tokenValue: string } | 'unchanged' | null {
    if (typedUsd === shownUsd) return 'unchanged';
    const tokenValue = usdStringToTokenString(typedUsd, usdPerToken);
    return tokenValue === null ? null : { usdValue: typedUsd, tokenValue };
}

/**
 * A holding in the page's money, for a line that is read and never typed back: its worth in
 * the chosen fiat while there is a rate, else the tokens — both rounded down, so a balance
 * never reads more than is held.
 */
export function formatHoldingFigure(
    rao: bigint,
    tokenUnit: string,
    usdPerToken: UsdRate | null,
    fiat: FiatMeta
): string {
    if (usdPerToken !== null) {
        const figure = formatUsdAmount(raoToTaoString(rao), usdPerToken, 'down', fiat.minorUnits);
        if (figure !== null) return formatFiatParts(groupThousands(figure), fiat);
    }
    return `${formatRaoDown(rao)} ${tokenUnit}`;
}

/** What `rao` of a token is worth at `perToken` of another, exactly, rounded down. */
export function raoWorthDown(rao: bigint, perToken: UsdRate): bigint | null {
    const price = numberRatio(perToken);
    return price ? (rao * price.numerator) / price.denominator : null;
}

/**
 * The fewest rao of a token whose worth at `priceRao` (TAO rao per whole token) covers
 * `taoRao`, with `cushionPercent` more on top — exact, rounded up. Used to fill a minimum a
 * sale must clear: the sale lands a little under spot, and its own slippage tolerance is the
 * cushion.
 */
export function tokenRaoCoveringTao(
    taoRao: bigint,
    priceRao: bigint,
    cushionPercent: number
): bigint | null {
    if (priceRao <= 0n || taoRao < 0n) return null;
    const cushion =
        cushionPercent > 0 ? numberRatio(cushionPercent) : { numerator: 0n, denominator: 1n };
    if (!cushion || !Number.isFinite(cushionPercent) || cushionPercent < 0) return null;
    // taoRao · (1 + c/100) / (priceRao / 10^9), with c = cn/cd.
    const numerator = taoRao * (100n * cushion.denominator + cushion.numerator) * RAO_PER_TAO;
    const denominator = 100n * cushion.denominator * priceRao;
    return (numerator + denominator - 1n) / denominator;
}

/**
 * What a tap on the minimum puts in the amount, in rao. Free TAO is TAO: exactly the
 * minimum — never the rounded fiat figure converted back; `usdValue` is only what the
 * fiat field shows over it (the pill's own figure). Alpha is sold for TAO, which lands a
 * little under spot: the fewest rao whose worth covers the minimum plus the trade's
 * slippage tolerance.
 */
export function minimumStakeFill(args: {
    source: SwapSide;
    minStakeRao: bigint;
    /** TAO rao per whole alpha, for an alpha source. */
    priceRao: bigint | undefined;
    slippagePercent: number;
    usdFigure: string | null;
}): { tokenValue: string; usdValue: string | null } | null {
    if (args.source.kind === 'freeTao') {
        return { tokenValue: raoToTaoString(args.minStakeRao), usdValue: args.usdFigure };
    }
    if (args.priceRao === undefined) return null;
    const alphaRao = tokenRaoCoveringTao(args.minStakeRao, args.priceRao, args.slippagePercent);
    return alphaRao === null ? null : { tokenValue: raoToTaoString(alphaRao), usdValue: null };
}

/**
 * What a holding is worth, as the pickers show it under the amount: in fiat while the page
 * speaks fiat (`usdRate` set), else in τ — nothing for TAO itself, whose worth in τ is the
 * figure above it. Straight from rao, rounded down like every held amount; "—" for an alpha
 * with no price.
 */
export function holdingWorthText(args: {
    side: SwapSide;
    rao: bigint;
    usdRate: UsdRate | null;
    fiat: FiatMeta;
    /** TAO rao per whole alpha, for an alpha side. */
    priceRao: bigint | undefined;
    /** The τ figure at exactly this many places, as the wallet's rows show it. */
    decimals?: number;
}): string | null {
    if (args.usdRate !== null) {
        const figure = formatUsdAmount(
            raoToTaoString(args.rao),
            args.usdRate,
            'down',
            args.fiat.minorUnits
        );
        if (figure !== null) return formatFiatParts(groupThousands(figure), args.fiat);
    }
    if (args.side.kind === 'freeTao') return null;
    if (args.priceRao === undefined || args.priceRao <= 0n) return '—';
    const worthRao = (args.rao * args.priceRao) / RAO_PER_TAO;
    const worth =
        args.decimals === undefined
            ? formatRaoDown(worthRao)
            : formatRaoFixedDown(worthRao, args.decimals);
    return `${worth} τ`;
}

/**
 * Display-only conversion to the currency's minor unit — the cent, the yen, the fils —
 * exactly from rao, with the one rounding the caller asks for.
 */
export function formatUsdAmount(
    tokenValue: string,
    usdPerToken: UsdRate,
    rounding: UsdRounding = 'nearest',
    minorUnits: FiatMeta['minorUnits']
): string | null {
    if (tokenValue === '') return '';
    const rate = numberRatio(usdPerToken);
    if (!rate) return null;
    // A balance arrives as a JS number's string; its exponent form is not a field string.
    const plain = /e/i.test(tokenValue) ? Number(tokenValue).toFixed(9) : tokenValue;
    if (!/^\d*\.?\d*$/.test(plain)) return null;
    const rao = taoStringToRao(plain);
    const scale = MINOR_UNIT_SCALE[minorUnits];
    const scaled = rao * rate.numerator * scale;
    const divisor = RAO_PER_TAO * rate.denominator;
    const units =
        rounding === 'down'
            ? scaled / divisor
            : rounding === 'up'
              ? (scaled + divisor - 1n) / divisor
              : (2n * scaled + divisor) / (2n * divisor);
    if (minorUnits === 0) return `${units}`;
    return `${units / scale}.${(units % scale).toString().padStart(minorUnits, '0')}`;
}

/**
 * The free TAO an account's own page carries in its header (Swap, Send): in τ, or its worth
 * in the currency in view when one is given. A balance, so both round down.
 */
export function headerFreeBalanceText(
    freeRao: bigint,
    fiatRate: UsdRate | null,
    fiat: FiatMeta
): string {
    const worth =
        fiatRate === null
            ? null
            : formatUsdAmount(raoToTaoString(freeRao), fiatRate, 'down', fiat.minorUnits);
    return worth === null
        ? `${formatRaoDown(freeRao)} τ`
        : formatFiatParts(groupThousands(worth), fiat);
}

/** Adds a live display estimate without changing the native value that is reviewed. */
/**
 * The fiat estimate of a token amount — "≈ €1,234.56" — rounded to nearest in the
 * currency's own minor unit; null where there is nothing honest to state (no rate, no
 * amount, a string that is not one), so no caller is left drawing a bare "≈ €".
 */
export function fiatEstimateText(
    tokenValue: string,
    usdPerToken: UsdRate | null,
    fiat: FiatMeta
): string | null {
    if (usdPerToken === null) return null;
    const figure = formatUsdAmount(tokenValue, usdPerToken, 'nearest', fiat.minorUnits);
    return figure === null || figure === ''
        ? null
        : `\u2248 ${formatFiatParts(groupThousands(figure), fiat)}`;
}

/** A cached observation may be displayed indefinitely, but only a recent one sizes a trade. */
export function isTaoUsdObservationFresh(
    observation: StrictTaoUsdObservation | null,
    now: number = Date.now()
): boolean {
    if (
        observation === null ||
        !Number.isFinite(observation.priceUsd) ||
        observation.priceUsd <= 0 ||
        !Number.isSafeInteger(now)
    ) {
        return false;
    }
    const age = now - observation.observedAt;
    return age >= 0 && age <= TAO_USD_ENTRY_FRESH_MS;
}

/**
 * A draft remains what the field shows only while the reducer still carries the native
 * amount it produced. MAX, flip, route changes, reset, and flight restore invalidate it without
 * each transition needing a separate imperative cleanup.
 */
export function resolveUsdDraft(
    draft: UsdDraft | null,
    card: UsdDraftCard,
    side: SwapSide,
    fieldValue: string,
    fiatCode: string
): string | null {
    // Not keyed on the rate: a price tick changes what the tokens are worth, not what was
    // typed. The draft stands while its token amount does; the equivalent line shows it.
    // Keyed on the currency: a change of it is a change of what the typed digits mean.
    if (draft?.card !== card || draft.tokenValue !== fieldValue) return null;
    if (draft.fiatCode !== fiatCode) return null;
    const sameSide =
        draft.side.kind === side.kind &&
        (side.kind === 'freeTao' ||
            (draft.side.kind === 'netuid' && draft.side.netuid === side.netuid));
    return sameSide ? draft.usdValue : null;
}
