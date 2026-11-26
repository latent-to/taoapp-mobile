/**
 * Where this phone keeps the proxy relations of each network: a durable network's under
 * its genesis on disk, a node kept until you leave in memory for its session. Synced from the
 * Pending read, which reads every wallet account's proxies already; a relation gone from the chain
 * is kept as Not found until it is forgotten — by the person, or by a removal settled here.
 *
 * Every write runs in one queue and checks its network again right before it writes: a read that
 * adds or flips rows needs a network it may write (`canWriteNetworkCacheScope`); a forgetting needs
 * only that its network is still the one in view, so a socket drop never refuses a removal settled
 * here. What a read saw, when, and what was removed since live in memory only. Rows that do not
 * read are kept as they are, for the backup.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    canWriteNetworkCacheScope,
    captureNetworkCacheScope,
    recordPlacesOf,
    durableTokenOf,
    isDurableToken,
    isNetworkCacheScopeActive,
    registerCustomSessionCache,
    storageKeyOf,
    type NetworkCacheScope,
    type StorageTarget,
} from './network-cache-scope';
import {
    accountKeyOf,
    applyRelationsRead,
    consentKeyOf,
    isRelationshipRow,
    relationshipKey,
    syncedTuple,
    tupleKey,
    type ChainRelation,
    type ProxyRelationshipRow,
    type RelationsRead,
} from './proxy-relationships';
import { publicKeyOf, readRealPaysFeeConsents, type PinnedStateReader } from './proxy-relations';
import { signerDescriptorOf } from './signer-descriptor';
import { getShownDevAccounts, switchedOnDevAddresses } from './dev-accounts';
import { assertWalletListReads, getDurableWallets, getWallets, isSessionRow } from './wallet-store';
import { forgetAccountRecords, loadRecoveryPackage, NotKeptError } from './wallet-recovery-store';
import { unownedRelations } from './wallet-recovery';
import type { PendingView } from './pending-center';
import type { StoredWallet } from '@/src/types/wallet';

export const PROXY_RELATIONS_KEY = '@taoapp:proxy_relations';

/** How long a sync, and apart from it a read of who pays the fees, stands before another. */
export const RELATIONS_TTL_MS = 5 * 60 * 1000;

/** Each durable network's rows, by genesis, as stored: rows that do not read included. */
export type RelationsByGenesis = Record<string, unknown[]>;

/** The stored relations exist but do not read: nothing is written over them. */
export class UnreadableRelationsError extends Error {
    constructor() {
        super('The proxy records on this phone could not be read.');
        this.name = 'UnreadableRelationsError';
    }
}

/** One relation, as a removal names it (the event's hex keys or addresses alike). */
export interface RelationNamed {
    readonly real: string;
    readonly delegate: string;
    readonly proxyType: string;
    readonly delay: number;
}

// ------------------------------------------------------------------------------------------
// What is kept
// ------------------------------------------------------------------------------------------

/** The stored rows, by genesis; what the key holds that is not a list of rows rides along. */
let durable: RelationsByGenesis | null = null;
let durableOther: Record<string, unknown> = {};
let unreadable = false;
let loading: Promise<void> | null = null;
/** A memory-only session's rows, by `storageKeyOf` its scope. */
const sessions = new Map<string, unknown[]>();

const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());

