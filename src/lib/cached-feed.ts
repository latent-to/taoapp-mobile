/**
 * A cached feed: one kind of backend list — a wallet's latest trades, a subnet's holders —
 * kept per network, backend and owner, so a list that was seen once opens at once the next
 * time and refreshes itself quietly behind what is shown.
 *
 * The rules it keeps for every feed:
 *  — The key is the network's (genesis, or the custom session), the backend's, the feed's
 *    name and schema, and the owner's (an account, a subnet): data never crosses from one
 *    network, backend, account or subnet to another.
 *  — What is shown stays shown. A refresh replaces it only with newer data; a failed one
 *    leaves it on screen and says so (`failed`).
 *  — One request at a time per key and network session: a second ask while one is
 *    running waits on it — a forced one, until the network has been asked. A request from
 *    a session that went away — the network left and came back — publishes nothing, so a
 *    later ask runs its own instead of waiting on it.
 *  — Kept data is refreshed when it is older than `staleAfterMs`, or when asked to.
 *  — A disk feed restores its last good copy once per key and session (through
 *    `createLastGoodCache`, which writes only for a verified network); a memory feed keeps
 *    at most `memoryLimit` owners, dropping the least recently used that nothing is showing.
 *
 * Pure: no React. `useCachedFeed` is the thin hook screens read it through.
 */
