import { useChainLoadingLabel } from '@/src/hooks/useChainLoadingLabel';
import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Divider } from '@/src/components/ui/Divider';
import {
    View,
    Text,
    Platform,
    StyleSheet,
    Animated,
    TouchableOpacity,
    RefreshControl,
    type ViewInstance,
} from 'react-native';
import { ActionSearchHeader } from '@/src/components/ui/ActionSearchHeader';
import { useIsFocused, useNavigation, type NavigationProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    useTheme,
    scrollEventThrottleMs,
    spacing,
    textStyles,
    ColorPalette,
    listRowHeight,
    componentSizes,
    appLayout,
    type ModeLayout,
} from '@/src/theme';
import { useStickyTable, type TableColumn, type TableSortState } from '@/src/components/Table';
import { MarketHighlights } from '@/src/components/ui/MarketHighlights';
import { subnetTableColumns } from '@/src/components/ui/subnetTableColumns';
import { SubnetTableHeader } from '@/src/components/ui/SubnetTableHeader';
import { WatchStarButton } from '@/src/components/ui/WatchStarButton';
import { SubnetLogo, SUBNET_LOGO_DIMENSIONS } from '@/src/components/SubnetLogo';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { PriceSparkline } from '@/src/components/PriceSparkline';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { fetchSubnetSparklines, fetchSubnetAboutSummaries } from '@/src/lib/tao-api-service';
import { useSubnetWatchlist } from '@/src/hooks/useSubnetWatchlist';
import { useAppMode } from '@/src/contexts/AppModeContext';
import { TwoPane } from '@/src/components/ui/TwoPane';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { SubnetDetailBody } from '@/src/components/SubnetDetailPage';
import { useListDetail } from '@/src/hooks/useListDetail';
import { closePaneRoute, pushPaneRoute } from '@/src/navigation/pane-route';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { AppButton } from '@/src/components/ui/AppButton';
import { OnChainSubnetList } from '@/src/backendless/OnChainSubnetList';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { USD_META } from '@/src/lib/fiat-currencies';
import { currencyToggleWords } from '@/src/components/ui/CurrencyToggleButton';
import { useToast } from '@/src/contexts/ToastContext';
import { useSearchResetOnTabLeave } from '@/src/hooks/useSearchResetOnTabLeave';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import { usePreference, usePreferenceLoaded } from '@/src/lib/preference-store';
import { getTableSortAccessibility, useTableSort } from '@/src/hooks/useTableSort';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { SubnetScreenerItem, SubnetSparkline, SubnetAboutSummary } from '@/src/types/api';
import { retryCurrentSubnetsSource } from '@/src/backendless/subnet-source';
import {
    ALL_COLUMNS,
    buildDisplayRows,
    displayRowEquals,
    formatColumnValue,
    type CellTone,
    type DisplayRow,
    type ScreenerColumn,
    columnSamples,
    sameSamples,
} from './columns';
import { TableViewSheet } from './TableViewSheet';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';
import {
    StickyGround,
    useStickyGroundY,
    StickyGroundHeader,
} from '@/src/components/ui/ScreenGround';
import {
    simpleColumnStore,
    visibleColumnsStore,
    tableSwipeHintSeenStore,
    type ViewMode,
} from './preferences';
import { searchSubnets } from '@/src/lib/subnet-search';
import {
    useModeTabBarStyle,
    useSavantFootPadding,
} from '@/src/components/savant/savant-dock-state';
import { memoStyles } from '@/src/theme/styles-cache';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { resolveSubnetsPageStatus, type SubnetsPageStatus } from '@/src/lib/subnets/page-status';
import { servesBackend } from '@/src/backendless/availability';
import { useTwoPane, useWantsRotation, useWindowLayout } from '@/src/hooks/useWindowLayout';

const tableKeyExtractor = (row: DisplayRow) => row.item.netuid.toString();

// The simple view's fixed price cell reads the same catalogue entry the
// detailed table formats with.
const PRICE_COLUMN = ALL_COLUMNS.find(column => column.key === 'price')!;

const NO_SPARKLINE: SubnetSparkline['data'] = [];
const NO_DISPLAY_ROWS: DisplayRow[] = [];

interface SimpleSubnetRowProps {
    item: SubnetScreenerItem;
    index: number;
    isLast: boolean;
    formattedPrice: string;
    formattedValue: string;
    valueTone: CellTone;
    subtitle: string | undefined;
    sparkline: SubnetSparkline['data'];
    watched: boolean;
    colors: ColorPalette;
    layout: ModeLayout;
    onPress: (item: SubnetScreenerItem) => void;
    onToggleWatch: (netuid: number) => void;
}

/**
 * One row of the Simple view. Every prop is a primitive or a stable
 * reference, so the default shallow compare lets a row sit out any render
 * that did not change what it draws — a scroll flip, a keystroke that kept
 * it, a price tick in TAO mode. Lives in this file on purpose: the row-height
 * contract is pinned to this file's styles.
 */
