/**
 * How an ss58 address is written when it is not written in full.
 *
 * A Bittensor address is 48 characters — it wraps onto a second line almost anywhere it appears,
 * and a wrapped address is harder to compare than a shortened one. Every list, header and card
 * shortens it here rather than slicing it by hand, so the same account looks the same wherever
 * the user meets it.
 *
 * `short` is for rows and captions, where the address sits beside a name. `long` is for a card
 * that shows the address as its subject and can afford the width. Nothing shortens an address
 * the user is about to give to someone else: the receive screen shows all 48.
 */

import { u8aToHex } from '@polkadot/util';
import { decodeAddress } from '@polkadot/util-crypto';

const FORMS = {
    short: { head: 6, tail: 4 },
    long: { head: 10, tail: 10 },
} as const;

export type AddressForm = keyof typeof FORMS;

export function truncateAddress(address: string, form: AddressForm = 'short'): string {
    const { head, tail } = FORMS[form];
    // Shortening a string into something no shorter helps nobody.
    if (address.length <= head + tail + 1) return address;
    return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/**
 * An ss58 address as the app recognises one by sight: a '5' and 47 base58 characters. A
 * shape, not a checksum — for telling an address apart from the words around it.
 */
export const SS58_ADDRESS_SOURCE = '5[1-9A-HJ-NP-Za-km-z]{47}';
/** The characters in a whole address: the '5' and 47 more. */
export const SS58_ADDRESS_LENGTH = 48;
/** The prefix an account's address is written with on this device. */
export const BITTENSOR_SS58_PREFIX = 42;

/**
 * Every address inside a piece of prose, shortened: a sentence that quotes one — a
 * question put to Savant, say — reads the way the rest of the app writes it, while the
 * words it came in keep the full address for whoever needs it.
 */
export function truncateAddressesInText(text: string, form: AddressForm = 'short'): string {
    return text.replace(new RegExp(`\\b${SS58_ADDRESS_SOURCE}\\b`, 'g'), address =>
        truncateAddress(address, form)
    );
}

/**
 * Whether two addresses name the same account, whatever SS58 prefix (or hex) each is
 * written in. An address that does not decode names no account, so it matches nothing.
 */
export function isSameAccount(a: string, b: string): boolean {
    const key = accountKeyOf(a);
    return key !== null && key === accountKeyOf(b);
}

/** Past this many addresses the memo starts over: a phone names far fewer. */
const KNOWN_KEYS_CAP = 4096;
const knownKeys = new Map<string, string | null>();

/**
 * The public key an address (any SS58 prefix, or hex) decodes to, as lowercase hex; null when
 * it is no address. Decoding is a checksum hash in plain JS on the phone, and every lookup of an
 * account by its address decodes — so each string is decoded once and remembered. The answer
 * depends on the string alone, never on the network, so it is not a network cache.
 */
export function accountKeyOf(address: string): string | null {
    const known = knownKeys.get(address);
    if (known !== undefined) return known;
    let key: string | null;
    try {
        key = u8aToHex(decodeAddress(address));
    } catch {
        key = null;
    }
    if (knownKeys.size >= KNOWN_KEYS_CAP) knownKeys.clear();
    knownKeys.set(address, key);
    return key;
}

/** A 32-byte hash at a glance — a call hash, a genesis: its head and tail; copy gives it whole. */
export function truncateHash(hash: string): string {
    return `${hash.slice(0, 10)}…${hash.slice(-8)}`;
}
