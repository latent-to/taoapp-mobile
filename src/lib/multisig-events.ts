/**
 * The multisig pallet's events a pure's creation is followed by, read from an event as the client
 * gives it — its fields as the chain's own strings (frame/multisig lib.rs 249-281: an account as
 * SS58, a call hash as hex, a timepoint as `{"height":…,"index":…}`). The one reader of each, as
 * `proxy-events` is for the proxy pallet: null for another event, 'unreadable' for this one with
 * fields it cannot read. Pure.
 */
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import type { ChainEvent, EventRead } from './proxy-events';

export interface MultisigTimepoint {
    readonly height: number;
    readonly index: number;
}

/** An operation's event: the multisig it is of and the hash of the call it holds. */
export interface MultisigEvent {
    readonly multisig: PublicKeyHex;
    readonly callHash: string;
}

const keyOf = (value: string | undefined): PublicKeyHex | null => {
    if (!value) return null;
    try {
        return publicKeyOf(value);
    } catch {
        return null;
    }
};

const hashOf = (value: string | undefined): string | null =>
    value && /^0x[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : null;

const timepointOf = (value: string | undefined): MultisigTimepoint | null => {
    if (!value) return null;
    try {
        const parsed: unknown = JSON.parse(value);
        if (!parsed || typeof parsed !== 'object') return null;
        const { height, index } = parsed as { height?: unknown; index?: unknown };
        return Number.isSafeInteger(height) && Number.isSafeInteger(index)
            ? { height: height as number, index: index as number }
            : null;
    } catch {
        return null;
    }
};

const isMultisig = (event: ChainEvent, method: string) =>
    event.section === 'multisig' && event.method === method;

/** `NewMultisig { approving, multisig, call_hash }`: an operation opened. */
export function newMultisigOf(event: ChainEvent): EventRead<MultisigEvent> {
    if (!isMultisig(event, 'NewMultisig')) return null;
    const multisig = keyOf(event.data[1]);
    const callHash = hashOf(event.data[2]);
    return multisig && callHash ? { multisig, callHash } : 'unreadable';
}

/** `MultisigApproval { approving, timepoint, multisig, call_hash }`: approved, not run yet. */
export function multisigApprovalOf(
    event: ChainEvent
): EventRead<MultisigEvent & { readonly timepoint: MultisigTimepoint }> {
    if (!isMultisig(event, 'MultisigApproval')) return null;
    const timepoint = timepointOf(event.data[1]);
    const multisig = keyOf(event.data[2]);
    const callHash = hashOf(event.data[3]);
    return timepoint && multisig && callHash ? { multisig, callHash, timepoint } : 'unreadable';
}

/**
 * `MultisigExecuted { approving, timepoint, multisig, call_hash, result }`: the operation ran
 * and is gone. Whether its call succeeded is read from what it emitted beside this.
 */
export function multisigExecutedOf(event: ChainEvent): EventRead<MultisigEvent> {
    if (!isMultisig(event, 'MultisigExecuted')) return null;
    const multisig = keyOf(event.data[2]);
    const callHash = hashOf(event.data[3]);
    return multisig && callHash ? { multisig, callHash } : 'unreadable';
}
