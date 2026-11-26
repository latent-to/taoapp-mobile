/**
 * The one cache for an account's historical stake series, shared by the
 * portfolio card and the position sheet in both modes.
 *
 * Every key carries the verified network scope, so a network switch cannot
 * serve one chain's history under another's, and custom sessions dispose
 * their entries when they end (the Network Cache Invariant).
 */
import type { HistoricalStakeInfo } from '@/src/types/api';
import {
    captureNetworkCacheScope,
    deleteCustomSessionEntries,
    networkCacheKey,
    registerCustomSessionCache,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';

export class HistoricalStakeCache {
    private static cache = new Map<string, { data: HistoricalStakeInfo[]; timestamp: number }>();
    private static readonly TTL = 300_000;

    private static key(scope: NetworkCacheScope, coldkey: string) {
        return networkCacheKey(scope, 'historical-stake', coldkey);
    }

    /** Drops every scope's series for one account — for deleting that account. */
    static forgetColdkey(coldkey: string): void {
        for (const key of [...this.cache.keys()]) {
            if (key.split(':').at(-1) === coldkey) this.cache.delete(key);
        }
    }

    static get(coldkey: string, scope = captureNetworkCacheScope()): HistoricalStakeInfo[] | null {
        const cached = this.cache.get(this.key(scope, coldkey));
        if (!cached) return null;
        return cached.data;
    }

    static getByNetuid(
        coldkey: string,
        netuid: number,
        scope = captureNetworkCacheScope()
    ): HistoricalStakeInfo[] {
        const cached = this.cache.get(this.key(scope, coldkey));
        if (!cached) return [];
        return cached.data.filter(item => item.netuid === netuid);
    }

    static isStale(coldkey: string, scope = captureNetworkCacheScope()): boolean {
        const cached = this.cache.get(this.key(scope, coldkey));
        if (!cached) return true;
        return Date.now() - cached.timestamp > this.TTL;
    }

    static set(
        coldkey: string,
        data: HistoricalStakeInfo[],
        scope = captureNetworkCacheScope()
    ): void {
        this.cache.set(this.key(scope, coldkey), { data, timestamp: Date.now() });
    }

    static disposeCustomSession(sessionId: string): void {
        deleteCustomSessionEntries(sessionId, this.cache);
    }
}

registerCustomSessionCache(sessionId => HistoricalStakeCache.disposeCustomSession(sessionId));
