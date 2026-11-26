/**
 * Words for a decoded call: its title, its arguments' names, and their values as a reader takes
 * them in. Presentation only: amounts arrive as decoded rao and leave as text, never as a number
 * anything reads back.
 */
import { amountUnitOf, amountWords, callVerb } from '@/src/lib/call-summary';
import { groupThousands } from '@/src/lib/group-thousands';
import type { DecodedArg, DecodedCall } from '@/src/lib/subtensor-call-decoder';

/** `add_stake_limit` → `Add stake limit`. */
export const callTitle = callVerb;

/**
 * An argument named apart where its plain name reads as another thing: an announcement
 * call's `call_hash` is the announced call's, not the hash of the call it sits in — which the
 * details name "Call hash" — and an approval's by hash is the operation's.
 */
const ARG_TITLES: Readonly<Record<string, string>> = {
    'Proxy.announce.call_hash': 'Announced call hash',
    'Proxy.remove_announcement.call_hash': 'Announced call hash',
    'Proxy.reject_announcement.call_hash': 'Announced call hash',
    'Multisig.approve_as_multi.call_hash': 'Operation call hash',
    'Multisig.cancel_as_multi.call_hash': 'Operation call hash',
};

/** `amount_staked` → `Amount staked`; in its call, the name `ARG_TITLES` gives it. */
export function argTitle(name: string, call?: { pallet: string; call: string }): string {
    return (call && ARG_TITLES[`${call.pallet}.${call.call}.${name}`]) ?? callVerb(name);
}

/** A value that is bytes or a hash written out whole: shown short, copied whole. */
export function isWholeHex(value: string): boolean {
    return /^0x[0-9a-fA-F]{16,}$/.test(value);
}

/**
 * An argument's value as a reader takes it in: units on amounts, by the one table the call's
 * summary reads (`amountUnitOf`); every other whole number with its thousands grouped, a lone
 * one or a structure's field (`height: 6,907,655, index: 1`) — a figure only read (AGENTS.md).
 * A text or bytes is left exactly as written. Accounts are drawn by their rows.
 */
export function argValueText(call: Pick<DecodedCall, 'pallet' | 'call'>, arg: DecodedArg): string {
    const unit = amountUnitOf(call, arg.name);
    if (unit && /^\d+$/.test(arg.value)) return amountWords(BigInt(arg.value), unit);
    if (/^\d+$/.test(arg.value)) return groupThousands(arg.value);
    // A text anywhere in it, or bytes, is shown exactly as it was written.
    if (arg.value.includes('“') || arg.value.startsWith('0x')) return arg.value;
    // A structure's fields, `key: 12345`, the last one before a closing bracket included.
    return arg.value.replace(
        /(\w: )(\d{4,})(?=[,)\]]|$)/g,
        (_, key: string, digits: string) => key + groupThousands(digits)
    );
}
