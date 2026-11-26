/**
 * Deleting an account deletes what was cached about it: the wallet snapshot and the
 * history feeds it accumulated, in every network scope and on every backend at once —
 * an account that is gone is gone on main and on a custom RPC alike.
 *
 * Order matters: memory and in-flight slots are fenced first (so a read that lands mid
 * cleanup publishes nothing), then queued disk writes are discarded, and only then the
 * disk is swept — twice, with a fresh key listing, to catch a write that slipped through
 * between the fence and the first sweep. A write that lands strictly after the second
 * sweep leaves an orphaned key: it is never read again (accepted residual). Known late
 * writers of that kind: a snapshot read that passed PortfolioContext's address guard
 * before the re-render, and HistoricalStakeCache.set from a still-mounted screen (memory
 * only, 5-minute TTL).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { forgetAccountRoutes } from './route-preferences';
import { forgetFeedOwnerEverywhere } from './cached-feed';
import { HistoricalStakeCache } from './historical-stake-cache';
import { discardPendingLastGoodWrites, forgetMemoryOnlyLastGoodEntries } from './last-good-cache';

/**
 * Whether a persisted cache key belongs to this account: the address appears as a whole
 * `:`-segment. Every account-scoped key ends in the address (snapshot `…:<addr>:schema-v2`
 * is the one with a suffix after it), ss58 never contains `:`, and no shared key carries
 * an address as a segment — the backend identity splits into `https`/`//host` pieces.
 */
export function isAccountScopedCacheKey(key: string, address: string): boolean {
    return key.split(':').includes(address);
}

export interface AccountCacheStorage {
    getAllKeys(): Promise<readonly string[]>;
    multiRemove(keys: readonly string[]): Promise<void>;
}

/** Test seam: the same cleanup against an injected key-value store. */
export function createAccountCacheClear(storage: AccountCacheStorage) {
    return async function clearAccountCaches(address: string): Promise<void> {
        // 1. Memory and in-flight slots, fenced: late continuations publish nothing.
        forgetFeedOwnerEverywhere(address);
        HistoricalStakeCache.forgetColdkey(address);
        forgetMemoryOnlyLastGoodEntries(key => isAccountScopedCacheKey(key, address));
        // 2. Writes already queued against the disk are discarded before they flush.
        discardPendingLastGoodWrites(key => isAccountScopedCacheKey(key, address));
        // 3 and 4. Sweep the disk, then once more with a fresh listing: a write that
        // passed its guards before step 2 may land between the listing and the remove.
        for (let pass = 0; pass < 2; pass++) {
            const keys = await storage.getAllKeys();
            const owned = keys.filter(key => isAccountScopedCacheKey(key, address));
            if (owned.length > 0) await storage.multiRemove(owned);
        }
    };
}

/** Clears every cache a deleted account left behind. See the module note for the order. */
export const clearAccountCaches = async (address: string): Promise<void> => {
    await createAccountCacheClear(AsyncStorage)(address);
    await forgetAccountRoutes(address);
};
