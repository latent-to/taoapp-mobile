import type {
    BasketStatsPoint,
    FearGreedIndex,
    HistoricalPriceDataPoint,
    MacroAnalyticsDataPoint,
    SubnetScreenerItem,
    TaoMetrics,
} from '@/src/types';
import {
    genesisCacheKey,
    networkCacheKey,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import type { BasketValue } from '@/src/lib/root-claim';
import type { StakeInfo } from '@/src/lib/subtensor-ws-client';
import type { SubnetTradeItem } from '@/src/lib/subnet-trade';
import {
    validateCurrentTaoMetrics,
    type StrictTaoUsdObservation,
} from '@/src/lib/watch-price-source';
import { validateSubnetScreenerForPortfolio } from '@/src/lib/watch-screener-source';
import { isSocialSummaryItem, type SocialSummaryItem } from '@/src/lib/subnet-social';

export const LAST_GOOD_SOURCE_SCHEMAS = {
    // v2: the free balance travels as exact rao, beside its display number.
    // v3: what the root baskets would pay on a claim travels with the wallet, in rao.
    portfolioWalletSnapshot: 'schema-v3',
    portfolioScreener: 'schema-v1',
    subtensorTradeList: 'schema-v1',
    taoUsdPrice: 'schema-v1',
    marketCurrentMetrics: 'schema-v1',
    marketCurrentFearGreed: 'schema-v1',
    marketPriceHistory: 'schema-v1',
    marketMacro: 'schema-v1',
    marketBasketStats: 'schema-v1',
    // v2: the whole v1 social summary, one digest headline per subnet.
    marketTrendingDiscussions: 'schema-v2',
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);

const isSafeInteger = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value);

const isNonNegativeNumber = (value: unknown): value is number =>
    isFiniteNumber(value) && value >= 0;

const isTimestampString = (value: unknown): value is string =>
    typeof value === 'string' && Number.isFinite(Date.parse(value));

const isUintString = (value: unknown): value is string =>
    typeof value === 'string' && /^[0-9]+$/.test(value);

interface CachedStakeInfo {
    hotkey: string;
    coldkey: string;
    netuid: number;
    stake: number;
    stakeRao: string;
    locked: number;
    emission: number;
    taoEmission: number;
    drain: number;
    isRegistered: boolean;
    validator: string;
}

interface CachedBasketValue {
    /** What claiming every basket would pay, in rao, as a decimal string. */
    redeemableRao: string;
    validators: number;
}

export interface PortfolioWalletSnapshotCachePayload {
    stakeInfo: CachedStakeInfo[];
    /** The free balance in rao, as a decimal string: what amounts are sized from. */
    unstakedRao: string;
    /** The root baskets as a holding; null when they could not be read. */
    basket: CachedBasketValue | null;
}

const isCachedBasketValue = (value: unknown): value is CachedBasketValue =>
    isRecord(value) &&
    isUintString(value.redeemableRao) &&
    isSafeInteger(value.validators) &&
    value.validators >= 0;

const isCachedStakeInfo = (value: unknown): value is CachedStakeInfo => {
    if (!isRecord(value)) return false;
    return (
        typeof value.hotkey === 'string' &&
        typeof value.coldkey === 'string' &&
        isSafeInteger(value.netuid) &&
        value.netuid >= 0 &&
        isNonNegativeNumber(value.stake) &&
        isUintString(value.stakeRao) &&
        isNonNegativeNumber(value.locked) &&
        isNonNegativeNumber(value.emission) &&
        isNonNegativeNumber(value.taoEmission) &&
        isNonNegativeNumber(value.drain) &&
        typeof value.isRegistered === 'boolean' &&
        typeof value.validator === 'string'
    );
};

export const isPortfolioWalletSnapshotCachePayload = (
    value: unknown
): value is PortfolioWalletSnapshotCachePayload => {
    if (!isRecord(value)) return false;
    if (!Array.isArray(value.stakeInfo) || !value.stakeInfo.every(isCachedStakeInfo)) return false;
    return (
        isUintString(value.unstakedRao) &&
        (value.basket === null || isCachedBasketValue(value.basket))
    );
};

