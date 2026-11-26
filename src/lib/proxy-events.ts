/**
 * The proxy pallet's events the app acts on, read from an event as the client gives it — its
 * fields as the chain's own strings (pallets/proxy lib.rs 743-779). The one reader of each, so a
 * capture, a creation's receipt and a removal's verdict never read the same event two ways.
 * Each answers null for another event and 'unreadable' for this one with fields it cannot
 * read: a caller that would take "not there" as a fact never mistakes the one for the other.
 * Pure.
 */
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';

export interface ChainEvent {
    readonly section: string;
    readonly method: string;
    readonly data: readonly string[];
}

/** A pure's creation point as an event names it: the four fields beside the block's two. */
export interface PureEvent {
    readonly pure: PublicKeyHex;
    readonly spawner: PublicKeyHex;
    readonly proxyType: string;
    readonly index: number;
}

/** One relation the chain ended: `(real, delegate, type, delay)`. */
export interface ProxyRemovedEvent {
    readonly real: PublicKeyHex;
    readonly delegate: PublicKeyHex;
    readonly proxyType: string;
    readonly delay: number;
}

export type EventRead<T> = T | 'unreadable' | null;

const keyOf = (value: string | undefined): PublicKeyHex | null => {
    if (!value) return null;
    try {
        return publicKeyOf(value);
    } catch {
        return null;
    }
};

const countOf = (value: string | undefined): number | null => {
    if (value === undefined || !/^\d+$/.test(value)) return null;
    const count = Number(value);
    return Number.isSafeInteger(count) ? count : null;
};

const isProxy = (event: ChainEvent, method: string) =>
    event.section === 'proxy' && event.method === method;

function pureEventOf(
    event: ChainEvent,
    method: 'PureCreated' | 'PureKilled'
): EventRead<PureEvent> {
    if (!isProxy(event, method)) return null;
    const [pureField, spawnerField, proxyType, indexField] = event.data;
    const pure = keyOf(pureField);
    const spawner = keyOf(spawnerField);
    const index = countOf(indexField);
    if (!pure || !spawner || index === null || !proxyType) return 'unreadable';
    return { pure, spawner, proxyType, index };
}

/** `PureCreated { pure, who, proxy_type, disambiguation_index }`. */
export function pureCreatedOf(event: ChainEvent): EventRead<PureEvent> {
    return pureEventOf(event, 'PureCreated');
}

/** `PureKilled { pure, spawner, proxy_type, disambiguation_index }`. */
export function pureKilledOf(event: ChainEvent): EventRead<PureEvent> {
    return pureEventOf(event, 'PureKilled');
}

/** `ProxyRemoved { delegator, delegatee, proxy_type, delay }`. */
export function proxyRemovedOf(event: ChainEvent): EventRead<ProxyRemovedEvent> {
    if (!isProxy(event, 'ProxyRemoved')) return null;
    const [realField, delegateField, proxyType, delayField] = event.data;
    const real = keyOf(realField);
    const delegate = keyOf(delegateField);
    const delay = countOf(delayField);
    if (!real || !delegate || delay === null || !proxyType) return 'unreadable';
    return { real, delegate, proxyType, delay };
}

/** An announcement made: the call `delegate` may run for `real` once its delay has passed. */
export interface AnnouncedEvent {
    readonly real: PublicKeyHex;
    readonly delegate: PublicKeyHex;
    readonly callHash: string;
}

/** `Announced { real, proxy, call_hash }`. */
export function announcedOf(event: ChainEvent): EventRead<AnnouncedEvent> {
    if (!isProxy(event, 'Announced')) return null;
    const [realField, delegateField, callHash] = event.data;
    const real = keyOf(realField);
    const delegate = keyOf(delegateField);
    if (!real || !delegate || !callHash || !/^0x[0-9a-fA-F]{64}$/.test(callHash)) {
        return 'unreadable';
    }
    return { real, delegate, callHash: callHash.toLowerCase() };
}

/** The events of one kind that were read; an unreadable one is left out. */
export function readEvents<T>(read: EventRead<T>[]): T[] {
    return read.filter((entry): entry is T => entry !== null && entry !== 'unreadable');
}