/** Told when the rows change, and when they are first loaded. */
export function subscribeRelationships(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function take(json: string | null): void {
    durable = {};
    durableOther = {};
    if (!json) return;
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch {
        unreadable = true;
        return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        unreadable = true;
        return;
    }
    for (const [genesis, rows] of Object.entries(parsed as Record<string, unknown>)) {
        if (Array.isArray(rows)) durable[genesis] = rows;
        else durableOther[genesis] = rows;
    }
}

/** Reads the key once; a read that fails is tried again next time, nothing written meanwhile. */
function load(): Promise<void> {
    loading ??= AsyncStorage.getItem(PROXY_RELATIONS_KEY).then(
        json => {
            take(json);
            changed();
        },
        error => {
            loading = null;
            throw error;
        }
    );
    return loading;
}

/**
 * Resolves once the stored rows are read; rejects while they cannot be — a count made then would
 * say none were kept.
 */
export async function relationsLoaded(): Promise<void> {
    await load();
    if (unreadable) throw new UnreadableRelationsError();
}

/** Where a network's relations are kept: its genesis on disk, or its session in memory. */
export function relationsTokenOf(scope: NetworkCacheScope): StorageTarget {
    return scope.persistence === 'memory-only' ? scope : durableTokenOf(scope.genesisHash);
}

function rowsAt(token: StorageTarget): unknown[] {
    if (isDurableToken(token)) return durable?.[token.genesisHash] ?? [];
    return sessions.get(storageKeyOf(token)) ?? [];
}

/**
 * The rows a network shows now — those that read. Starts the load the first time; subscribers
 * hear when it lands.
 */
export function relationshipsNow(token: StorageTarget): ProxyRelationshipRow[] {
    if (durable === null) void load().catch(() => undefined);
    return rowsAt(token).filter(isRelationshipRow);
}

// ------------------------------------------------------------------------------------------
// A pure's controllers, as the chain holds them
// ------------------------------------------------------------------------------------------

/**
 * Each durable network's pures and their proxies, as the Pending read last found them: kept
 * between launches as the extension keeps its chain cache (`vault-manager.ts`
 * `persistProxyRelationshipsCache`), never in a backup — the chain is read again for them.
 */
export const PURE_CONTROLLERS_KEY = '@taoapp:pure_controllers';

type PureControllers = Record<string, readonly ChainRelation[]>;

/** By genesis; a value that does not read is a cache the next read fills again. */
let pureDurable: Record<string, PureControllers> | null = null;
let pureLoading: Promise<void> | null = null;
/** A memory-only session's, by `storageKeyOf` its scope. */
const pureSessions = new Map<string, PureControllers>();

function loadPures(): Promise<void> {
    pureLoading ??= AsyncStorage.getItem(PURE_CONTROLLERS_KEY).then(
        json => {
            pureDurable = {};
            let parsed: unknown = {};
            try {
                parsed = json ? JSON.parse(json) : {};
            } catch {
                parsed = {};
            }
            // Only what reads as a pure's relations is taken; anything else is left for the
            // next read to fill again.
            if (isRecord(parsed)) {
                for (const [genesis, pures] of Object.entries(parsed)) {
                    if (!isRecord(pures)) continue;
                    const kept: Record<string, readonly ChainRelation[]> = {};
                    for (const [pure, relations] of Object.entries(pures)) {
                        if (Array.isArray(relations) && relations.every(isChainRelation)) {
                            kept[pure] = relations;
                        }
                    }
                    pureDurable[genesis] = kept;
                }
            }
            changed();
        },
        error => {
            pureLoading = null;
            throw error;
        }
    );
    return pureLoading;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isChainRelation = (value: unknown): value is ChainRelation =>
    isRecord(value) &&
    typeof value.delegate === 'string' &&
    typeof value.proxyType === 'string' &&
    typeof value.delay === 'number';

function puresAt(token: StorageTarget): PureControllers {
    if (isDurableToken(token)) return pureDurable?.[token.genesisHash] ?? {};
    return pureSessions.get(storageKeyOf(token)) ?? {};
}

async function storePures(token: StorageTarget, pures: PureControllers): Promise<void> {
    if (!isDurableToken(token)) {
        pureSessions.set(storageKeyOf(token), pures);
    } else {
        const next = { ...pureDurable, [token.genesisHash]: pures };
        if (Object.keys(pures).length === 0) delete next[token.genesisHash];
        await AsyncStorage.setItem(PURE_CONTROLLERS_KEY, JSON.stringify(next));
        pureDurable = next;
    }
    changed();
}

/**
 * The pures' controllers a network shows now, by pure account. Starts the load the first time;
 * subscribers hear when it lands.
 */
export function pureControllersNow(token: StorageTarget): PureControllers {
    if (pureDurable === null) void loadPures().catch(() => undefined);
    return puresAt(token);
}

/** The relations as a pure's badge counts them: what changes the mark, nothing else. */
const controllerSet = (pure: string, relations: readonly ChainRelation[]): string =>
    relations
        .map(relation => tupleKey(pure, relation.delegate, relation.proxyType, relation.delay))
        .filter((tuple): tuple is string => tuple !== null)
        .sort()
        .join(',');

/**
 * A Pending read's pures, kept for their badges: only a pure still on this phone and not removed
 * since the read began, and only a read at or past the last one applied or a removal settled for
 * it (`appliedAt`), so a removed controller never comes back from a read begun before. Written
 * whatever the relations kept here read like, and only when what a badge counts moved.
 */
function syncPureControllers(
    scope: NetworkCacheScope,
    reads: readonly PendingRelations[],
    startedAt: number
): Promise<void> {
    if (reads.length === 0) return Promise.resolve();
    return inQueue(async () => {
        await loadPures();
        const token = relationsTokenOf(scope);
        const key = storageKeyOf(token);
        const here = new Set(
            [...(await getWallets()), ...getShownDevAccounts()]
                .map(wallet => accountKeyOf(wallet.address))
                .filter(Boolean)
        );
        if (!canWriteNetworkCacheScope({ scope })) return;
        const applied = { ...(appliedAt.get(key) ?? {}) };
        const before = puresAt(token);
        const next: Record<string, readonly ChainRelation[]> = { ...before };
        let moved = false;
        for (const read of reads) {
            const pure = accountKeyOf(read.real);
            if (pure === null || !here.has(pure)) continue;
            if ((removedAt.get(removalKey(placeOf(key), pure)) ?? -1) > startedAt) continue;
            if (applied[pure] !== undefined && read.block < applied[pure]) continue;
            applied[pure] = read.block;
            const relations = read.relations.map(({ delegate, proxyType, delay }) => ({
                delegate,
                proxyType,
                delay,
            }));
            if (controllerSet(pure, relations) === controllerSet(pure, before[pure] ?? []))
                continue;
            moved = true;
            if (relations.length > 0) next[pure] = relations;
            else delete next[pure];
        }
        appliedAt.set(key, applied);
        if (moved) await storePures(token, next);
    });
}

// ------------------------------------------------------------------------------------------
// What a read saw, in memory
// ------------------------------------------------------------------------------------------

/** Per token and real account: the block of the read last applied, or a removal settled. */
const appliedAt = new Map<string, Record<string, number>>();
/** Per token and relation: the highest block a read held it at. Never set by an import. */
const seenAt = new Map<string, Map<string, number>>();
const attemptedAt = new Map<string, number>();
const consentsAttemptedAt = new Map<string, number>();
/**
 * Per token, real accounts whose fee consents the next sync reads whatever the clock: until a
 * read at or past the block the change landed in, when that is known.
 */
const consentsDue = new Map<string, Map<string, number>>();
/**
 * When an account was removed from this phone, on `relationsEpoch`'s count: keyed by where it
 * went from — every durable network together, or one session — and the account.
 */
const removedAt = new Map<string, number>();
let epoch = 0;
const DURABLE = 'durable';
/** Where a store key's rows live: one session (its own key), or the durable networks. */
const placeOf = (key: string): string => (key.startsWith('custom:') ? key : DURABLE);
const removalKey = (place: string, account: string) => `${place}|${account}`;

/** A count that only rises: captured before a read, it tells what was removed during it. */
export function relationsEpoch(): number {
    return epoch;
}

registerCustomSessionCache(sessionId => {
    const prefix = `custom:${sessionId}:`.toLowerCase();
    let dropped = false;
    for (const map of [sessions, pureSessions]) {
        for (const key of [...map.keys()]) {
            if (!key.startsWith(prefix)) continue;
            map.delete(key);
            dropped = true;
        }
    }
    for (const map of [
        appliedAt,
        seenAt,
        attemptedAt,
        consentsAttemptedAt,
        consentsDue,
        removedAt,
    ]) {
        for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
    }
    if (dropped) changed();
});

/**
 * The next sync on this network reads this real account's fee consents, whatever the clock —
 * every sync until one reads at `fromBlock` or past it, when the change landed there.
 */
export function markConsentsDue(scope: NetworkCacheScope, real: string, fromBlock = 0): void {
    const account = accountKeyOf(real);
    if (account === null) return;
    const key = storageKeyOf(relationsTokenOf(scope));
    const due = consentsDue.get(key) ?? new Map<string, number>();
    due.set(account, Math.max(due.get(account) ?? 0, fromBlock));
    consentsDue.set(key, due);
}

// ------------------------------------------------------------------------------------------
// Writes
// ------------------------------------------------------------------------------------------

let queue: Promise<unknown> = Promise.resolve();

function inQueue<T>(write: () => Promise<T>): Promise<T> {
    const run = queue.then(write);
    queue = run.catch(() => undefined);
    return run;
}

/** Writes the durable rows, keeping what the key held that is not rows. */
async function writeDurable(next: RelationsByGenesis): Promise<void> {
    if (unreadable) throw new UnreadableRelationsError();
    await AsyncStorage.setItem(PROXY_RELATIONS_KEY, JSON.stringify({ ...durableOther, ...next }));
    durable = next;
    changed();
}

/** Writes one network's rows where they are kept. */
async function store(token: StorageTarget, rows: unknown[]): Promise<void> {
    if (!isDurableToken(token)) {
        sessions.set(storageKeyOf(token), rows);
        changed();
        return;
    }
    const next = { ...durable, [token.genesisHash]: rows };
    if (rows.length === 0) delete next[token.genesisHash];
    await writeDurable(next);
}

/**
 * Applies a Pending read's relations. A read is applied only for a real account still on this
 * phone when it is written, and `startedAt` — `relationsEpoch()` taken before the read began —
 * keeps out a proxy removed since: neither added nor marked. Nothing is written on a network left
 * meanwhile, or not written to now.
 */
export function syncRelationships(
    scope: NetworkCacheScope,
    reads: readonly RelationsRead[],
    startedAt: number
): Promise<void> {
    return inQueue(async () => {
        await load();
        const token = relationsTokenOf(scope);
        const key = storageKeyOf(token);
        // The accounts on this phone: those kept and the dev accounts shown — a relation is a
        // relation whatever account names it, kept and backed up alike; the person adds and
        // removes them (2026-10-30).
        const here = new Set(
            [...(await getWallets()), ...getShownDevAccounts()]
                .map(wallet => accountKeyOf(wallet.address))
                .filter(Boolean)
        );
        // Right before the write, past every wait: a network left meanwhile gets nothing.
        if (!canWriteNetworkCacheScope({ scope })) return;
        const removedSince = (address: unknown) => {
            const account = accountKeyOf(address);
            return (
                account !== null &&
                (removedAt.get(removalKey(placeOf(key), account)) ?? -1) > startedAt
            );
        };
        const live = reads
            .filter(read => here.has(accountKeyOf(read.real)) && !removedSince(read.real))
            .map(read => ({
                ...read,
                relations: read.relations.filter(relation => !removedSince(relation.delegate)),
            }));
        const rows = rowsAt(token);
        const before = appliedAt.get(key) ?? {};
        const out = applyRelationsRead(rows, live, before, Date.now());
        // A removed proxy's stored rows stay as they are, in place: neither found nor Not found.
        const next = out.rows.map((row, at) =>
            at < rows.length &&
            syncedTuple(rows[at]) !== null &&
            removedSince((rows[at] as ProxyRelationshipRow).delegateAddress)
                ? rows[at]
                : row
        );
        appliedAt.set(key, out.appliedAt);
        const seen = seenAt.get(key) ?? new Map<string, number>();
        for (const read of live) {
            const real = accountKeyOf(read.real);
            if (real === null) continue;
            if (before[real] !== undefined && read.block < before[real]) continue;
            for (const relation of read.relations) {
                const tuple = tupleKey(real, relation.delegate, relation.proxyType, relation.delay);
                if (tuple !== null) seen.set(tuple, Math.max(seen.get(tuple) ?? 0, read.block));
            }
            const due = consentsDue.get(key)?.get(real);
            if (read.consenting !== null && due !== undefined && read.block >= due) {
                consentsDue.get(key)?.delete(real);
            }
        }
        seenAt.set(key, seen);
        const moved = next.length !== rows.length || next.some((row, at) => row !== rows[at]);
        if (moved) await store(token, next);
    });
}

/**
 * A relation this phone removed, settled at `settledBlock`: deleted, unless a read after that
 * block held it again. Who pays its fees is read again: the chain clears it for the whole pair.
 */
export function forgetRelationship(
    scope: NetworkCacheScope,
    relation: RelationNamed,
    settledBlock: number
): Promise<void> {
    const tuple = tupleKey(relation.real, relation.delegate, relation.proxyType, relation.delay);
    const real = accountKeyOf(relation.real);
    if (tuple === null || real === null) return Promise.resolve();
    return inQueue(async () => {
        await load();
        if (!isNetworkCacheScopeActive(scope)) return;
        const token = relationsTokenOf(scope);
        const key = storageKeyOf(token);
        const applied = appliedAt.get(key) ?? {};
        appliedAt.set(key, { ...applied, [real]: Math.max(applied[real] ?? 0, settledBlock) });
        markConsentsDue(scope, real, settledBlock);
        if ((seenAt.get(key)?.get(tuple) ?? -1) > settledBlock) return;
        const rows = rowsAt(token);
        const kept = rows.filter(row => syncedTuple(row) !== tuple);
        if (kept.length !== rows.length) await store(token, kept);
    });
}

/** A Not found relation the person forgets; one a read found again is kept. */
export function forgetNotFoundRelationship(
    scope: NetworkCacheScope,
    relation: RelationNamed
): Promise<void> {
    const tuple = tupleKey(relation.real, relation.delegate, relation.proxyType, relation.delay);
    if (tuple === null) return Promise.resolve();
    return inQueue(async () => {
        await load();
        if (!isNetworkCacheScopeActive(scope)) return;
        const token = relationsTokenOf(scope);
        const rows = rowsAt(token);
        const kept = rows.filter(
            row => syncedTuple(row) !== tuple || (row as ProxyRelationshipRow).verified !== false
        );
        if (kept.length !== rows.length) await store(token, kept);
    });
}

/**
 * An account removed from this phone: every relation naming it, on either side, goes — on every
 * durable network for `'durable'` (the extension's `removeAccountFromVault`), in that session
 * alone for a memory-only scope. A read begun before is not let write them back.
 */
export function forgetRelationshipsNaming(
    address: string,
    where: 'durable' | NetworkCacheScope
): Promise<void> {
    const account = accountKeyOf(address);
    if (account === null) return Promise.resolve();
    const session = where !== 'durable' && where.persistence === 'memory-only' ? where : null;
    // What any read saw of it is forgotten where it went from alone: a session's row leaves
    // the durable networks' bookkeeping as it was, and the other way round.
    const place = session ? storageKeyOf(session) : DURABLE;
    epoch += 1;
    removedAt.set(removalKey(place, account), epoch);
    // By its addresses alone, as the extension drops them: a row naming it that does not read
    // otherwise leaves with it too, never carried into every later backup.
    const names = (row: unknown) =>
        typeof row === 'object' &&
        row !== null &&
        (accountKeyOf((row as { realAddress?: unknown }).realAddress) === account ||
            accountKeyOf((row as { delegateAddress?: unknown }).delegateAddress) === account);
    return inQueue(async () => {
        // Its own controllers, as a pure, go before anything that may refuse below: they are
        // the chain's, kept for its badge, whatever the relations kept here read like — and
        // their cache failing never holds back forgetting the relations.
        try {
            await loadPures();
            if (session) {
                const pures = puresAt(session);
                if (pures[account] && isNetworkCacheScopeActive(session)) {
                    const { [account]: _gone, ...rest } = pures;
                    await storePures(session, rest);
                }
            } else {
                for (const [genesis, pures] of Object.entries(pureDurable ?? {})) {
                    if (!pures[account]) continue;
                    const { [account]: _gone, ...rest } = pures;
                    await storePures(durableTokenOf(genesis), rest);
                }
            }
        } catch (error) {
            console.warn('[relations] pure controllers not forgotten:', error);
        }
        await load();
        for (const [key, applied] of appliedAt) {
            if (placeOf(key) !== place || applied[account] === undefined) continue;
            const { [account]: _gone, ...rest } = applied;
            appliedAt.set(key, rest);
        }
        for (const [key, seen] of seenAt) {
            if (placeOf(key) !== place) continue;
            for (const tuple of [...seen.keys()]) {
                const [real, delegate] = tuple.split(':');
                if (real === account || delegate === account) seen.delete(tuple);
            }
        }
        if (session) {
            if (!isNetworkCacheScopeActive(session)) return;
            const rows = rowsAt(session);
            const kept = rows.filter(row => !names(row));
            if (kept.length !== rows.length) await store(session, kept);
            return;
        }
        if (unreadable) throw new UnreadableRelationsError();
        const next: RelationsByGenesis = {};
        let moved = false;
        for (const [genesis, rows] of Object.entries(durable ?? {})) {
            const kept = rows.filter(row => !names(row));
            moved ||= kept.length !== rows.length;
            if (kept.length > 0) next[genesis] = kept;
        }
        if (moved) await writeDurable(next);
    });
}

/**
 * Dev accounts switched off leave this phone as any account removed does (2026-10-30):
 * their records go with them — what is kept about the account (`forgetAccountRecords`), then its
 * proxy relations — on every stored network, and in the session in view, unless a row of the
 * same address keeps them (`recordPlacesOf`).
 */
export async function forgetDevAccountsRecords(addresses: readonly string[]): Promise<void> {
    const listed = await getWallets();
    const stored = new Set((await getDurableWallets()).map(wallet => wallet.id));
    let scope: NetworkCacheScope | null = null;
    try {
        scope = captureNetworkCacheScope();
    } catch {
        scope = null;
    }
    for (const address of addresses) {
        const left = listed.filter(
            wallet => accountKeyOf(wallet.address) === accountKeyOf(address)
        );
        const places = recordPlacesOf({
            sessionRow: false,
            storedLeft: left.some(wallet => stored.has(wallet.id)),
            sessionLeft: left.some(wallet => isSessionRow(wallet.id)),
            devLeft: false,
            scope,
        });
        for (const where of places) {
            // A session that ended meanwhile took what it kept with it: nothing to forget there.
            await forgetAccountRecords(address, where).catch(error => {
                if (!(error instanceof NotKeptError) || where === 'durable') throw error;
            });
        }
        for (const where of places) await forgetRelationshipsNaming(address, where);
    }
}

/** Every durable network's rows as stored, those that do not read included, for a backup. */
export async function relationshipsForExport(): Promise<RelationsByGenesis> {
    await load();
    if (unreadable) throw new UnreadableRelationsError();
    return { ...durable };
}

const sameRow = (row: unknown): string => JSON.stringify(row) ?? 'undefined';

/**
 * A backup's rows taken in, network by network. A `proxy` row whose relation is kept here
 * already, or came earlier in the file, is left out; every other row — another kind, or one that
 * does not read — is kept as it is.
 */
export function importRelationships(
    byGenesis: Readonly<Record<string, readonly unknown[]>>
): Promise<void> {
    return inQueue(async () => {
        await load();
        if (unreadable) throw new UnreadableRelationsError();
        const next: RelationsByGenesis = { ...durable };
        let moved = false;
        for (const [spelled, incoming] of Object.entries(byGenesis)) {
            const genesis = spelled.toLowerCase();
            const rows = [...(next[genesis] ?? [])];
            // A row kept here wins over the file's of the same relation, whatever its kind; one
            // that does not read is taken again only when it is not here already, as it is.
            const keys = new Set(rows.map(relationshipKey).filter(key => key !== null));
            const verbatim = new Set(rows.filter(row => !isRelationshipRow(row)).map(sameRow));
            for (const row of incoming) {
                const key = relationshipKey(row);
                if (key !== null ? keys.has(key) : verbatim.has(sameRow(row))) continue;
                // Within the file, only a `proxy` relation comes once.
                if (key !== null && syncedTuple(row) !== null) keys.add(key);
                rows.push(row);
                moved = true;
            }
            if (rows.length > 0) next[genesis] = rows;
        }
        if (moved) await writeDurable(next);
    });
}

// ------------------------------------------------------------------------------------------
// From the Pending read
// ------------------------------------------------------------------------------------------

/** One account's relations as the Pending read gave them, at its block. */
export interface PendingRelations {
    readonly real: string;
    readonly block: number;
    readonly relations: readonly ChainRelation[];
}

/**
 * The relations a Pending read gives the sync: every account's own as a real, and a
 * pure's apart — its proxies are its controllers, kept for its badge, never as relations of its
 * own — and none from a read made on another network than the one it would be kept for.
 */
export function pendingRelationsOf(
    wallets: readonly StoredWallet[],
    views: ReadonlyMap<string, Pick<PendingView, 'account' | 'blockNumber' | 'relations'>>,
    readOn: string,
    scope: NetworkCacheScope
): { readonly reals: PendingRelations[]; readonly pures: PendingRelations[] } | null {
    if (readOn.toLowerCase() !== scope.genesisHash.toLowerCase()) return null;
    const reals: PendingRelations[] = [];
    const pures: PendingRelations[] = [];
    for (const wallet of wallets) {
        const view = views.get(publicKeyOf(wallet.address));
        if (!view) continue;
        const read = { real: view.account, block: view.blockNumber, relations: view.relations };
        (signerDescriptorOf(wallet)?.kind === 'pure_proxy' ? pures : reals).push(read);
    }
    return { reals, pures };
}

/** A Pending read is about to start: the sync clock runs from here, read or not. */
export function relationsAttempted(scope: NetworkCacheScope): void {
    attemptedAt.set(storageKeyOf(relationsTokenOf(scope)), Date.now());
}

/**
 * Syncs a Pending read: who pays the fees is read, in one batch, only for real accounts whose
 * relations changed, whose consents are due, or all of them when its clock ran out or on a pull.
 */
export async function syncFromPendingRead(
    scope: NetworkCacheScope,
    reader: PinnedStateReader,
    read: {
        readonly reals: readonly PendingRelations[];
        readonly pures: readonly PendingRelations[];
    },
    startedAt: number,
    /** Asked once the read is in: a pull made while it ran forces the consents too. */
    forcedNow: () => boolean
): Promise<void> {
    let pulled: boolean | null = null;
    const forced = () => (pulled ??= forcedNow());
    // The pures' controllers first, whatever the relations kept here read like; their cache
    // failing never holds the relations back.
    await syncPureControllers(scope, read.pures, startedAt).catch(error =>
        console.warn('[relations] pure controllers not kept:', error)
    );
    const accounts = read.reals;
    await load();
    const token = relationsTokenOf(scope);
    // Nothing can be written over rows that do not read: no consents read for them either.
    if (isDurableToken(token) && unreadable) return;
    const key = storageKeyOf(token);
    const stored = rowsAt(token);
    const due = consentsDue.get(key);
    const known = (real: string) =>
        new Set(
            stored
                .filter(
                    row =>
                        syncedTuple(row) !== null &&
                        (row as ProxyRelationshipRow).verified !== false &&
                        accountKeyOf((row as ProxyRelationshipRow).realAddress) === real
                )
                .map(syncedTuple)
        );
    const stale = Date.now() - (consentsAttemptedAt.get(key) ?? 0) > RELATIONS_TTL_MS;
    const wanted = accounts.filter(account => {
        const real = accountKeyOf(account.real);
        if (real === null) return false;
        if (forced() || stale || due?.has(real)) return true;
        const read = new Set(
            account.relations
                .filter(relation => accountKeyOf(relation.delegate) !== real)
                .map(relation =>
                    tupleKey(real, relation.delegate, relation.proxyType, relation.delay)
                )
                .filter(tuple => tuple !== null)
        );
        const had = known(real);
        return read.size !== had.size || [...read].some(tuple => !had.has(tuple));
    });
    let consents: ReadonlySet<string> | null = null;
    const pairs = wanted.flatMap(account =>
        account.relations.map(relation => ({ real: account.real, delegate: relation.delegate }))
    );
    if (pairs.length > 0) {
        consentsAttemptedAt.set(key, Date.now());
        consents = await readRealPaysFeeConsents(reader, pairs).then(
            ids =>
                new Set(
                    [...ids].flatMap(id => {
                        const [real, delegate] = id.split(':');
                        const consent = consentKeyOf(real, delegate);
                        return consent === null ? [] : [consent];
                    })
                ),
            () => null
        );
    }
    const asked = new Set(wanted.map(account => account.real));
    await syncRelationships(
        scope,
        accounts.map(account => ({
            ...account,
            consenting: asked.has(account.real) ? consents : null,
        })),
        startedAt
    );
}

/**
 * The Pending readers whose screens are focused now: asked in turn, the first that has accounts
 * to read reads again.
 */
const readers = new Set<() => boolean>();

/** A Pending reader, there while its screen is focused; it says whether it took the read. */
export function registerRelationsReader(readAgain: () => boolean): () => void {
    readers.add(readAgain);
    return () => {
        readers.delete(readAgain);
    };
}

/**
 * Asked on the Wallet's focus, a network change and the app's return: a read through a focused
 * Pending reader, once the last attempt on the network in view is older than the sync clock.
 */
export function syncRelationshipsDue(scope: NetworkCacheScope): void {
    const last = attemptedAt.get(storageKeyOf(relationsTokenOf(scope))) ?? 0;
    if (Date.now() - last < RELATIONS_TTL_MS) return;
    for (const readAgain of readers) if (readAgain()) return;
}

/**
 * The unowned sweep's relations half: removes the durable rows no side of which is a stored row,
 * a dev account switched on or a kept definition — the readable-sided always, the unreadable-sided
 * only when asked. Wallets and the package are re-read inside this store's own queue; an unreadable
 * store refuses, written nothing.
 */
async function judgeUnownedRelations() {
    await load();
    if (unreadable) throw new UnreadableRelationsError();
    await assertWalletListReads();
    const wallets = await getWallets();
    const stored = [...wallets.map(wallet => wallet.address), ...(await switchedOnDevAddresses())];
    const pkg = await loadRecoveryPackage();
    return unownedRelations(durable ?? {}, pkg, stored);
}

/** The page's counts, judged exactly as the sweep will judge: same owners, same stores. */
export function countUnownedRelations(): Promise<{ orphaned: number; unreadable: number }> {
    return inQueue(async () => (await judgeUnownedRelations()).counts);
}

export function dropUnownedRelations(
    includeUnreadable: boolean
): Promise<{ orphaned: number; unreadable: number }> {
    return inQueue(async () => {
        const judged = await judgeUnownedRelations();
        const removed = {
            orphaned: judged.counts.orphaned,
            unreadable: includeUnreadable ? judged.counts.unreadable : 0,
        };
        if (removed.orphaned + removed.unreadable === 0) return removed;
        const swept = judged.swept(includeUnreadable);
        const next: RelationsByGenesis = {};
        for (const [genesis, rows] of Object.entries(swept)) {
            if (rows.length > 0) next[genesis] = [...rows];
        }
        await writeDurable(next);
        return removed;
    });
}