export function serializePortfolioWalletSnapshot(args: {
    stakeInfo: readonly StakeInfo[];
    unstakedRao: bigint;
    basket: BasketValue | null;
}): PortfolioWalletSnapshotCachePayload {
    return {
        stakeInfo: args.stakeInfo.map(item => ({
            hotkey: item.hotkey,
            coldkey: item.coldkey,
            netuid: item.netuid,
            stake: item.stake,
            stakeRao: item.stakeRao.toString(10),
            locked: item.locked,
            emission: item.emission,
            taoEmission: item.taoEmission,
            drain: item.drain,
            isRegistered: item.isRegistered,
            validator: item.validator,
        })),
        unstakedRao: args.unstakedRao.toString(10),
        basket:
            args.basket === null
                ? null
                : {
                      redeemableRao: args.basket.redeemableRao.toString(10),
                      validators: args.basket.validators,
                  },
    };
}

export function deserializePortfolioWalletSnapshot(payload: PortfolioWalletSnapshotCachePayload): {
    stakeInfo: StakeInfo[];
    unstakedRao: bigint;
    basket: BasketValue | null;
} {
    return {
        stakeInfo: payload.stakeInfo.map(item => ({
            hotkey: item.hotkey,
            coldkey: item.coldkey,
            netuid: item.netuid,
            stake: item.stake,
            stakeRao: BigInt(item.stakeRao),
            locked: item.locked,
            emission: item.emission,
            taoEmission: item.taoEmission,
            drain: item.drain,
            isRegistered: item.isRegistered,
            validator: item.validator,
        })),
        unstakedRao: BigInt(payload.unstakedRao),
        basket:
            payload.basket === null
                ? null
                : {
                      redeemableRao: BigInt(payload.basket.redeemableRao),
                      validators: payload.basket.validators,
                  },
    };
}

export const isPortfolioScreenerCachePayload = (value: unknown): value is SubnetScreenerItem[] => {
    try {
        validateSubnetScreenerForPortfolio(value);
        return true;
    } catch {
        return false;
    }
};

const isSubnetTradeItem = (value: unknown): value is SubnetTradeItem => {
    if (!isRecord(value)) return false;
    return (
        isSafeInteger(value.netuid) &&
        value.netuid >= 0 &&
        typeof value.subnetName === 'string' &&
        typeof value.tokenSymbol === 'string' &&
        isNonNegativeNumber(value.price) &&
        isNonNegativeNumber(value.alphaLiquidity) &&
        (value.isActiveDiscover === undefined || typeof value.isActiveDiscover === 'boolean')
    );
};

export const isSubnetTradeListCachePayload = (value: unknown): value is SubnetTradeItem[] =>
    Array.isArray(value) && value.every(isSubnetTradeItem);

export interface TaoUsdPriceCachePayload {
    priceUsd: number;
    observation: StrictTaoUsdObservation;
}

export interface OwnedSourceRecord<T> {
    ownerKey: string;
    data: T;
    observedAt: number | null;
}

export type LiveBalanceStatus = 'ready' | 'loading' | 'unavailable';

const isStrictObservation = (value: unknown): value is StrictTaoUsdObservation => {
    if (!isRecord(value)) return false;
    return (
        isNonNegativeNumber(value.priceUsd) &&
        isFiniteNumber(value.change24hPercent) &&
        isSafeInteger(value.observedAt) &&
        value.observedAt >= 0
    );
};

export const isTaoUsdPriceCachePayload = (value: unknown): value is TaoUsdPriceCachePayload => {
    if (!isRecord(value)) return false;
    return isNonNegativeNumber(value.priceUsd) && isStrictObservation(value.observation);
};

export const isMarketCurrentMetricsCachePayload = (value: unknown): value is TaoMetrics => {
    try {
        validateCurrentTaoMetrics(value);
        return true;
    } catch {
        return false;
    }
};

export const isMarketCurrentFearGreedCachePayload = (value: unknown): value is FearGreedIndex => {
    if (!isRecord(value)) return false;
    return (
        isTimestampString(value.timestamp) &&
        isFiniteNumber(value.fear_greed_index) &&
        typeof value.sentiment === 'string'
    );
};

const isHistoricalPricePoint = (value: unknown): value is HistoricalPriceDataPoint => {
    if (!isRecord(value)) return false;
    return isTimestampString(value.timestamp) && isNonNegativeNumber(value.price);
};

export const isMarketPriceHistoryCachePayload = (
    value: unknown
): value is HistoricalPriceDataPoint[] =>
    Array.isArray(value) && value.every(isHistoricalPricePoint);

