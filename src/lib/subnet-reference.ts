/**
 * How a subnet is written by number: "Subnet 88" / "Subnet88" and "SN 88" / "SN88", any
 * case. One source for every reader — the links Savant's answers get, the commands typed
 * into its bar, and the app's own fallback names.
 */
export const SUBNET_WORD = String.raw`Subnet\s*(\d{1,4})`;
export const SN_WORD = String.raw`SN\s*(\d{1,4})`;

/** The same two spellings, as the whole of a phrase. */
const SUBNET_REFERENCE = new RegExp(String.raw`^(?:${SUBNET_WORD}|${SN_WORD})$`, 'i');

/**
 * The netuid a phrase names when the phrase is nothing but a subnet reference — "SN 14",
 * "sn14", "Subnet 14" — or null.
 */
export function parseSubnetReference(phrase: string): number | null {
    const match = SUBNET_REFERENCE.exec(phrase.trim());
    if (!match) return null;
    return Number(match[1] ?? match[2]);
}
