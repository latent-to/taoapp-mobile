/**
 * Exact amount handling for the swap form.
 *
 * Everything here works on the decimal string and on BigInt, never on a float. A float
 * parse or a MAX cut to six decimals lets the typed value and the signed value differ:
 * TAO has nine decimals, and the chain wants an integer.
 */

import { TAO_DECIMALS } from '../amount-input';
import { groupThousands } from '../group-thousands';

// The typing rule lives with every other numeric field's; re-exported so the swap's
// callers keep one import for everything amount-shaped.
export { TAO_DECIMALS, filterAmountInput } from '../amount-input';
export const RAO_PER_TAO = 1_000_000_000n;

/** Digits with at most one decimal point. Anything else is dropped as it is typed. */
const AMOUNT_PATTERN = /^\d*\.?\d*$/;

/**
 * Decimal TAO string to rao, exactly.
 *
 * Returns `0n` for anything that is not a plain decimal number — empty input, a lone
 * point, exponent notation, signs. Digits beyond the ninth decimal are truncated, never
 * rounded, so the amount can only be smaller than what the user typed and never larger
 * than what they hold.
 */
export function taoStringToRao(input: string): bigint {
    const trimmed = input.trim();
    if (!trimmed || !AMOUNT_PATTERN.test(trimmed)) return 0n;

    const dot = trimmed.indexOf('.');
    const whole = dot < 0 ? trimmed : trimmed.slice(0, dot);
    const fraction = dot < 0 ? '' : trimmed.slice(dot + 1);
    if (!whole && !fraction) return 0n;

    const scaledFraction = fraction.slice(0, TAO_DECIMALS).padEnd(TAO_DECIMALS, '0');
    return BigInt(whole || '0') * RAO_PER_TAO + BigInt(scaledFraction);
}

/** Float TAO to exact rao. Lossy by nature — only for values the chain does not read back. */
export function taoNumberToRao(value: number): bigint {
    if (!Number.isFinite(value) || value <= 0) return 0n;
    return taoStringToRao(value.toFixed(9));
}

/** Rao to a plain decimal TAO string, exactly, with trailing zeros trimmed. */
export function raoToTaoString(rao: bigint, decimals: number = TAO_DECIMALS): string {
    const negative = rao < 0n;
    const value = negative ? -rao : rao;
    const whole = value / RAO_PER_TAO;
    const fraction = (value % RAO_PER_TAO).toString().padStart(TAO_DECIMALS, '0');
    const clamped = fraction.slice(0, Math.max(0, Math.min(decimals, TAO_DECIMALS)));
    const trimmed = clamped.replace(/0+$/, '');
    const body = trimmed ? `${whole}.${trimmed}` : `${whole}`;
    return negative ? `-${body}` : body;
}

/**
 * Every rao of an amount: all nine places, trailing zeros kept, so two figures that
 * differ in the last rao can be read against each other digit for digit.
 */
export function raoToExactTaoString(rao: bigint): string {
    const negative = rao < 0n;
    const value = negative ? -rao : rao;
    const fraction = (value % RAO_PER_TAO).toString().padStart(TAO_DECIMALS, '0');
    const body = `${value / RAO_PER_TAO}.${fraction}`;
    return negative ? `-${body}` : body;
}

/**
 * A held amount for display, straight from rao and rounded DOWN to `decimals`: a figure
 * shown as what is there never reads more than what is there. Below the last decimal
 * shown, all nine, rather than a zero that hides the holding. Thousands grouped: a
 * figure to read, never one to put back in a field.
 */
export function formatRaoDown(rao: bigint, decimals = 6): string {
    const shown = raoToTaoString(rao, decimals);
    return groupThousands(shown === '0' && rao > 0n ? raoToTaoString(rao) : shown);
}

/**
 * A held amount at a fixed precision, straight from rao and rounded DOWN: exactly
 * `decimals` places, trailing zeros kept, so a figure keeps its shape as it moves — the
 * wallet's rows and headline. Thousands grouped: a figure to read, never one to put back
 * in a field.
 */
export function formatRaoFixedDown(rao: bigint, decimals: number): string {
    const places = Math.max(0, Math.min(decimals, TAO_DECIMALS));
    const [whole, fraction] = raoToExactTaoString(rao).split('.');
    return groupThousands(places === 0 ? whole : `${whole}.${fraction.slice(0, places)}`);
}

/**
 * Like {@link formatRaoFixedDown} but rounded up: the display form of a threshold or a
 * blocked amount, which must never read smaller than it is (AGENTS.md rounding rules).
 */
export function formatRaoFixedUp(rao: bigint, decimals: number): string {
    const places = Math.max(0, Math.min(decimals, TAO_DECIMALS));
    const step = 10n ** BigInt(TAO_DECIMALS - places);
    const ceiled = rao <= 0n ? rao : ((rao + step - 1n) / step) * step;
    return formatRaoFixedDown(ceiled, places);
}

/**
 * Display form for an amount already held as a number.
 * Very small values fall back to exponent notation instead of rendering as a row of zeros.
 * Thousands grouped, like every figure that is only read.
 */
export function formatSwapAmount(value: number, decimals = 6): string {
    if (!Number.isFinite(value)) return '0';
    if (value === 0) return '0';
    if (Math.abs(value) < 0.000001) return value.toExponential(2);
    return groupThousands(value.toFixed(decimals).replace(/\.?0+$/, ''));
}

/**
 * A unit fenced off from the text around it (FSI…PDI): a subnet symbol may be a
 * right-to-left letter, and left bare it drags the figures beside it into its own order —
 * "1.85 ز held" reads "held ز 1.85".
 */
export function isolateUnit(unit: string): string {
    return `\u2068${unit}\u2069`;
}
