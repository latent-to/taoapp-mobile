import { FIAT_CURRENCIES, formatFiatParts, type FiatMeta } from '@/src/lib/fiat-currencies';
import { groupThousands } from '@/src/lib/group-thousands';
import { formatRaoFixedDown, raoToTaoString } from '@/src/lib/swap/amount';
import { formatUsdAmount, type UsdRate } from '@/src/lib/swap/usd-mode';

function autoDecimals(value: number): number {
    const abs = Math.abs(value);
    if (abs < 100) return 4;
    if (abs < 1000) return 3;
    if (abs >= 100_000) return 0;
    return 2;
}

/**
 * Greek small letter tau, written as an escape so it cannot be replaced by a Latin "t" the
 * next time this file is edited in an editor that does not show the difference.
 */
export const TAO_SYMBOL = 'τ';

/** Greek small letter alpha, an escape for the same reason as the tau above. */
export const ALPHA_SYMBOL = '\u03b1';

/**
 * The sign a subnet's alpha is read in: the subnet's own token sign — every subnet has one. The
 * generic alpha stands in only while the subnet list has not been read. One answer, for every
 * screen that writes an amount of a subnet's stake.
 */
export function subnetUnitSymbol(tokenSymbol: string | undefined): string {
    const sign = tokenSymbol?.trim();
    return sign ? sign : ALPHA_SYMBOL;
}

/**
 * What a figure reads as when there is none — an em dash, written as an escape for the same
 * reason as the tau above. One constant, so the placeholder cannot drift into a pair of
 * hyphens on one screen and an em dash on every other.
 */
export const NO_FIGURE = '\u2014';

export interface BalanceParts {
    /** The figure alone, grouped and rounded, with no unit attached. */
    digits: string;
    /** "$" or τ. Drawn lighter than the digits, so the number reads first. */
    symbol: string;
    /** Locale order: some put the currency after the number. */
    symbolFirst: boolean;
}

/**
 * The balance split into the number and its unit, so the two can be drawn differently.
 *
 * The unit is not part of the figure — set in the same weight it competed with the digits
 * for attention, and a bold "$" beside a bold number reads as one long token rather than
 * an amount of something.
 *
 * The symbol is put on by hand rather than taken out of a formatted currency string:
 * `Intl.NumberFormat.formatToParts` is missing on Hermes, so a split by it would leave the
 * "$" glued inside the digits, where no style can reach it. One currency is ever shown
 * here, so its symbol is not a guess.
 */
/** A formatted figure split into its digits and its unit, for drawing the two apart. */
export interface FigureParts {
    digits: string;
    /** "$", "τ", "α" or a subnet token; null for a bare number or a dash. */
    symbol: string | null;
    symbolFirst: boolean;
}

/**
 * Every sign a currency of the table leads with — taken from the table, so a currency added
 * there is read back here without anyone remembering this line.
 */
const LEADING_SIGN = new RegExp(
    `^(-?)([${FIAT_CURRENCIES.filter(meta => meta.symbolFirst)
        .map(meta => meta.symbol.replace(/[\\^\]-]/g, '\\$&'))
        .join('')}])\\s?(.+)$`
);

/**
 * Splits text such as "$1,234.56", "0.094405 τ" or "1.2K kr" into digits and unit. Anything
 * else — a bare number, "—" — is all digits. A minus written ahead of a leading sign
 * ("-€1.23", as formatFiatParts writes it) goes back to the digits, where parts carry it.
 */
export function splitFigure(text: string): FigureParts {
    const leading = LEADING_SIGN.exec(text);
    if (leading) {
        return { digits: leading[1] + leading[3], symbol: leading[2], symbolFirst: true };
    }
    // The digits may end in a compact suffix (K, M, B) before a trailing unit.
    const trailing = /^(.*[\dKMBT])\s+(\S+)$/.exec(text);
    if (trailing) return { digits: trailing[1], symbol: trailing[2], symbolFirst: false };
    return { digits: text, symbol: null, symbolFirst: false };
}

/** A stretch of figure text, and whether it needs the face that carries Greek. */
export interface GlyphRun {
    text: string;
    symbol: boolean;
}

