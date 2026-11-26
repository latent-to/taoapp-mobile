import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { fiatPerTaoNumber } from '@/src/lib/currency-preference';
import { formatPortfolioNumber } from '@/src/lib/format-utils';
import { groupThousands } from '@/src/lib/group-thousands';
import React, { useCallback, useEffect, useState, useMemo, useRef } from 'react';
import {
    Animated,
    Platform,
    RefreshControl,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import {
    StickyGround,
    useStickyGroundY,
    StickyGroundHeader,
} from '@/src/components/ui/ScreenGround';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { useAppForeground } from '@/src/hooks/useAppForeground';
import {
    amountFigures,
    ColorPalette,
    scrollEventThrottleMs,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useSavantFootClearance } from '@/src/components/AskSavantBar';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';
import { TaoPriceChart } from '@/src/components/TaoPriceChart';
import { TaoMarketStats } from '@/src/components/TaoMarketStats';
import { useTrendingDiscussions } from '@/src/components/community/TrendingDiscussionsSection';
import { BottomModal } from '@/src/components/BottomModal';
import { MetricRow, MetricTile, MiniSparkline } from '@/src/components/MetricRow';
import { Divider } from '@/src/components/ui/Divider';
import { AppButton } from '@/src/components/ui/AppButton';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { MacroAnalyticsCards } from '@/src/components/MacroAnalyticsCards';
import { useRangeHold } from '@/src/hooks/useRangeHold';
import { FearGreedModalContent } from '@/src/components/community/FearGreedModalContent';
import { DateRangeOption, getDateRangeParams } from '@/src/components/DateRangeSelector';
import {
    fetchCurrentFearGreedIndex,
    fetchCurrentTaoMetricsStrict,
    fetchFearGreedIndex,
    fetchHistoricalTaoPrice,
    fetchOverviewAnalytics,
    fetchBasketStats,
} from '@/src/lib/tao-api-service';
import type {
    ChartDataPoint,
    FearGreedIndex,
    TaoMetrics,
    HistoricalPriceDataPoint,
    MacroAnalyticsDataPoint,
    BasketStatsPoint,
} from '@/src/types';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { createLastGoodCache } from '@/src/lib/last-good-cache';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import {
    hasOwnedSourceValue,
    isMarketCurrentFearGreedCachePayload,
    isMarketCurrentMetricsCachePayload,
    isMarketMacroCachePayload,
    isMarketBasketStatsCachePayload,
    isMarketPriceHistoryCachePayload,
    marketCurrentFearGreedOwnerKey,
    marketCurrentFearGreedCacheKey,
    marketCurrentMetricsOwnerKey,
    marketCurrentMetricsCacheKey,
    marketMacroOwnerKey,
    marketMacroCacheKey,
    marketBasketStatsOwnerKey,
    marketBasketStatsCacheKey,
    marketPriceHistoryOwnerKey,
    marketPriceHistoryCacheKey,
    resolveOwnedSourceList,
    resolveOwnedSourceValue,
    type OwnedSourceRecord,
} from '@/src/lib/last-good-source-cache';
import {
    resolveMarketFeedStatus,
    resolveMarketPageStatus,
    type MarketFeedKey,
    type MarketFeedStatus,
} from '@/src/lib/market/page-status';
import { basketStatsReadFrom, mergeBasketStats } from '@/src/lib/market/basket-stats';
import { bucketedRangeStart } from '@/src/lib/market/cacheable-range';
import {
    marketFearGreedHistoryOwnerKey,
    shouldPublishOwnedLazyResult,
} from '@/src/lib/market/lazy-owned-source';
import {
    beginFearGreedHistoryRequest,
    cleanupPendingFearGreedHistoryRequest,
} from '@/src/lib/market/fear-greed-history-lifecycle';

export function MarketScreen() {
    const { colors } = useTheme();
    const { fxNumber, meta: fiat } = useFiatCurrency();
    // The one TAO price both places state, in the chosen fiat, by the shared float rule.
    const formatTaoFiatPrice = (priceUsd: number): string | null => {
        const perTao = fiatPerTaoNumber(priceUsd, fxNumber);
        return perTao === null ? null : formatPortfolioNumber(perTao, fiat, fiat.minorUnits);
    };
    const { generation: networkGeneration } = useNetwork();
    const footClearance = useSavantFootClearance();
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const [liveFearGreedRecord, setLiveFearGreedRecord] =
        useState<OwnedSourceRecord<FearGreedIndex> | null>(null);
    const [restoredFearGreedRecord, setRestoredFearGreedRecord] =
        useState<OwnedSourceRecord<FearGreedIndex> | null>(null);
    const [fearGreedLiveLoading, setFearGreedLiveLoading] = useState(true);
    const [fearGreedFailureOwnerKey, setFearGreedFailureOwnerKey] = useState<string | null>(null);
    const [liveCurrentMetricsRecord, setLiveCurrentMetricsRecord] =
        useState<OwnedSourceRecord<TaoMetrics> | null>(null);
    const [restoredCurrentMetricsRecord, setRestoredCurrentMetricsRecord] =
        useState<OwnedSourceRecord<TaoMetrics> | null>(null);
    const [currentMetricsLiveLoading, setCurrentMetricsLiveLoading] = useState(true);
    const [currentMetricsFailureOwnerKey, setCurrentMetricsFailureOwnerKey] = useState<
        string | null
    >(null);
    const [selectedRange, setSelectedRange] = useState<DateRangeOption>('2W');
    const [livePriceRecord, setLivePriceRecord] = useState<OwnedSourceRecord<
        HistoricalPriceDataPoint[]
    > | null>(null);
    const [restoredPriceRecord, setRestoredPriceRecord] = useState<OwnedSourceRecord<
        HistoricalPriceDataPoint[]
    > | null>(null);
    const [priceLiveLoading, setPriceLiveLoading] = useState(true);
    const [priceFailureOwnerKey, setPriceFailureOwnerKey] = useState<string | null>(null);
    const [liveMacroRecord, setLiveMacroRecord] = useState<OwnedSourceRecord<
        MacroAnalyticsDataPoint[]
    > | null>(null);
    const [restoredMacroRecord, setRestoredMacroRecord] = useState<OwnedSourceRecord<
        MacroAnalyticsDataPoint[]
    > | null>(null);
    const [macroLiveLoading, setMacroLiveLoading] = useState(true);
    const [macroFailureOwnerKey, setMacroFailureOwnerKey] = useState<string | null>(null);
    const [liveBasketStatsRecord, setLiveBasketStatsRecord] = useState<OwnedSourceRecord<
        BasketStatsPoint[]
    > | null>(null);
    const [restoredBasketStatsRecord, setRestoredBasketStatsRecord] = useState<OwnedSourceRecord<
        BasketStatsPoint[]
    > | null>(null);
    const [basketStatsLiveLoading, setBasketStatsLiveLoading] = useState(true);
    const [basketStatsFailureOwnerKey, setBasketStatsFailureOwnerKey] = useState<string | null>(
        null
    );

    const [refreshing, setRefreshing] = useState(false);
    // The pinned title takes over the price the moment its row scrolls out of sight.
    const [metricsGroupTop, setMetricsGroupTop] = useState(0);
    const [priceRowBottom, setPriceRowBottom] = useState(0);
    const [priceScrolledAway, setPriceScrolledAway] = useState(false);
    // The ground under the pinned Trending/Watchlist tabs.
    const metricsGround = useStickyGroundY({
        listener: event => setPriceScrolledAway(event.nativeEvent.contentOffset.y > priceRowBottom),
    });
    const [discussionRefreshKey, setDiscussionRefreshKey] = useState(0);
    const discussions = useTrendingDiscussions({ refreshKey: discussionRefreshKey });

    const [showPriceModal, setShowPriceModal] = useState(false);
    const [showMacroModal, setShowMacroModal] = useState(false);
    const [showFearGreedModal, setShowFearGreedModal] = useState(false);

    // Fear & Greed history (loaded lazily when the modal opens)
    const [fearGreedHistory, setFearGreedHistory] = useState<ChartDataPoint[]>([]);
    const [fearGreedHistoryLoading, setFearGreedHistoryLoading] = useState(false);
    const fearGreedHistoryLoadedRef = useRef(false);
    const fearGreedHistoryRequestRef = useRef(0);

    const networkGenerationRef = useRef(networkGeneration);
    const selectedRangeRef = useRef(selectedRange);
    networkGenerationRef.current = networkGeneration;
    selectedRangeRef.current = selectedRange;

    const fearGreedRequestRef = useRef(0);
    const currentMetricsRequestRef = useRef(0);
    const priceRequestRef = useRef(0);
    const macroRequestRef = useRef(0);
    const basketStatsRequestRef = useRef(0);
    const fearGreedRestoreRef = useRef(0);
    const currentMetricsRestoreRef = useRef(0);
    const priceRestoreRef = useRef(0);
    const macroRestoreRef = useRef(0);
    const basketStatsRestoreRef = useRef(0);

    const loadFearGreedData = useCallback(async () => {
        const requestId = ++fearGreedRequestRef.current;
        const requestGeneration = networkGeneration;
        const requestScope = captureNetworkCacheScope();
        const requestOwnerKey = marketCurrentFearGreedOwnerKey(requestScope);
        setFearGreedLiveLoading(true);
        setFearGreedFailureOwnerKey(null);
        try {
            const data = await fetchCurrentFearGreedIndex();
            if (
                fearGreedRequestRef.current !== requestId ||
                networkGenerationRef.current !== requestGeneration ||
                !isNetworkCacheScopeActive(requestScope)
            ) {
                return;
            }
            setLiveFearGreedRecord({
                ownerKey: requestOwnerKey,
                data,
                observedAt: Date.now(),
            });
            setFearGreedFailureOwnerKey(null);
            const cache = createLastGoodCache({
                key: marketCurrentFearGreedCacheKey(requestScope),
                scope: requestScope,
                isData: isMarketCurrentFearGreedCachePayload,
            });
            void cache.store(data).catch(cacheError => {
                console.warn('[Market] Fear & Greed cache store failed:', cacheError);
            });
        } catch (error) {
            if (
                fearGreedRequestRef.current !== requestId ||
                networkGenerationRef.current !== requestGeneration
            ) {
                return;
            }
            console.error('Error loading Fear & Greed data:', error);
            setFearGreedFailureOwnerKey(requestOwnerKey);
        } finally {
            if (
                fearGreedRequestRef.current === requestId &&
                networkGenerationRef.current === requestGeneration
            ) {
                setFearGreedLiveLoading(false);
            }
        }
    }, [networkGeneration]);

    const loadCurrentMetrics = useCallback(async () => {
        const requestId = ++currentMetricsRequestRef.current;
        const requestGeneration = networkGeneration;
        const requestScope = captureNetworkCacheScope();
        const requestOwnerKey = marketCurrentMetricsOwnerKey(requestScope);
        setCurrentMetricsLiveLoading(true);
        setCurrentMetricsFailureOwnerKey(null);
        try {
            const data = await fetchCurrentTaoMetricsStrict();
            if (
                currentMetricsRequestRef.current !== requestId ||
                networkGenerationRef.current !== requestGeneration ||
                !isNetworkCacheScopeActive(requestScope)
            ) {
                return;
            }
            setLiveCurrentMetricsRecord({
                ownerKey: requestOwnerKey,
                data,
                observedAt: Date.now(),
            });
            setCurrentMetricsFailureOwnerKey(null);
            const cache = createLastGoodCache({
                key: marketCurrentMetricsCacheKey(requestScope),
                scope: requestScope,
                isData: isMarketCurrentMetricsCachePayload,
            });
            void cache.store(data).catch(cacheError => {
                console.warn('[Market] Current metrics cache store failed:', cacheError);
            });
        } catch (error) {
            if (
                currentMetricsRequestRef.current !== requestId ||
                networkGenerationRef.current !== requestGeneration
            ) {
                return;
            }
            console.error('Error loading current metrics:', error);
            setCurrentMetricsFailureOwnerKey(requestOwnerKey);
        } finally {
            if (
                currentMetricsRequestRef.current === requestId &&
                networkGenerationRef.current === requestGeneration
            ) {
                setCurrentMetricsLiveLoading(false);
            }
        }
    }, [networkGeneration]);

    const loadPriceData = useCallback(async () => {
        const requestRange = selectedRange;
        const requestGeneration = networkGeneration;
        const requestScope = captureNetworkCacheScope();
        const requestOwnerKey = marketPriceHistoryOwnerKey(requestScope, requestRange);
        const { start } = getDateRangeParams(requestRange);
        const frequency_min =
            requestRange === '1D'
                ? 10
                : requestRange === '2W'
                  ? 60
                  : requestRange === '1M'
                    ? 120
                    : requestRange === '2M'
                      ? 720
                      : requestRange === '3M'
                        ? 1440
                        : requestRange === '6M'
                          ? 2880
                          : 60;
        const requestId = ++priceRequestRef.current;
        setPriceLiveLoading(true);
        setPriceFailureOwnerKey(null);
        try {
            const result = await fetchHistoricalTaoPrice({
                start: bucketedRangeStart(start, frequency_min),
                frequency_min,
            });
            if (
                priceRequestRef.current !== requestId ||
                selectedRangeRef.current !== requestRange ||
                networkGenerationRef.current !== requestGeneration ||
                !isNetworkCacheScopeActive(requestScope)
            ) {
                return;
            }
            const sortedPriceData = [...result.data].sort(
                (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
            );
            setLivePriceRecord({
                ownerKey: requestOwnerKey,
                data: sortedPriceData,
                observedAt: Date.now(),
            });
            setPriceFailureOwnerKey(null);
            const cache = createLastGoodCache({
                key: marketPriceHistoryCacheKey(requestScope, requestRange),
                scope: requestScope,
                isData: isMarketPriceHistoryCachePayload,
            });
            void cache.store(sortedPriceData).catch(cacheError => {
                console.warn('[Market] Price history cache store failed:', cacheError);
            });
        } catch (error) {
            if (
                priceRequestRef.current !== requestId ||
                selectedRangeRef.current !== requestRange ||
                networkGenerationRef.current !== requestGeneration
            ) {
                return;
            }
            console.error('Error loading price data:', error);
            setPriceFailureOwnerKey(requestOwnerKey);
        } finally {
            if (
                priceRequestRef.current === requestId &&
                selectedRangeRef.current === requestRange &&
                networkGenerationRef.current === requestGeneration
            ) {
                setPriceLiveLoading(false);
            }
        }
    }, [networkGeneration, selectedRange]);

    const loadMacroData = useCallback(async () => {
        const requestRange = selectedRange;
        const requestGeneration = networkGeneration;
        const requestScope = captureNetworkCacheScope();
        const requestOwnerKey = marketMacroOwnerKey(requestScope, requestRange);
        const { start, end } = getDateRangeParams(requestRange);

        // The endpoint paginates at 1000 rows and we read one page, so the
        // interval must keep the whole range under 1000 points — otherwise
        // long ranges silently truncate to the newest 1000 (runtime-verified:
        // 3M and 6M at 2hour both collapsed to the same ~83 days).
        const getMacroIntervalMinutes = () => {
            const startDate = new Date(start);
            const endDate = end ? new Date(end) : new Date();
            const diffInHours = (endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60);

            if (diffInHours <= 72) return 5; // ≤864 points
            if (diffInHours <= 168) return 15; // ≤672
            if (diffInHours <= 360) return 30; // ≤720
            if (diffInHours <= 720) return 60; // ≤720
            if (diffInHours <= 1440) return 120; // ≤720
            if (diffInHours <= 2880) return 240; // ≤720
            return 360; // 6M ≈ 720
        };
        const intervalMinutes = getMacroIntervalMinutes();
        const interval =
            intervalMinutes < 60 ? `${intervalMinutes}min` : `${intervalMinutes / 60}hour`;

        const requestId = ++macroRequestRef.current;
        setMacroLiveLoading(true);
        setMacroFailureOwnerKey(null);
        try {
            const result = await fetchOverviewAnalytics({
                start: bucketedRangeStart(start, intervalMinutes),
                interval,
                page_size: 1000,
            });
            if (
                macroRequestRef.current !== requestId ||
                selectedRangeRef.current !== requestRange ||
                networkGenerationRef.current !== requestGeneration ||
                !isNetworkCacheScopeActive(requestScope)
            ) {
                return;
            }
            const sortedData = [...result.data].sort(
                (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
            );
            setLiveMacroRecord({
                ownerKey: requestOwnerKey,
                data: sortedData,
                observedAt: Date.now(),
            });
            setMacroFailureOwnerKey(null);
            const cache = createLastGoodCache({
                key: marketMacroCacheKey(requestScope, requestRange),
                scope: requestScope,
                isData: isMarketMacroCachePayload,
            });
            void cache.store(sortedData).catch(cacheError => {
                console.warn('[Market] Macro cache store failed:', cacheError);
            });
        } catch (error) {
            if (
                macroRequestRef.current !== requestId ||
                selectedRangeRef.current !== requestRange ||
                networkGenerationRef.current !== requestGeneration
            ) {
                return;
            }
            console.error('Error loading macro analytics:', error);
            setMacroFailureOwnerKey(requestOwnerKey);
        } finally {
            if (
                macroRequestRef.current === requestId &&
                selectedRangeRef.current === requestRange &&
                networkGenerationRef.current === requestGeneration
            ) {
                setMacroLiveLoading(false);
            }
        }
    }, [networkGeneration, selectedRange]);

    const loadBasketStatsData = useCallback(async () => {
        const requestRange = selectedRange;
        const requestGeneration = networkGeneration;
        const requestScope = captureNetworkCacheScope();
        const requestOwnerKey = marketBasketStatsOwnerKey(requestScope, requestRange);
        // The series is hourly: its range starts on the hour, as the other feeds start on
        // their bucket, and every phone reading within the hour asks the same.
        const from = bucketedRangeStart(getDateRangeParams(requestRange).start, 60);
        const requestId = ++basketStatsRequestRef.current;
        setBasketStatsLiveLoading(true);
        setBasketStatsFailureOwnerKey(null);
        const cache = createLastGoodCache({
            key: marketBasketStatsCacheKey(requestScope, requestRange),
            scope: requestScope,
            isData: isMarketBasketStatsCachePayload,
        });
        try {
            // What this phone already holds for the range: only the hours after it are read. A
            // held copy that cannot be read is no copy: the whole range is read instead.
            const held = (await cache.load().catch(() => null))?.data ?? [];
            const fetched = await fetchBasketStats(basketStatsReadFrom(held, from));
            if (
                basketStatsRequestRef.current !== requestId ||
                selectedRangeRef.current !== requestRange ||
                networkGenerationRef.current !== requestGeneration ||
                !isNetworkCacheScopeActive(requestScope)
            ) {
                return;
            }
            const sortedData = mergeBasketStats(held, fetched, from);
            setLiveBasketStatsRecord({
                ownerKey: requestOwnerKey,
                data: sortedData,
                observedAt: Date.now(),
            });
            setBasketStatsFailureOwnerKey(null);
            void cache.store(sortedData).catch(cacheError => {
                console.warn('[Market] Basket stats cache store failed:', cacheError);
            });
        } catch (error) {
            if (
                basketStatsRequestRef.current !== requestId ||
                selectedRangeRef.current !== requestRange ||
                networkGenerationRef.current !== requestGeneration
            ) {
                return;
            }
            console.error('Error loading basket stats:', error);
            setBasketStatsFailureOwnerKey(requestOwnerKey);
        } finally {
            if (
                basketStatsRequestRef.current === requestId &&
                selectedRangeRef.current === requestRange &&
                networkGenerationRef.current === requestGeneration
            ) {
                setBasketStatsLiveLoading(false);
            }
        }
    }, [networkGeneration, selectedRange]);

    useEffect(() => {
        setLiveFearGreedRecord(null);
        setRestoredFearGreedRecord(null);
        setFearGreedLiveLoading(true);
        setFearGreedFailureOwnerKey(null);
        setLiveCurrentMetricsRecord(null);
        setRestoredCurrentMetricsRecord(null);
        setCurrentMetricsLiveLoading(true);
        setCurrentMetricsFailureOwnerKey(null);
        const restoreGeneration = networkGeneration;
        const restoreScope = captureNetworkCacheScope();
        const restoreFearGreedOwnerKey = marketCurrentFearGreedOwnerKey(restoreScope);
        const restoreCurrentMetricsOwnerKey = marketCurrentMetricsOwnerKey(restoreScope);
        const fearGreedRestoreOwner = ++fearGreedRestoreRef.current;
        const currentMetricsRestoreOwner = ++currentMetricsRestoreRef.current;

        const fearGreedCache = createLastGoodCache({
            key: marketCurrentFearGreedCacheKey(restoreScope),
            scope: restoreScope,
            isData: isMarketCurrentFearGreedCachePayload,
        });
        void fearGreedCache
            .load()
            .then(restored => {
                if (
                    fearGreedRestoreRef.current !== fearGreedRestoreOwner ||
                    networkGenerationRef.current !== restoreGeneration ||
                    !isNetworkCacheScopeActive(restoreScope)
                ) {
                    return;
                }
                setRestoredFearGreedRecord(
                    restored
                        ? {
                              ownerKey: restoreFearGreedOwnerKey,
                              data: restored.data,
                              observedAt: restored.observedAt,
                          }
                        : null
                );
            })
            .catch(cacheError => {
                console.warn('[Market] Fear & Greed cache restore failed:', cacheError);
            });

        const currentMetricsCache = createLastGoodCache({
            key: marketCurrentMetricsCacheKey(restoreScope),
            scope: restoreScope,
            isData: isMarketCurrentMetricsCachePayload,
        });
        void currentMetricsCache
            .load()
            .then(restored => {
                if (
                    currentMetricsRestoreRef.current !== currentMetricsRestoreOwner ||
                    networkGenerationRef.current !== restoreGeneration ||
                    !isNetworkCacheScopeActive(restoreScope)
                ) {
                    return;
                }
                setRestoredCurrentMetricsRecord(
                    restored
                        ? {
                              ownerKey: restoreCurrentMetricsOwnerKey,
                              data: restored.data,
                              observedAt: restored.observedAt,
                          }
                        : null
                );
            })
            .catch(cacheError => {
                console.warn('[Market] Current metrics cache restore failed:', cacheError);
            });

        void loadFearGreedData();
        void loadCurrentMetrics();
    }, [loadCurrentMetrics, loadFearGreedData, networkGeneration]);

    useEffect(() => {
        setLivePriceRecord(null);
        setRestoredPriceRecord(null);
        setPriceLiveLoading(true);
        setPriceFailureOwnerKey(null);
        setLiveMacroRecord(null);
        setRestoredMacroRecord(null);
        setMacroLiveLoading(true);
        setMacroFailureOwnerKey(null);
        setLiveBasketStatsRecord(null);
        setRestoredBasketStatsRecord(null);
        setBasketStatsLiveLoading(true);
        setBasketStatsFailureOwnerKey(null);
        const restoreGeneration = networkGeneration;
        const restoreRange = selectedRange;
        const restoreScope = captureNetworkCacheScope();
        const restorePriceOwnerKey = marketPriceHistoryOwnerKey(restoreScope, restoreRange);
        const restoreMacroOwnerKey = marketMacroOwnerKey(restoreScope, restoreRange);
        const priceRestoreOwner = ++priceRestoreRef.current;
        const macroRestoreOwner = ++macroRestoreRef.current;
        const restoreBasketStatsOwnerKey = marketBasketStatsOwnerKey(restoreScope, restoreRange);
        const basketStatsRestoreOwner = ++basketStatsRestoreRef.current;

        const priceCache = createLastGoodCache({
            key: marketPriceHistoryCacheKey(restoreScope, restoreRange),
            scope: restoreScope,
            isData: isMarketPriceHistoryCachePayload,
        });
        void priceCache
            .load()
            .then(restored => {
                if (
                    priceRestoreRef.current !== priceRestoreOwner ||
                    networkGenerationRef.current !== restoreGeneration ||
                    selectedRangeRef.current !== restoreRange ||
                    !isNetworkCacheScopeActive(restoreScope)
                ) {
                    return;
                }
                setRestoredPriceRecord(
                    restored
                        ? {
                              ownerKey: restorePriceOwnerKey,
                              data: restored.data,
                              observedAt: restored.observedAt,
                          }
                        : null
                );
            })
            .catch(cacheError => {
                console.warn('[Market] Price history cache restore failed:', cacheError);
            });

        const macroCache = createLastGoodCache({
            key: marketMacroCacheKey(restoreScope, restoreRange),
            scope: restoreScope,
            isData: isMarketMacroCachePayload,
        });
        void macroCache
            .load()
            .then(restored => {
                if (
                    macroRestoreRef.current !== macroRestoreOwner ||
                    networkGenerationRef.current !== restoreGeneration ||
                    selectedRangeRef.current !== restoreRange ||
                    !isNetworkCacheScopeActive(restoreScope)
                ) {
                    return;
                }
                setRestoredMacroRecord(
                    restored
                        ? {
                              ownerKey: restoreMacroOwnerKey,
                              data: restored.data,
                              observedAt: restored.observedAt,
                          }
                        : null
                );
            })
            .catch(cacheError => {
                console.warn('[Market] Macro cache restore failed:', cacheError);
            });

        const basketStatsCache = createLastGoodCache({
            key: marketBasketStatsCacheKey(restoreScope, restoreRange),
            scope: restoreScope,
            isData: isMarketBasketStatsCachePayload,
        });
        void basketStatsCache
            .load()
            .then(restored => {
                if (
                    basketStatsRestoreRef.current !== basketStatsRestoreOwner ||
                    networkGenerationRef.current !== restoreGeneration ||
                    selectedRangeRef.current !== restoreRange ||
                    !isNetworkCacheScopeActive(restoreScope)
                ) {
                    return;
                }
                setRestoredBasketStatsRecord(
                    restored
                        ? {
                              ownerKey: restoreBasketStatsOwnerKey,
                              data: restored.data,
                              observedAt: restored.observedAt,
                          }
                        : null
                );
            })
            .catch(cacheError => {
                console.warn('[Market] Basket stats cache restore failed:', cacheError);
            });

        void loadPriceData();
        void loadMacroData();
        void loadBasketStatsData();
    }, [loadBasketStatsData, loadMacroData, loadPriceData, networkGeneration, selectedRange]);

    useAppForeground(
        useCallback(() => {
            void loadFearGreedData();
            void loadCurrentMetrics();
            void loadPriceData();
            void loadMacroData();
            void loadBasketStatsData();
            setDiscussionRefreshKey(current => current + 1);
        }, [
            loadBasketStatsData,
            loadCurrentMetrics,
            loadFearGreedData,
            loadMacroData,
            loadPriceData,
        ])
    );

    const currentScope = captureNetworkCacheScope();
    const currentFearGreedOwnerKey = marketCurrentFearGreedOwnerKey(currentScope);
    const currentMetricsOwnerKey = marketCurrentMetricsOwnerKey(currentScope);
    const currentPriceOwnerKey = marketPriceHistoryOwnerKey(currentScope, selectedRange);
    const currentMacroOwnerKey = marketMacroOwnerKey(currentScope, selectedRange);
    const currentBasketStatsOwnerKey = marketBasketStatsOwnerKey(currentScope, selectedRange);
    const fearGreedData = resolveOwnedSourceValue({
        liveRecord: liveFearGreedRecord,
        restoredRecord: restoredFearGreedRecord,
        currentOwnerKey: currentFearGreedOwnerKey,
    });
    const currentMetrics = resolveOwnedSourceValue({
        liveRecord: liveCurrentMetricsRecord,
        restoredRecord: restoredCurrentMetricsRecord,
        currentOwnerKey: currentMetricsOwnerKey,
    });
    const priceData = resolveOwnedSourceList({
        liveRecord: livePriceRecord,
        restoredRecord: restoredPriceRecord,
        currentOwnerKey: currentPriceOwnerKey,
    });
    const macroData = resolveOwnedSourceList({
        liveRecord: liveMacroRecord,
        restoredRecord: restoredMacroRecord,
        currentOwnerKey: currentMacroOwnerKey,
    });
    const basketStatsData = resolveOwnedSourceList({
        liveRecord: liveBasketStatsRecord,
        restoredRecord: restoredBasketStatsRecord,
        currentOwnerKey: currentBasketStatsOwnerKey,
    });
    const currentMetricsAvailable = hasOwnedSourceValue({
        liveRecord: liveCurrentMetricsRecord,
        restoredRecord: restoredCurrentMetricsRecord,
        currentOwnerKey: currentMetricsOwnerKey,
    });
    const fearGreedAvailable = hasOwnedSourceValue({
        liveRecord: liveFearGreedRecord,
        restoredRecord: restoredFearGreedRecord,
        currentOwnerKey: currentFearGreedOwnerKey,
    });
    const priceHistoryAvailable = hasOwnedSourceValue({
        liveRecord: livePriceRecord,
        restoredRecord: restoredPriceRecord,
        currentOwnerKey: currentPriceOwnerKey,
    });
    const macroAvailable = hasOwnedSourceValue({
        liveRecord: liveMacroRecord,
        restoredRecord: restoredMacroRecord,
        currentOwnerKey: currentMacroOwnerKey,
    });
    const basketStatsAvailable = hasOwnedSourceValue({
        liveRecord: liveBasketStatsRecord,
        restoredRecord: restoredBasketStatsRecord,
        currentOwnerKey: currentBasketStatsOwnerKey,
    });
    const currentMetricsFeedStatus = resolveMarketFeedStatus({
        hasVisibleData: currentMetricsAvailable,
        liveLoading: currentMetricsLiveLoading,
        liveReadFailed: currentMetricsFailureOwnerKey === currentMetricsOwnerKey,
    });
    const fearGreedFeedStatus = resolveMarketFeedStatus({
        hasVisibleData: fearGreedAvailable,
        liveLoading: fearGreedLiveLoading,
        liveReadFailed: fearGreedFailureOwnerKey === currentFearGreedOwnerKey,
    });
    const priceHistoryFeedStatus = resolveMarketFeedStatus({
        hasVisibleData: priceHistoryAvailable,
        liveLoading: priceLiveLoading,
        liveReadFailed: priceFailureOwnerKey === currentPriceOwnerKey,
    });
    const macroFeedStatus = resolveMarketFeedStatus({
        hasVisibleData: macroAvailable,
        liveLoading: macroLiveLoading,
        liveReadFailed: macroFailureOwnerKey === currentMacroOwnerKey,
    });
    const basketStatsFeedStatus = resolveMarketFeedStatus({
        hasVisibleData: basketStatsAvailable,
        liveLoading: basketStatsLiveLoading,
        liveReadFailed: basketStatsFailureOwnerKey === currentBasketStatsOwnerKey,
    });
    const discussionFeedStatus = resolveMarketFeedStatus({
        hasVisibleData: discussions.pageSource.hasVisibleSource,
        liveLoading: discussions.pageSource.liveLoading,
        liveReadFailed: discussions.pageSource.liveReadFailed,
    });
    const feedStatuses: Record<MarketFeedKey, MarketFeedStatus> = {
        currentMetrics: currentMetricsFeedStatus,
        fearGreed: fearGreedFeedStatus,
        priceHistory: priceHistoryFeedStatus,
        macro: macroFeedStatus,
        basketStats: basketStatsFeedStatus,
        trendingDiscussions: discussionFeedStatus,
    };
    // Shown once on this network, the page stops waiting on the range-bound feeds: a range
    // picked in a sheet loads inside that sheet's chart. Keyed by a range-free owner key,
    // so a network switch waits for everything again.
    const [shownOnceKey, setShownOnceKey] = useState<string | null>(null);
    const shownOnce = shownOnceKey === currentMetricsOwnerKey;
    const marketPageStatus = resolveMarketPageStatus(feedStatuses, { shownOnce });
    const pageBlocked = marketPageStatus.kind === 'loading';
    useEffect(() => {
        if (!pageBlocked && !shownOnce) setShownOnceKey(currentMetricsOwnerKey);
    }, [pageBlocked, shownOnce, currentMetricsOwnerKey]);
    const taoPriceLoading =
        currentMetricsFeedStatus === 'loading' || priceHistoryFeedStatus === 'loading';
    const fearGreedLoading = fearGreedFeedStatus === 'loading';
    // A range picked holds the last one shown, on this network, until it lands (`rangeHold`):
    // the cells and the sheets keep their figures in place, quiet, and nothing moves.
    const priceHold = useRangeHold({
        data: priceData,
        status: priceHistoryFeedStatus,
        identity: currentMetricsOwnerKey,
        range: selectedRange,
    });
    const macroHold = useRangeHold({
        data: macroData,
        status: macroFeedStatus,
        identity: currentMetricsOwnerKey,
        range: selectedRange,
    });
    const basketStatsHold = useRangeHold({
        data: basketStatsData,
        status: basketStatsFeedStatus,
        identity: currentMetricsOwnerKey,
        range: selectedRange,
    });
    // The cell's own: the price sheet's chart holds its line itself (`TaoPriceChart`).
    const taoPriceCellLoading =
        currentMetricsFeedStatus === 'loading' ||
        (priceHistoryFeedStatus === 'loading' && !priceHold.holding);
    const macroLoading = macroFeedStatus === 'loading' && !macroHold.holding;
    const basketStatsLoading = basketStatsFeedStatus === 'loading' && !basketStatsHold.holding;
    const retryCurrentMetrics = useCallback(() => {
        void loadCurrentMetrics();
    }, [loadCurrentMetrics]);
    const retryFearGreed = useCallback(() => {
        void loadFearGreedData();
    }, [loadFearGreedData]);
    const retryPriceHistory = useCallback(() => {
        void loadPriceData();
    }, [loadPriceData]);
    const retryMacro = useCallback(() => {
        void loadMacroData();
    }, [loadMacroData]);
    const retryBasketStats = useCallback(() => {
        void loadBasketStatsData();
    }, [loadBasketStatsData]);
    const currentMetricsLiveFailed = currentMetricsFailureOwnerKey === currentMetricsOwnerKey;
    const fearGreedLiveFailed = fearGreedFailureOwnerKey === currentFearGreedOwnerKey;
    const priceHistoryLiveFailed = priceFailureOwnerKey === currentPriceOwnerKey;
    const macroLiveFailed = macroFailureOwnerKey === currentMacroOwnerKey;
    const basketStatsLiveFailed = basketStatsFailureOwnerKey === currentBasketStatsOwnerKey;
    const taoPriceUnavailableState =
        currentMetricsFeedStatus === 'failed'
            ? { label: 'Unavailable', retryLabel: 'Retry', onRetry: retryCurrentMetrics }
            : priceHistoryFeedStatus === 'failed'
              ? { label: 'Unavailable', retryLabel: 'Retry', onRetry: retryPriceHistory }
              : undefined;
    const currentMetricsInlineRefreshError =
        currentMetricsLiveFailed && currentMetricsAvailable
            ? { label: 'Current price refresh failed.', onRetry: retryCurrentMetrics }
            : null;
    const priceHistoryInlineRefreshError =
        priceHistoryLiveFailed && priceHistoryAvailable
            ? { label: 'Price history refresh failed.', onRetry: retryPriceHistory }
            : null;
    const fearGreedUnavailableState =
        fearGreedFeedStatus === 'failed'
            ? { label: 'Unavailable', retryLabel: 'Retry', onRetry: retryFearGreed }
            : undefined;
    const fearGreedInlineRefreshError =
        fearGreedLiveFailed && fearGreedAvailable
            ? { label: 'Fear & Greed refresh failed.', onRetry: retryFearGreed }
            : null;
    const macroUnavailableState =
        macroFeedStatus === 'failed'
            ? { label: 'Unavailable', retryLabel: 'Retry', onRetry: retryMacro }
            : undefined;
    const macroInlineRefreshError =
        macroLiveFailed && macroAvailable
            ? { label: 'Macro refresh failed.', onRetry: retryMacro }
            : null;
    const basketStatsUnavailableState =
        basketStatsFeedStatus === 'failed'
            ? { label: 'Unavailable', retryLabel: 'Retry', onRetry: retryBasketStats }
            : undefined;
    const basketStatsInlineRefreshError =
        basketStatsLiveFailed && basketStatsAvailable
            ? { label: 'Baskets refresh failed.', onRetry: retryBasketStats }
            : null;
    const canOpenPriceModal =
        taoPriceUnavailableState === undefined &&
        !currentMetricsLiveFailed &&
        !priceHistoryLiveFailed &&
        currentMetrics !== null;
    const canOpenFearGreedModal = fearGreedUnavailableState === undefined && !fearGreedLiveFailed;
    const canOpenMacroModal = macroUnavailableState === undefined && !macroLiveFailed;
    // Open, a sheet is where its range is picked, and a range that fails to load is that
    // sheet's to show — in its chart, with Retry — not a reason to take the sheet away.
    // The price sheet still leaves when the price it is headed by is gone.
    const canKeepPriceModal =
        currentMetrics !== null &&
        currentMetricsFeedStatus !== 'failed' &&
        !currentMetricsLiveFailed;
    const pinnedPriceActionDisabled = pageBlocked || !canOpenPriceModal || currentMetrics === null;
    useEffect(() => {
        if (!canKeepPriceModal) setShowPriceModal(false);
    }, [canKeepPriceModal]);
    useEffect(() => {
        if (!canOpenFearGreedModal) setShowFearGreedModal(false);
    }, [canOpenFearGreedModal]);
    useEffect(() => {
        if (!pageBlocked) return;
        setShowPriceModal(false);
        setShowMacroModal(false);
        setShowFearGreedModal(false);
    }, [pageBlocked]);

    // Load 30 days of index history the first time the modal opens
    useEffect(() => {
        if (!showFearGreedModal || fearGreedHistoryLoadedRef.current) return;
        const opened = beginFearGreedHistoryRequest(fearGreedHistoryRequestRef.current);
        fearGreedHistoryRequestRef.current = opened.requestId;
        fearGreedHistoryLoadedRef.current = opened.loaded;
        setFearGreedHistoryLoading(opened.loading);
        const requestId = opened.requestId;
        const requestGeneration = networkGeneration;
        const requestScope = captureNetworkCacheScope();
        const requestOwnerKey = marketFearGreedHistoryOwnerKey(requestScope);
        const publish = () =>
            shouldPublishOwnedLazyResult({
                requestId,
                activeRequestId: fearGreedHistoryRequestRef.current,
                requestGeneration,
                activeGeneration: networkGenerationRef.current,
                requestOwnerKey,
                currentOwnerKey: marketFearGreedHistoryOwnerKey(captureNetworkCacheScope()),
                scopeActive: isNetworkCacheScopeActive(requestScope),
            });
        let completed = false;
        // The endpoint feeds `start` straight into ClickHouse and only accepts YYYY-MM-DD
        const start = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        fetchFearGreedIndex({ start })
            .then(points => {
                if (!publish()) return;
                const sorted = [...points].sort(
                    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
                );
                setFearGreedHistory(sorted);
                completed = true;
            })
            .catch(error => {
                console.error('Error loading fear & greed history:', error);
                if (publish()) fearGreedHistoryLoadedRef.current = false;
            })
            .finally(() => {
                if (publish()) setFearGreedHistoryLoading(false);
            });
        return () => {
            if (completed) return;
            const reset = cleanupPendingFearGreedHistoryRequest(fearGreedHistoryRequestRef.current);
            fearGreedHistoryRequestRef.current = reset.requestId;
            fearGreedHistoryLoadedRef.current = reset.loaded;
            setFearGreedHistoryLoading(reset.loading);
        };
    }, [networkGeneration, showFearGreedModal]);

    useEffect(() => {
        setFearGreedHistory([]);
        setFearGreedHistoryLoading(false);
        fearGreedHistoryLoadedRef.current = false;
        fearGreedHistoryRequestRef.current += 1;
    }, [networkGeneration]);

    const handleRefresh = async () => {
        setRefreshing(true);
        setDiscussionRefreshKey(current => current + 1);
        await Promise.all([
            loadFearGreedData(),
            loadCurrentMetrics(),
            loadPriceData(),
            loadMacroData(),
            loadBasketStatsData(),
        ]);
        setRefreshing(false);
    };

    const handleRangeChange = (range: DateRangeOption) => {
        setSelectedRange(range);
    };

    const calculatePriceChange = (series: readonly HistoricalPriceDataPoint[]) => {
        if (!series.length || !currentMetrics) {
            return { priceChange: undefined, percentChange: undefined };
        }
        const latestPrice = currentMetrics.price;
        const oldestPrice = series[0].price;
        const priceChange = latestPrice - oldestPrice;
        const percentChange = (priceChange / oldestPrice) * 100;
        return { priceChange, percentChange };
    };

    const { priceChange, percentChange } = calculatePriceChange(priceData);
    // The cells draw what they hold: the last range shown while the next one loads.
    const cellPercentChange = calculatePriceChange(priceHold.data).percentChange;

    // Extract prices from actual historical data for sparkline
    const sparklineData = useMemo(() => priceHold.data.map(d => d.price), [priceHold.data]);

    // The cell's figure and its trend are one series: the sum of alpha prices, the sheet's first.
    const macroCellData = macroHold.data;
    const macroTrendData = useMemo(() => macroCellData.map(m => m.sum_price), [macroCellData]);
    const macroSumOfPrices =
        macroCellData.length > 0
            ? macroCellData[macroCellData.length - 1].sum_price.toFixed(2)
            : undefined;

    const macroTrendColor =
        macroTrendData.length > 1
            ? macroTrendData[macroTrendData.length - 1] >= macroTrendData[0]
                ? colors.trend.up
                : colors.trend.down
            : colors.accent.primary;

    // The cell's figure and its trend are one series: the baskets' total worth, in TAO.
    const basketCellData = basketStatsHold.data;
    const basketNavTrendData = useMemo(
        () => basketCellData.map(point => point.total_nav_tao),
        [basketCellData]
    );
    const latestBasketStats =
        basketCellData.length > 0 ? basketCellData[basketCellData.length - 1] : null;
    const basketsCaption = latestBasketStats
        ? `${groupThousands(String(latestBasketStats.num_funds))} ${
              latestBasketStats.num_funds === 1 ? 'basket' : 'baskets'
          }`
        : undefined;
    const basketNavTrendColor =
        basketNavTrendData.length > 1
            ? basketNavTrendData[basketNavTrendData.length - 1] >= basketNavTrendData[0]
                ? colors.trend.up
                : colors.trend.down
            : colors.accent.primary;

    const priceTrendColor =
        cellPercentChange !== undefined
            ? cellPercentChange >= 0
                ? colors.trend.up
                : colors.trend.down
            : colors.accent.primary;
    const marketLoadingOverlay = (
        <LoadingState
            mode="overlay"
            status={pageBlocked ? 'loading' : 'ready'}
            loadingLabel="Loading market..."
        />
    );

    return (
        <ScreenWrapper paddingTop={0}>
            <PinnedHeaderBand>
                <ScreenHeader
                    title="Metrics"
                    testID="MarketTitle"
                    actions={
                        priceScrolledAway && canOpenPriceModal && currentMetrics ? (
                            <TouchableOpacity
                                style={styles(colors).pinnedPrice}
                                onPress={() => {
                                    if (pinnedPriceActionDisabled) return;
                                    setShowPriceModal(true);
                                }}
                                disabled={pinnedPriceActionDisabled}
                                accessibilityRole="button"
                                accessibilityLabel="TAO price"
                                accessibilityState={{ disabled: pinnedPriceActionDisabled }}
                            >
                                <Text style={styles(colors).pinnedPricePair}>
                                    {`TAO/${fiat.code.toUpperCase()}`}
                                </Text>
                                <AmountText style={styles(colors).pinnedPriceValue}>
                                    {formatTaoFiatPrice(currentMetrics.price) ?? '—'}
                                </AmountText>
                                <MiniSparkline
                                    data={sparklineData}
                                    color={priceTrendColor}
                                    dimmed={priceHold.holding}
                                />
                            </TouchableOpacity>
                        ) : null
                    }
                />
            </PinnedHeaderBand>
            <View style={styles(colors).pageGate} onLayout={metricsGround.onListLayout}>
                <View
                    style={styles(colors).pageContent}
                    pointerEvents={pageBlocked ? 'none' : 'auto'}
                    accessibilityElementsHidden={Platform.OS === 'ios' ? pageBlocked : undefined}
                    importantForAccessibility={
                        Platform.OS === 'android' && pageBlocked ? 'no-hide-descendants' : 'auto'
                    }
                >
                    <StickyGround source={metricsGround.source}>
                        <Animated.ScrollView
                            ref={metricsGround.listRef}
                            onLayout={metricsGround.onListLayout}
                            style={styles(colors).scrollView}
                            // The last row ends a content-gutter above the page's foot — and above
                            // the floating Savant glyph when Settings gives the foot one.
                            contentContainerStyle={{ paddingBottom: footClearance }}
                            showsVerticalScrollIndicator={false}
                            onScroll={metricsGround.onScroll}
                            StickyHeaderComponent={StickyGroundHeader}
                            scrollEventThrottle={scrollEventThrottleMs}
                            stickyHeaderIndices={[1]}
                            refreshControl={
                                <RefreshControl
                                    refreshing={refreshing}
                                    onRefresh={handleRefresh}
                                    tintColor={colors.accent.primary}
                                />
                            }
                        >
                            {/* Child 0: the metrics and the section title scroll away. Child 1 —
                            the Trending/Watchlist tabs — pins to the top while child 2 scrolls
                            underneath, the same split the Subnets table uses for its headers. */}
                            <View onLayout={metricsGround.onAboveLayout}>
                                {/* The figures as a grid, two cells a row: price and mood, the macro figure
                                and the baskets, then the two doors; dots between cells and rows. */}
                                <View
                                    style={styles(colors).metricsGroup}
                                    onLayout={event =>
                                        setMetricsGroupTop(event.nativeEvent.layout.y)
                                    }
                                >
                                    <View
                                        style={styles(colors).metricsRow}
                                        onLayout={event => {
                                            const { y, height } = event.nativeEvent.layout;
                                            setPriceRowBottom(metricsGroupTop + y + height);
                                        }}
                                    >
                                        <View
                                            style={styles(colors).metricsCell}
                                            testID="MarketTaoPrice"
                                        >
                                            <MetricTile
                                                title={`TAO / ${fiat.code.toUpperCase()}`}
                                                caption={`Price trend • ${priceHold.range}`}
                                                value={
                                                    currentMetrics
                                                        ? (formatTaoFiatPrice(
                                                              currentMetrics.price
                                                          ) ?? undefined)
                                                        : undefined
                                                }
                                                trendData={sparklineData}
                                                trendColor={priceTrendColor}
                                                onPress={
                                                    canOpenPriceModal
                                                        ? () => setShowPriceModal(true)
                                                        : undefined
                                                }
                                                isLoading={taoPriceCellLoading}
                                                holding={priceHold.holding}
                                                unavailableState={taoPriceUnavailableState}
                                                testID="TAOPrice"
                                            />
                                            {currentMetricsInlineRefreshError ? (
                                                <InlineFeedError
                                                    label={currentMetricsInlineRefreshError.label}
                                                    onRetry={
                                                        currentMetricsInlineRefreshError.onRetry
                                                    }
                                                />
                                            ) : null}
                                            {priceHistoryInlineRefreshError ? (
                                                <InlineFeedError
                                                    label={priceHistoryInlineRefreshError.label}
                                                    onRetry={priceHistoryInlineRefreshError.onRetry}
                                                />
                                            ) : null}
                                        </View>
                                        <Divider vertical inset="top" />
                                        <View
                                            style={styles(colors).metricsCell}
                                            testID="MarketFearGreed"
                                        >
                                            <MetricTile
                                                title="Fear & Greed Index"
                                                value={fearGreedData?.fear_greed_index.toFixed(1)}
                                                readAloud={fearGreedData?.sentiment}
                                                barometerValue={fearGreedData?.fear_greed_index}
                                                onPress={
                                                    canOpenFearGreedModal
                                                        ? () => setShowFearGreedModal(true)
                                                        : undefined
                                                }
                                                isLoading={fearGreedLoading}
                                                unavailableState={fearGreedUnavailableState}
                                                testID="FearGreedIndex"
                                            />
                                            {fearGreedInlineRefreshError ? (
                                                <InlineFeedError
                                                    label={fearGreedInlineRefreshError.label}
                                                    onRetry={fearGreedInlineRefreshError.onRetry}
                                                />
                                            ) : null}
                                        </View>
                                    </View>
                                    <Divider />
                                    <View style={styles(colors).metricsRow}>
                                        <View
                                            style={styles(colors).metricsCell}
                                            testID="MarketMacroAnalytics"
                                        >
                                            <MetricTile
                                                title="Macro Analytics"
                                                caption={`Sum of alpha prices • ${macroHold.range}`}
                                                value={macroSumOfPrices}
                                                trendData={macroTrendData}
                                                trendColor={macroTrendColor}
                                                onPress={
                                                    canOpenMacroModal
                                                        ? () => setShowMacroModal(true)
                                                        : undefined
                                                }
                                                isLoading={macroLoading}
                                                holding={macroHold.holding}
                                                unavailableState={macroUnavailableState}
                                                testID="MacroAnalytics"
                                            />
                                            {macroInlineRefreshError ? (
                                                <InlineFeedError
                                                    label={macroInlineRefreshError.label}
                                                    onRetry={macroInlineRefreshError.onRetry}
                                                />
                                            ) : null}
                                        </View>
                                        <Divider vertical />
                                        <View
                                            style={styles(colors).metricsCell}
                                            testID="MarketBaskets"
                                        >
                                            <MetricTile
                                                title="Baskets"
                                                caption={basketsCaption}
                                                value={
                                                    latestBasketStats
                                                        ? `${groupThousands(latestBasketStats.total_nav_tao.toFixed(0))} τ`
                                                        : undefined
                                                }
                                                trendData={basketNavTrendData}
                                                trendColor={basketNavTrendColor}
                                                onPress={() => navigation.navigate('Baskets')}
                                                isLoading={basketStatsLoading}
                                                holding={basketStatsHold.holding}
                                                unavailableState={basketStatsUnavailableState}
                                                testID="BasketsLink"
                                            />
                                            {basketStatsInlineRefreshError ? (
                                                <InlineFeedError
                                                    label={basketStatsInlineRefreshError.label}
                                                    onRetry={basketStatsInlineRefreshError.onRetry}
                                                />
                                            ) : null}
                                        </View>
                                    </View>
                                    <Divider />
                                    <View style={styles(colors).metricsRow}>
                                        <View
                                            style={styles(colors).metricsCell}
                                            testID="MarketValidators"
                                        >
                                            <MetricRow
                                                title="Validators"
                                                subtitle="Root APY"
                                                onPress={() => navigation.navigate('Validators')}
                                                isLast
                                                testID="ValidatorsLink"
                                            />
                                        </View>
                                        <Divider vertical inset="bottom" />
                                        <View
                                            style={styles(colors).metricsCell}
                                            testID="MarketHalvings"
                                        >
                                            <MetricRow
                                                title="Halvings"
                                                subtitle="Next halving"
                                                onPress={() => navigation.navigate('Halvings')}
                                                isLast
                                                testID="HalvingsLink"
                                            />
                                        </View>
                                    </View>
                                </View>

                                {discussions.title}
                            </View>

                            <View>{discussions.header}</View>

                            {discussions.body}
                        </Animated.ScrollView>
                    </StickyGround>

                    <BottomModal
                        visible={!pageBlocked && canKeepPriceModal && showPriceModal}
                        onClose={() => setShowPriceModal(false)}
                        title={`TAO/${fiat.code.toUpperCase()}`}
                    >
                        <TaoPriceChart
                            data={priceData}
                            currentPrice={currentMetrics?.price}
                            rangeChange={priceChange}
                            rangePercentChange={percentChange}
                            isLoading={taoPriceLoading}
                            historyLoading={priceHistoryFeedStatus === 'loading'}
                            // The network's scope, not the range: a range on its way holds
                            // the last line drawn on this network only.
                            holdIdentity={currentMetricsOwnerKey}
                            onRetry={
                                priceHistoryFeedStatus === 'failed' ? retryPriceHistory : undefined
                            }
                            selectedRange={selectedRange}
                            onRangeChange={handleRangeChange}
                        />
                        {/* The figures about TAO itself sit under its chart, out of the page's grid. */}
                        {currentMetrics ? <TaoMarketStats metrics={currentMetrics} /> : null}
                    </BottomModal>

                    <BottomModal
                        visible={!pageBlocked && showMacroModal}
                        onClose={() => setShowMacroModal(false)}
                        title="Macro Analytics"
                    >
                        <MacroAnalyticsCards
                            data={macroHold.data}
                            isLoading={macroLoading}
                            holding={macroHold.holding}
                            failedRange={macroHold.failedOver ? selectedRange : undefined}
                            onRetry={macroFeedStatus === 'failed' ? retryMacro : undefined}
                            selectedRange={selectedRange}
                            onRangeChange={handleRangeChange}
                        />
                    </BottomModal>

                    <BottomModal
                        visible={!pageBlocked && canOpenFearGreedModal && showFearGreedModal}
                        onClose={() => setShowFearGreedModal(false)}
                        title="Fear & Greed Index"
                    >
                        <FearGreedModalContent
                            current={fearGreedData}
                            history={fearGreedHistory}
                            historyLoading={fearGreedHistoryLoading}
                        />
                    </BottomModal>
                </View>
                {marketLoadingOverlay}
            </View>
        </ScreenWrapper>
    );
}

function InlineFeedError({ label, onRetry }: { label: string; onRetry: () => void }) {
    const { colors } = useTheme();
    return (
        <View style={styles(colors).inlineFeedErrorBanner}>
            <Text style={styles(colors).inlineFeedErrorText}>{label}</Text>
            <AppButton variant="neutral" label="Retry" onPress={onRetry} />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        pinnedPrice: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        pinnedPricePair: { ...textStyles(colors).label, color: colors.text.tertiary },
        pinnedPriceValue: {
            ...amountFigures,
            fontSize: typography.fontSize.sm,
            color: colors.text.primary,
        },
        scrollView: {
            flex: 1,
        },
        pageGate: {
            flex: 1,
            position: 'relative',
        },
        pageContent: {
            flex: 1,
        },
        metricsGroup: {
            marginBottom: spacing.md,
        },
        metricsRow: {
            flexDirection: 'row',
            gap: spacing.md,
        },
        metricsCell: {
            flex: 1,
            minWidth: 0,
        },
        inlineFeedErrorBanner: {
            backgroundColor: colors.background.secondary,
            borderWidth: 1,
            borderColor: colors.status.error,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.base,
            gap: spacing.xs,
        },
        inlineFeedErrorText: {
            ...textStyles(colors).label,
            color: colors.status.error,
        },
    })
);
