/**
 * Whether a signature that ended a proxy or destroyed a pure lets this phone forget the row:
 * its receipt's events name the removal, and the account's proxy list read at
 * that block, once finalized, no longer holds it. Anything less — an event missing or
 * unreadable, a relation still listed — keeps the row: removing it on a guess would hide an
 * account that still exists. Pure.
 */
import type { AccountOperation, ProxyTriple } from './account-operation';
import { killedAccounts, removedRelations } from './call-dispatch';
import type { CallStructure } from './subtensor-call-decoder';
import {
    proxyRemovedOf,
    pureKilledOf,
    readEvents,
    type ChainEvent,
    type ProxyRemovedEvent,
} from './proxy-events';
import { publicKeyOf, type AccountProxies, type PublicKeyHex } from './proxy-relations';
import type { InclusionReceipt } from './subtensor-ws-client';

export type RemovalExpected =
    | { readonly kind: 'kill'; readonly pure: PublicKeyHex }
    | {
          readonly kind: 'give-up';
          readonly real: PublicKeyHex;
          readonly relations: readonly ProxyTriple[];
          /**
           * The keys here: none of them may be left a proxy of the real. Named where the call
           * that ran was not built from every relation to a key here (an announcement's).
           */
          readonly keysHere?: readonly PublicKeyHex[];
      }
    /** A relation its real ended from its Account details: the account stays. */
    | {
          readonly kind: 'revoke';
          readonly real: PublicKeyHex;
          readonly relations: readonly ProxyTriple[];
          readonly keysHere?: undefined;
      };

/** What a signature that ran now removes from the chain, for the row to go once it is final. */
export function removalExpectedOf(
    operation: AccountOperation,
    address: string
): RemovalExpected | null {
    switch (operation.op) {
        case 'kill-pure':
            return { kind: 'kill', pure: publicKeyOf(address) };
        case 'give-up-proxy':
            return { kind: 'give-up', real: publicKeyOf(address), relations: operation.relations };
        case 'remove-proxy':
            return {
                kind: 'revoke',
                real: publicKeyOf(address),
                relations: [
                    {
                        delegate: operation.delegate,
                        proxyType: operation.proxyType,
                        delay: operation.delay,
                    },
                ],
            };
        default:
            return null;
    }
}

const sameRelation = (a: ProxyTriple, b: ProxyTriple) =>
    a.delegate === b.delegate && a.proxyType === b.proxyType && a.delay === b.delay;

export function removalSettled(input: {
    readonly expected: RemovalExpected;
    readonly events: readonly ChainEvent[];
    /** The account's `Proxies` at the receipt's block, read once that block is finalized. */
    readonly finalized: AccountProxies | undefined;
}): boolean {
    const { expected, events, finalized } = input;
    if (!finalized) return false;
    if (expected.kind === 'kill') {
        const killed = events.map(pureKilledOf);
        if (killed.includes('unreadable')) return false;
        return (
            readEvents(killed).some(event => event.pure === expected.pure) &&
            finalized.relations.length === 0
        );
    }
    if (expected.relations.length === 0) return false;
    const removals = events.map(proxyRemovedOf);
    if (removals.includes('unreadable')) return false;
    const removed = readEvents(removals).filter(
        (event: ProxyRemovedEvent) => event.real === expected.real
    );
    return (
        expected.relations.every(
            relation =>
                removed.some(event => sameRelation(event, relation)) &&
                !finalized.relations.some(left => sameRelation(left, relation))
        ) && !finalized.relations.some(left => expected.keysHere?.includes(left.delegate) ?? false)
    );
}

/**
 * The relations a removal ended, as the chain settled them: each with its `ProxyRemoved` event,
 * and gone from the real's `Proxies` at that final block. None on anything unreadable — a row is
 * never forgotten on a guess.
 */
export function settledRemovedTriples(input: {
    readonly events: readonly ChainEvent[];
    readonly finalized: AccountProxies | undefined;
    readonly real: PublicKeyHex;
    readonly triples: readonly ProxyTriple[];
}): ProxyTriple[] {
    const { finalized } = input;
    if (!finalized) return [];
    const removals = input.events.map(proxyRemovedOf);
    if (removals.includes('unreadable')) return [];
    const removed = readEvents(removals).filter(event => event.real === input.real);
    return input.triples.filter(
        triple =>
            removed.some(event => sameRelation(event, triple)) &&
            !finalized.relations.some(left => sameRelation(left, triple))
    );
}

/**
 * What an announced call run from this phone removes that lets a row go: a pure row it
 * kills, and a proxy row whose relations to a key here it ends — that row only once no key here
 * is left its proxy. A call that ends only someone else's relation is a revoke, and the row
 * stays. Each as the account it is dispatched as, from the real the announcement runs for.
 */
export function announcedRemovals(input: {
    readonly structure: CallStructure;
    readonly real: PublicKeyHex;
    readonly pures: readonly PublicKeyHex[];
    readonly proxies: readonly PublicKeyHex[];
    readonly keysHere: readonly PublicKeyHex[];
}): RemovalExpected[] {
    const killed = killedAccounts(input.structure, input.real);
    const removed = removedRelations(input.structure, input.real);
    return [
        ...input.pures
            .filter(pure => killed.includes(pure))
            .map(pure => ({ kind: 'kill' as const, pure })),
        ...input.proxies.flatMap(real => {
            const relations = removed
                .filter(
                    relation => relation.real === real && input.keysHere.includes(relation.delegate)
                )
                .map(({ delegate, proxyType, delay }) => ({ delegate, proxyType, delay }));
            return relations.length > 0
                ? [{ kind: 'give-up' as const, real, relations, keysHere: input.keysHere }]
                : [];
        }),
    ];
}