const SimpleSubnetRow = React.memo(function SimpleSubnetRow({
    item,
    index,
    isLast,
    formattedPrice,
    formattedValue,
    valueTone,
    subtitle,
    sparkline,
    watched,
    colors,
    layout,
    onPress,
    onToggleWatch,
}: SimpleSubnetRowProps) {
    const s = styles(colors, layout);
    const valueColor =
        valueTone === 'up'
            ? colors.status.success
            : valueTone === 'down'
              ? colors.status.error
              : colors.text.primary;
    return (
        <>
            <View style={s.simpleTableRow}>
                <TouchableOpacity
                    style={s.simpleTableRowBody}
                    onPress={() => onPress(item)}
                    activeOpacity={0.7}
                    testID={`subnet-row-${index}`}
                >
                    <View style={[s.simpleTableCoin, subnetTableColumns.subnet]}>
                        <SubnetLogo netuid={item.netuid} size="md" />
                        <View style={s.simpleTableCoinInfo}>
                            <Text style={s.simpleTableSNName} numberOfLines={1}>
                                {item.subnet_name || item.netuid}
                            </Text>
                            {/* The SN token leads the second line, so every
                                row has one. */}
                            <Text style={s.simpleTableSubtitle} numberOfLines={1}>
                                <Text style={s.simpleTableNetuid}>SN{item.netuid}</Text>
                                {subtitle ? ` ${subtitle}` : ''}
                            </Text>
                        </View>
                    </View>
                    <View style={[s.simpleTablePriceContainer, subnetTableColumns.price]}>
                        <Text style={s.simpleTablePrice}>{formattedPrice}</Text>
                    </View>
                    <View style={[s.simpleTableValueStack, subnetTableColumns.change]}>
                        <Text style={[s.simpleTableValue, { color: valueColor }]}>
                            {formattedValue}
                        </Text>
                        <PriceSparkline
                            data={sparkline}
                            width={40}
                            height={16}
                            strokeWidth={1.2}
                            autoColor={true}
                        />
                    </View>
                </TouchableOpacity>
                <WatchStarButton
                    subnetName={item.subnet_name}
                    netuid={item.netuid}
                    watched={watched}
                    onPress={() => onToggleWatch(item.netuid)}
                />
            </View>
            {!isLast && <Divider />}
        </>
    );
});
/**
 * The Subnets tab. What the backend can answer decides which list this is: the
 * screener table, or the node's own subnet list on a network with no analytics.
 * The gate lives here rather than in the tab, so the tab holds one screen and this
 * screen holds every state it can be in.
 */
export function SubnetsScreen() {
    const { capabilities, generation, profile } = useNetwork();
    const { screenerObservedAt, screenerFailed, refresh } = usePortfolio();
    const {
        hasVisibleSubnetTradeData,
        subnetTradeError,
        subnetTradeErrorGeneration,
        retrySubnetTradeItems,
    } = useSubtensor();
    const pageStatus = resolveSubnetsPageStatus(
        servesBackend(capabilities)
            ? {
                  mode: 'backend',
                  hasVisibleSource: screenerObservedAt !== null,
                  liveReadFailed: screenerFailed,
              }
            : {
                  mode: 'chain',
                  hasVisibleSource: hasVisibleSubnetTradeData,
                  liveReadFailed: subnetTradeErrorGeneration === generation,
              }
    );
    const pageBlocked = pageStatus.kind !== 'ready';
    const chainInlineRefreshError =
        pageStatus.kind === 'ready' && subnetTradeErrorGeneration === generation
            ? (subnetTradeError ?? 'Failed to refresh subnet data.')
            : null;
    const retryCurrentSource = useCallback(() => {
        void retryCurrentSubnetsSource({
            capabilities,
            pageStatus,
            refreshPortfolio: refresh,
            retrySubnetTradeItems,
        });
    }, [capabilities, pageStatus, refresh, retrySubnetTradeItems]);
    if (!servesBackend(capabilities)) {
        return (
            <View style={gateStyles.pageGate}>
                <View
                    style={gateStyles.pageContent}
                    pointerEvents={pageBlocked ? 'none' : 'auto'}
                    accessibilityElementsHidden={Platform.OS === 'ios' ? pageBlocked : undefined}
                    importantForAccessibility={
                        Platform.OS === 'android' && pageBlocked ? 'no-hide-descendants' : 'auto'
                    }
                >
                    <OnChainSubnetList
                        networkGeneration={generation}
                        networkId={profile.id}
                        refreshError={chainInlineRefreshError}
                        onRetryRefresh={retryCurrentSource}
                    />
                </View>
                <SubnetsPageOverlay
                    pageStatus={pageStatus}
                    onRetry={retryCurrentSource}
                    chainServed
                />
            </View>
        );
    }
    return <BackendSubnets pageStatus={pageStatus} onRetry={retryCurrentSource} />;
}

// The subnet last chosen this session: a second pane that opens again shows it, if still listed.
let lastChosenNetuid: number | null = null;

/**
 * The backend list, with the chosen subnet's page beside it on a window with room for both
 * (Simple level only: the detailed table always takes the whole width). Continuity across a
 * fold is `useListDetail`'s.
 */