import { createLastGoodCache, type LastGoodCache } from '@/src/lib/last-good-cache';
import {
    deleteCustomSessionEntries,
    isNetworkCacheScopeActive,
    networkCacheKey,
    registerCustomSessionCache,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';

export interface FeedState<T> {
    /** What to show: the latest data this key has, live or restored. */
    readonly data: T | null;
    /** When `data` was fetched. */
    readonly observedAt: number | null;
    /** A request for this key is running. */
    readonly loading: boolean;
    /** The latest request failed; `data`, if any, is the last good one. */
    readonly failed: boolean;
}

export const EMPTY_FEED_STATE: FeedState<never> = Object.freeze({
    data: null,
    observedAt: null,
    loading: false,
    failed: false,
});

/**
 * Nothing to show yet, and it is on its way — or about to be: the list draws its skeleton.
 * A failed first load asked for again (Retry) is on its way too, and says so at once
 * instead of leaving the failure standing until the answer comes.
 */
export const awaitsFirstData = (state: FeedState<unknown>): boolean =>
    state.data === null && (state.loading || !state.failed);

export interface CachedFeed<T> {
    keyFor(scope: NetworkCacheScope, owner: string | number): string;
    read(key: string): FeedState<T>;
    /** Whether this key has been asked for — loaded, loading or failed — and is still held. */
    holds(key: string): boolean;
    /**
     * Marks what this key holds as stale, so the next ask fetches however recently it was
     * fetched. What is shown stays shown until then.
     */
    expire(key: string): void;
    subscribe(key: string, listener: () => void): () => void;
    /**
     * Drops everything this feed holds for one owner — kept data, the in-flight slot, the
     * disk handles — and fences the key: continuations of work already running see the
     * fence and publish nothing, to memory or to disk. Listeners stay subscribed; a later
     * ask starts clean. For deleting an account (see account-cache-clear).
     */
    forgetOwner(owner: string | number): void;
    /**
     * Shows what is kept (restoring it from disk, once) and fetches when there is nothing
     * yet, when it is stale, or when `force` asks. Resolves when the key has settled.
     */
    sync(request: {
        key: string;
        scope: NetworkCacheScope;
        fetch: () => Promise<T>;
        force?: boolean;
    }): Promise<void>;
}

export const DEFAULT_STALE_AFTER_MS = 30_000;
export const DEFAULT_MEMORY_LIMIT = 20;

/** Every live feed, so one call can forget an owner across all of them. */
const feedRegistry = new Set<{ forgetOwner(owner: string | number): void }>();

/** Forgets one owner in every feed created in this process (see `forgetOwner`). */
export function forgetFeedOwnerEverywhere(owner: string | number): void {
    feedRegistry.forEach(feed => feed.forgetOwner(owner));
}

export function createCachedFeed<T>({
    name,
    schema,
    persistence,
    isData,
    staleAfterMs = DEFAULT_STALE_AFTER_MS,
    memoryLimit = DEFAULT_MEMORY_LIMIT,
    now = () => Date.now(),
    isScopeActive = isNetworkCacheScopeActive,
    lastGoodFor = (key, scope) => createLastGoodCache({ key, scope, isData }),
}: {
    /** Part of the key; one name per kind of list. */
    name: string;
    /** Bump when the shape of `T` changes: older copies are then never read. */
    schema: number;
    /** 'disk' keeps the last good copy across launches; 'memory' only for this run. */
    persistence: 'disk' | 'memory';
    /** Checks a copy restored from disk before it is shown. */
    isData: (value: unknown) => value is T;
    staleAfterMs?: number;
    /** Memory feeds: how many owners to keep. */
    memoryLimit?: number;
    now?: () => number;
    /** Test seam: which network scopes count as active. */
    isScopeActive?: (scope: NetworkCacheScope) => boolean;
    /** Test seam: the disk copy for a key. */
    lastGoodFor?: (key: string, scope: NetworkCacheScope) => LastGoodCache<T>;
}): CachedFeed<T> {
    // Insertion order is recency: a write moves the key to the end.
    const entries = new Map<string, FeedState<T>>();
    const listeners = new Map<string, Set<() => void>>();
    // The request on its way for a key, the network session it was asked in, and whether it
    // has gone to the network — until its disk copy is read, it may yet find it fresh.
    const inflight = new Map<
        string,
        { generation: number; run: Promise<void>; fetches: boolean }
    >();
    // Disk work belongs to a network session: a reconnect keeps the key but not the session.
    const slotOf = (key: string, scope: NetworkCacheScope) => `${key}#${scope.generation}`;
    const restores = new Map<string, Promise<void>>();
    // A fence per key: `forgetOwner` bumps it, and every continuation of work started
    // before the bump sees a different number and publishes nothing.
    const epochs = new Map<string, number>();
    const epochOf = (key: string) => epochs.get(key) ?? 0;
    // One disk copy per key and session, so it remembers what it last wrote.
    const lastGoods = new Map<string, LastGoodCache<T>>();
    const lastGood = (key: string, scope: NetworkCacheScope) => {
        const slot = slotOf(key, scope);
        let cache = lastGoods.get(slot);
        if (!cache) {
            cache = lastGoodFor(key, scope);
            lastGoods.set(slot, cache);
        }
        return cache;
    };

    // A custom session's data goes with the session.
    registerCustomSessionCache(sessionId => {
        deleteCustomSessionEntries(sessionId, entries, inflight, restores, lastGoods);
    });

    const read = (key: string): FeedState<T> =>
        (entries.get(key) as FeedState<T> | undefined) ?? EMPTY_FEED_STATE;

    const evict = () => {
        if (persistence !== 'memory') return;
        for (const key of entries.keys()) {
            if (entries.size <= memoryLimit) return;
            if (listeners.get(key)?.size || inflight.has(key)) continue;
            entries.delete(key);
        }
    };

    const write = (key: string, next: FeedState<T>) => {
        entries.delete(key);
        entries.set(key, next);
        evict();
        listeners.get(key)?.forEach(listener => listener());
    };

    const restore = (key: string, scope: NetworkCacheScope): Promise<void> => {
        if (persistence !== 'disk') return Promise.resolve();
        const slot = slotOf(key, scope);
        let pending = restores.get(slot);
        if (!pending) {
            const epoch = epochOf(key);
            pending = lastGood(key, scope)
                .load()
                .then(stored => {
                    if (epochOf(key) !== epoch) return;
                    // Live data that landed first is newer than the disk's copy.
                    if (!stored || !isScopeActive(scope) || read(key).data !== null) return;
                    write(key, { ...read(key), data: stored.data, observedAt: stored.observedAt });
                })
                .catch(() => undefined);
            restores.set(slot, pending);
        }
        return pending;
    };

    const isFresh = (state: FeedState<T>) =>
        state.data !== null && state.observedAt !== null && now() - state.observedAt < staleAfterMs;

    const sync: CachedFeed<T>['sync'] = async request => {
        const { key, scope, fetch, force = false } = request;
        if (!isScopeActive(scope)) return;
        const epoch = epochOf(key);
        // Only a request asked in this very session is waited on: one from a session
        // that went away publishes nothing, and waiting on it would leave the key empty.
        const running = inflight.get(key);
        if (running?.generation === scope.generation) {
            // A forced ask is met by a request that goes to the network. One still reading
            // the disk may find its copy fresh and stop there: wait for it, and if it did,
            // ask again — a pull always reaches the network.
            if (!force || running.fetches) return running.run;
            await running.run;
            if (epochOf(key) !== epoch) return;
            return running.fetches ? undefined : sync(request);
        }

        // Nothing to show yet: say so at once, before the disk is even read, so a
        // list never flashes "empty" while its kept copy is on its way.
        const before = read(key);
        if (before.data === null && !before.loading) write(key, { ...before, loading: true });

        const entry = { generation: scope.generation, run: Promise.resolve(), fetches: false };
        entry.run = (async () => {
            await restore(key, scope);
            if (epochOf(key) !== epoch || !isScopeActive(scope)) return;
            const current = read(key);
            if (!force && isFresh(current)) {
                if (current.loading) write(key, { ...current, loading: false });
                return;
            }
            if (!current.loading) write(key, { ...current, loading: true });
            entry.fetches = true;
            try {
                const data = await fetch();
                // The fence first: a forgotten key must reach neither memory nor disk.
                if (epochOf(key) !== epoch || !isScopeActive(scope)) return;
                write(key, { data, observedAt: now(), loading: false, failed: false });
                if (persistence === 'disk') {
                    void lastGood(key, scope)
                        .store(data)
                        .catch(() => undefined);
                }
            } catch {
                if (epochOf(key) !== epoch || !isScopeActive(scope)) return;
                write(key, { ...read(key), loading: false, failed: true });
            }
        })().finally(() => {
            // A newer request for this key, asked once the network came back, owns it.
            if (inflight.get(key) !== entry) return;
            inflight.delete(key);
            // A request whose network went away leaves the key idle, not spinning.
            const settled = read(key);
            if (settled.loading) write(key, { ...settled, loading: false });
        });
        inflight.set(key, entry);
        return entry.run;
    };

    const feed: CachedFeed<T> = {
        keyFor: (scope, owner) => networkCacheKey(scope, 'feed', name, `v${schema}`, owner),

        read,

        holds: key => entries.has(key),

        expire(key) {
            const current = entries.get(key);
            if (current && current.observedAt !== null)
                write(key, { ...current, observedAt: null });
        },

        forgetOwner(owner) {
            const suffix = `:${owner}`;
            const forgotten = new Set<string>();
            const forgetKey = (key: string) => {
                epochs.set(key, epochOf(key) + 1);
                entries.delete(key);
                inflight.delete(key);
                forgotten.add(key);
            };
            for (const key of [...entries.keys()]) if (key.endsWith(suffix)) forgetKey(key);
            for (const key of [...inflight.keys()]) if (key.endsWith(suffix)) forgetKey(key);
            // Disk slots carry the session generation: match on the part before it, and
            // fence their keys too — a restore may be the only thing running for a key.
            for (const map of [restores, lastGoods] as const) {
                for (const slot of [...map.keys()]) {
                    const key = slot.slice(0, slot.lastIndexOf('#'));
                    if (!key.endsWith(suffix)) continue;
                    epochs.set(key, epochOf(key) + 1);
                    map.delete(slot);
                    forgotten.add(key);
                }
            }
            // Listeners stay subscribed (the unsubscribe a mounted hook holds must keep
            // matching the set it joined — see subscribe), but they are told: a hook that
            // was showing `loading` re-reads EMPTY instead of spinning until some other
            // render happens by.
            for (const key of forgotten) listeners.get(key)?.forEach(listener => listener());
        },

        subscribe(key, listener) {
            let set = listeners.get(key);
            if (!set) {
                set = new Set();
                listeners.set(key, set);
            }
            set.add(listener);
            return () => {
                set.delete(listener);
                if (set.size === 0) listeners.delete(key);
                evict();
            };
        },

        sync,
    };
    feedRegistry.add(feed);
    return feed;
}
