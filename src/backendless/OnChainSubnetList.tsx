/**
 * The Subnets tab on a network with no backend analytics.
 *
 * Everything the screener draws — the market band, the sortable columns, the detail
 * page behind a row — needs the backend. What the node itself can answer is the list
 * of subnets and their current prices, so that is what this list shows, and it says
 * so in a notice rather than leaving the gaps unexplained. Rows do not open: there is
 * no detail page to open on this network.
 */
import { groupThousands } from '@/src/lib/group-thousands';
import React, { useCallback, useMemo, useState } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ActionSearchHeader } from '@/src/components/ui/ActionSearchHeader';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useSavantFootPadding } from '@/src/components/savant/savant-dock-state';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { Divider } from '@/src/components/ui/Divider';
import { subnetTableColumns as tableColumnStyles } from '@/src/components/ui/subnetTableColumns';
import { SubnetTableHeader } from '@/src/components/ui/SubnetTableHeader';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';
import {
    StickyGround,
    useStickyGroundY,
    StickyGroundHeader,
} from '@/src/components/ui/ScreenGround';
import { WatchStarButton } from '@/src/components/ui/WatchStarButton';
import { useSubnetWatchlist } from '@/src/hooks/useSubnetWatchlist';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useSearchResetOnTabLeave } from '@/src/hooks/useSearchResetOnTabLeave';
import {
    amountFigures,
    type ColorPalette,
    componentSizes,
    figureFitProps,
    listRowHeight,
    type ModeLayout,
    scrollEventThrottleMs,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { sortAccessibility, sortArrow } from '@/src/hooks/useTableSort';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import {
    buildOnChainDiscoverRows,
    getOnChainDiscoverEmptyMessage,
    selectOnChainDiscoverRows,
    type OnChainDiscoverRow,
    type OnChainDiscoverSort,
    type OnChainDiscoverSortDirection,
} from '@/src/lib/lite-discover';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import type { TaoNetworkId } from '@/src/config/tao-network';
import { ON_CHAIN_SUBNETS_NOTE, onChainSubnetsTitle } from '@/src/backendless/wording';

export function OnChainSubnetList({
    networkGeneration,
    networkId,
    refreshError,
    onRetryRefresh,
}: {
    networkGeneration: number;
    networkId: TaoNetworkId;
    refreshError: string | null;
    onRetryRefresh: () => void;
}) {
    const { colors } = useTheme();
    // The Ask Savant dock floats over the foot of this page too.
    const footPadding = useSavantFootPadding(spacing.xl);
    // The ground under the pinned column headers, which rest under the notice.
    const onChainGround = useStickyGroundY();
    const layout = useModeLayout();
    const { subnetTradeItems, isSubnetTradeLoading, subnetTradeError } = useSubtensor();
    const { query, setQuery, key: searchKey } = useSearchResetOnTabLeave();
    const { watchlist, toggleWatch } = useSubnetWatchlist({
        reloadKey: networkGeneration,
        alertOnLoadError: true,
    });
    const [watchlistOnly, setWatchlistOnly] = useState(false);
    const [sort, setSort] = useState<OnChainDiscoverSort>('subnet');
    const [direction, setDirection] = useState<OnChainDiscoverSortDirection>('ascending');
    const s = styles(colors, layout);

    const rows = useMemo(() => buildOnChainDiscoverRows(subnetTradeItems), [subnetTradeItems]);
    const items = useMemo(
        () =>
            selectOnChainDiscoverRows({
                rows,
                query,
                watchlist,
                watchlistOnly,
                sort,
                direction,
            }),
        [direction, query, rows, sort, watchlist, watchlistOnly]
    );
    const emptyMessage = getOnChainDiscoverEmptyMessage({
        isLoading: isSubnetTradeLoading,
        error: subnetTradeError,
        hasOnChainRows: rows.length > 0,
    });

    const handleSort = useCallback(
        (field: OnChainDiscoverSort) => {
            if (sort === field) {
                setDirection(value => (value === 'ascending' ? 'descending' : 'ascending'));
                return;
            }
            setSort(field);
            setDirection(field === 'price' ? 'descending' : 'ascending');
        },
        [sort]
    );
    const watchlistSet = useMemo(() => new Set(watchlist), [watchlist]);
    // One array identity per data change: the sentinel spread must not re-mint on
    // every render, or the virtualized list re-diffs for nothing.
    const listData = useMemo(() => (items.length > 0 ? [null, ...items] : items), [items]);

    // Built once per sort change, not per render: the pinned cell holding it
    // re-renders only when what it shows moved.
    const columnsHeader = useMemo(() => {
        const sortFor = (field: OnChainDiscoverSort) => {
            const sortDirection = direction === 'ascending' ? 'asc' : 'desc';
            const isSortKey = sort === field;
            return {
                indicator: isSortKey ? sortArrow(sortDirection) : '',
                ...sortAccessibility(isSortKey, sortDirection),
            };
        };
        return (
            <SubnetTableHeader
                columns={[
                    {
                        key: 'subnet',
                        title: 'SUBNET',
                        column: 'subnet',
                        accessibilityLabel: 'Sort by subnet',
                        sort: sortFor('subnet'),
                        onPress: () => handleSort('subnet'),
                    },
                    {
                        key: 'price',
                        title: 'PRICE',
                        column: 'price',
                        accessibilityLabel: 'Sort by current TAO price',
                        sort: sortFor('price'),
                        onPress: () => handleSort('price'),
                    },
                ]}
            />
        );
    }, [sort, direction, handleSort]);

    const renderListItem = useCallback(
        ({ item, index }: { item: OnChainDiscoverRow | null; index: number }) =>
            item ? (
                <OnChainSubnetRow
                    item={item}
                    index={index - 1}
                    watched={watchlistSet.has(item.netuid)}
                    colors={colors}
                    layout={layout}
                    onToggleWatch={toggleWatch}
                />
            ) : (
                <View>{columnsHeader}</View>
            ),
        [watchlistSet, colors, layout, toggleWatch, columnsHeader]
    );

    return (
        <ScreenWrapper backgroundColor={colors.background.primary} paddingTop={0}>
            <View style={s.container}>
                {/* Pinned, as on the backend screen: only the content below scrolls */}
                <PinnedHeaderBand>
                    <ActionSearchHeader
                        key={searchKey}
                        title="Subnets"
                        placeholder="Search by name, symbol, or netuid..."
                        query={query}
                        onQueryChange={setQuery}
                        actions={[
                            {
                                key: 'watchlist',
                                icon: 'favorite',
                                active: watchlistOnly,
                                onPress: () => setWatchlistOnly(value => !value),
                                label: 'Show watchlist only',
                            },
                        ]}
                    />
                </PinnedHeaderBand>
                <StickyGround source={onChainGround.source}>
                    <Animated.FlatList
                        ref={onChainGround.listRef}
                        onLayout={onChainGround.onListLayout}
                        onScroll={onChainGround.onScroll}
                        StickyHeaderComponent={StickyGroundHeader}
                        scrollEventThrottle={scrollEventThrottleMs}
                        /* The columns row rides as the first cell so the native sticky
                       machinery can pin it: null is the sentinel, index 1 the pin. */
                        data={listData}
                        keyExtractor={onChainRowKey}
                        renderItem={renderListItem}
                        stickyHeaderIndices={[1]}
                        ItemSeparatorComponent={OnChainRowDivider}
                        contentContainerStyle={[s.list, { paddingBottom: footPadding }]}
                        ListHeaderComponent={
                            <View style={s.listHeader} onLayout={onChainGround.onAboveLayout}>
                                <View style={s.onChainNotice}>
                                    <Text style={s.onChainNoticeTitle}>
                                        {onChainSubnetsTitle(networkId)}
                                    </Text>
                                    <Text style={s.onChainNoticeText}>{ON_CHAIN_SUBNETS_NOTE}</Text>
                                </View>
                                {refreshError ? (
                                    <View style={s.refreshErrorBanner}>
                                        <Text style={s.refreshErrorText}>{refreshError}</Text>
                                        <TouchableOpacity
                                            style={[
                                                s.refreshRetryButton,
                                                { borderRadius: layout.radius.control },
                                            ]}
                                            onPress={onRetryRefresh}
                                            accessibilityRole="button"
                                            accessibilityLabel="Retry"
                                        >
                                            <Text style={s.refreshRetryText}>Retry</Text>
                                        </TouchableOpacity>
                                    </View>
                                ) : null}
                            </View>
                        }
                        ListEmptyComponent={<Text style={s.empty}>{emptyMessage}</Text>}
                    />
                </StickyGround>
            </View>
        </ScreenWrapper>
    );
}

/** Between two subnet rows; the pinned columns row (`null`) draws its own line. */
function OnChainRowDivider({ leadingItem }: { leadingItem: OnChainDiscoverRow | null }) {
    return leadingItem === null ? null : <Divider />;
}

function onChainRowKey(item: { netuid: number } | null): string {
    return item ? `${item.netuid}` : 'columns-header';
}

// One on-chain row. Primitive or stable props only, so the default shallow compare
// lets a row sit out any render that did not change what it shows.
const OnChainSubnetRow = React.memo(function OnChainSubnetRow({
    item,
    index,
    watched,
    colors,
    layout,
    onToggleWatch,
}: {
    item: OnChainDiscoverRow;
    index: number;
    watched: boolean;
    colors: ColorPalette;
    layout: ModeLayout;
    onToggleWatch: (netuid: number) => void;
}) {
    const s = styles(colors, layout);
    return (
        <View testID={`OnChainLiteSubnetRow-${index}`} style={s.row}>
            <View style={s.rowBody}>
                <View style={[s.subnetCell, tableColumnStyles.subnet]}>
                    <SubnetLogo netuid={item.netuid} size="md" />
                    <View style={s.rowText}>
                        <Text style={s.name} numberOfLines={1}>
                            {item.subnetName}
                        </Text>
                        <Text style={s.secondary} numberOfLines={1}>
                            SN{item.netuid} · {item.tokenSymbol}
                            {item.alphaLiquidityAlpha === null
                                ? ''
                                : ` · Liquidity ${groupThousands(String(Number(item.alphaLiquidityAlpha.toFixed(3))))} α`}
                        </Text>
                    </View>
                </View>
                <AmountText style={[s.price, tableColumnStyles.price]} {...figureFitProps}>
                    {item.priceTao === null ? '—' : `${groupThousands(item.priceTao.toFixed(4))} τ`}
                </AmountText>
            </View>
            <WatchStarButton
                subnetName={item.subnetName}
                netuid={item.netuid}
                watched={watched}
                onPress={() => onToggleWatch(item.netuid)}
            />
        </View>
    );
});

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The gutter and the top inset are ScreenWrapper's; adding them here again would
        // put this list twice as far from the edge as the backend one.
        container: {
            flex: 1,
        },
        // Padding, not a margin: part of the measured height the pinned headers rest under.
        listHeader: { gap: spacing.md, paddingBottom: spacing.sm },
        onChainNotice: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.control,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.base,
            gap: spacing.xs,
        },
        onChainNoticeTitle: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        onChainNoticeText: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
        },
        refreshErrorBanner: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.control,
            borderWidth: 1,
            borderColor: colors.status.error,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.base,
            gap: spacing.xs,
        },
        refreshErrorText: {
            ...textStyles(colors).label,
            color: colors.status.error,
        },
        refreshRetryButton: {
            minHeight: componentSizes.touchTarget,
            minWidth: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.md,
            backgroundColor: colors.background.tertiary,
            alignSelf: 'flex-start',
        },
        refreshRetryText: {
            ...textStyles(colors).label,
            color: colors.accent.primary,
        },
        list: { paddingBottom: spacing.xl },
        row: {
            minHeight: listRowHeight,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        rowBody: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        subnetCell: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        rowText: { flex: 1, minWidth: 0, gap: spacing.xs },
        name: {
            fontFamily: typography.fontFamily.medium,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
        },
        secondary: { ...textStyles(colors).caption },
        price: {
            ...amountFigures,
            fontSize: typography.fontSize.sm,
            color: colors.text.primary,
            textAlign: 'right',
        },
        empty: { ...textStyles(colors).body, textAlign: 'center', paddingVertical: spacing.xl },
    })
);