const isMacroPoint = (value: unknown): value is MacroAnalyticsDataPoint => {
    if (!isRecord(value)) return false;
    return (
        isTimestampString(value.timestamp) &&
        isFiniteNumber(value.average_price) &&
        isFiniteNumber(value.sum_price)
    );
};

export const isMarketMacroCachePayload = (value: unknown): value is MacroAnalyticsDataPoint[] =>
    Array.isArray(value) && value.every(isMacroPoint);

const isBasketStatsPoint = (value: unknown): value is BasketStatsPoint => {
    if (!isRecord(value)) return false;
    return (
        isTimestampString(value.timestamp) &&
        isNonNegativeNumber(value.total_nav_tao) &&
        isNonNegativeNumber(value.num_funds)
    );
};

export const isMarketBasketStatsCachePayload = (value: unknown): value is BasketStatsPoint[] =>
    Array.isArray(value) && value.every(isBasketStatsPoint);

export const isMarketTrendingDiscussionsCachePayload = (
    value: unknown
): value is SocialSummaryItem[] => Array.isArray(value) && value.every(isSocialSummaryItem);

export type VisibleWalletSnapshotSource = 'live' | 'restored' | 'none';

export function resolveVisibleWalletSnapshot(args: {
    liveReady: boolean;
    liveStakeInfo: readonly StakeInfo[];
    liveUnstakedRao: bigint;
    liveBasket: BasketValue | null;
    restoredSnapshot: PortfolioWalletSnapshotCachePayload | null;
}): {
    source: VisibleWalletSnapshotSource;
    hasVisibleWalletSnapshot: boolean;
    stakeInfo: StakeInfo[];
    unstakedRao: bigint;
    basket: BasketValue | null;
} {
    if (args.liveReady) {
        return {
            source: 'live',
            hasVisibleWalletSnapshot: true,
            stakeInfo: [...args.liveStakeInfo],
            unstakedRao: args.liveUnstakedRao,
            basket: args.liveBasket,
        };
    }
    if (args.restoredSnapshot) {
        const restored = deserializePortfolioWalletSnapshot(args.restoredSnapshot);
        return {
            source: 'restored',
            hasVisibleWalletSnapshot: true,
            stakeInfo: restored.stakeInfo,
            unstakedRao: restored.unstakedRao,
            basket: restored.basket,
        };
    }
    return {
        source: 'none',
        hasVisibleWalletSnapshot: false,
        stakeInfo: [],
        unstakedRao: 0n,
        basket: null,
    };
}

export function resolveVisibleListData<T>(liveData: T[] | null, restoredData: T[] | null): T[] {
    if (liveData !== null) return liveData;
    if (restoredData !== null) return restoredData;
    return [];
}

export function hasVisibleListData<T>(liveData: T[] | null, restoredData: T[] | null): boolean {
    return liveData !== null || restoredData !== null;
}

export function resolveVisibleValue<T>(liveValue: T | null, restoredValue: T | null): T | null {
    if (liveValue !== null) return liveValue;
    return restoredValue;
}

export function resolveOwnedSourceValue<T>(args: {
    liveRecord: OwnedSourceRecord<T> | null;
    restoredRecord: OwnedSourceRecord<T> | null;
    currentOwnerKey: string;
}): T | null {
    if (args.liveRecord?.ownerKey === args.currentOwnerKey) return args.liveRecord.data;
    if (args.restoredRecord?.ownerKey === args.currentOwnerKey) return args.restoredRecord.data;
    return null;
}

export function resolveOwnedSourceObservedAt<T>(args: {
    liveRecord: OwnedSourceRecord<T> | null;
    restoredRecord: OwnedSourceRecord<T> | null;
    currentOwnerKey: string;
}): number | null {
    if (args.liveRecord?.ownerKey === args.currentOwnerKey) return args.liveRecord.observedAt;
    if (args.restoredRecord?.ownerKey === args.currentOwnerKey)
        return args.restoredRecord.observedAt;
    return null;
}

export function resolveOwnedSourceList<T>(args: {
    liveRecord: OwnedSourceRecord<T[]> | null;
    restoredRecord: OwnedSourceRecord<T[]> | null;
    currentOwnerKey: string;
}): T[] {
    return resolveOwnedSourceValue(args) ?? [];
}