function BackendSubnets({
    pageStatus,
    onRetry,
}: {
    pageStatus: SubnetsPageStatus;
    onRetry: () => void;
}) {
    const { subnetScreenerData } = usePortfolio();
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const focused = useIsFocused();
    // The level decides the table (Simple's list, Advanced's sideways table) and, here, whether a
    // second pane is drawn at all: read once, handed to the list below.
    const advancedControls = useAppMode().mode === 'pro';
    const simple = !advancedControls;
    const windowTwoPane = useTwoPane();
    const twoPane = windowTwoPane && simple;
    const [chosenNetuid, setChosenNetuid] = useState<number | null>(() => lastChosenNetuid);
    // Always the list's own row: the page beside it follows live prices with the list.
    const chosen = useMemo(
        () =>
            chosenNetuid === null
                ? null
                : (subnetScreenerData.find(item => item.netuid === chosenNetuid) ?? null),
        [chosenNetuid, subnetScreenerData]
    );
    const { opened } = useListDetail({
        twoPane: windowTwoPane,
        enabled: simple,
        chosen,
        open: item => pushPaneRoute(navigation, focused, 'SubnetDetail', { subnetData: item }),
        close: closePaneRoute,
    });
    // Beside the list the choice opens the page in the pane; on one pane, over the list.
    const choose = (item: SubnetScreenerItem) => {
        lastChosenNetuid = item.netuid;
        setChosenNetuid(item.netuid);
        if (!twoPane) opened(pushPaneRoute(navigation, true, 'SubnetDetail', { subnetData: item }));
    };
    return (
        <TwoPane
            twoPane={twoPane}
            list={
                <BackendSubnetsScreen
                    pageStatus={pageStatus}
                    onRetry={onRetry}
                    onChoose={choose}
                    advancedControls={advancedControls}
                />
            }
            detail={
                chosen ? (
                    <SubnetDetailBody
                        key={chosen.netuid}
                        subnetData={chosen}
                        focused={focused}
                        inPane
                    />
                ) : (
                    <ScreenWrapper>
                        <PageMessage text="Choose a subnet" testID="subnet-pane-empty" />
                    </ScreenWrapper>
                )
            }
        />
    );
}

