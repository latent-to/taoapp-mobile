import { createLastGoodCache } from '../last-good-cache';
import {
    LAST_GOOD_SOURCE_SCHEMAS,
    isMarketCurrentFearGreedCachePayload,
    isMarketCurrentMetricsCachePayload,
    isMarketBasketStatsCachePayload,
    isMarketMacroCachePayload,
    isMarketPriceHistoryCachePayload,
    isMarketTrendingDiscussionsCachePayload,
    isPortfolioScreenerCachePayload,
    isPortfolioWalletSnapshotCachePayload,
    isSubnetTradeListCachePayload,
    isTaoUsdPriceCachePayload,
    marketCurrentFearGreedOwnerKey,
    marketCurrentMetricsOwnerKey,
    marketBasketStatsCacheKey,
    marketMacroCacheKey,
    marketMacroOwnerKey,
    marketPriceHistoryOwnerKey,
    marketPriceHistoryCacheKey,
    marketTrendingDiscussionsOwnerKey,
    marketTrendingDiscussionsCacheKey,
    portfolioScreenerCacheKey,
    portfolioScreenerOwnerKey,
    portfolioWalletOwnerKey,
    portfolioWalletSnapshotCacheKey,
    resolveOwnedSourceList,
    resolveOwnedSourceValue,
    resolveVisibleWalletSnapshot,
    resolveLiveBalanceStatus,
    deserializePortfolioWalletSnapshot,
    serializePortfolioWalletSnapshot,
    taoUsdCacheScope,
    taoUsdOwnerKey,
    subtensorTradeListCacheKey,
    subtensorTradeOwnerKey,
    taoUsdPriceCacheKey,
} from '../last-good-source-cache';
import { disposeCustomSessionCaches, type NetworkCacheScope } from '../network-cache-scope';
import type { StakeInfo } from '../subtensor-ws-client';

const persistentScopeA: NetworkCacheScope = {
    generation: 1,
    genesisHash: `0x${'11'.repeat(32)}`,
    backendIdentity: 'https://api-a',
    customSessionId: null,
    persistence: 'persistent',
};

const persistentScopeB: NetworkCacheScope = {
    generation: 1,
    genesisHash: `0x${'22'.repeat(32)}`,
    backendIdentity: 'https://api-a',
    customSessionId: null,
    persistence: 'persistent',
};

const memoryOnlyScope: NetworkCacheScope = {
    generation: 7,
    genesisHash: `0x${'33'.repeat(32)}`,
    backendIdentity: 'none',
    customSessionId: 'custom-session-7',
    persistence: 'memory-only',
};

const makeStake = (netuid: number, stakeRao: bigint): StakeInfo => ({
    hotkey: '5Hotkey',
    coldkey: '5Coldkey',
    netuid,
    stake: Number(stakeRao) / 1_000_000_000,
    stakeRao,
    locked: 0,
    emission: 0,
    taoEmission: 0,
    drain: 0,
    isRegistered: true,
    validator: 'TAOApp',
});

