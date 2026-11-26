import { networkCacheKey, type NetworkCacheScope } from '@/src/lib/network-cache-scope';
import type { OwnedSourceRecord } from '@/src/lib/last-good-source-cache';

export interface LazyOwnedPublishGuardInput {
    requestId: number;
    activeRequestId: number;
    requestGeneration: number;
    activeGeneration: number;
    requestOwnerKey: string;
    currentOwnerKey: string;
    scopeActive: boolean;
}

export interface OwnedLazyLoadState {
    loaded: boolean;
    loading: boolean;
    error: string | null;
}

export function shouldPublishOwnedLazyResult(input: LazyOwnedPublishGuardInput): boolean {
    if (input.requestId !== input.activeRequestId) return false;
    if (input.requestGeneration !== input.activeGeneration) return false;
    if (input.requestOwnerKey !== input.currentOwnerKey) return false;
    if (!input.scopeActive) return false;
    return true;
}

export function resolveOwnedLazyList<T>(
    record: OwnedSourceRecord<T[]> | null,
    currentOwnerKey: string
): T[] {
    if (record?.ownerKey !== currentOwnerKey) return [];
    return record.data;
}

export function resetOwnedLazyLoadState(): OwnedLazyLoadState {
    return {
        loaded: false,
        loading: false,
        error: null,
    };
}

export const marketWatchlistDiscussionsOwnerKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'owner', 'market-watchlist-discussions');

export const marketFearGreedHistoryOwnerKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'owner', 'market-fear-greed-history');
