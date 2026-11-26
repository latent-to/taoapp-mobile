/**
 * Thousands grouped the US way — "242076.43" → "242,076.43" — for a figure that is only
 * shown (AGENTS.md, the amount invariant: what is shown is UI).
 *
 * One style whatever the phone's language: the amount fields read a comma as the decimal
 * point for keypads that type one, so a figure grouped by the device's locale could say
 * "1.234" for a thousand beside a field where "1.234" is one and a bit.
 *
 * Only the whole part is grouped, and only its first run of digits — any sign, "$" or
 * "≈ " before it is kept as it is. A grouped string must never reach an amount field or
 * be read back as a number.
 */
export function groupThousands(figure: string): string {
    const match = /^([^\d.]*)(\d+)([\s\S]*)$/.exec(figure);
    if (!match) return figure;
    const [, lead, whole, rest] = match;
    return `${lead}${whole.replace(/\B(?=(\d{3})+$)/g, ',')}${rest}`;
}
