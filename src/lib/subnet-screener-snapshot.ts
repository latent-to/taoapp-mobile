import type { SubnetScreenerItem } from '@/src/types/api';
import { captureNetworkCacheScope, networkCacheKey } from './network-cache-scope';

/**
 * The screener the app already holds, published by PortfolioContext — the single
 * owner of that answer — for one-off lookups outside its tree: a notification tap or
 * a Savant subnet link finds its subnet here instead of re-downloading the whole
 * ~84 KB list on mobile data. Filed under the network it was read on (Network Cache
 * Invariant): read on another network, it is not there.
 */
let held: { readonly key: string; readonly items: readonly SubnetScreenerItem[] } | null = null;

export function publishSubnetScreenerSnapshot(items: readonly SubnetScreenerItem[]): void {
    held = { key: networkCacheKey(captureNetworkCacheScope()), items };
}

export function heldSubnetScreenerSnapshot(): readonly SubnetScreenerItem[] {
    return held !== null && held.key === networkCacheKey(captureNetworkCacheScope())
        ? held.items
        : [];
}