/**
 * The UI face covers Latin, Cyrillic and the punctuation and arrows figures use, but no
 * Greek: τ, α and a subnet's token sign would come out as look-alikes ("т", "a"). Anything
 * from U+0370 up, outside punctuation, arrows and maths, goes to the mono face — which has
 * the Greek and hands anything rarer to the system, as it did before.
 */
export const needsSymbolFace = (codePoint: number) =>
    codePoint >= 0x370 && !(codePoint >= 0x2000 && codePoint <= 0x22ff);

/** Splits figure text into runs for the UI face and runs for the symbol face. */
export function splitGlyphRuns(text: string): GlyphRun[] {
    const runs: GlyphRun[] = [];
    for (const char of text) {
        const symbol = needsSymbolFace(char.codePointAt(0) ?? 0);
        const last = runs[runs.length - 1];
        if (last && last.symbol === symbol) last.text += char;
        else runs.push({ text: char, symbol });
    }
    return runs;
}

/**
 * A figure cut DOWN to `places` decimals, never rounded up (AGENTS.md, the amount invariant:
 * a holding's worth reads no more than was held). Cut on the number's own decimal spelling,
 * not by scaling: 0.29 × 100 is 28.999… in floating point and would read one cent short.
 */
function figureCutDown(value: number, places: number): string {
    if (!Number.isFinite(value)) return places > 0 ? `0.${'0'.repeat(places)}` : '0';
    const negative = value < 0;
    const size = Math.abs(value);
    const spelled = String(size);
    // A spelling with an exponent: under a millionth the fixed form, two places past those
    // kept, can only carry within those two (the kept ones stay 0); from 1e21 up the number is
    // whole, and its digits are read exactly through BigInt.
    const plain = !/e/i.test(spelled)
        ? spelled
        : size >= 1
          ? BigInt(Math.trunc(size)).toString()
          : size.toFixed(places + 2);
    const [whole, fraction = ''] = plain.split('.');
    const kept = fraction.slice(0, places).padEnd(places, '0');
    const figure = places > 0 ? `${whole}.${kept}` : whole;
    return negative && /[1-9]/.test(figure) ? `-${figure}` : figure;
}

/**
 * A balance at a moment on the history line, split for drawing: four places of τ and the
 * fiat's minor unit, cut down like every held amount. The line's points are floats, so this
 * is the one balance not drawn from rao (`balancePartsFromRao` for the live one).
 *
 * Fixed precision whatever the figure: precision picked by magnitude would print an empty
 * account as "$0" beside "$13,433.00", and a zero written that short looks like a number that
 * failed to load.
 */
export function splitBalanceAmount(value: number, isUsd: boolean, fiat: FiatMeta): BalanceParts {
    if (!isUsd) {
        return {
            digits: groupThousands(figureCutDown(value, 4)),
            symbol: TAO_SYMBOL,
            symbolFirst: false,
        };
    }
    return {
        digits: groupThousands(figureCutDown(value, fiat.minorUnits)),
        symbol: fiat.symbol,
        symbolFirst: fiat.symbolFirst,
    };
}

/**
 * A held balance split for drawing, straight from rao: TAO to four places and fiat to its
 * minor unit, both rounded DOWN — a balance never reads more than is held. Null in fiat without
 * a rate: no price is not a price of nothing.
 */
export function balancePartsFromRao(
    rao: bigint,
    usdPerTao: UsdRate | null,
    isUsd: boolean,
    fiat: FiatMeta
): BalanceParts | null {
    if (!isUsd) {
        return { digits: formatRaoFixedDown(rao, 4), symbol: TAO_SYMBOL, symbolFirst: false };
    }
    if (usdPerTao === null) return null;
    const figure = formatUsdAmount(raoToTaoString(rao), usdPerTao, 'down', fiat.minorUnits);
    return figure === null
        ? null
        : { digits: groupThousands(figure), symbol: fiat.symbol, symbolFirst: fiat.symbolFirst };
}