function BackendSubnetsScreen({
    pageStatus,
    onRetry,
    onChoose,
    advancedControls,
}: {
    pageStatus: SubnetsPageStatus;
    onRetry: () => void;
    /** Opens the subnet the user picks: beside the list, or over it. */
    onChoose: (item: SubnetScreenerItem) => void;
    /** The Advanced level: the full sideways table. */
    advancedControls: boolean;
}) {
    const {
        subnetScreenerData,
        refresh: refreshPortfolio,
        screenerFailed,
        screenerError,
    } = usePortfolio();
    const allSubnetData = subnetScreenerData;
    const pageBlocked = pageStatus.kind !== 'ready';
    const inlineScreenerRefreshError =
        pageStatus.kind === 'ready' && screenerFailed
            ? (screenerError ?? 'Failed to refresh subnet data.')
            : null;
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isAuxiliaryLoading, setIsAuxiliaryLoading] = useState(true);
    // The three table settings come from their stores: the fallback is on screen
    // until the disk answers, so no frame is ever drawn with no columns at all.
    const visibleColumnKeys = usePreference(visibleColumnsStore);
    const visibleColumnsLoaded = usePreferenceLoaded(visibleColumnsStore);
    const visibleColumns = useMemo(() => new Set(visibleColumnKeys), [visibleColumnKeys]);
    const [showColumnModal, setShowColumnModal] = useState(false);
    const focused = useIsFocused();
    const swipeHintSeen = usePreference(tableSwipeHintSeenStore);
    const swipeHintLoaded = usePreferenceLoaded(tableSwipeHintSeenStore);
    const [swipeHintDismissed, setSwipeHintDismissed] = useState(false);
    const tableViewportRef = useRef<ViewInstance>(null);
    const [swipeHintLayoutRevision, setSwipeHintLayoutRevision] = useState(0);
    const retrySwipeHintPlacement = useCallback(() => {
        setSwipeHintLayoutRevision(value => value + 1);
    }, []);
    const acknowledgeSwipeHint = useCallback(() => {
        setSwipeHintDismissed(true);
        if (!tableSwipeHintSeenStore.getCached()) void tableSwipeHintSeenStore.set(true);
    }, []);
    const storedSimpleColumnKey = usePreference(simpleColumnStore);
    const [showWatchlistOnly, setShowWatchlistOnly] = useState(false);
    const {
        watchlist,
        toggleWatch,
        reload: reloadWatchlist,
    } = useSubnetWatchlist({
        alertOnLoadError: true,
    });
    const {
        query: searchQuery,
        setQuery: setSearchQuery,
        key: searchKey,
    } = useSearchResetOnTabLeave();
    const [sparklines, setSparklines] = useState<Map<number, SubnetSparkline>>(new Map());
    const [subnetSummaries, setSubnetSummaries] = useState<Map<number, SubnetAboutSummary>>(
        new Map()
    );

    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    // The ground under the pinned column headers.
    const subnetsGround = useStickyGroundY();
    const { taoUsdPrice } = useTaoUsdPrice();
    const { fxNumber, meta: fiat } = useFiatCurrency();
    const { showToast } = useToast();
    const { isUsdMode, toggleUsdMode } = useUsdToggle();
    /**
     * The level decides the table: Simple reads the three-column list, Advanced the full
     * sideways table. Each level configures its own view — one column of choice, or the
     * column set — and both choices stay on disk across a switch of level.
     */
    const viewMode: ViewMode = advancedControls ? 'detailed' : 'simple';
    const simpleColumnKey = storedSimpleColumnKey;
    // Derived during render, not mirrored into state by an effect: one render
    // per keystroke instead of two, and never a frame showing the old filter.
    // A star tap changes the watchlist; only the watchlist filter cares about that.
    const watchlistFilter = showWatchlistOnly ? watchlist : null;
    const subnetData = useMemo(() => {
        let filtered = allSubnetData;
        if (watchlistFilter) {
            filtered =
                watchlistFilter.length > 0
                    ? filtered.filter(item => watchlistFilter.includes(item.netuid))
                    : [];
        }
        return searchSubnets(filtered, searchQuery);
    }, [allSubnetData, watchlistFilter, searchQuery]);
    const { sortedData, sortConfig, handleSort, getSortIndicator, resetSort } = useTableSort({
        data: subnetData,
    });
    /**
     * The switch can go off while this screen is mounted, taking the detailed columns
     * with it. A sort made on one of them would survive as an order with no visible
     * column to explain it, so it falls back to the standard one.
     */
    useEffect(() => {
        if (advancedControls) return;
        const sortableHere = new Set<string>(['netuid', 'price', simpleColumnKey]);
        if (!sortableHere.has(sortConfig.key)) resetSort();
    }, [advancedControls, sortConfig.key, resetSort, simpleColumnKey]);
    const netuidSortAccessibility = getTableSortAccessibility(sortConfig, 'netuid');
    const priceSortAccessibility = getTableSortAccessibility(sortConfig, 'price');
    const simpleColumnSortAccessibility = getTableSortAccessibility(
        sortConfig,
        simpleColumnKey as keyof SubnetScreenerItem
    );

    const isSimpleMode = viewMode === 'simple';

    const handleSubnetPress = useCallback((item: SubnetScreenerItem) => onChoose(item), [onChoose]);

    const loadAuxiliarySubnetData = useCallback(async () => {
        setIsAuxiliaryLoading(true);
        try {
            const [sparklinesResult, summariesResult] = await Promise.allSettled([
                fetchSubnetSparklines({ hours: 24, points: 24 }),
                fetchSubnetAboutSummaries(),
            ]);

            if (sparklinesResult.status === 'fulfilled') {
                setSparklines(sparklinesResult.value);
            } else {
                console.error(
                    '[SubnetsScreen] Sparklines failed (non-critical):',
                    sparklinesResult.reason
                );
                setSparklines(new Map());
            }

            if (summariesResult.status === 'fulfilled') {
                const summariesMap = new Map<number, SubnetAboutSummary>();
                for (const summary of summariesResult.value) {
                    summariesMap.set(summary.netuid, summary);
                }
                setSubnetSummaries(summariesMap);
            } else {
                console.error(
                    '[SubnetsScreen] Summaries failed (non-critical):',
                    summariesResult.reason
                );
                setSubnetSummaries(new Map());
            }
        } finally {
            setIsAuxiliaryLoading(false);
        }
    }, []);

    const toggleWatchlistFilter = useCallback(() => {
        setShowWatchlistOnly(prev => !prev);
    }, []);

    const handleToggleUsdMode = useCallback(async () => {
        // A refused save is said by the hook, the same way on every screen.
        const result = await toggleUsdMode();
        if (!result.ok) return;

        const displayText = result.value ? fiat.code.toUpperCase() : 'TAO';
        showToast(`Switched to ${displayText} display`, { type: 'info', position: 'bottom' });
    }, [toggleUsdMode, showToast, fiat]);

    const onRefresh = useCallback(async () => {
        setIsRefreshing(true);
        try {
            await Promise.all([reloadWatchlist(), refreshPortfolio(), loadAuxiliarySubnetData()]);
        } finally {
            setIsRefreshing(false);
        }
    }, [loadAuxiliarySubnetData, refreshPortfolio, reloadWatchlist]);
    useEffect(() => {
        if (pageBlocked && showColumnModal) setShowColumnModal(false);
    }, [pageBlocked, showColumnModal]);

    const toggleColumnVisibility = (columnKey: string) => {
        if (isSimpleMode) {
            // Simple view carries one chosen column; the subnet and the price are fixed.
            if (columnKey === 'subnet_name' || columnKey === 'price') return;
            void simpleColumnStore.set(columnKey);
            return;
        }
        // Read the store, not this render's copy: two taps before the next render
        // both count instead of the second undoing the first.
        const next = new Set(visibleColumnsStore.getCached());
        if (next.has(columnKey)) {
            next.delete(columnKey);
        } else {
            next.add(columnKey);
        }
        void visibleColumnsStore.set(Array.from(next));
    };

    const applyColumnSet = (keys: string[]) => {
        void visibleColumnsStore.set(keys);
    };
    useEffect(() => {
        void loadAuxiliarySubnetData();
    }, [loadAuxiliarySubnetData]);

    const visibleColumnDefs = useMemo(
        () => ALL_COLUMNS.filter(column => visibleColumns.has(column.key)),
        [visibleColumns]
    );

    // Every visible cell formatted once per data or display change. The price
    // enters the table ONLY here: in TAO mode the strings do not mention it,
    // so a price tick leaves every row's content identical and the memoized
    // rows bail; in USD mode exactly the rows whose figures moved re-render.
    // Simple mode never shows the detailed table, so it builds none of it.
    const cellTaoUsdPrice = isUsdMode ? taoUsdPrice : 0;
    // Likewise the currency: in TAO mode no cell mentions it, so a switch of currency or a
    // new rate leaves every row's content as it was.
    const cellFxNumber = isUsdMode ? fxNumber : null;
    const cellFiat = isUsdMode ? fiat : USD_META;
    const displayRows = useMemo(
        () =>
            isSimpleMode
                ? NO_DISPLAY_ROWS
                : buildDisplayRows(sortedData, visibleColumnDefs, {
                      isUsdMode,
                      taoUsdPrice: cellTaoUsdPrice,
                      fiat: cellFiat,
                      fxNumber: cellFxNumber,
                  }),
        [
            isSimpleMode,
            sortedData,
            visibleColumnDefs,
            isUsdMode,
            cellTaoUsdPrice,
            cellFiat,
            cellFxNumber,
        ]
    );

    // Define table columns based on visible columns. Renders only READ the
    // precomputed row strings — no price, no formatting in the column graph,
    // so a price tick can never invalidate the column definitions.
    const tableColumns = useMemo((): {
        frozen: TableColumn<DisplayRow>;
        scrollable: TableColumn<DisplayRow>[];
    } => {
        const s = styles(colors, layout);
        const frozen: TableColumn<DisplayRow> = {
            key: 'netuid',
            title: 'SN',
            width: componentSizes.touchTarget + spacing.base,
            headerAlign: 'center',
            cellAlign: 'center',
            accessibilityTitle: 'subnet number',
            render: row => <Text style={s.netuidText}>{row.item.netuid}</Text>,
        };

        const scrollable: TableColumn<DisplayRow>[] = visibleColumnDefs.map(
            (column: ScreenerColumn) => ({
                key: column.key,
                title: column.header ?? column.title,
                accessibilityTitle: column.title,
                width: column.width,
                leadingWidth:
                    column.key === 'subnet_name'
                        ? SUBNET_LOGO_DIMENSIONS.sm.width + spacing.sm
                        : undefined,
                headerAlign: column.type === 'text' ? 'left' : ('right' as 'left' | 'right'),
                cellAlign: column.type === 'text' ? 'left' : ('right' as 'left' | 'right'),
                render: row => {
                    const cell = row.cells[column.key];
                    if (!cell) return <Text style={s.tableCell}>-</Text>;
                    if (column.key === 'subnet_name') {
                        return (
                            <View style={s.tableCellWithLogo}>
                                <SubnetLogo netuid={row.item.netuid} size="sm" />
                                <Text style={[s.tableCell, s.tableName]} numberOfLines={1}>
                                    {cell.text}
                                </Text>
                            </View>
                        );
                    }
                    return (
                        <Text
                            style={[
                                s.tableCell,
                                cell.tone === 'up' && { color: colors.status.success },
                                cell.tone === 'down' && { color: colors.status.error },
                            ]}
                            numberOfLines={column.type === 'text' ? 1 : undefined}
                        >
                            {cell.text}
                        </Text>
                    );
                },
            })
        );

        return { frozen, scrollable };
    }, [visibleColumnDefs, colors, layout]);

    /* Turned sideways, the detailed table takes the whole screen: the title band, the
     * metrics and the tab bar step aside, leaving the pinned header and the rows. */
    const windowLayout = useWindowLayout();
    // Short, not merely wider than tall: an unfolded foldable on its side is wide AND tall, and
    // keeps its title, metrics and tabs.
    const isFullscreenTable = !isSimpleMode && windowLayout.heightClass === 'compact';

    // Fullscreen, the bar steps aside; otherwise this tab wears the bar in use. Written on
    // every change, not only while fullscreen: the option this leaves on the tab outlives the
    // table, and must follow the theme and the Ask Savant dock that seams the bar.
    const barStyle = useModeTabBarStyle();
    // The Ask Savant dock floats over the foot of this page too, but not over the sideways
    // table: the dock steps aside with the bar.
    const footPadding = useSavantFootPadding(spacing.xl, !isFullscreenTable);
    useEffect(() => {
        const tabNavigator = navigation.getParent();
        tabNavigator?.setOptions({
            tabBarStyle: isFullscreenTable ? [barStyle, { display: 'none' }] : barStyle,
        });
    }, [navigation, isFullscreenTable, barStyle]);

    /* The detailed table is the one place a phone may turn: wide tables want a wide screen.
     * It only asks, while this screen is focused AND in detailed mode; the lock itself has one
     * owner (`useOrientationPolicy`), which brings portrait back the moment the ask ends. */
    useWantsRotation(focused && !isSimpleMode);

    // The detailed table, split so its header can pin to the top of the page scroll.
    // Handlers are stabilized so the table's memoized halves survive unrelated renders.
    const simpleColumn = useMemo(
        () => ALL_COLUMNS.find(column => column.key === simpleColumnKey),
        [simpleColumnKey]
    );

    const onTableHeaderPress = useCallback(
        (key: string) => handleSort(key as keyof SubnetScreenerItem),
        [handleSort]
    );
    const onTableRowPress = useCallback(
        (row: DisplayRow) => handleSubnetPress(row.item),
        [handleSubnetPress]
    );
    // Sort state reaches the header only — never the column objects the rows hold.
    const tableSortStateFor = useCallback(
        (key: string): TableSortState => {
            const typed = key as keyof SubnetScreenerItem;
            const { selected, valueText } = getTableSortAccessibility(sortConfig, typed);
            return { indicator: getSortIndicator(typed), selected, valueText };
        },
        [sortConfig, getSortIndicator]
    );
    // What each detailed column is measured by. Recomputed with the rows, but kept by
    // identity while it says the same thing — a price tick that keeps every column's
    // shape hands the table the very same object, and nothing is measured again.
    const textColumnKeys = useMemo(
        () =>
            new Set<string>(
                visibleColumnDefs.filter(column => column.type === 'text').map(c => c.key)
            ),
        [visibleColumnDefs]
    );
    const freshColumnSamples = useMemo(
        () => columnSamples(displayRows, textColumnKeys),
        [displayRows, textColumnKeys]
    );
    const columnSamplesRef = useRef(freshColumnSamples);
    if (!sameSamples(columnSamplesRef.current, freshColumnSamples)) {
        columnSamplesRef.current = freshColumnSamples;
    }
    const tableColumnSamples = columnSamplesRef.current;
    const scrollHint = useMemo(
        () => ({
            enabled:
                advancedControls &&
                focused &&
                !pageBlocked &&
                !showColumnModal &&
                swipeHintLoaded &&
                !swipeHintSeen &&
                !swipeHintDismissed,
            viewportRef: tableViewportRef,
            layoutRevision: swipeHintLayoutRevision,
            onDismiss: acknowledgeSwipeHint,
        }),
        [
            advancedControls,
            focused,
            pageBlocked,
            showColumnModal,
            swipeHintLoaded,
            swipeHintSeen,
            swipeHintDismissed,
            acknowledgeSwipeHint,
            swipeHintLayoutRevision,
        ]
    );
    const stickyTable = useStickyTable({
        data: displayRows,
        frozenColumn: tableColumns.frozen,
        scrollableColumns: tableColumns.scrollable,
        keyExtractor: tableKeyExtractor,
        loading: pageStatus.kind === 'loading',
        emptyMessage: 'No subnet data available',
        emptySubMessage: 'Subnet information will appear here when available.',
        onHeaderPress: onTableHeaderPress,
        sortStateFor: tableSortStateFor,
        onRowPress: onTableRowPress,
        columnSamples: tableColumnSamples,
        columnsReady: visibleColumnsLoaded,
        rowTestIDPrefix: 'subnet-detailed-row',
        rowEquals: displayRowEquals,
        scrollHint,
    });

    return (
        <ScreenWrapper paddingTop={0}>
            <View style={gateStyles.pageGate}>
                <View
                    style={gateStyles.pageContent}
                    pointerEvents={pageBlocked ? 'none' : 'auto'}
                    accessibilityElementsHidden={Platform.OS === 'ios' ? pageBlocked : undefined}
                    importantForAccessibility={
                        Platform.OS === 'android' && pageBlocked ? 'no-hide-descendants' : 'auto'
                    }
                >
                    {!isFullscreenTable && (
                        <PinnedHeaderBand>
                            <ActionSearchHeader
                                key={searchKey}
                                title="Subnets"
                                placeholder="Search by name or netuid..."
                                query={searchQuery}
                                onQueryChange={setSearchQuery}
                                actions={[
                                    {
                                        key: 'currency',
                                        ...currencyToggleWords(isUsdMode, fiat, 'prices'),
                                        active: isUsdMode,
                                        onPress: handleToggleUsdMode,
                                        testID: 'currency-toggle-button',
                                    },
                                    {
                                        key: 'watchlist',
                                        icon: 'favorite',
                                        active: showWatchlistOnly,
                                        onPress: toggleWatchlistFilter,
                                        label: 'Show watchlist only',
                                        testID: 'display-watchlist-filter-button',
                                    },
                                    // The way into the table's own settings, at either level: each
                                    // level configures the view it shows.
                                    {
                                        key: 'columns',
                                        icon: 'columns' as const,
                                        onPress: () => setShowColumnModal(true),
                                        label: 'Configure table columns',
                                        testID: 'subnet-settings-button',
                                    },
                                ]}
                            />
                        </PinnedHeaderBand>
                    )}

                    <StickyGround source={subnetsGround.source}>
                        <View
                            ref={tableViewportRef}
                            onLayout={scrollHint.enabled ? retrySwipeHintPlacement : undefined}
                            collapsable={false}
                            style={styles(colors, layout).container}
                        >
                            <Animated.ScrollView
                                ref={subnetsGround.listRef}
                                onLayout={subnetsGround.onListLayout}
                                onScroll={subnetsGround.onScroll}
                                onScrollEndDrag={
                                    scrollHint.enabled ? retrySwipeHintPlacement : undefined
                                }
                                onMomentumScrollEnd={
                                    scrollHint.enabled ? retrySwipeHintPlacement : undefined
                                }
                                StickyHeaderComponent={StickyGroundHeader}
                                scrollEventThrottle={scrollEventThrottleMs}
                                style={[
                                    styles(colors, layout).container,
                                    styles(colors, layout).scrollBleed,
                                ]}
                                contentContainerStyle={[
                                    styles(colors, layout).contentContainer,
                                    { paddingBottom: footPadding },
                                ]}
                                refreshControl={
                                    <RefreshControl
                                        refreshing={isRefreshing}
                                        onRefresh={onRefresh}
                                        tintColor={colors.accent.primary}
                                        colors={[colors.accent.primary]}
                                    />
                                }
                                stickyHeaderIndices={[1]}
                            >
                                {/* Child 0: everything above the table. Child 1 — the column headers —
                            pins to the top while the rows underneath keep scrolling. Sideways,
                            child 0 collapses and the table has the screen to itself. */}
                                <View onLayout={subnetsGround.onAboveLayout}>
                                    {!isFullscreenTable && (
                                        <>
                                            {/* Market totals come from the whole market; the leaderboards follow the
                            table. While loading, the band draws its own skeleton. */}
                                            <MarketHighlights
                                                loading={
                                                    pageStatus.kind === 'loading' &&
                                                    !isAuxiliaryLoading
                                                }
                                                subnets={allSubnetData}
                                                listed={subnetData}
                                                isUsdMode={isUsdMode}
                                                fiat={fiat}
                                                fxNumber={fxNumber}
                                                taoUsdPrice={taoUsdPrice}
                                                onOpen={handleSubnetPress}
                                            />
                                            {inlineScreenerRefreshError ? (
                                                <InlineRefreshError
                                                    message={inlineScreenerRefreshError}
                                                    onRetry={onRetry}
                                                />
                                            ) : null}
                                        </>
                                    )}
                                </View>

                                {/* The sticky wrapper manhandles its direct child's layout, so the row
                            lives one View deeper and keeps its own flexbox. */}
                                {isSimpleMode ? (
                                    <View>
                                        <SubnetTableHeader
                                            columns={[
                                                {
                                                    key: 'netuid',
                                                    title: 'SUBNET',
                                                    column: 'subnet',
                                                    accessibilityLabel: 'Sort by subnet number',
                                                    sort: {
                                                        indicator: getSortIndicator('netuid'),
                                                        ...netuidSortAccessibility,
                                                    },
                                                    onPress: () => handleSort('netuid'),
                                                },
                                                {
                                                    key: 'price',
                                                    title: 'PRICE',
                                                    column: 'price',
                                                    accessibilityLabel: 'Sort by price',
                                                    sort: {
                                                        indicator: getSortIndicator('price'),
                                                        ...priceSortAccessibility,
                                                    },
                                                    onPress: () => handleSort('price'),
                                                },
                                                {
                                                    key: simpleColumnKey,
                                                    title: simpleColumn?.title || 'Value',
                                                    column: 'change',
                                                    accessibilityLabel: 'Sort by selected column',
                                                    sort: {
                                                        indicator: getSortIndicator(
                                                            simpleColumnKey as keyof SubnetScreenerItem
                                                        ),
                                                        ...simpleColumnSortAccessibility,
                                                    },
                                                    onPress: () =>
                                                        handleSort(
                                                            simpleColumnKey as keyof SubnetScreenerItem
                                                        ),
                                                },
                                            ]}
                                        />
                                    </View>
                                ) : (
                                    <View>{stickyTable.header}</View>
                                )}

                                {isSimpleMode ? (
                                    <View style={styles(colors, layout).simpleTableContainer}>
                                        {sortedData.map((item, index) => {
                                            // The same formatter the detailed cells use, behind
                                            // this view's own missing-value guard: it says '-'
                                            // where detailed prints '+0.0%'.
                                            const columnValue = simpleColumn
                                                ? item[simpleColumn.key]
                                                : null;
                                            const cell =
                                                simpleColumn &&
                                                columnValue !== null &&
                                                columnValue !== undefined
                                                    ? formatColumnValue(item, simpleColumn, {
                                                          isUsdMode,
                                                          taoUsdPrice,
                                                          fiat,
                                                          fxNumber,
                                                      })
                                                    : null;
                                            return (
                                                <SimpleSubnetRow
                                                    key={item.netuid}
                                                    item={item}
                                                    index={index}
                                                    isLast={index === sortedData.length - 1}
                                                    formattedPrice={
                                                        formatColumnValue(item, PRICE_COLUMN, {
                                                            isUsdMode,
                                                            taoUsdPrice,
                                                            fiat,
                                                            fxNumber,
                                                        }).text
                                                    }
                                                    formattedValue={cell?.text ?? '-'}
                                                    valueTone={cell?.tone ?? 'neutral'}
                                                    subtitle={
                                                        subnetSummaries.get(item.netuid)?.subtitle
                                                    }
                                                    sparkline={
                                                        sparklines.get(item.netuid)?.data ??
                                                        NO_SPARKLINE
                                                    }
                                                    watched={watchlist.includes(item.netuid)}
                                                    colors={colors}
                                                    layout={layout}
                                                    onPress={handleSubnetPress}
                                                    onToggleWatch={toggleWatch}
                                                />
                                            );
                                        })}
                                    </View>
                                ) : (
                                    <View>{stickyTable.body}</View>
                                )}
                            </Animated.ScrollView>
                            {stickyTable.hint}
                        </View>
                    </StickyGround>

                    <TableViewSheet
                        visible={!pageBlocked && showColumnModal}
                        onClose={() => setShowColumnModal(false)}
                        isSimpleMode={isSimpleMode}
                        visibleColumns={visibleColumns}
                        simpleColumnKey={simpleColumnKey}
                        onToggleColumn={toggleColumnVisibility}
                        onApplyColumnSet={applyColumnSet}
                    />
                </View>
                <SubnetsPageOverlay pageStatus={pageStatus} onRetry={onRetry} />
            </View>
        </ScreenWrapper>
    );
}