export function hasOwnedSourceValue<T>(args: {
    liveRecord: OwnedSourceRecord<T> | null;
    restoredRecord: OwnedSourceRecord<T> | null;
    currentOwnerKey: string;
}): boolean {
    return resolveOwnedSourceValue(args) !== null;
}

export function resolveLiveBalanceStatus(args: {
    snapshotMatchesSelectedWallet: boolean;
    liveWalletSnapshotReady: boolean;
    chainErrorGeneration: number | null;
    networkGeneration: number;
}): LiveBalanceStatus {
    if (args.liveWalletSnapshotReady) return 'ready';
    if (args.chainErrorGeneration === args.networkGeneration) return 'unavailable';
    if (!args.snapshotMatchesSelectedWallet) return 'loading';
    return 'loading';
}

export const portfolioWalletOwnerKey = (scope: NetworkCacheScope, account: string) =>
    genesisCacheKey(scope, 'owner', 'portfolio-wallet', account);

export const portfolioScreenerOwnerKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'owner', 'portfolio-screener');

export const subtensorTradeOwnerKey = (scope: NetworkCacheScope) =>
    genesisCacheKey(scope, 'owner', 'subtensor-trade-list');

export const taoUsdOwnerKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'owner', 'tao-usd-price');

export const taoUsdCacheScope = (
    scope: NetworkCacheScope,
    backendIdentity: string
): NetworkCacheScope => ({
    ...scope,
    backendIdentity,
});

export const marketCurrentFearGreedOwnerKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'owner', 'market-current-fear-greed');

export const marketCurrentMetricsOwnerKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'owner', 'market-current-metrics');

export const marketPriceHistoryOwnerKey = (scope: NetworkCacheScope, range: string) =>
    networkCacheKey(scope, 'owner', 'market-price-history', range);

export const marketMacroOwnerKey = (scope: NetworkCacheScope, range: string) =>
    networkCacheKey(scope, 'owner', 'market-macro', range);

export const marketBasketStatsOwnerKey = (scope: NetworkCacheScope, range: string) =>
    networkCacheKey(scope, 'owner', 'market-basket-stats', range);

export const marketTrendingDiscussionsOwnerKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'owner', 'market-trending-discussions');

export const portfolioWalletSnapshotCacheKey = (scope: NetworkCacheScope, account: string) =>
    genesisCacheKey(
        scope,
        'portfolio-wallet-snapshot',
        account,
        LAST_GOOD_SOURCE_SCHEMAS.portfolioWalletSnapshot
    );

export const portfolioScreenerCacheKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'portfolio-screener', LAST_GOOD_SOURCE_SCHEMAS.portfolioScreener);

export const subtensorTradeListCacheKey = (scope: NetworkCacheScope) =>
    genesisCacheKey(scope, 'subtensor-trade-list', LAST_GOOD_SOURCE_SCHEMAS.subtensorTradeList);

export const taoUsdPriceCacheKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'tao-usd-price', LAST_GOOD_SOURCE_SCHEMAS.taoUsdPrice);

export const marketCurrentMetricsCacheKey = (scope: NetworkCacheScope) =>
    networkCacheKey(scope, 'market-current-metrics', LAST_GOOD_SOURCE_SCHEMAS.marketCurrentMetrics);

export const marketCurrentFearGreedCacheKey = (scope: NetworkCacheScope) =>
    networkCacheKey(
        scope,
        'market-current-fear-greed',
        LAST_GOOD_SOURCE_SCHEMAS.marketCurrentFearGreed
    );

export const marketPriceHistoryCacheKey = (scope: NetworkCacheScope, range: string) =>
    networkCacheKey(
        scope,
        'market-price-history',
        range,
        LAST_GOOD_SOURCE_SCHEMAS.marketPriceHistory
    );

export const marketMacroCacheKey = (scope: NetworkCacheScope, range: string) =>
    networkCacheKey(scope, 'market-macro', range, LAST_GOOD_SOURCE_SCHEMAS.marketMacro);

export const marketBasketStatsCacheKey = (scope: NetworkCacheScope, range: string) =>
    networkCacheKey(
        scope,
        'market-basket-stats',
        range,
        LAST_GOOD_SOURCE_SCHEMAS.marketBasketStats
    );

export const marketTrendingDiscussionsCacheKey = (scope: NetworkCacheScope) =>
    networkCacheKey(
        scope,
        'market-trending-discussions',
        LAST_GOOD_SOURCE_SCHEMAS.marketTrendingDiscussions
    );