/** The split balance as one string, unit included; "—" when there is nothing to state. */
export function formatBalanceParts(parts: BalanceParts | null): string {
    if (parts === null) return '—';
    // A trailing fiat sign is held to its digits by a no-break space, as formatFiatParts
    // writes it; τ keeps the plain space every TAO figure has always carried.
    if (!parts.symbolFirst) {
        const gap = parts.symbol === TAO_SYMBOL ? ' ' : '\u00a0';
        return `${parts.digits}${gap}${parts.symbol}`;
    }
    // The minus leads the sign, as formatFiatParts writes it: "-€1.23", never "€-1.23".
    return parts.digits.startsWith('-')
        ? `-${parts.symbol}${parts.digits.slice(1)}`
        : `${parts.symbol}${parts.digits}`;
}

/**
 * One number style whatever the phone's language — "$1,234.56" — the style the amount
 * fields and every other figure use (see group-thousands). Formats a number for portfolio
 * display.
 * Zero is rendered as a formatted zero (e.g. "0.00" or "$0.00"), not a dash.
 * Null/undefined/NaN returns '0'.
 *
 * Use this for precise values where full decimal precision matters:
 * stake balances, TAO amounts, USD portfolio values.
 *
 * @param value       - Number to format
 * @param currency    - The fiat to format as, or false for a bare number. A currency is
 *                      named, never defaulted: no call site may keep a dollar silently.
 * @param decimals    - Number of decimal places. If omitted, auto-calculated
 *                      based on magnitude: <100 → 4, <1000 → 3, ≥100k → 0, else 2
 */
export function formatPortfolioNumber(
    value: number | null | undefined,
    currency: FiatMeta | false = false,
    decimals?: number | null
): string {
    if (value == null || isNaN(value)) return '0';

    const dp = decimals != null ? decimals : autoDecimals(value);

    const digits = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
    }).format(value);

    return currency === false ? digits : formatFiatParts(digits, currency);
}

/**
 * Formats a large number with K/M/B suffix for compact display.
 * Zero or falsy values return '0'.
 * Negative values are handled correctly.
 *
 * Use this for large market metrics: market cap, FDV, volume.
 *
 * @param value          - Number to format
 * @param currency       - The fiat to attach, or false for a bare number
 * @param defaultDecimals - Decimal places for the scaled value (default 2)
 */
export function formatCompactNumber(
    value: number | null | undefined,
    currency: FiatMeta | false = false,
    defaultDecimals = 2
): string {
    if (value == null || isNaN(value)) return '0';
    // A known zero is still money: €0, never a bare 0 beside other figures wearing the sign.
    if (value === 0) return currency === false ? '0' : formatFiatParts('0', currency);

    const absValue = Math.abs(value);
    const prefix = value < 0 ? '-' : '';

    let scaledValue: number;
    let suffix: string;

    // Trillions are a real step for a currency of tens of thousands to the dollar (₫, Rp).
    if (absValue >= 1e12) {
        scaledValue = absValue / 1e12;
        suffix = 'T';
    } else if (absValue >= 1e9) {
        scaledValue = absValue / 1e9;
        suffix = 'B';
    } else if (absValue >= 1e6) {
        scaledValue = absValue / 1e6;
        suffix = 'M';
    } else if (absValue >= 1e3) {
        scaledValue = absValue / 1e3;
        suffix = 'K';
    } else {
        scaledValue = absValue;
        suffix = '';
    }

    // Unscaled fiat keeps no more places than its currency has: ¥600, never ¥600.00.
    const places =
        currency !== false && suffix === ''
            ? Math.min(defaultDecimals, currency.minorUnits)
            : defaultDecimals;
    const digits = prefix + groupThousands(scaledValue.toFixed(places)) + suffix;
    return currency === false ? digits : formatFiatParts(digits, currency);
}

/**
 * A signed 24h percent change: +19.1%, -0.6%. Past ±100% the decimal is noise on a
 * four-digit figure, so it is dropped: +1070%.
 */
export function formatPercentChange(pct: number): string {
    const digits = Math.abs(pct) >= 100 ? 0 : 1;
    return `${pct >= 0 ? '+' : ''}${pct.toFixed(digits)}%`;
}
