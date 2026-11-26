/**
 * The one rule for typing a number into the app.
 *
 * TAO and every subnet's alpha are counted on chain in rao, a billionth of a unit, so
 * nine decimal places is the finest amount that exists. A tenth digit names nothing the
 * chain can hold — worse, it is silently truncated when the amount is signed, so what
 * the user typed and what they sign would differ. Fields therefore refuse it as it is
 * typed, rather than accept it and quietly drop it later.
 *
 * Every numeric field goes through here; a guardrail test keeps a new one from
 * inventing its own filter.
 */

/** TAO has nine decimal places; one TAO is 1e9 rao. */
export const TAO_DECIMALS = 9;

/** The most decimal places any number typed into the app may carry. */
export const MAX_INPUT_DECIMALS = TAO_DECIMALS;

/**
 * Cuts the fraction to `max` digits and leaves everything else as typed — a sign, the
 * whole part, a trailing point the user is about to follow with digits. Truncates,
 * never rounds: an amount can only come out smaller than typed, never larger.
 */
export function capInputDecimals(value: string, max: number = MAX_INPUT_DECIMALS): string {
    const dot = value.indexOf('.');
    if (dot < 0) return value;
    // Zero places means no fraction at all: the point itself goes, or "12." would sit in
    // a yen field as a dead key that still changed what the eye reads.
    if (max === 0) return value.slice(0, dot);
    return value.slice(0, dot + 1 + max);
}

/**
 * Keystroke filter for an amount field: digits, a single decimal point, and the caller's
 * precision (nine decimals by default). An extra point or fractional digit is discarded
 * rather than rejecting the whole value, so typing never appears to freeze.
 */
/**
 * A point typed first is read as the start of a fraction: "." becomes "0.", "-." becomes
 * "-0.", the way every calculator and bank keypad answers it.
 */
export function leadZeroBeforePoint(value: string): string {
    if (value.startsWith('.')) return `0${value}`;
    if (value.startsWith('-.')) return `-0${value.slice(1)}`;
    return value;
}

export function filterAmountInput(raw: string, maxDecimals: number = MAX_INPUT_DECIMALS): string {
    // A comma is the decimal separator on de/fr/ru keypads, where the decimal pad offers no
    // point at all. Dropped, "0,5" would become 5 whole TAO; it is read as a point. Where the
    // amount has no fraction (yen, won) a comma can only group thousands: "1,234" is 1234.
    // The cap runs before a lead zero is put on, so the one rule — no places, no point —
    // also keeps a point typed first from opening a fraction there.
    return leadZeroBeforePoint(
        capInputDecimals(
            raw
                .replace(/,/g, maxDecimals === 0 ? '' : '.')
                .replace(/[^0-9.]/g, '')
                .replace(/(\..*)\./g, '$1')
                // No zeros ahead of the whole part, as a calculator answers: "0" then "3"
                // is 3, "00.5" is 0.5. One zero before the point, or alone, stays.
                .replace(/^0+(?=\d)/, ''),
            maxDecimals
        )
    );
}

/** A key on the app's own numeric pad: a digit, the point, or backspace. */
export type AmountKey =
    '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'backspace';

/**
 * One edit of an amount field, from the text it showed to the text it was handed — a
 * keystroke on the app's pad or the field's own onChangeText (a paste, a hardware key).
 * The filter alone cannot tell typing from deleting, so the two rules that need the
 * direction live here, for every field:
 *  — a zero typed into an empty field opens a fraction ("0."): nothing but a point can
 *    follow a lone zero, and a lone zero is no amount;
 *  — deleting that point takes its zero with it: "0." was one step, not two characters.
 * A value set by the app (a filled maximum of "0") never passes through here.
 */
export function nextAmountText(
    previous: string,
    raw: string,
    maxDecimals: number = MAX_INPUT_DECIMALS
): string {
    const next = filterAmountInput(raw, maxDecimals);
    // The opened fraction answers to the same cap: none where there are no places.
    if (previous === '' && next === '0') return capInputDecimals('0.', maxDecimals);
    if (previous === '0.' && next === '0') return '';
    return next;
}

/**
 * One keypad keystroke applied to the field's current text, by the same edit rule as the
 * field's own input (`nextAmountText`). A host may narrow precision (a fiat to its minor
 * units); "." opens "0.". Backspace cuts the last character, exactly what the field's own
 * backspace hands onChangeText.
 */
export function applyAmountKey(
    value: string,
    key: AmountKey,
    maxDecimals: number = MAX_INPUT_DECIMALS
): string {
    return nextAmountText(
        value,
        key === 'backspace' ? value.slice(0, -1) : value + key,
        maxDecimals
    );
}

/**
 * The field's native length cap for its current value and cursor: once a point is in and
 * the cursor sits after it, room for exactly nine digits there. Enforced by the text field
 * itself, before a keystroke reaches the screen — the filter above only ever sees text the
 * field already let in, so on its own a fast typist would watch extra digits appear and
 * then vanish.
 *
 * With the cursor in the whole part there is no cap, so a digit can always be added in
 * front of the point — a full fraction never locks the number it belongs to.
 */
export function amountMaxLength(
    value: string,
    cursor?: number,
    maxDecimals: number = MAX_INPUT_DECIMALS
): number | undefined {
    const dot = value.indexOf('.');
    if (dot < 0) return undefined;
    if (cursor !== undefined && cursor <= dot) return undefined;
    return dot + 1 + maxDecimals;
}
