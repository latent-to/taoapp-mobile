import React, { useState, useEffect, useCallback } from 'react';
import { GroundFill } from '@/src/components/ui/ScreenGround';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useTheme, spacing, textStyles, typography, ColorPalette } from '@/src/theme';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import {
    SOCIAL_MARK_SIZE,
    SocialCard,
    SocialMeta,
} from '@/src/components/subnet-detail/SocialCard';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { Divider } from '@/src/components/ui/Divider';
import { SegmentedControl } from '@/src/components/ui/SegmentedControl';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { loadSubnetWatchlist } from '@/src/lib/watchlist';
import { createLastGoodCache } from '@/src/lib/last-good-cache';
import { fetchDiscussionSummary } from '@/src/lib/history-feeds';
import {
    formatDigestActivity,
    formatDigestDay,
    selectTrendingDigests,
    selectWatchlistDigests,
    utcDay,
    type SocialSummaryItem,
} from '@/src/lib/subnet-social';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { ListErrorState } from '@/src/components/ui/PaginatedListShell';
import type { SubnetScreenerItem } from '@/src/types';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import {
    hasOwnedSourceValue,
    isMarketTrendingDiscussionsCachePayload,
    marketTrendingDiscussionsCacheKey,
    marketTrendingDiscussionsOwnerKey,
    resolveOwnedSourceList,
    type OwnedSourceRecord,
} from '@/src/lib/last-good-source-cache';
import {
    marketWatchlistDiscussionsOwnerKey,
    resetOwnedLazyLoadState,
    resolveOwnedLazyList,
    shouldPublishOwnedLazyResult,
} from '@/src/lib/market/lazy-owned-source';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

type DiscussionTab = 'trending' | 'watchlist';

const DISCUSSION_TABS: { label: string; value: DiscussionTab }[] = [
    { label: 'Trending', value: 'trending' },
    { label: 'Watchlist', value: 'watchlist' },
];

interface DiscussionCardProps {
    discussion: SocialSummaryItem;
    subnetData: SubnetScreenerItem | undefined;
}

interface TrendingDiscussionsOptions {
    refreshKey?: number;
}

interface TrendingDiscussionsPageSourceStatus {
    hasVisibleSource: boolean;
    liveLoading: boolean;
    liveReadFailed: boolean;
}

/** The section split in three so the host can pin the tabs, the way the screener
 *  table hands back a `header` its screen keeps at the top while rows scroll. */
interface TrendingDiscussions {
    title: React.ReactElement;
    header: React.ReactElement;
    body: React.ReactElement;
    pageSource: TrendingDiscussionsPageSourceStatus;
    retry: () => void;
}

/**
 * A subnet's latest discussion, as the same card the subnet page draws its own days in
 * (SocialCard): the subnet and the day, the headline first, then what the summary is.
 */
function DiscussionCard({ discussion, subnetData }: DiscussionCardProps) {
    const { colors } = useTheme();
    const navigation = useNavigation();
    const s = styles(colors);

    const subnetName = subnetData?.subnet_name ?? `SN${discussion.netuid}`;

    const content = (
        <SocialCard
            mark={<SubnetLogo netuid={discussion.netuid} style={s.mark} />}
            top={
                // The day never gives way: a long subnet name shortens first.
                <View style={s.top}>
                    <View style={s.topText}>
                        <SocialMeta>{subnetName}</SocialMeta>
                        <SocialMeta keep>· {formatDigestDay(discussion.day)}</SocialMeta>
                    </View>
                    {subnetData && <Icon name="open" role="control" color={colors.text.tertiary} />}
                </View>
            }
            footer={formatDigestActivity(discussion)}
        >
            <Text style={s.headline} numberOfLines={2}>
                {discussion.headline}
            </Text>
        </SocialCard>
    );

    // Read as one, in plain words: whose talk, which day, what about, and what it is.
    const label = `${subnetName}, ${formatDigestDay(discussion.day)}. ${discussion.headline}. ${formatDigestActivity(discussion)}`;

    // A subnet the screener does not list has no page to open: its card is not a button.
    if (!subnetData) {
        return (
            <View accessible accessibilityLabel={label}>
                {content}
            </View>
        );
    }
    return (
        <TouchableOpacity
            onPress={() => (navigation as any).navigate('SubnetDetail', { subnetData })}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint="Opens the subnet page"
        >
            {content}
        </TouchableOpacity>
    );
}

const TOP_LINE = Math.round(typography.fontSize.sm * typography.lineHeight.normal);
const HEADLINE_LINE = Math.round(typography.fontSize.base * typography.lineHeight.normal);

