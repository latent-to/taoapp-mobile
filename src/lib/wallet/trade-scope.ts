/**
 * A trade offered on one account and network never runs on another.
 *
 * A row opens its Buy/Sell on the account and network shown at that moment; by the time a
 * pane is tapped, the person may have switched account, or the network under the app may
 * have changed. The guard holds what the row was opened on and lets the action through only
 * if both are still the active ones — the network compared exactly as the position sheet
 * compares it (`isNetworkCacheScopeActive`), plus the account.
 */
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';

export interface TradeScopeGuard {
    /** A row opened now, on `address`: hold what it was offered on. */
    open(address: string | null): void;
    /** What was held no longer applies (the list moved on); the next action is a fresh one. */
    forget(): void;
    /**
     * Whether an action taken now, on `address`, acts on what was offered. Spends the hold. An
     * action with nothing held — taken the moment it was offered — is always its own scope.
     */
    allows(address: string | null): boolean;
}

export function createTradeScopeGuard(): TradeScopeGuard {
    let held: { address: string | null; network: NetworkCacheScope } | null = null;
    return {
        open(address) {
            held = { address, network: captureNetworkCacheScope() };
        },
        forget() {
            held = null;
        },
        allows(address) {
            const offered = held;
            held = null;
            if (offered === null) return true;
            return offered.address === address && isNetworkCacheScopeActive(offered.network);
        },
    };
}