function InlineRefreshError({ message, onRetry }: { message: string; onRetry: () => void }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <View style={s.inlineRefreshBanner}>
            <Text style={s.inlineRefreshText}>{message}</Text>
            <AppButton variant="neutral" label="Retry" onPress={onRetry} />
        </View>
    );
}

function SubnetsPageOverlay({
    pageStatus,
    onRetry,
    chainServed = false,
}: {
    pageStatus: SubnetsPageStatus;
    onRetry: () => void;
    /** True where this page's cold wait is the chain's own read, not the backend's. */
    chainServed?: boolean;
}) {
    const coldLoadingLabel = useChainLoadingLabel('Loading subnets...', chainServed);
    if (pageStatus.kind === 'failed') {
        return (
            <LoadingState
                mode="overlay"
                status="failed"
                failedLabel="Could not load subnets."
                retryLabel="Retry"
                onRetry={onRetry}
            />
        );
    }
    return (
        <LoadingState
            mode="overlay"
            status={pageStatus.kind === 'loading' ? 'loading' : 'ready'}
            loadingLabel={coldLoadingLabel}
        />
    );
}

const gateStyles = StyleSheet.create({
    pageGate: {
        flex: 1,
        position: 'relative',
    },
    pageContent: {
        flex: 1,
    },
});

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            flex: 1,
        },
        /* The scroll cancels the wrapper's gutter and the content container re-adds it:
         * the sum is still one gutter, but the scroll's frame reaches the screen edge, so
         * a full-bleed child inside is not clipped at the inset boundary. */
        scrollBleed: {
            marginHorizontal: -appLayout.screenPadding,
        },
        contentContainer: {
            paddingBottom: spacing.xl,
            // The page gutter lives here, inside the scroll, so a full-bleed child can
            // cancel it without being clipped at the ScrollView's frame.
            paddingHorizontal: appLayout.screenPadding,
        },
        errorContainer: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xxl,
            gap: spacing.sm,
        },
        errorText: {
            ...textStyles(colors).label,
            color: colors.status.error,
        },
        retryButton: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.md,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            marginTop: spacing.xs,
        },
        retryText: {
            ...textStyles(colors).label,
            color: colors.accent.primary,
        },
        tableCell: {
            ...textStyles(colors).label,
            color: colors.text.primary,
        },
        // The logo travels with the name; the same gap is reserved in its measured column.
        tableCellWithLogo: {
            width: '100%',
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        tableName: {
            flexShrink: 1,
            minWidth: 0,
        },
        netuidText: {
            ...textStyles(colors).label,
            color: colors.text.primary,
            textAlign: 'center',
        },
        simpleTableContainer: {
            marginTop: spacing.sm,
            paddingTop: 0,
            paddingBottom: 0,
            gap: 0,
        },
        inlineRefreshBanner: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.control,
            borderWidth: 1,
            borderColor: colors.status.error,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.base,
            gap: spacing.xs,
            marginTop: spacing.sm,
        },
        inlineRefreshText: {
            ...textStyles(colors).label,
            color: colors.status.error,
        },
        // The reference row every other list in the app is measured against.
        simpleTableRow: {
            flexDirection: 'row',
            alignItems: 'center',
            // The same air the header keeps before its star spacer — columns line up.
            columnGap: spacing.xs,
        },
        simpleTableRowBody: {
            flex: 1,
            minHeight: listRowHeight,
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: spacing.md,
            // Air between the price and the 24h column, matching the header's own; the
            // name cell's flex absorbs it.
            columnGap: spacing.sm,
        },
        simpleTableCoin: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        simpleTableCoinInfo: {
            flex: 1,
            minWidth: 0,
            justifyContent: 'center',
        },
        simpleTableSNName: {
            ...textStyles(colors).caption,
            color: colors.text.primary,
            flexShrink: 1,
        },
        simpleTableNetuid: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            fontSize: 11, // hardcode override
        },
        simpleTableSubtitle: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
            marginTop: 1,
        },
        simpleTablePriceContainer: {
            alignItems: 'flex-end',
            justifyContent: 'center',
        },
        simpleTablePrice: {
            ...textStyles(colors).label,
            color: colors.text.primary,
            textAlign: 'right',
        },
        simpleTableValue: {
            ...textStyles(colors).label,
            textAlign: 'right',
        },
        // The trend lives under the change figure it explains.
        simpleTableValueStack: {
            alignItems: 'flex-end',
            gap: spacing.xs,
        },
    })
);