function DiscussionListSkeleton({ colors }: { colors: ColorPalette }) {
    const layout = useModeLayout();
    const s = styles(colors);
    return (
        <View>
            {[0, 1, 2].map(i => (
                <React.Fragment key={i}>
                    {i > 0 && <Divider />}
                    <SocialCard
                        mark={
                            <SkeletonBox
                                width={SOCIAL_MARK_SIZE}
                                height={SOCIAL_MARK_SIZE}
                                borderRadius={layout.radius.pill}
                            />
                        }
                        top={<SkeletonBox width="40%" height={TOP_LINE} />}
                    >
                        {/* As tall as the row it stands in for: two headline lines, a footer. */}
                        <View>
                            <SkeletonBox width="100%" height={HEADLINE_LINE} />
                            <SkeletonBox width="60%" height={HEADLINE_LINE} />
                        </View>
                        <View style={s.skeletonFooter}>
                            <SkeletonBox width="50%" height={TOP_LINE} />
                        </View>
                    </SocialCard>
                </React.Fragment>
            ))}
        </View>
    );
}

export function useTrendingDiscussions({
    refreshKey = 0,
}: TrendingDiscussionsOptions): TrendingDiscussions {
    const { colors } = useTheme();
    const { subnetScreenerData } = usePortfolio();
    const { generation } = useNetwork();

    const [activeTab, setActiveTab] = useState<DiscussionTab>('trending');
    const activeTabRef = React.useRef<DiscussionTab>('trending');
    const setActiveTabAndRef = (tab: DiscussionTab) => {
        activeTabRef.current = tab;
        setActiveTab(tab);
    };

    // One summary feeds both tabs: Trending takes the fresh ones, Watchlist the starred.
    const [liveTrendingRecord, setLiveTrendingRecord] = useState<OwnedSourceRecord<
        SocialSummaryItem[]
    > | null>(null);
    const [restoredTrendingRecord, setRestoredTrendingRecord] = useState<OwnedSourceRecord<
        SocialSummaryItem[]
    > | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [trendingFailureOwnerKey, setTrendingFailureOwnerKey] = useState<string | null>(null);
    const trendingRequestIdRef = React.useRef(0);
    const trendingRestoreOwnerRef = React.useRef(0);
    const generationRef = React.useRef(generation);
    generationRef.current = generation;

    // The starred subnets, read for the network they belong to.
    const [watchlistRecord, setWatchlistRecord] = useState<OwnedSourceRecord<number[]> | null>(
        null
    );
    const [watchlistLoading, setWatchlistLoading] = useState(false);
    const [watchlistLoaded, setWatchlistLoaded] = useState(false);
    const [watchlistError, setWatchlistError] = useState<string | null>(null);
    const watchlistRequestIdRef = React.useRef(0);
    const currentScope = captureNetworkCacheScope();
    const currentTrendingOwnerKey = marketTrendingDiscussionsOwnerKey(currentScope);
    const currentWatchlistOwnerKey = marketWatchlistDiscussionsOwnerKey(currentScope);
    const summary = resolveOwnedSourceList({
        liveRecord: liveTrendingRecord,
        restoredRecord: restoredTrendingRecord,
        currentOwnerKey: currentTrendingOwnerKey,
    });
    const hasVisibleTrendingSource = hasOwnedSourceValue({
        liveRecord: liveTrendingRecord,
        restoredRecord: restoredTrendingRecord,
        currentOwnerKey: currentTrendingOwnerKey,
    });
    const trendingLiveFailed = trendingFailureOwnerKey === currentTrendingOwnerKey;
    const hasWatchlist = watchlistRecord?.ownerKey === currentWatchlistOwnerKey;
    const watchlistNetuids = resolveOwnedLazyList(watchlistRecord, currentWatchlistOwnerKey);

    const loadTrendingDiscussions = useCallback(async () => {
        const requestId = ++trendingRequestIdRef.current;
        const requestGeneration = generation;
        const requestScope = captureNetworkCacheScope();
        const requestOwnerKey = marketTrendingDiscussionsOwnerKey(requestScope);
        const isCurrent = () =>
            requestId === trendingRequestIdRef.current &&
            generationRef.current === requestGeneration &&
            isNetworkCacheScopeActive(requestScope);
        setIsLoading(true);
        try {
            const items = await fetchDiscussionSummary();
            if (!isCurrent()) return;
            setLiveTrendingRecord({
                ownerKey: requestOwnerKey,
                data: items,
                observedAt: Date.now(),
            });
            setTrendingFailureOwnerKey(null);
            const cache = createLastGoodCache({
                key: marketTrendingDiscussionsCacheKey(requestScope),
                scope: requestScope,
                isData: isMarketTrendingDiscussionsCachePayload,
            });
            void cache.store(items).catch(cacheError => {
                console.warn('[TrendingDiscussions] Cache store failed:', cacheError);
            });
        } catch (error) {
            if (!isCurrent()) return;
            console.error('[TrendingDiscussions] Failed to load summaries:', error);
            setTrendingFailureOwnerKey(requestOwnerKey);
        } finally {
            if (
                requestId === trendingRequestIdRef.current &&
                generationRef.current === requestGeneration
            ) {
                setIsLoading(false);
            }
        }
    }, [generation]);

    useEffect(() => {
        setLiveTrendingRecord(null);
        setRestoredTrendingRecord(null);
        setIsLoading(true);
        setTrendingFailureOwnerKey(null);
        const restoreGeneration = generation;
        const restoreScope = captureNetworkCacheScope();
        const restoreOwnerKey = marketTrendingDiscussionsOwnerKey(restoreScope);
        const restoreOwner = ++trendingRestoreOwnerRef.current;
        const trendingCache = createLastGoodCache({
            key: marketTrendingDiscussionsCacheKey(restoreScope),
            scope: restoreScope,
            isData: isMarketTrendingDiscussionsCachePayload,
        });
        void trendingCache
            .load()
            .then(restored => {
                if (
                    trendingRestoreOwnerRef.current !== restoreOwner ||
                    generationRef.current !== restoreGeneration ||
                    !isNetworkCacheScopeActive(restoreScope)
                ) {
                    return;
                }
                setRestoredTrendingRecord(
                    restored
                        ? {
                              ownerKey: restoreOwnerKey,
                              data: restored.data,
                              observedAt: restored.observedAt,
                          }
                        : null
                );
            })
            .catch(cacheError => {
                console.warn('[TrendingDiscussions] Cache restore failed:', cacheError);
            });
    }, [generation]);

    useFocusEffect(
        useCallback(() => {
            void loadTrendingDiscussions();
            return () => {
                trendingRequestIdRef.current += 1;
            };
        }, [loadTrendingDiscussions, refreshKey])
    );

    const loadWatchlistDiscussions = useCallback(async () => {
        const requestId = ++watchlistRequestIdRef.current;
        const requestGeneration = generation;
        const requestScope = captureNetworkCacheScope();
        const requestOwnerKey = marketWatchlistDiscussionsOwnerKey(requestScope);
        const publishable = () =>
            shouldPublishOwnedLazyResult({
                requestId,
                activeRequestId: watchlistRequestIdRef.current,
                requestGeneration,
                activeGeneration: generationRef.current,
                requestOwnerKey,
                currentOwnerKey: marketWatchlistDiscussionsOwnerKey(captureNetworkCacheScope()),
                scopeActive: isNetworkCacheScopeActive(requestScope),
            });
        setWatchlistLoading(true);
        setWatchlistError(null);
        try {
            const netuids = await loadSubnetWatchlist();
            if (!publishable()) return;
            setWatchlistRecord({
                ownerKey: requestOwnerKey,
                data: netuids,
                observedAt: Date.now(),
            });
        } catch (error) {
            if (!publishable()) return;
            console.error('[TrendingDiscussions] Failed to load watchlist:', error);
            setWatchlistError("Couldn't load your watchlist.");
        } finally {
            if (publishable()) {
                setWatchlistLoading(false);
                setWatchlistLoaded(true);
            }
        }
    }, [generation]);

    useEffect(() => {
        const reset = resetOwnedLazyLoadState();
        setWatchlistRecord(null);
        setWatchlistLoaded(reset.loaded);
        setWatchlistLoading(reset.loading);
        setWatchlistError(reset.error);
        watchlistRequestIdRef.current += 1;
    }, [generation]);

    // The stars change on other screens: they are read again whenever Watchlist is opened,
    // on every return to the screen while it is open, and on every refresh.
    useEffect(() => {
        if (activeTab === 'watchlist') void loadWatchlistDiscussions();
    }, [activeTab, loadWatchlistDiscussions]);

    useFocusEffect(
        useCallback(() => {
            if (activeTabRef.current === 'watchlist') void loadWatchlistDiscussions();
            // refreshKey is a trigger, not a value the effect reads.
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [loadWatchlistDiscussions, refreshKey])
    );

    const todayUtc = utcDay();
    const activeDiscussions =
        activeTab === 'trending'
            ? selectTrendingDigests(summary, todayUtc)
            : selectWatchlistDigests(summary, watchlistNetuids, todayUtc);
    // Nothing to show yet and the summary is on its way: a restored copy whose days have
    // all passed the window waits for the live one rather than read as empty. Watchlist
    // cards come from the same summary, so they wait for it as well; a starred list already
    // read stays shown while it is read again.
    const hasLiveTrending = liveTrendingRecord?.ownerKey === currentTrendingOwnerKey;
    const activeLoading =
        (isLoading && !hasLiveTrending && activeDiscussions.length === 0) ||
        (activeTab === 'watchlist' && !hasWatchlist && (watchlistLoading || !watchlistLoaded));
    const retryTrending = useCallback(() => {
        void loadTrendingDiscussions();
    }, [loadTrendingDiscussions]);

    const emptyText = () => {
        if (activeTab === 'trending') return 'No discussion summaries from the last 3 days.';
        if (watchlistNetuids.length === 0) return 'Star a subnet to see its discussions here.';
        return 'No discussion summaries for your watchlist in the last 2 weeks.';
    };

    const renderContent = () => {
        if (activeLoading) {
            return <DiscussionListSkeleton colors={colors} />;
        }

        if (trendingLiveFailed && !hasVisibleTrendingSource) {
            return <ListErrorState error="Couldn't load discussions." onRetry={retryTrending} />;
        }

        if (activeTab === 'watchlist' && watchlistError && !hasWatchlist) {
            return (
                <ListErrorState
                    error={watchlistError}
                    onRetry={() => void loadWatchlistDiscussions()}
                />
            );
        }

        return (
            <View style={styles(colors).list}>
                {hasVisibleTrendingSource && trendingLiveFailed && (
                    <ListErrorState
                        error="Couldn't load discussions."
                        onRetry={retryTrending}
                        retrying={isLoading}
                    />
                )}
                {activeTab === 'watchlist' && watchlistError && (
                    <ListErrorState
                        error={watchlistError}
                        onRetry={() => void loadWatchlistDiscussions()}
                        retrying={watchlistLoading}
                    />
                )}
                {activeDiscussions.length === 0 ? (
                    <View style={styles(colors).emptyState}>
                        <Text style={styles(colors).emptyStateText}>{emptyText()}</Text>
                    </View>
                ) : (
                    <View>
                        {activeDiscussions.map((discussion, index) => (
                            <React.Fragment key={discussion.netuid}>
                                {index > 0 && <Divider />}
                                <DiscussionCard
                                    discussion={discussion}
                                    subnetData={subnetScreenerData.find(
                                        s => s.netuid === discussion.netuid
                                    )}
                                />
                            </React.Fragment>
                        ))}
                    </View>
                )}
            </View>
        );
    };

    return {
        title: (
            <View style={styles(colors).titleRow}>
                <Text style={styles(colors).title} accessibilityRole="header">
                    Discussion
                </Text>
                <HelpHint topic="social-ai-summary" />
            </View>
        ),
        header: (
            <View style={styles(colors).tabBand}>
                <GroundFill sticky />
                <SegmentedControl<DiscussionTab>
                    tabs={DISCUSSION_TABS}
                    activeValue={activeTab}
                    onValueChange={setActiveTabAndRef}
                />
            </View>
        ),
        body: renderContent(),
        pageSource: {
            hasVisibleSource: hasVisibleTrendingSource,
            liveLoading: isLoading,
            liveReadFailed: trendingLiveFailed,
        },
        retry: retryTrending,
    };
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // A section heading on the title's line, as every heading and list text stands.
        titleRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        title: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
        },
        /* Pinned at the top of the screen while the cards scroll under it: opaque so
         * they pass out of sight. No hairline — like every other pinned tab band, its
         * own bottom edge is the line. */
        tabBand: {
            backgroundColor: colors.background.primary,
            // The band owns all the air around the tabs, so the gap above them matches
            // the one below down to the first card. A margin on the title would double it.
            paddingTop: spacing.sm,
            paddingBottom: spacing.sm,
        },
        emptyState: {
            paddingVertical: spacing.xxl,
            alignItems: 'center',
            gap: spacing.sm,
        },
        emptyStateText: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
        list: {
            gap: spacing.sm,
        },
        mark: {
            width: SOCIAL_MARK_SIZE,
            height: SOCIAL_MARK_SIZE,
        },
        top: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        topText: {
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            gap: spacing.xs,
        },
        skeletonFooter: {
            marginTop: spacing.xs,
        },
        // The headline leads the card: what was talked about, before who and how much. It
        // reads at the page's row size, as the metrics above it do.
        headline: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.medium,
            color: colors.text.primary,
        },
    })
);