/**
 * The relations of the account an announcement runs for that it ends, whatever that account's
 * kind: forgotten from this phone's records once settled, the account itself left as it is.
 */
export function announcedRevoke(
    structure: CallStructure,
    real: PublicKeyHex
): RemovalExpected | null {
    const relations = removedRelations(structure, real)
        .filter(relation => relation.real === real)
        .map(({ delegate, proxyType, delay }) => ({ delegate, proxyType, delay }));
    return relations.length > 0 ? { kind: 'revoke', real, relations } : null;
}

/** The pures here a multisig operation executed from this phone kills: each goes once final. */
export function executedKills(
    structure: CallStructure,
    multisig: PublicKeyHex,
    pures: readonly PublicKeyHex[]
): RemovalExpected[] {
    const killed = killedAccounts(structure, multisig);
    return pures.filter(pure => killed.includes(pure)).map(pure => ({ kind: 'kill', pure }));
}

export interface RemovalChain {
    readonly finalizedHeight: () => Promise<number>;
    readonly blockNumber: (blockHash: string) => Promise<number | null>;
    readonly blockHashAt: (height: number) => Promise<string | null>;
    readonly events: (receipt: InclusionReceipt) => Promise<readonly ChainEvent[]>;
    /** The account's proxy list on one block. */
    readonly proxiesAt: (blockHash: string) => Promise<AccountProxies | undefined>;
    readonly wait: (ms: number) => Promise<void>;
}

/** How often finality is asked about, and for how long, while the page waits on it. */
export const FINALITY_POLL_MS = 6_000;
export const FINALITY_WAIT_MS = 5 * 60_000;

/** What the chain said of a removal once its block was final: the verdict, and what it read. */
export interface RemovalVerdict {
    readonly settled: boolean;
    readonly events: readonly ChainEvent[];
    readonly finalized: AccountProxies | undefined;
    /** The receipt's block: what a relation forgotten here is settled at. */
    readonly height: number;
}

/**
 * Waits, while `current` holds, for the receipt's block to be finalized on the canonical chain,
 * then reads the verdict there (`removalSettled`). Null on anything short of it — the page
 * left, the block retracted, the wait run out — and the row stays.
 */
export async function awaitRemovalVerdict(
    chain: RemovalChain,
    input: {
        readonly expected: RemovalExpected;
        readonly receipt: InclusionReceipt;
        readonly current: () => boolean;
    }
): Promise<RemovalVerdict | null> {
    const { receipt, current } = input;
    const height = await chain.blockNumber(receipt.blockHash);
    if (height === null) return null;
    for (let waited = 0; ; waited += FINALITY_POLL_MS) {
        if (!current()) return null;
        if ((await chain.finalizedHeight()) >= height) break;
        if (waited >= FINALITY_WAIT_MS) return null;
        await chain.wait(FINALITY_POLL_MS);
    }
    if (!current()) return null;
    const canonical = await chain.blockHashAt(height);
    if (canonical?.toLowerCase() !== receipt.blockHash.toLowerCase()) return null;
    const [events, finalized] = await Promise.all([
        chain.events(receipt),
        chain.proxiesAt(receipt.blockHash),
    ]);
    return {
        settled: removalSettled({ expected: input.expected, events, finalized }),
        events,
        finalized,
        height,
    };
}

/**
 * What a removal's verdict leaves to do: the relations it ended that the chain settled, forgotten
 * from this phone's records whatever becomes of the account, and whether the account goes — for
 * a kill or a give-up settled in full; never for a revoke, which ends a delegate's relation.
 */
export function settledRemoval(
    expected: RemovalExpected,
    verdict: RemovalVerdict | null
): { readonly forget: ProxyTriple[]; readonly remove: boolean } {
    if (!verdict) return { forget: [], remove: false };
    return {
        forget:
            expected.kind === 'kill'
                ? []
                : settledRemovedTriples({
                      events: verdict.events,
                      finalized: verdict.finalized,
                      real: expected.real,
                      triples: expected.relations,
                  }),
        remove: verdict.settled && expected.kind !== 'revoke',
    };
}

/**
 * What a page says while a removal's verdict is waited for: an account that would go stays when
 * the page is left; a revoke ends a relation alone, and the account stays either way.
 */
export function settlingWords(removals: readonly Pick<RemovalExpected, 'kind'>[]): string {
    return removals.some(removal => removal.kind !== 'revoke')
        ? 'Waiting for it to be final. Leaving keeps the account here.'
        : 'Waiting for it to be final.';
}

/**
 * What the operation page does once a removal's verdict wait ends: nothing once it is left;
 * else the wait ends, and the row goes only on a verdict read on the network it was signed on —
 * another network in view cannot read it, and the account stays. Only a kill or a give-up takes
 * the account: a revoke ends a delegate's relation and the account stays.
 */
export function afterRemovalWait(state: {
    readonly open: boolean;
    readonly sameNetwork: boolean;
    readonly settled: boolean;
    readonly kind: RemovalExpected['kind'];
}): 'nothing' | 'stay' | 'finish' | 'remove' {
    if (!state.open) return 'nothing';
    if (!state.sameNetwork) return 'stay';
    return state.settled && state.kind !== 'revoke' ? 'remove' : 'finish';
}