describe('last-good source cache schema helpers', () => {
    it('derives live balance status from live-only wallet fields', () => {
        expect(
            resolveLiveBalanceStatus({
                snapshotMatchesSelectedWallet: true,
                liveWalletSnapshotReady: true,
                chainErrorGeneration: null,
                networkGeneration: 5,
            })
        ).toBe('ready');
        expect(
            resolveLiveBalanceStatus({
                snapshotMatchesSelectedWallet: true,
                liveWalletSnapshotReady: false,
                chainErrorGeneration: null,
                networkGeneration: 5,
            })
        ).toBe('loading');
        expect(
            resolveLiveBalanceStatus({
                snapshotMatchesSelectedWallet: false,
                liveWalletSnapshotReady: false,
                chainErrorGeneration: null,
                networkGeneration: 5,
            })
        ).toBe('loading');
        expect(
            resolveLiveBalanceStatus({
                snapshotMatchesSelectedWallet: true,
                liveWalletSnapshotReady: false,
                chainErrorGeneration: 5,
                networkGeneration: 5,
            })
        ).toBe('unavailable');
    });

    it('lets a cache hit feed the visible wallet snapshot while live readiness stays false', () => {
        const restored = serializePortfolioWalletSnapshot({
            stakeInfo: [makeStake(1, 5_000_000_000n)],
            unstakedRao: 3500000000n,
            basket: null,
        });
        const visible = resolveVisibleWalletSnapshot({
            liveReady: false,
            liveStakeInfo: [makeStake(2, 9_000_000_000n)],
            liveUnstakedRao: 99_000_000_000n,
            liveBasket: null,
            restoredSnapshot: restored,
        });

        expect(visible.source).toBe('restored');
        expect(visible.hasVisibleWalletSnapshot).toBe(true);
        // The restored free balance is exact rao, not a display number rebuilt.
        expect(visible.unstakedRao).toBe(3_500_000_000n);
        expect(visible.stakeInfo).toHaveLength(1);
        expect(visible.stakeInfo[0].netuid).toBe(1);
        expect(visible.stakeInfo[0].stakeRao).toBe(5_000_000_000n);
    });

    it('keeps live wallet data authoritative only when live readiness is true', () => {
        const restored = serializePortfolioWalletSnapshot({
            stakeInfo: [makeStake(1, 1_000_000_000n)],
            unstakedRao: 2000000000n,
            basket: null,
        });
        const visible = resolveVisibleWalletSnapshot({
            liveReady: true,
            liveStakeInfo: [makeStake(9, 7_000_000_000n)],
            liveUnstakedRao: 8_000_000_000n,
            liveBasket: null,
            restoredSnapshot: restored,
        });

        expect(visible.source).toBe('live');
        expect(visible.unstakedRao).toBe(8_000_000_000n);
        expect(visible.stakeInfo).toHaveLength(1);
        expect(visible.stakeInfo[0].netuid).toBe(9);
    });

    it('keeps successful empty live lists authoritative over restored values', () => {
        const owner = portfolioScreenerOwnerKey(persistentScopeA);
        const restored = [{ id: 'restored' }];
        const visibleFromRestore = resolveOwnedSourceList({
            liveRecord: null,
            restoredRecord: { ownerKey: owner, data: restored, observedAt: 1 },
            currentOwnerKey: owner,
        });
        const visibleFromLiveEmpty = resolveOwnedSourceList({
            liveRecord: { ownerKey: owner, data: [], observedAt: 2 },
            restoredRecord: { ownerKey: owner, data: restored, observedAt: 1 },
            currentOwnerKey: owner,
        });

        expect(visibleFromRestore).toEqual(restored);
        expect(visibleFromLiveEmpty).toEqual([]);
    });

    it('isolates cache keys by source, schema, genesis, backend, account, and range', () => {
        const walletKeyA = portfolioWalletSnapshotCacheKey(persistentScopeA, 'acct-1');
        const walletKeyB = portfolioWalletSnapshotCacheKey(persistentScopeA, 'acct-2');
        const walletKeyDifferentGenesis = portfolioWalletSnapshotCacheKey(
            persistentScopeB,
            'acct-1'
        );
        const screenerKey = portfolioScreenerCacheKey(persistentScopeA);
        const tradeKey = subtensorTradeListCacheKey(persistentScopeA);
        const taoUsdKeyA = taoUsdPriceCacheKey(persistentScopeA);
        const taoUsdKeyOtherBackend = taoUsdPriceCacheKey({
            ...persistentScopeA,
            backendIdentity: 'https://api-b',
        });
        const price2W = marketPriceHistoryCacheKey(persistentScopeA, '2W');
        const price1M = marketPriceHistoryCacheKey(persistentScopeA, '1M');
        const macro2W = marketMacroCacheKey(persistentScopeA, '2W');
        const baskets2W = marketBasketStatsCacheKey(persistentScopeA, '2W');
        const baskets3M = marketBasketStatsCacheKey(persistentScopeA, '3M');
        const trendingKey = marketTrendingDiscussionsCacheKey(persistentScopeA);

        expect(walletKeyA).not.toBe(walletKeyB);
        expect(walletKeyA).not.toBe(walletKeyDifferentGenesis);
        expect(walletKeyA).not.toBe(screenerKey);
        expect(screenerKey).not.toBe(tradeKey);
        expect(taoUsdKeyA).not.toBe(taoUsdKeyOtherBackend);
        expect(price2W).not.toBe(price1M);
        expect(price2W).not.toBe(macro2W);
        expect(baskets2W).not.toBe(macro2W);
        expect(baskets2W).not.toBe(baskets3M);
        expect(trendingKey).not.toBe(price2W);
        expect(trendingKey).not.toBe(macro2W);
        expect(walletKeyA).toContain(LAST_GOOD_SOURCE_SCHEMAS.portfolioWalletSnapshot);
        expect(screenerKey).toContain(LAST_GOOD_SOURCE_SCHEMAS.portfolioScreener);
        expect(tradeKey).toContain(LAST_GOOD_SOURCE_SCHEMAS.subtensorTradeList);
        expect(trendingKey).toContain(LAST_GOOD_SOURCE_SCHEMAS.marketTrendingDiscussions);
    });

    it('uses API endpoint identity for TAO USD cache scope', () => {
        const networkScopeWithoutApi: NetworkCacheScope = {
            ...persistentScopeA,
            backendIdentity: 'none',
        };
        const endpointScope = taoUsdCacheScope(networkScopeWithoutApi, 'https://api.tao.app');
        const endpointKey = taoUsdPriceCacheKey(endpointScope);
        const fallbackKey = taoUsdPriceCacheKey(networkScopeWithoutApi);

        expect(endpointScope.backendIdentity).toBe('https://api.tao.app');
        expect(endpointKey).not.toBe(fallbackKey);
        expect(taoUsdOwnerKey(endpointScope)).not.toBe(taoUsdOwnerKey(networkScopeWithoutApi));
    });

    it('stores and loads with endpoint-qualified key while scope backend is none', async () => {
        const persistentWrites = new Map<string, unknown>();
        const scopeWithNoneBackend: NetworkCacheScope = {
            ...persistentScopeA,
            backendIdentity: 'none',
        };
        const keyScope = taoUsdCacheScope(scopeWithNoneBackend, 'https://api.tao.app');
        const key = taoUsdPriceCacheKey(keyScope);
        const cache = createLastGoodCache({
            key,
            scope: scopeWithNoneBackend,
            isData: isTaoUsdPriceCachePayload,
            loadRaw: async k => persistentWrites.get(k) ?? null,
            saveRaw: async (k, v) => {
                persistentWrites.set(k, v);
            },
            isScopeActive: candidate => candidate.backendIdentity === 'none',
            isScopeVerified: () => true,
        });

        await cache.store({
            priceUsd: 301,
            observation: { priceUsd: 301, change24hPercent: 0.1, observedAt: 9 },
        });
        await expect(cache.load()).resolves.toEqual({
            data: {
                priceUsd: 301,
                observation: { priceUsd: 301, change24hPercent: 0.1, observedAt: 9 },
            },
            observedAt: expect.any(Number),
        });
        expect([...persistentWrites.keys()]).toEqual([key]);
        expect(key).toContain('https://api.tao.app');
        expect(key).not.toContain(':none:tao-usd-price:');
    });

    it('carries the root baskets in exact rao, and refuses a snapshot from before them', () => {
        expect(LAST_GOOD_SOURCE_SCHEMAS.portfolioWalletSnapshot).toBe('schema-v3');
        const basket = { redeemableRao: 18_446_744_073_709_551_615n, validators: 3 };
        const payload = serializePortfolioWalletSnapshot({
            stakeInfo: [makeStake(0, 1_000_000_000n)],
            unstakedRao: 2_000_000_000n,
            basket,
        });
        expect(payload.basket).toEqual({ redeemableRao: '18446744073709551615', validators: 3 });
        expect(isPortfolioWalletSnapshotCachePayload(payload)).toBe(true);
        expect(deserializePortfolioWalletSnapshot(payload).basket).toEqual(basket);
        // Unread baskets stay unread across a restart: null, never zero.
        const unread = serializePortfolioWalletSnapshot({
            stakeInfo: [],
            unstakedRao: 1n,
            basket: null,
        });
        expect(isPortfolioWalletSnapshotCachePayload(unread)).toBe(true);
        expect(deserializePortfolioWalletSnapshot(unread).basket).toBeNull();
        // A v2 snapshot has no word on the baskets: it is not this wallet's snapshot.
        const { basket: _basket, ...v2 } = payload;
        expect(isPortfolioWalletSnapshotCachePayload(v2)).toBe(false);
        for (const bad of [
            { redeemableRao: '1.5', validators: 1 },
            { redeemableRao: '-1', validators: 1 },
            { redeemableRao: '1', validators: -1 },
            { redeemableRao: 1, validators: 1 },
        ]) {
            expect(isPortfolioWalletSnapshotCachePayload({ ...payload, basket: bad })).toBe(false);
        }
        expect(
            resolveVisibleWalletSnapshot({
                liveReady: false,
                liveStakeInfo: [],
                liveUnstakedRao: 0n,
                liveBasket: null,
                restoredSnapshot: payload,
            }).basket
        ).toEqual(basket);
    });

    it('validates cache payload schemas per source', () => {
        const walletPayload = serializePortfolioWalletSnapshot({
            stakeInfo: [makeStake(0, 1_000_000_000n)],
            unstakedRao: 2000000000n,
            basket: null,
        });
        expect(isPortfolioWalletSnapshotCachePayload(walletPayload)).toBe(true);
        // The float free balance is no longer written; a record from an earlier build that
        // still carries one restores all the same — only the rao is read.
        expect(walletPayload).not.toHaveProperty('unstakedBalance');
        const earlier = { ...walletPayload, unstakedBalance: 2 };
        expect(isPortfolioWalletSnapshotCachePayload(earlier)).toBe(true);
        expect(deserializePortfolioWalletSnapshot(earlier)).toEqual(
            deserializePortfolioWalletSnapshot(walletPayload)
        );
        // A v1 payload, with no rao for the free balance, is not a wallet snapshot any more.
        const { unstakedRao: _rao, ...withoutRao } = walletPayload;
        expect(isPortfolioWalletSnapshotCachePayload(withoutRao)).toBe(false);
        expect(
            isPortfolioWalletSnapshotCachePayload({ ...walletPayload, unstakedRao: '1.5' })
        ).toBe(false);
        expect(
            isPortfolioWalletSnapshotCachePayload({
                stakeInfo: [{ ...walletPayload.stakeInfo[0], stakeRao: '-5' }],
                unstakedRao: '2000000000',
            })
        ).toBe(false);

        expect(isPortfolioScreenerCachePayload([{ netuid: 1, price: 0.25 }])).toBe(true);
        expect(isPortfolioScreenerCachePayload([{ netuid: 'bad', price: 0.25 }])).toBe(false);

        expect(
            isSubnetTradeListCachePayload([
                {
                    netuid: 1,
                    subnetName: 'Subnet One',
                    tokenSymbol: 'SN1',
                    price: 0.5,
                    alphaLiquidity: 10,
                },
            ])
        ).toBe(true);
        expect(
            isSubnetTradeListCachePayload([
                {
                    netuid: 1,
                    subnetName: 'Subnet One',
                    tokenSymbol: 'SN1',
                    price: -1,
                    alphaLiquidity: 10,
                },
            ])
        ).toBe(false);

        expect(
            isTaoUsdPriceCachePayload({
                priceUsd: 320,
                observation: { priceUsd: 320, change24hPercent: 1.2, observedAt: 1000 },
            })
        ).toBe(true);
        expect(
            isTaoUsdPriceCachePayload({
                priceUsd: 320,
                observation: { priceUsd: 320, change24hPercent: 1.2, observedAt: -1 },
            })
        ).toBe(false);

        expect(
            isMarketCurrentMetricsCachePayload({
                timestamp: new Date().toISOString(),
                price: 320,
                percent_change_24h: 0.5,
            })
        ).toBe(true);
        expect(
            isMarketCurrentMetricsCachePayload({
                timestamp: 'bad',
                price: 320,
                percent_change_24h: 0.5,
            })
        ).toBe(false);

        expect(
            isMarketCurrentFearGreedCachePayload({
                timestamp: new Date().toISOString(),
                fear_greed_index: 44.1,
                sentiment: 'Neutral',
            })
        ).toBe(true);
        expect(
            isMarketCurrentFearGreedCachePayload({
                timestamp: new Date().toISOString(),
                fear_greed_index: 'bad',
                sentiment: 'Neutral',
            })
        ).toBe(false);

        expect(
            isMarketPriceHistoryCachePayload([
                { timestamp: new Date().toISOString(), price: 321.1 },
            ])
        ).toBe(true);
        expect(isMarketPriceHistoryCachePayload([{ timestamp: 'bad', price: 321.1 }])).toBe(false);

        expect(
            isMarketMacroCachePayload([
                { timestamp: new Date().toISOString(), average_price: 300.1, sum_price: 1.23 },
            ])
        ).toBe(true);
        expect(
            isMarketMacroCachePayload([{ timestamp: 'bad', average_price: 300.1, sum_price: 1.23 }])
        ).toBe(false);
        // The grid's macro cell reads sum_price: a point without it is not this cache's.
        expect(
            isMarketMacroCachePayload([
                { timestamp: new Date().toISOString(), average_price: 300.1 },
            ])
        ).toBe(false);

        expect(
            isMarketBasketStatsCachePayload([
                { timestamp: new Date().toISOString(), total_nav_tao: 37110.9, num_funds: 191 },
            ])
        ).toBe(true);
        expect(
            isMarketBasketStatsCachePayload([
                { timestamp: new Date().toISOString(), total_nav_tao: -1, num_funds: 191 },
            ])
        ).toBe(false);

        expect(
            isMarketTrendingDiscussionsCachePayload([
                {
                    netuid: 1,
                    day: '2026-09-29',
                    headline: 'Race 11 moved to Oct 2',
                    total_messages: 12,
                    unique_authors: 4,
                },
            ])
        ).toBe(true);
        expect(
            isMarketTrendingDiscussionsCachePayload([
                {
                    netuid: 'bad',
                    day: '2026-09-29',
                    headline: 'Race 11 moved to Oct 2',
                    total_messages: 12,
                    unique_authors: 4,
                },
            ])
        ).toBe(false);
    });

    it('inherits memory-only cache behavior for source-specific keys', async () => {
        const persistentWrites = new Map<string, unknown>();
        const saveRaw = jest.fn(async (key: string, value: unknown) => {
            persistentWrites.set(key, value);
        });
        const loadRaw = jest.fn(async (key: string) => persistentWrites.get(key) ?? null);
        const key = taoUsdPriceCacheKey(memoryOnlyScope);
        const cache = createLastGoodCache({
            key,
            scope: memoryOnlyScope,
            isData: isTaoUsdPriceCachePayload,
            loadRaw,
            saveRaw,
            isScopeActive: () => true,
            isScopeVerified: () => false,
        });

        await cache.store({
            priceUsd: 311,
            observation: { priceUsd: 311, change24hPercent: -0.5, observedAt: 42 },
        });
        await expect(cache.load()).resolves.toEqual({
            data: {
                priceUsd: 311,
                observation: { priceUsd: 311, change24hPercent: -0.5, observedAt: 42 },
            },
            observedAt: expect.any(Number),
        });
        expect(saveRaw).not.toHaveBeenCalled();
        expect(loadRaw).not.toHaveBeenCalled();
        expect(persistentWrites.size).toBe(0);
        disposeCustomSessionCaches('custom-session-7');
    });

    it('hides stale owner records synchronously across selectors', () => {
        const currentWalletOwner = portfolioWalletOwnerKey(persistentScopeA, 'acct-1');
        const staleWalletOwner = portfolioWalletOwnerKey(persistentScopeA, 'acct-2');
        const currentScreenerOwner = portfolioScreenerOwnerKey(persistentScopeA);
        const currentTaoUsdOwner = taoUsdOwnerKey(persistentScopeA);
        const staleTaoUsdOwner = taoUsdOwnerKey({
            ...persistentScopeA,
            backendIdentity: 'https://api-b',
        });
        const currentTradeOwner = subtensorTradeOwnerKey(persistentScopeA);
        const staleTradeOwner = subtensorTradeOwnerKey(persistentScopeB);
        const currentRangeOwner = marketPriceHistoryOwnerKey(persistentScopeA, '2W');
        const staleRangeOwner = marketPriceHistoryOwnerKey(persistentScopeA, '1M');
        const currentFearOwner = marketCurrentFearGreedOwnerKey(persistentScopeA);
        const staleMetricsOwner = marketCurrentMetricsOwnerKey(persistentScopeB);
        const currentMacroOwner = marketMacroOwnerKey(persistentScopeA, '2W');
        const currentTrendingOwner = marketTrendingDiscussionsOwnerKey(persistentScopeA);
        const staleTrendingOwner = marketTrendingDiscussionsOwnerKey(persistentScopeB);

        const staleVisible = resolveOwnedSourceValue({
            liveRecord: null,
            restoredRecord: { ownerKey: staleWalletOwner, data: 123, observedAt: 10 },
            currentOwnerKey: currentWalletOwner,
        });
        expect(staleVisible).toBeNull();

        const staleList = resolveOwnedSourceList({
            liveRecord: null,
            restoredRecord: { ownerKey: staleWalletOwner, data: [{ id: 1 }], observedAt: 10 },
            currentOwnerKey: currentScreenerOwner,
        });
        expect(staleList).toEqual([]);

        expect(
            resolveOwnedSourceValue({
                liveRecord: { ownerKey: staleTaoUsdOwner, data: 1, observedAt: 1 },
                restoredRecord: null,
                currentOwnerKey: currentTaoUsdOwner,
            })
        ).toBeNull();
        expect(
            resolveOwnedSourceList({
                liveRecord: null,
                restoredRecord: { ownerKey: staleTradeOwner, data: [{ netuid: 1 }], observedAt: 1 },
                currentOwnerKey: currentTradeOwner,
            })
        ).toEqual([]);
        expect(
            resolveOwnedSourceList({
                liveRecord: null,
                restoredRecord: {
                    ownerKey: staleRangeOwner,
                    data: [{ timestamp: 't' }],
                    observedAt: 1,
                },
                currentOwnerKey: currentRangeOwner,
            })
        ).toEqual([]);
        expect(
            resolveOwnedSourceValue({
                liveRecord: null,
                restoredRecord: { ownerKey: staleMetricsOwner, data: { price: 1 }, observedAt: 1 },
                currentOwnerKey: currentFearOwner,
            })
        ).toBeNull();
        expect(
            resolveOwnedSourceList({
                liveRecord: null,
                restoredRecord: {
                    ownerKey: staleTrendingOwner,
                    data: [{ netuid: 1 }],
                    observedAt: 1,
                },
                currentOwnerKey: currentTrendingOwner,
            })
        ).toEqual([]);
        expect(currentMacroOwner).not.toBe(staleRangeOwner);
    });
});
