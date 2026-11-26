import { groupThousands } from '@/src/lib/group-thousands';
import { useChainLoadingLabel } from '@/src/hooks/useChainLoadingLabel';
import { useTwoPane } from '@/src/hooks/useWindowLayout';
import { TwoPane } from '@/src/components/ui/TwoPane';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActionSheetIOS,
    Animated,
    AppState,
    Platform,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type LayoutChangeEvent,
    type ListViewToken,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { afterTabLeave } from '@/src/navigation/tab-switch';
import type { SubnetScreenerItem, SubnetTransaction, UserTransfer } from '@/src/types/api';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import {
    GroundFill,
    StickyGround,
    useStickyGroundY,
    StickyGroundHeader,
} from '@/src/components/ui/ScreenGround';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { useSavantFootPadding, useSavantSubject } from '@/src/components/savant/savant-dock-state';
import { walletAskSavantSubnet } from '@/src/lib/ask-savant';
import { SUBNET_LOGO_DIMENSIONS, SubnetLogo } from '@/src/components/SubnetLogo';
import { DIVIDER_HEIGHT, Divider } from '@/src/components/ui/Divider';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { WalletEmptyState } from '@/src/components/WalletEmptyState';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { BottomModal } from '@/src/components/BottomModal';
import { useToast } from '@/src/contexts/ToastContext';
import { usePreference } from '@/src/lib/preference-store';
import { walletPositionSortStore } from '@/src/lib/wallet/position-sort-preference';
import {
    sortWalletPositions,
    WALLET_POSITION_SORT_OPTIONS,
    type WalletPositionSort,
} from '@/src/lib/wallet/position-sort';
import { SegmentedControl } from '@/src/components/ui/SegmentedControl';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { useWallet } from '@/src/hooks/useWallet';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import {
    alpha,
    amountFigures,
    borderRadius,
    type ColorPalette,
    commandDress,
    componentSizes,
    figureFitProps,
    heroCardInset,
    heroToggleSize,
    dataListRow,
    dataListLeadingMarkSlot,
    type ModeLayout,
    scrollEventThrottleMs,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { AppButton } from '@/src/components/ui/AppButton';
import {
    ListEmptyState,
    ListErrorState,
    ListLoadingState,
    shellStyles,
} from '@/src/components/ui/PaginatedListShell';
import { LiteTransferRow } from '@/src/components/lite/LiteTransfersList';
import { TradeRow } from '@/src/components/ui/TradeRow';
import { ListRank, useListRankDigits } from '@/src/components/ui/ListRank';
import { useWalletTrades, useWalletTransfers } from '@/src/hooks/useWalletHistory';
import { fetchColdkeyHistoricalStake } from '@/src/lib/tao-api-service';
import { HistoricalStakeCache } from '@/src/lib/historical-stake-cache';
import { FREE_TAO_LABEL } from '@/src/lib/swap/sides';
import {
    aggregatePortfolioHistory,
    samePortfolioHistory,
    calculatePortfolioChangeFromPoints,
    filterSeriesByRange,
    seriesHasValue,
    type PortfolioHistoryPoint,
} from '@/src/lib/portfolio-change';
import { isDustHolding, valueHoldings } from '@/src/lib/holdings-valuation';
import { appendLiveBalancePoint } from '@/src/lib/wallet/balance-chart';
import {
    taoHoldingFigures,
    walletBalanceReadings,
    walletHoldingFigures,
    walletPositionTarget,
} from '@/src/lib/wallet/holding-figures';
import { currencySwitchLabel } from '@/src/lib/fiat-currencies';
import { formatBalanceParts, formatPortfolioNumber } from '@/src/lib/format-utils';
import { usdPerTao } from '@/src/lib/swap/usd-mode';
import { HeroBalance } from '@/src/components/ui/HeroBalance';
import { useValuationInputs } from '@/src/hooks/useValuationInputs';
import { useMinStakeRao } from '@/src/hooks/useMinStakeRao';
import { formatScrubbedMoment } from '@/src/lib/chart-utils';
import { type BalanceChartPoint } from '@/src/components/ui/BalanceChart';
import {
    ExpandedBalanceChart,
    useBalanceChartRange,
} from '@/src/components/ui/ExpandedBalanceChart';
import { BalanceTrendCorner } from '@/src/components/ui/BalanceTrendCorner';
import { FooterWebLink } from '@/src/components/ui/FooterWebLink';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import { useActionModalOpen, useActionModals } from '@/src/contexts/action-modals';
import { offersWalletTrade, resolveWalletTradeCapability } from '@/src/lib/wallet-trade-capability';
import { useSigningRouteReach } from '@/src/hooks/useSigningRouteReach';
import { PositionSheet } from '@/src/components/PositionSheet';
import { positionLabel } from '@/src/lib/position-label';
import { everyPositionShows } from '@/src/lib/wallet/position-ranks';
import { usePositionSheetHost } from '@/src/hooks/usePositionSheetHost';
import {
    defaultSides,
    TRADE_ACTION_LABELS,
    tradeSides,
    type TradeDirection,
} from '@/src/lib/swap/sides';
import {
    SwipeRow,
    type SwipeAction,
    type SwipeRowAccessibility,
} from '@/src/components/ui/SwipeRow';
import { useOpenSwipeRow } from '@/src/hooks/useOpenSwipeRow';
import { createTradeScopeGuard } from '@/src/lib/wallet/trade-scope';
import { useWalletSwipeHint } from '@/src/hooks/useWalletSwipeHint';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { effectiveUsdMode } from '@/src/lib/currency-preference';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    type NetworkCacheScope,
    networkCacheKey,
} from '@/src/lib/network-cache-scope';
import { customSessionIdOf } from '@/src/lib/network-boundaries';
import { syncRelationshipsDue } from '@/src/lib/proxy-relationships-store';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import {
    resolveWalletPageStatus,
    shouldShowWalletHeaderBalance,
} from '@/src/lib/wallet/page-status';
import { offers, unavailableOn } from '@/src/backendless/features';
import { balanceHistoryUnavailable } from '@/src/backendless/wording';
import { Icon, type IconName } from '@/src/components/icons';

/** The root baskets as one holding: what claiming them all would pay. */
const ROOT_BASKETS_LABEL = 'Root baskets';

type WalletTab = 'assets' | 'trades' | 'transfers';

/** The tabs lead every tab's rows, so they can pin. */
const TABS_ROW_INDEX = 0;
/** The balance card, rendered as the list's ListHeaderComponent. */
const LIST_HEADER_CHILDREN = 1;
/** The space after the list's last row. */
const LIST_END_SPACE = spacing.xl;

type Asset = {
    kind: 'asset';
    /** Free TAO, a subnet's stake, or the root baskets: what a claim of them would pay. */
    assetKind: 'liquid' | 'stake' | 'basket';
    /** Rank within the sortable positions only; fixed holdings have no rank. */
    rankIndex?: number;
    netuid: number;
    /** Baskets only: how many validators' baskets pay something. */
    validators?: number;
    name: string;
    /** The reading in the currency now selected. */
    value: string;
    /** The other reading, always shown under it so the row keeps its height. */
    secondary: string;
    /** Percent of the wallet to one decimal, or null when the wallet has no honest total. */
    share: string | null;
};
type WalletRow =
    | Asset
    | { kind: 'trade'; item: SubnetTransaction }
    | { kind: 'transfer'; item: UserTransfer }
    | { kind: 'tabs' }
    | { kind: 'positions-header' }
    | { kind: 'message'; text: string }
    | { kind: 'empty'; icon: IconName; text: string }
    | { kind: 'failed'; error: string; onRetry: () => void }
    | { kind: 'loading' };
/** A month of history is fetched once; the range picker slices it locally. */
type BalanceHistory = {
    address: string;
    /** null while loading — the sparkline shows a skeleton until it arrives. */
    series: PortfolioHistoryPoint[] | null;
    /**
     * The first load failed: there is nothing to draw, but "never held value" is not
     * known either — the empty wave must not claim it. Cleared by the next success,
     * which replaces this record whole.
     */
    failed?: boolean;
};

/** 90 days: enough for every window the shared chart offers, under the backend's 120-day cap. */
const HISTORY_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
/** History is hourly: within a minute of a good read, a focus keeps the drawn line. */
const HISTORY_REFRESH_MIN_MS = 60 * 1000;

export function WalletScreen() {
    const { colors, themeMode } = useTheme();
    const layout = useModeLayout();
    const wallet = useWallet();
    const portfolio = usePortfolio();
    const { taoUsdPrice } = useTaoUsdPrice();
    const { fxRatio: fx, fxNumber, meta: fiat } = useFiatCurrency();
    const { isUsdMode: usdModePreference, setUsdMode } = useUsdToggle();
    const { capabilities, profile, generation } = useNetwork();
    const historyOffered = offers(capabilities, 'walletHistory');
    const isUsdMode = effectiveUsdMode(usdModePreference, offers(capabilities, 'usd'));
    const backendUnavailableLabel = unavailableOn(capabilities, 'walletHistory', profile.id);
    const { openReceive, openSend, openSwap, openAccountSheet, openAddAccount } = useActionModals();
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const [activeTab, setActiveTab] = useState<WalletTab>('assets');
    const positionSort = usePreference(walletPositionSortStore);
    const [sortSheetVisible, setSortSheetVisible] = useState(false);
    // iOS asks through the system's own sheet, which no state of ours draws.
    const [nativeSortOpen, setNativeSortOpen] = useState(false);
    const { showToast } = useToast();
    const sortWrite = useRef(0);
    const changePositionSort = useCallback(
        async (order: WalletPositionSort) => {
            if (order === walletPositionSortStore.getCached()) return;
            const write = ++sortWrite.current;
            const saved = await walletPositionSortStore.set(order);
            if (!saved && write === sortWrite.current) {
                showToast('Position order could not be saved', {
                    type: 'error',
                    position: 'bottom',
                });
            }
        },
        [showToast]
    );
    const openPositionSort = useCallback(() => {
        if (Platform.OS !== 'ios') {
            setSortSheetVisible(true);
            return;
        }
        // Native choices keep both directions explicit without adding controls to the list.
        const selected = walletPositionSortStore.getCached();
        setNativeSortOpen(true);
        ActionSheetIOS.showActionSheetWithOptions(
            {
                title: 'Sort positions',
                options: [
                    ...WALLET_POSITION_SORT_OPTIONS.map(
                        option => `${option.value === selected ? '✓ ' : ''}${option.label}`
                    ),
                    'Cancel',
                ],
                cancelButtonIndex: WALLET_POSITION_SORT_OPTIONS.length,
                tintColor: colors.text.primary,
                userInterfaceStyle: themeMode,
            },
            index => {
                setNativeSortOpen(false);
                const option = WALLET_POSITION_SORT_OPTIONS[index];
                if (option) void changePositionSort(option.value);
            }
        );
    }, [changePositionSort, colors.text.primary, themeMode]);
    // The pinned picker shows the balance only once the card carrying it has scrolled past.
    const [balanceCardTop, setBalanceCardTop] = useState(0);
    const [headlineBottomInCard, setHeadlineBottomInCard] = useState(0);
    const [balanceScrolledAway, setBalanceScrolledAway] = useState(false);
    // Where the tabs band starts in its cell (its negative margin), measured, for its slice.
    const [tabsBandTop, setTabsBandTop] = useState(0);
    // What decides whether the positions all show at once: the list's height, the pinned
    // tabs' and one position's (the second: the first sits tighter under its title).
    const [listHeight, setListHeight] = useState<number | null>(null);
    const [tabsHeight, setTabsHeight] = useState<number | null>(null);
    const [positionRowHeight, setPositionRowHeight] = useState<number | null>(null);
    const onPositionRowLayout = useCallback(
        (event: LayoutChangeEvent) => setPositionRowHeight(event.nativeEvent.layout.height),
        []
    );
    // Where the list stands, and how tall the balance above its rows was last drawn there.
    const listOffset = useRef(0);
    const assetsList = useRef<{
        scrollToOffset: (to: { offset: number; animated?: boolean }) => void;
    } | null>(null);
    const headerHeight = useRef(0);
    const headerComing = useRef(false);
    // The ground under the pinned tabs row, which rests under the list's header.
    const walletGround = useStickyGroundY({
        listener: event => {
            const offset = event.nativeEvent.contentOffset.y;
            listOffset.current = offset;
            setBalanceScrolledAway(offset > balanceCardTop + headlineBottomInCard);
        },
    });
    const [balanceHistory, setBalanceHistory] = useState<BalanceHistory | null>(null);
    // Bumped by pull-to-refresh so the focused history effect runs again.
    const [historyPull, setHistoryPull] = useState(0);
    /** The last successful history read: who for, under which network, and when. */
    const historyFreshRef = useRef<{
        address: string;
        scope: NetworkCacheScope;
        at: number;
    } | null>(null);
    // The point under a finger on the trend line, while there is one.
    const [scrubbedPoint, setScrubbedPoint] = useState<BalanceChartPoint | null>(null);
    // Shut by default: the card leads with a balance, and the line is there to be opened.
    const [chartExpanded, setChartExpanded] = useState(false);
    const [isRefreshing, setIsRefreshing] = useState(false);

    const activeWalletAddress = wallet.activeWallet?.address ?? null;
    const address = activeWalletAddress ?? '';
    const liteHistoryRequestIdentity = networkCacheKey(
        {
            generation,
            genesisHash: profile.expectedGenesisHash,
            backendIdentity: profile.apiBaseUrl ?? 'none',
            customSessionId: customSessionIdOf(profile),
            persistence: profile.persistence,
        },
        'lite-history',
        generation
    );
    // Both histories: the first page kept per account and network, the rest by "Load more".
    const trades = useWalletTrades(address, historyOffered && !!address && activeTab === 'trades');
    const transfers = useWalletTransfers(
        address,
        historyOffered && !!address && activeTab === 'transfers'
    );

    // A pull refreshes everything the wallet shows: the balances, and the history on
    // whichever tab is open, started over from the newest. A return to the tab only
    // refreshes the kept first page when it is stale.
    const handleRefresh = async () => {
        setIsRefreshing(true);
        try {
            // The pull re-reads the balance history too: before, a failed line could
            // only be cured by leaving the tab and coming back.
            historyFreshRef.current = null;
            setHistoryPull(pull => pull + 1);
            const pulls: Promise<unknown>[] = [portfolio.refresh()];
            if (activeTab === 'trades') pulls.push(trades.restart());
            if (activeTab === 'transfers') pulls.push(transfers.restart());
            await Promise.all(pulls);
        } finally {
            setIsRefreshing(false);
        }
    };
    const s = styles(colors, layout);
    // The Ask Savant dock floats over the foot of this page too.
    const footPadding = useSavantFootPadding(LIST_END_SPACE);
    const shell = shellStyles(colors, layout);
    // Valued in rao, at the very spot the swap form uses (holdings-valuation): the same
    // holding reads the same here, in its sheet, on the watch and in the swap pickers.
    const { presentationSubnets, spot, chainPricesObservedAt, screenerObservedAt } =
        useValuationInputs();
    const minStakeRao = useMinStakeRao();
    const valuation = useMemo(
        () =>
            valueHoldings({
                unstakedRao: portfolio.unstakedRao,
                stakes: portfolio.stakeInfo,
                basketRao: portfolio.basket?.redeemableRao ?? null,
                spot,
                minStakeRao,
                chainPricesObservedAt,
                screenerObservedAt,
                walletObservedAt: portfolio.walletObservedAt,
            }),
        [
            portfolio.unstakedRao,
            portfolio.stakeInfo,
            portfolio.basket,
            spot,
            minStakeRao,
            chainPricesObservedAt,
            screenerObservedAt,
            portfolio.walletObservedAt,
        ]
    );
    // Fiat per TAO as an exact fraction, or null where there is no usable price or rate.
    // TAO itself needs no alpha price: the rate follows the TAO/USD feed and fx alone.
    const taoUsdRate = useMemo(() => usdPerTao(taoUsdPrice, fx), [taoUsdPrice, fx]);
    const snapshotAddressIsCurrent =
        activeWalletAddress !== null && portfolio.snapshotAddress === activeWalletAddress;
    const walletSnapshotIsCurrent = portfolio.hasVisibleWalletSnapshot && snapshotAddressIsCurrent;
    const walletLiveSnapshotIsCurrent = portfolio.isWalletSnapshotReady && snapshotAddressIsCurrent;
    const pageStatus = resolveWalletPageStatus({
        walletHydrated: wallet.isHydrated,
        hasActiveWallet: activeWalletAddress !== null,
        hasVisibleCurrentSnapshot: walletSnapshotIsCurrent,
        liveReadFailed: portfolio.chainErrorGeneration === generation,
    });
    const pageBlocked = pageStatus.kind !== 'ready';
    // On a window with room the balance stands in a column of its own beside the list,
    // its chart open; while the page waits, it is the one
    // column a phone shows, under its loading line.
    const twoColumnsShown = useTwoPane() && !pageBlocked;
    const chartOpen = chartExpanded || twoColumnsShown;
    // A fold takes the balance off the top of the list or puts it back: the list moves by its
    // height, so the row on screen stays on screen (a list at its top stays at its top).
    const hadColumns = useRef(twoColumnsShown);
    useEffect(() => {
        if (hadColumns.current === twoColumnsShown) return;
        hadColumns.current = twoColumnsShown;
        if (!twoColumnsShown) {
            headerComing.current = true;
            return;
        }
        if (listOffset.current <= 0) return;
        assetsList.current?.scrollToOffset({
            offset: Math.max(0, listOffset.current - headerHeight.current),
            animated: false,
        });
    }, [twoColumnsShown]);
    const showHeaderBalance = shouldShowWalletHeaderBalance({
        pageStatus,
        hasActiveWallet: activeWalletAddress !== null,
        hasVisibleCurrentSnapshot: walletSnapshotIsCurrent,
    });
    const walletStatusMessage = !snapshotAddressIsCurrent
        ? 'Loading wallet data…'
        : !walletSnapshotIsCurrent
          ? portfolio.error
              ? 'Wallet data unavailable'
              : 'Loading wallet data…'
          : portfolio.error
            ? // Retry sits under these words, so they say what it would fix: figures read
              // this session went stale, or the page never got past the saved ones.
              walletLiveSnapshotIsCurrent
                ? 'Wallet data may be out of date.'
                : 'Couldn’t refresh. Showing saved figures.'
            : null;
    const loadedSeries = balanceHistory?.address === address ? balanceHistory.series : null;
    const historyLoadFailed = balanceHistory?.address === address && balanceHistory.failed === true;
    // The empty wave's gate: history LOADED and never worth a chart — no rows, or rows
    // that never held value (the backend snapshots a zero wallet as zeros, and a chart
    // of nothing-ever is still nothing). Not still loading (null), not a network that
    // cannot serve history (that one gets its own words below), not a load that FAILED
    // (a network error is not a wallet that never held value), and never an empty
    // window over a history with value — the chart keeps its honest text there.
    const emptyHistory =
        historyOffered &&
        loadedSeries !== null &&
        !historyLoadFailed &&
        !seriesHasValue(loadedSeries);
    const [chartRange, setChartRange] = useBalanceChartRange(loadedSeries);
    const rangeSeries = useMemo(
        () => (loadedSeries ? filterSeriesByRange(loadedSeries, chartRange) : null),
        [loadedSeries, chartRange]
    );
    // The history's dollar leg restated in the chosen currency at today's rate — the same
    // honest approximation the subnet chart makes. Without a rate the history keeps τ.
    const fiatSeries = useMemo(() => {
        if (rangeSeries === null || fxNumber === null || fxNumber === 1) return rangeSeries;
        return rangeSeries.map(point => ({ ...point, usd: point.usd * fxNumber }));
    }, [rangeSeries, fxNumber]);
    const currentSeries = useMemo(
        () =>
            appendLiveBalancePoint(fiatSeries, {
                snapshotCurrent: walletLiveSnapshotIsCurrent,
                totalRao: valuation.totalRao,
                taoUsdRate,
                now: Date.now(),
            }),
        [
            fiatSeries,
            walletLiveSnapshotIsCurrent,
            valuation.totalRao,
            taoUsdRate,
            portfolio.walletObservedAt,
        ]
    );
    const historyInFiat = isUsdMode && fxNumber !== null;
    // The unit the headline states right now — and so the one its spoken label names.
    const headlineIsFiat = scrubbedPoint ? historyInFiat : isUsdMode;
    const rangeChange = useMemo(
        () => (currentSeries ? calculatePortfolioChangeFromPoints(currentSeries) : null),
        [currentSeries]
    );
    // The change over the window, read in whichever unit the card is showing.
    const rangeDelta = rangeChange
        ? historyInFiat
            ? rangeChange.deltaUsd
            : rangeChange.deltaTao
        : 0;
    // Null, not zero: no stated change is different from an unchanged balance.
    const rangePercent = rangeChange
        ? historyInFiat
            ? rangeChange.percentUsd
            : rangeChange.percentTao
        : null;

    // Both readings ride along with the point, so scrubbing can state the moment in either
    // unit without looking the point up again.
    const chartData = useMemo<BalanceChartPoint[]>(
        () =>
            (currentSeries ?? []).map(point => ({
                x: point.timestamp,
                price: historyInFiat ? point.usd : point.tao,
                timestamp: point.timestamp,
                usd: point.usd,
                tao: point.tao,
                live: point.live,
            })),
        [currentSeries, historyInFiat]
    );
    // The proxy relations synced on the Wallet's return, once their clock ran out.
    useFocusEffect(useCallback(() => syncRelationshipsDue(captureNetworkCacheScope()), []));
    useFocusEffect(
        useCallback(() => {
            let active = true;
            if (!address) {
                // The drawn line goes with the address; a read that fed it is no longer fresh.
                historyFreshRef.current = null;
                setBalanceHistory(null);
                return () => {
                    active = false;
                };
            }
            const requestAddress = address;
            // Hourly points cannot change faster: a focus within the minute keeps the
            // drawn line instead of fetching and parsing the same series again.
            const fresh = historyFreshRef.current;
            if (
                fresh !== null &&
                fresh.address === requestAddress &&
                Date.now() - fresh.at < HISTORY_REFRESH_MIN_MS &&
                isNetworkCacheScopeActive(fresh.scope)
            ) {
                return () => {
                    active = false;
                };
            }
            const end = new Date();
            const start = new Date(end.getTime() - HISTORY_WINDOW_MS);
            // An empty series collapses the sparkline; null keeps it in the loading skeleton, so it
            // is only for a request actually in flight — never for one that cannot or did not run.
            if (!historyOffered) {
                setBalanceHistory({ address: requestAddress, series: [] });
                return () => {
                    active = false;
                };
            }
            // Null only when this address has nothing on screen yet — that is what the
            // skeleton is for. On a later focus the drawn line stays put and is replaced
            // by the fresh series when it lands.
            setBalanceHistory(current =>
                current?.address === requestAddress
                    ? current
                    : { address: requestAddress, series: null }
            );
            const historyScope = captureNetworkCacheScope();
            void fetchColdkeyHistoricalStake({
                coldkey: requestAddress,
                start: start.toISOString(),
                end: end.toISOString(),
            })
                .then(history => {
                    if (!active) return;
                    // The asset sheet's chart reads this cache — the same rows, same window,
                    // that the Pro position sheet would fetch for this address. Seeded under
                    // the scope the request was made in: a switch mid-flight must not leak
                    // one network's history into another's cache.
                    if (isNetworkCacheScopeActive(historyScope)) {
                        HistoricalStakeCache.set(requestAddress, history, historyScope);
                    }
                    historyFreshRef.current = {
                        address: requestAddress,
                        scope: historyScope,
                        at: Date.now(),
                    };
                    const series = aggregatePortfolioHistory(history);
                    // An answer identical to the one drawn keeps the state object: nothing
                    // re-renders, the sparkline is not rebuilt for the same line. A failed
                    // record is never "the same": this success must clear its mark.
                    setBalanceHistory(current =>
                        current?.address === requestAddress &&
                        current.series !== null &&
                        !current.failed &&
                        samePortfolioHistory(current.series, series)
                            ? current
                            : { address: requestAddress, series }
                    );
                })
                .catch(() => {
                    // A failed refetch never erases a known answer — a drawn line, or a
                    // confirmed empty history and its wave. Only a load with no answer to
                    // fall back on is marked failed: that ends the skeleton, but it is not
                    // an empty history, and the wave's gate reads the mark.
                    if (active)
                        setBalanceHistory(current =>
                            current?.address === requestAddress &&
                            current.series !== null &&
                            !current.failed
                                ? current
                                : { address: requestAddress, series: [], failed: true }
                        );
                });
            return () => {
                active = false;
            };
        }, [address, historyOffered, liteHistoryRequestIdentity, historyPull])
    );
    // A watched account a key here reaches through a route trades by it.
    const reach = useSigningRouteReach(
        wallet.activeWallet?.source === 'viewonly' ? wallet.activeWallet : null
    );
    const tradeCapability = resolveWalletTradeCapability({
        activeWallet: wallet.activeWallet,
        address: wallet.address,
        isConnected: wallet.isConnected,
        routed: reach === 'routes',
    });
    const canTrade = tradeCapability === 'ready' || tradeCapability === 'routed';

    // The position the asset row opens, named and valued exactly as the row itself is.
    const resolvePositionTarget = useCallback(
        (netuid: number) =>
            walletPositionTarget({
                netuid,
                presentationSubnets,
                pricesRao: spot.rao,
                holdings: valuation.subnets,
            }),
        [presentationSubnets, spot.rao, valuation.subnets]
    );
    const openSubnetPage = useCallback(
        (subnet: SubnetScreenerItem) => navigation.navigate('SubnetDetail', { subnetData: subnet }),
        [navigation]
    );
    const openLockedStake = useCallback(
        (netuid: number) => navigation.navigate('LockedStake', { netuid }),
        [navigation]
    );
    const positionSheet = usePositionSheetHost({
        resolveTarget: resolvePositionTarget,
        subnetScreenerData: portfolio.subnetScreenerData,
        openSwap,
        openSubnet: openSubnetPage,
        openLock: openLockedStake,
    });
    const { openPosition } = positionSheet;
    useEffect(() => {
        if (pageBlocked && positionSheet.sheet?.visible) {
            positionSheet.sheet.onClose();
        }
    }, [pageBlocked, positionSheet.sheet]);

    // Swipe actions on the positions: one open row at a time, closed whenever the list
    // moves on. A row opened on one account or network never trades on another.
    const { onRowOpen, closeOpenRow } = useOpenSwipeRow();
    const tradeGuard = useRef(createTradeScopeGuard()).current;
    const addressRef = useRef(address);
    addressRef.current = address;
    useEffect(() => {
        tradeGuard.forget();
        closeOpenRow();
    }, [
        tradeGuard,
        closeOpenRow,
        activeTab,
        positionSort,
        isRefreshing,
        pageBlocked,
        address,
        generation,
    ]);
    // Shut on leaving — left for another tab, once the switch's movement has carried the page
    // away, not on the page in view.
    const tab = useRoute().key;
    useFocusEffect(
        useCallback(
            () => () => afterTabLeave(navigation, tab, closeOpenRow),
            [navigation, tab, closeOpenRow]
        )
    );
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') closeOpenRow();
        });
        return () => subscription.remove();
    }, [closeOpenRow]);
    const tradePosition = useCallback(
        (netuid: number, direction: TradeDirection) => {
            closeOpenRow();
            if (!tradeGuard.allows(addressRef.current)) return;
            const sides = tradeSides(netuid, direction);
            const seller = addressRef.current;
            openSwap(direction === 'sell' && seller ? { ...sides, fillMaxFor: seller } : sides);
        },
        [tradeGuard, closeOpenRow, openSwap]
    );

    const retryPage = useCallback(() => {
        if (pageStatus.kind !== 'failed') return;
        void portfolio.refresh();
    }, [pageStatus.kind, portfolio.refresh]);

    const handleAssetPress = useCallback(
        (assetKind: Asset['assetKind'], netuid: number) => {
            closeOpenRow();
            if (assetKind === 'liquid') {
                // The free TAO row, exactly as Pro treats it: staking it is a swap into Root.
                // Without signing the row is disabled outright, never a tap that eats itself.
                openSwap(defaultSides());
                return;
            }
            // The baskets leave only by a claim: their row opens the page that makes one.
            if (assetKind === 'basket') {
                navigation.navigate('ClaimRoot');
                return;
            }
            openPosition(netuid);
        },
        [closeOpenRow, openSwap, openPosition, navigation]
    );

    const subnetByNetuid = useMemo(
        () => new Map(presentationSubnets.map(subnet => [subnet.netuid, subnet])),
        [presentationSubnets]
    );
    const sortedPositions = useMemo(
        () => sortWalletPositions(valuation.subnets, subnetByNetuid, positionSort),
        [valuation.subnets, subnetByNetuid, positionSort]
    );
    // What Ask Savant offers to ask about: this account's largest position, never one
    // left over from the account shown before.
    const savantSubnet = useMemo(
        () =>
            walletSnapshotIsCurrent
                ? walletAskSavantSubnet(valuation.subnets, subnetByNetuid)
                : null,
        [walletSnapshotIsCurrent, valuation.subnets, subnetByNetuid]
    );
    // The Ask Savant dock over the tab bar asks about this wallet; with no account yet there is
    // no wallet to ask about, so it offers the basics.
    useSavantSubject(
        'Wallet',
        wallet.activeWallet ? 'wallet' : 'bittensor',
        wallet.activeWallet ? savantSubnet : null
    );

    // The first-visit hint: the first position, when wholly on screen below the balance.
    const firstPositionNetuid =
        activeTab === 'assets' && walletSnapshotIsCurrent
            ? (sortedPositions[0]?.netuid ?? null)
            : null;
    const firstPositionKey =
        firstPositionNetuid === null ? null : 'asset-stake-' + firstPositionNetuid;
    const firstPositionKeyRef = useRef(firstPositionKey);
    firstPositionKeyRef.current = firstPositionKey;
    const viewableKeys = useRef<ReadonlySet<string>>(new Set());
    // One boolean, so a row scrolling in or out elsewhere does not re-render the screen.
    const [firstPositionInView, setFirstPositionInView] = useState(false);
    const handleViewableItemsChanged = useRef(
        ({ viewableItems }: { viewableItems: ListViewToken[] }) => {
            viewableKeys.current = new Set(viewableItems.map(token => token.key));
            const key = firstPositionKeyRef.current;
            setFirstPositionInView(key !== null && viewableKeys.current.has(key));
        }
    ).current;
    // A reorder among rows already on screen changes the first one without a viewability event.
    useEffect(() => {
        setFirstPositionInView(
            firstPositionKey !== null && viewableKeys.current.has(firstPositionKey)
        );
    }, [firstPositionKey]);
    const actionModalOpen = useActionModalOpen();
    const swipeHint = useWalletSwipeHint({
        firstNetuid: firstPositionNetuid,
        assetsTab: activeTab === 'assets',
        pageBlocked,
        refreshing: isRefreshing,
        sheetOpen:
            Boolean(positionSheet.sheet?.visible) ||
            sortSheetVisible ||
            nativeSortOpen ||
            actionModalOpen,
        actionsOffered:
            firstPositionNetuid !== null &&
            offersWalletTrade(tradeCapability, capabilities, firstPositionNetuid),
        rowInView: firstPositionInView && !balanceScrolledAway,
    });
    const { onManualOpen, onListMoving, onListSettled } = swipeHint;
    const handleRowOpen = useCallback(
        (close: () => void) => {
            tradeGuard.open(addressRef.current);
            onRowOpen(close);
            onManualOpen();
        },
        [tradeGuard, onRowOpen, onManualOpen]
    );
    const handleListDragBegin = useCallback(() => {
        closeOpenRow();
        onListMoving();
    }, [closeOpenRow, onListMoving]);

    const rows = useMemo<WalletRow[]>(() => {
        // The tabs lead the list (TABS_ROW_INDEX) so they can pin.
        const tabsRow: WalletRow = { kind: 'tabs' };
        // Every tab's rows are cells of the one list, so all three scroll under the pinned
        // row the same way; the footer holds the histories' "Load more".
        if (activeTab === 'trades') {
            return historyOffered
                ? [tabsRow, ...trades.items.map(item => ({ kind: 'trade' as const, item }))]
                : [tabsRow];
        }
        if (activeTab === 'transfers') {
            return historyOffered
                ? [tabsRow, ...transfers.items.map(item => ({ kind: 'transfer' as const, item }))]
                : [tabsRow];
        }
        if (!walletSnapshotIsCurrent) return [tabsRow];
        const basket = valuation.basket;
        // Worth a row only when it pays something above dust; counted in the total anyway.
        const basketRow: Asset | null =
            basket !== null &&
            basket.valueRao > 0n &&
            !isDustHolding({ alphaRao: basket.valueRao, taoValueRao: basket.valueRao }, minStakeRao)
                ? {
                      kind: 'asset',
                      assetKind: 'basket',
                      netuid: 0,
                      validators: portfolio.basket?.validators ?? 0,
                      name: ROOT_BASKETS_LABEL,
                      ...taoHoldingFigures(basket.valueRao, taoUsdRate, isUsdMode, fiat),
                      share: basket.share,
                  }
                : null;
        const holdings: WalletRow[] = [
            {
                kind: 'asset',
                assetKind: 'liquid',
                netuid: 0,
                name: FREE_TAO_LABEL,
                ...taoHoldingFigures(portfolio.unstakedRao, taoUsdRate, isUsdMode, fiat),
                share: valuation.freeTaoShare,
            },
            // Fixed holdings lead; only the subnet positions below the control are ranked.
            ...(basketRow ? [basketRow] : []),
            ...(sortedPositions.length > 0 ? [{ kind: 'positions-header' as const }] : []),
            // All validators of a subnet were already summed by holdings-valuation.
            ...sortedPositions.map((holding, rankIndex) => {
                const subnet = subnetByNetuid.get(holding.netuid);
                const label = positionLabel(holding.netuid, subnet);
                return {
                    kind: 'asset' as const,
                    assetKind: 'stake' as const,
                    rankIndex,
                    netuid: holding.netuid,
                    name: label.name,
                    ...walletHoldingFigures({
                        netuid: holding.netuid,
                        alphaRao: holding.alphaRao,
                        pricesRao: spot.rao,
                        taoUsdRate,
                        taoUsdPrice,
                        fx,
                        fiat,
                        isUsd: isUsdMode,
                        tokenSymbol: subnet?.tokenSymbol ?? 'α',
                    }),
                    share: holding.share,
                };
            }),
        ];
        return [tabsRow, ...holdings];
    }, [
        activeTab,
        historyOffered,
        isUsdMode,
        fiat,
        fx,
        minStakeRao,
        portfolio.basket,
        portfolio.unstakedRao,
        subnetByNetuid,
        sortedPositions,
        spot.rao,
        taoUsdPrice,
        taoUsdRate,
        trades.items,
        transfers.items,
        valuation,
        walletSnapshotIsCurrent,
    ]);
    // The open history tab's list: its rows, "Load more" and Retry.
    const request = activeTab === 'trades' ? trades : transfers;
    // What stands in for an empty list: a line of text, or — for a history — its skeleton
    // while the first page is on its way, then its failure with Retry, or its empty state.
    // A history that could not load never reads as one with nothing in it.
    const emptyRow = useMemo<WalletRow | null>(() => {
        const unavailable: WalletRow | null = backendUnavailableLabel
            ? { kind: 'message', text: backendUnavailableLabel }
            : null;
        if (activeTab === 'assets') {
            return walletSnapshotIsCurrent ? { kind: 'message', text: 'No assets yet.' } : null;
        }
        // Trades come from the backend, exactly like transfers do. Without a message here the
        // list below fails loudly on a network that simply has no history to show.
        if (!historyOffered) return unavailable;
        if (request.firstLoading) return { kind: 'loading' };
        if (request.error) return { kind: 'failed', error: request.error, onRetry: request.retry };
        return activeTab === 'trades'
            ? { kind: 'empty', icon: 'swap', text: 'No trades yet.' }
            : { kind: 'empty', icon: 'send', text: 'No transfers yet.' };
    }, [
        activeTab,
        walletSnapshotIsCurrent,
        historyOffered,
        backendUnavailableLabel,
        request.firstLoading,
        request.error,
        request.retry,
    ]);
    // Everything the list is handed keeps its identity across renders that do not change
    // it — a finger scrubbing the chart re-renders the header, and the cells sit it out.
    // These hooks live above the empty-account return: hooks may never be skipped.
    const listData = useMemo<WalletRow[]>(
        () => (rows.length === 1 && emptyRow ? [...rows, emptyRow] : rows),
        [rows, emptyRow]
    );
    // One rank column for the open tab's rows (the tabs row is not one of them).
    const rankColumn = useListRankDigits(
        activeTab === 'assets' ? sortedPositions.length : rows.length - 1
    );
    // Positions that all show at once go unnumbered: a number helps only to find a place.
    const rankDigits =
        activeTab === 'assets' &&
        everyPositionShows(sortedPositions.length, {
            rowStep: positionRowHeight === null ? null : positionRowHeight + DIVIDER_HEIGHT,
            room:
                listHeight === null || tabsHeight === null
                    ? null
                    : listHeight - tabsHeight - footPadding,
        })
            ? null
            : rankColumn;
    const tokenSymbolFor = useMemo(() => {
        return (netuid: number) => subnetByNetuid.get(netuid)?.tokenSymbol;
    }, [subnetByNetuid]);
    const chartPrices = useMemo(() => chartData.map(point => point.price), [chartData]);
    const renderItem = useCallback(
        ({ item, index }: { item: WalletRow; index: number }) =>
            item.kind === 'tabs' ? (
                <View
                    style={s.tabsSticky}
                    onLayout={event => {
                        setTabsBandTop(event.nativeEvent.layout.y);
                        setTabsHeight(event.nativeEvent.layout.height);
                    }}
                >
                    <GroundFill sticky offset={tabsBandTop} />
                    <SegmentedControl<WalletTab>
                        tabs={[
                            { label: 'Assets', value: 'assets' },
                            { label: 'Trades', value: 'trades' },
                            { label: 'Transfers', value: 'transfers' },
                        ]}
                        activeValue={activeTab}
                        onValueChange={setActiveTab}
                    />
                </View>
            ) : item.kind === 'positions-header' ? (
                <GroupTitle
                    title="Positions"
                    trailing={
                        <HeaderIconButton
                            icon="sort"
                            label="Sort positions"
                            hint={
                                WALLET_POSITION_SORT_OPTIONS.find(
                                    option => option.value === positionSort
                                )?.label
                            }
                            onPress={openPositionSort}
                            testID="wallet-position-sort"
                        />
                    }
                />
            ) : item.kind === 'trade' ? (
                <TradeRow
                    alignLeadingMark
                    item={item.item}
                    tokenSymbolFor={tokenSymbolFor}
                    rankIndex={index - 1}
                    rankDigits={rankDigits}
                />
            ) : item.kind === 'loading' ? (
                <ListLoadingState />
            ) : item.kind === 'empty' ? (
                <ListEmptyState icon={item.icon} text={item.text} />
            ) : item.kind === 'failed' ? (
                <ListErrorState error={item.error} onRetry={item.onRetry} />
            ) : item.kind === 'message' ? (
                <Text style={s.message}>{item.text}</Text>
            ) : item.kind === 'asset' && item.assetKind === 'stake' ? (
                <StakeSwipeRow
                    colors={colors}
                    index={item.rankIndex ?? 0}
                    rankDigits={rankDigits}
                    disabled={false}
                    onPressAsset={handleAssetPress}
                    tradeLive={
                        !pageBlocked &&
                        offersWalletTrade(tradeCapability, capabilities, item.netuid)
                    }
                    onTrade={tradePosition}
                    onRowOpen={handleRowOpen}
                    peek={swipeHint.peekNetuid === item.netuid}
                    onPeekDone={swipeHint.onPeekDone}
                    bleed
                    onLayout={item.rankIndex === 1 ? onPositionRowLayout : undefined}
                    {...item}
                />
            ) : item.kind === 'asset' ? (
                <AssetRow
                    colors={colors}
                    index={item.rankIndex ?? 0}
                    rankDigits={item.assetKind === 'stake' ? rankDigits : null}
                    disabled={item.assetKind === 'liquid' && !canTrade}
                    onPressAsset={handleAssetPress}
                    {...item}
                />
            ) : (
                <LiteTransferRow
                    item={item.item}
                    address={address}
                    taoUsdPrice={taoUsdPrice}
                    isUsdMode={isUsdMode}
                    fiat={fiat}
                    fxNumber={fxNumber}
                    rankIndex={index - 1}
                    rankDigits={rankDigits}
                />
            ),
        [
            s,
            activeTab,
            address,
            tokenSymbolFor,
            colors,
            rankDigits,
            canTrade,
            handleAssetPress,
            pageBlocked,
            tradeCapability,
            capabilities,
            tradePosition,
            handleRowOpen,
            swipeHint.peekNetuid,
            swipeHint.onPeekDone,
            taoUsdPrice,
            isUsdMode,
            fiat,
            fxNumber,
            tabsBandTop,
            positionSort,
            openPositionSort,
            onPositionRowLayout,
        ]
    );
    const coldLoadingLabel = useChainLoadingLabel('Loading wallet...');
    const walletLoadingOverlay =
        pageStatus.kind === 'failed' ? (
            <LoadingState
                mode="overlay"
                status="failed"
                failedLabel="Could not load wallet."
                retryLabel="Retry"
                onRetry={retryPage}
            />
        ) : (
            <LoadingState
                mode="overlay"
                status={pageStatus.kind === 'loading' ? 'loading' : 'ready'}
                loadingLabel={coldLoadingLabel}
            />
        );

    if (!wallet.activeWallet)
        return (
            <ScreenWrapper backgroundColor={colors.background.primary} ground="account">
                <View style={s.pageGate}>
                    <View
                        style={s.pageContent}
                        pointerEvents={pageBlocked ? 'none' : 'auto'}
                        accessibilityElementsHidden={
                            Platform.OS === 'ios' ? pageBlocked : undefined
                        }
                        importantForAccessibility={
                            Platform.OS === 'android' && pageBlocked
                                ? 'no-hide-descendants'
                                : 'auto'
                        }
                    >
                        <WalletEmptyState onAddAccount={openAddAccount} />
                    </View>
                    {walletLoadingOverlay}
                </View>
            </ScreenWrapper>
        );
    // The asset rows below already refuse to price a balance without a price; the headline and
    // the pinned picker that mirrors it must say the same thing, not "$0".
    // One number, and the pinned header reads the same string from the same rule. While a
    // finger is on the line it states that point instead — the same figure, read at another
    // moment, so it belongs in the same place rather than in a bubble of its own.
    const readings = walletBalanceReadings({
        totalRao: valuation.totalRao,
        knownRao: valuation.knownRao,
        snapshotCurrent: walletSnapshotIsCurrent,
        // The live endpoint states the very same rounded-down rao reading as the headline.
        moment:
            scrubbedPoint && !scrubbedPoint.live
                ? {
                      price: scrubbedPoint.price,
                      tao: Number(scrubbedPoint.tao),
                      // Without a rate the series has no fiat leg; the second line says so.
                      usd: fxNumber === null ? null : Number(scrubbedPoint.usd),
                  }
                : null,
        taoUsdRate,
        // A scrubbed moment states the unit the chart actually drew: τ when the fiat
        // leg has no rate, whatever the toggle says.
        isUsd: headlineIsFiat,
        fiat,
    });
    const headlineBalance = formatBalanceParts(readings.headline);
    const positionSheetModal = positionSheet.sheet
        ? { ...positionSheet.sheet, visible: !pageBlocked && positionSheet.sheet.visible }
        : null;

    // The balance, its chart and the three commands: the list's header on a phone, the left
    // column beside the list on a window with room (two columns).
    const balanceBlock = (
        <View
            style={s.headerContent}
            onLayout={
                twoColumnsShown
                    ? undefined
                    : event => {
                          walletGround.onAboveLayout(event);
                          const { height } = event.nativeEvent.layout;
                          headerHeight.current = height;
                          if (!headerComing.current) return;
                          headerComing.current = false;
                          if (listOffset.current <= 0) return;
                          assetsList.current?.scrollToOffset({
                              offset: listOffset.current + height,
                              animated: false,
                          });
                      }
            }
        >
            <View
                onLayout={event => setBalanceCardTop(event.nativeEvent.layout.y)}
                style={s.balanceCard}
            >
                {/* The pinned picker takes over the moment this very line leaves the
                        screen — not when the card as a whole does. */}
                <View
                    style={s.balanceHeadline}
                    onLayout={event => {
                        const { y, height } = event.nativeEvent.layout;
                        setHeadlineBottomInCard(y + height);
                    }}
                >
                    {/* The balance is the switch: tapping the number itself is the
                            shortest way to ask "in what?". Only where
                            there is a USD price to switch to — elsewhere the figure is
                            plain text, not a control that does nothing. */}
                    {/* The bounded side of the headline: the figure gets exactly the
                            width the corner leaves and scales itself into it, while the
                            corner keeps its intrinsic size — a big balance may never move
                            the chart. flex-start keeps the tap target the figure's own. */}
                    <View style={s.heroFigure}>
                        <HeroBalance
                            parts={readings.headline}
                            isUsd={headlineIsFiat}
                            onToggleCurrency={
                                offers(capabilities, 'usd')
                                    ? () => void setUsdMode(!isUsdMode)
                                    : undefined
                            }
                            testID="lite-balance-currency"
                        />
                    </View>
                    {/* Shut, the corner carries the same miniature and percent Pro's
                            shut card does, and it is what opens the chart. Open, it becomes
                            the control that shuts it again — the same round button, in the
                            same place, as Pro. */}
                    {!twoColumnsShown && (
                        <TouchableOpacity
                            style={chartOpen ? s.chartToggle : undefined}
                            onPress={() => {
                                // Collapsing unmounts the chart before a held finger can
                                // report the scrub ending; without this the headline
                                // stays frozen on the scrubbed moment.
                                setScrubbedPoint(null);
                                setChartExpanded(open => !open);
                            }}
                            activeOpacity={0.7}
                            accessibilityRole="button"
                            accessibilityLabel={chartOpen ? 'Collapse chart' : 'Expand chart'}
                            testID="lite-chart-toggle"
                        >
                            {chartOpen ? (
                                <Icon
                                    name="collapse"
                                    role="control"
                                    color={colors.accent.primary}
                                />
                            ) : (
                                <BalanceTrendCorner
                                    prices={chartPrices}
                                    isPositive={rangeDelta >= 0}
                                    changePercent={rangePercent}
                                    rangeLabel={chartRange}
                                    hintActive={!chartOpen}
                                    emptyHistory={emptyHistory}
                                />
                            )}
                        </TouchableOpacity>
                    )}
                </View>
                {walletStatusMessage && <Text style={s.secondary}>{walletStatusMessage}</Text>}
                {/* The same recovery species the swap page wears ("Check
                        again"): a neutral plate, not a bare accent line. */}
                {portfolio.error && (
                    <AppButton
                        variant="neutral"
                        label="Retry"
                        onPress={() => void portfolio.refresh()}
                        disabled={portfolio.isLoading}
                        accessibilityLabel="Retry loading wallet data"
                        testID="wallet-retry-button"
                    />
                )}
                {/* The second reading of the same balance: it answers to the price exactly
                        like the headline does, or the card would state two different truths. */}
                {/* The same balance in the other unit — and while a finger is on the
                        line, the same point in the other unit. Left on the present total it
                        would state one moment above and another below it. */}
                {offers(capabilities, 'usd') ? (
                    <TouchableOpacity
                        style={s.balanceTaoRow}
                        onPress={() => void setUsdMode(!isUsdMode)}
                        activeOpacity={0.7}
                        // The painted line is ~20pt tall; the slop keeps the
                        // target honest, and overlapping the headline's own
                        // slop is harmless — both toggle the same currency.
                        hitSlop={{ top: spacing.sm, bottom: spacing.sm }}
                        accessibilityRole="button"
                        accessibilityLabel={currencySwitchLabel(headlineIsFiat, fiat)}
                        // The label replaces the line's text for VoiceOver:
                        // the figure itself rides along as the value.
                        accessibilityValue={{ text: readings.second }}
                    >
                        <AmountText style={s.balanceTao}>{readings.second}</AmountText>
                    </TouchableOpacity>
                ) : (
                    <Text style={s.balanceTao}>{readings.second}</Text>
                )}
                {readings.unpriced && (
                    <Text style={s.warning}>Some positions have no current valuation.</Text>
                )}
                {!historyOffered && (
                    <Text style={s.secondary}>{balanceHistoryUnavailable(profile.id)}</Text>
                )}
                {scrubbedPoint ? (
                    <Text style={s.scrubMoment}>
                        {formatScrubbedMoment(scrubbedPoint.timestamp)}
                    </Text>
                ) : null}
                {/* Only while the chart is open. Shut, the corner already states this change over
                        this window, and the two would say the same thing in different words. */}
                {chartOpen && !scrubbedPoint && rangeChange && (
                    <Text
                        style={[
                            s.change,
                            {
                                color:
                                    rangeDelta >= 0 ? colors.status.success : colors.status.error,
                            },
                        ]}
                    >
                        {rangeDelta >= 0 ? '+' : '-'}
                        {historyInFiat
                            ? formatPortfolioNumber(Math.abs(rangeDelta), fiat, fiat.minorUnits)
                            : groupThousands(Math.abs(rangeDelta).toFixed(4)) + ' TAO'}{' '}
                        ({(rangePercent ?? 0).toFixed(2)}
                        %) · {chartRange}
                    </Text>
                )}
                {/* Shut, the card leads with a balance and nothing else. Open, it is the
                        same chart Pro draws — one component, one shape, one way of following
                        a finger. Mounted only while it is open, which is what makes the
                        canvas under it affordable on the screen people leave sitting. */}
                {/* The same opened chart Pro shows — one shared component, states,
                        pulsing end marker and range row included. Only the ranges differ:
                        they are what this host's history endpoint serves. */}
                {chartOpen && (
                    <ExpandedBalanceChart
                        data={chartData}
                        loading={rangeSeries === null}
                        isPositive={rangeDelta >= 0}
                        isUsd={historyInFiat}
                        onScrub={setScrubbedPoint}
                        activeRange={chartRange}
                        onRangeChange={setChartRange}
                        emptyHistory={emptyHistory}
                        // The dashed opening line goes with the
                        // change the header names, never without it.
                        showBaseline={rangeChange !== null}
                    />
                )}
            </View>
            <View style={s.actions}>
                <Action colors={colors} icon="swap" label="Swap" onPress={() => openSwap()} />
                <Action colors={colors} icon="send" label="Send" onPress={openSend} />
                <Action colors={colors} icon="receive" label="Receive" onPress={openReceive} />
            </View>
            {/* Entry points stay live for every capability: the swap offers the
                    account switch and the send page states its reason. Watch-only
                    needs no notice here — the header's Watch chip already says it,
                    and the swap and send pages carry the gate themselves. */}
        </View>
    );

    const accountHeader = (
        <AccountHeaderRow
            onPress={() => openAccountSheet({ view: 'switcher' })}
            balance={
                !twoColumnsShown && balanceScrolledAway && showHeaderBalance
                    ? headlineBalance
                    : null
            }
        />
    );
    const refreshControl = (
        <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={colors.accent.primary}
            colors={[colors.accent.primary]}
        />
    );
    const listArea = (
        <View style={s.pageGate} onLayout={walletGround.onListLayout}>
            <View
                style={s.pageContent}
                pointerEvents={pageBlocked ? 'none' : 'auto'}
                accessibilityElementsHidden={Platform.OS === 'ios' ? pageBlocked : undefined}
                importantForAccessibility={
                    Platform.OS === 'android' && pageBlocked ? 'no-hide-descendants' : 'auto'
                }
            >
                <StickyGround source={walletGround.source}>
                    <Animated.FlatList
                        ref={(instance: typeof assetsList.current) => {
                            walletGround.listRef(instance);
                            assetsList.current = instance;
                        }}
                        onLayout={event => {
                            walletGround.onListLayout();
                            setListHeight(event.nativeEvent.layout.height);
                        }}
                        onScroll={walletGround.onScroll}
                        // Plain props, not a second native tie on the scroll (see
                        // StickyGroundHeader): an open row closes as the list moves.
                        onScrollBeginDrag={handleListDragBegin}
                        onScrollEndDrag={onListSettled}
                        onMomentumScrollBegin={onListMoving}
                        onMomentumScrollEnd={onListSettled}
                        onViewableItemsChanged={handleViewableItemsChanged}
                        viewabilityConfig={WHOLE_ROW_VIEWABILITY}
                        StickyHeaderComponent={StickyGroundHeader}
                        scrollEventThrottle={scrollEventThrottleMs}
                        refreshControl={refreshControl}
                        // The tabs row keeps the list non-empty, so ListEmptyComponent can never
                        // fire again — the empty message rides as a row instead.
                        data={listData}
                        keyExtractor={walletRowKey}
                        /* The list runs the full width of the screen and carries the gutter on its
                           content instead. A scroll view clips whatever leaves its own box, so a band
                           that has to touch both edges cannot do it from inside a list that is already
                           inset. */
                        style={s.list}
                        contentContainerStyle={[s.container, { paddingBottom: footPadding }]}
                        // A ListHeaderComponent counts as child 0 of these indices, so with the
                        // balance drawn above the rows the tabs row (data[0]) is child 1.
                        stickyHeaderIndices={[
                            (twoColumnsShown ? 0 : LIST_HEADER_CHILDREN) + TABS_ROW_INDEX,
                        ]}
                        // A component TYPE defined inline is a new type every render, so every
                        // separator would unmount and remount with each one; this one is module-level.
                        ItemSeparatorComponent={RowDivider}
                        ListHeaderComponent={twoColumnsShown ? undefined : balanceBlock}
                        renderItem={renderItem}
                        ListFooterComponent={
                            activeTab !== 'assets' && historyOffered ? (
                                <View>
                                    {/* Both histories end the same way: a failure with Retry
                                        under the rows (with none, the list itself says it),
                                        else "Load more" while there are older rows. */}
                                    {request.error
                                        ? request.items.length > 0 && (
                                              <ListErrorState
                                                  error={request.error}
                                                  onRetry={() => void request.retry()}
                                                  retrying={request.retrying}
                                              />
                                          )
                                        : // Only once there is a page to add to: before the first one
                                          // lands, the list itself already says it is loading.
                                          request.nextPage !== null &&
                                          request.items.length > 0 && (
                                              <TouchableOpacity
                                                  style={[shell.paginationButton, s.footerAction]}
                                                  disabled={request.moreLoading}
                                                  onPress={() => void request.loadMore()}
                                                  accessibilityRole="button"
                                                  accessibilityState={{
                                                      disabled: request.moreLoading,
                                                  }}
                                              >
                                                  <Text
                                                      style={[
                                                          shell.paginationText,
                                                          request.moreLoading &&
                                                              shell.paginationTextDisabled,
                                                      ]}
                                                  >
                                                      {request.moreLoading
                                                          ? 'Loading…'
                                                          : 'Load more'}
                                                  </Text>
                                              </TouchableOpacity>
                                          )}
                                    {/* Paging reaches the recent past; the whole record lives on
                                        the web, exactly as it does under the trades list. */}
                                    {request.items.length > 0 && (
                                        <FooterWebLink
                                            label={
                                                activeTab === 'trades'
                                                    ? 'Showing recent trades.'
                                                    : 'Showing recent transfers.'
                                            }
                                            url={`https://tao.app/portfolio/${address}?active_tab=${activeTab}`}
                                        />
                                    )}
                                </View>
                            ) : undefined
                        }
                    />
                </StickyGround>
                {positionSheetModal && (
                    <PositionSheet
                        {...positionSheetModal}
                        canTrade={offersWalletTrade(
                            tradeCapability,
                            capabilities,
                            positionSheetModal.netuid
                        )}
                    />
                )}
                {Platform.OS !== 'ios' && (
                    <BottomModal
                        visible={sortSheetVisible}
                        onClose={() => setSortSheetVisible(false)}
                        title="Sort positions"
                    >
                        {WALLET_POSITION_SORT_OPTIONS.map((option, index) => (
                            <React.Fragment key={option.value}>
                                {index > 0 && <Divider />}
                                <TouchableOpacity
                                    style={s.sortOption}
                                    accessibilityRole="radio"
                                    accessibilityState={{
                                        selected: option.value === positionSort,
                                    }}
                                    onPress={() => {
                                        setSortSheetVisible(false);
                                        void changePositionSort(option.value);
                                    }}
                                >
                                    <Text style={s.sortOptionText}>{option.label}</Text>
                                    <Icon
                                        name="done"
                                        role="control"
                                        color={
                                            option.value === positionSort
                                                ? colors.accent.primary
                                                : 'transparent'
                                        }
                                    />
                                </TouchableOpacity>
                            </React.Fragment>
                        ))}
                    </BottomModal>
                )}
            </View>
            {walletLoadingOverlay}
        </View>
    );

    // One tree on any window: the assets page is the pane kept on a phone, so a fold never
    // remounts its list; the balance stands beside it where two columns fit.
    return (
        <TwoPane
            twoPane={twoColumnsShown}
            kept="detail"
            list={
                <ScreenWrapper backgroundColor={colors.background.primary} ground="account">
                    {accountHeader}
                    <ScrollView
                        style={s.list}
                        contentContainerStyle={[s.container, { paddingBottom: footPadding }]}
                        showsVerticalScrollIndicator={false}
                        refreshControl={refreshControl}
                    >
                        {balanceBlock}
                    </ScrollView>
                </ScreenWrapper>
            }
            detail={
                <ScreenWrapper backgroundColor={colors.background.primary} ground="account">
                    {!twoColumnsShown && accountHeader}
                    {listArea}
                </ScreenWrapper>
            }
        />
    );
}

function Action({
    colors,
    icon,
    label,
    onPress,
}: {
    colors: ColorPalette;
    icon: 'send' | 'receive' | 'swap';
    label: string;
    onPress: () => void;
}) {
    const s = styles(colors, useModeLayout());
    return (
        <TouchableOpacity
            testID={`wallet-${label.toLowerCase()}-button`}
            style={s.action}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={label}
        >
            <Icon name={icon} role="control" color={colors.accent.primary} />
            <Text style={s.actionText}>{label}</Text>
        </TouchableOpacity>
    );
}
function walletRowKey(row: WalletRow, index: number): string {
    return row.kind === 'asset'
        ? row.assetKind === 'stake'
            ? 'asset-stake-' + row.netuid
            : 'asset-' + row.assetKind
        : row.kind === 'positions-header'
          ? row.kind
          : row.kind + '-' + index;
}
/** Between two rows of a tab; the pinned tabs row draws no line under itself. */
function RowDivider({ leadingItem }: { leadingItem: WalletRow }) {
    return leadingItem.kind === 'asset' ||
        leadingItem.kind === 'trade' ||
        leadingItem.kind === 'transfer' ? (
        <Divider />
    ) : null;
}
type AssetRowProps = Asset &
    Partial<SwipeRowAccessibility> & {
        colors: ColorPalette;
        index: number;
        rankDigits: number | null;
        disabled: boolean;
        onPressAsset: (assetKind: Asset['assetKind'], netuid: number) => void;
        onLayout?: (event: LayoutChangeEvent) => void;
    };

/** A position counts as in view only when the whole row is on screen. */
const WHOLE_ROW_VIEWABILITY = { itemVisiblePercentThreshold: 100 };

/**
 * A position with its swipe actions: Buy from the leading edge, Sell from the trailing one,
 * each opening the swap with the pair set, a sell on the whole position — never a trade by
 * itself.
 */
const StakeSwipeRow = React.memo(function StakeSwipeRow({
    tradeLive,
    onTrade,
    onRowOpen,
    peek,
    onPeekDone,
    bleed,
    ...row
}: AssetRowProps & {
    tradeLive: boolean;
    onTrade: (netuid: number, direction: TradeDirection) => void;
    onRowOpen: (close: () => void) => void;
    peek: boolean;
    onPeekDone: (completed: boolean) => void;
    bleed: boolean;
}) {
    const { netuid } = row;
    const leading = useMemo<SwipeAction>(
        () => ({
            label: TRADE_ACTION_LABELS.buy,
            variant: 'buy',
            onPress: () => onTrade(netuid, 'buy'),
            testID: `wallet-asset-${netuid}-buy`,
        }),
        [netuid, onTrade]
    );
    const trailing = useMemo<SwipeAction>(
        () => ({
            label: TRADE_ACTION_LABELS.sell,
            variant: 'sell',
            onPress: () => onTrade(netuid, 'sell'),
            testID: `wallet-asset-${netuid}-sell`,
        }),
        [netuid, onTrade]
    );
    return (
        <SwipeRow
            leading={leading}
            trailing={trailing}
            enabled={tradeLive}
            peek={peek}
            onPeekDone={onPeekDone}
            onOpen={onRowOpen}
            bleed={bleed}
        >
            {accessibility => <AssetRow {...row} {...accessibility} />}
        </SwipeRow>
    );
});

// Every prop is a primitive from the row or a stable reference, so a row sits out any
// render that did not change what it shows.
const AssetRow = React.memo(function AssetRow({
    colors,
    netuid,
    name,
    value,
    secondary,
    share,
    assetKind,
    validators,
    index,
    rankDigits,
    disabled,
    onPressAsset,
    accessibilityActions,
    onAccessibilityAction,
    onLayout,
}: AssetRowProps) {
    const s = styles(colors, useModeLayout());
    const { themeMode } = useTheme();
    const tokenMarkBackground =
        themeMode === 'light' ? colors.text.tertiary : colors.brand.lettermark;
    // The caption line carries what identifies the holding and how much of the wallet
    // it is. The share is left out rather than guessed when the wallet has no total to
    // measure against, and the right column stays two readings tall either way.
    const caption = [
        assetKind === 'stake'
            ? `SN ${netuid}`
            : assetKind === 'basket'
              ? `${validators ?? 0} ${validators === 1 ? 'validator' : 'validators'}`
              : null,
        share === null ? null : `${share}%`,
    ]
        .filter(part => part !== null)
        .join(' · ');
    return (
        <TouchableOpacity
            style={[s.assetRow, assetKind === 'stake' && index === 0 && s.firstPositionRow]}
            disabled={disabled}
            onPress={() => onPressAsset(assetKind, netuid)}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            accessibilityLabel={`${name}, ${value}`}
            accessibilityActions={accessibilityActions}
            onAccessibilityAction={onAccessibilityAction}
            onLayout={onLayout}
            testID={'wallet-asset-' + (assetKind === 'stake' ? netuid : assetKind)}
        >
            <ListRank index={index} digits={rankDigits}>
                <View style={s.assetMark}>
                    {assetKind === 'basket' ? (
                        <View style={[s.basketMark, { backgroundColor: tokenMarkBackground }]}>
                            <Icon name="baskets" role="control" color={colors.accent.on} />
                        </View>
                    ) : assetKind === 'liquid' ? (
                        <Svg {...SUBNET_LOGO_DIMENSIONS.lg} viewBox="0 0 200 200">
                            <Circle cx={100} cy={100} r={100} fill={tokenMarkBackground} />
                            {/* Official TAO contour: latent-to/developer-docs, static/img/logo.svg.
                            Preserve the original 200px asset's glyph bounds and padding. */}
                            <Path
                                d="M12.53 17.783v-9.08a4.144 4.144 0 0 0-4.14-4.117v14.511a3.8 3.8 0 0 0 3.96 3.841 4.275 4.275 0 0 0 2.816-.816c-2.39-.253-2.635-1.693-2.635-4.339Z M3.775.787A3.8 3.8 0 0 0 0 4.587h16.893a3.8 3.8 0 0 0 3.775-3.8H3.775Z"
                                transform="translate(65 63.38) scale(3.3333)"
                                fill={colors.accent.on}
                            />
                        </Svg>
                    ) : (
                        <SubnetLogo netuid={netuid} size="lg" />
                    )}
                </View>
            </ListRank>
            <View style={s.assetText}>
                {/* The house disabled look: the ink goes quiet (AppButton's rule), so a
                    row that eats the tap on a watch-only account never looks tappable. */}
                <Text style={[s.assetName, disabled && s.assetInkQuiet]} numberOfLines={1}>
                    {name}
                </Text>
                {caption.length > 0 && <Text style={s.secondary}>{caption}</Text>}
            </View>
            <View style={s.assetValueColumn}>
                <AmountText style={[s.assetValue, disabled && s.assetInkQuiet]} {...figureFitProps}>
                    {value}
                </AmountText>
                <AmountText style={s.assetAmount} {...figureFitProps}>
                    {secondary}
                </AmountText>
            </View>
        </TouchableOpacity>
    );
});
const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        pageGate: {
            flex: 1,
            position: 'relative',
        },
        pageContent: {
            flex: 1,
        },
        list: { marginHorizontal: -layout.screenPadding },
        // Solid ground: the pinned tabs cover the rows scrolling beneath them. paddingTop
        // is the standard breath the pinned row keeps from the header above; the negative
        // margin gives it back to the flow, so the resting rhythm holds.
        tabsSticky: {
            backgroundColor: colors.background.primary,
            paddingTop: spacing.sm,
            marginTop: -spacing.sm,
            paddingBottom: spacing.sm,
        },
        container: { paddingHorizontal: layout.screenPadding, paddingBottom: LIST_END_SPACE },
        sortOption: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
            minHeight: componentSizes.touchTarget,
            paddingVertical: spacing.md,
        },
        sortOptionText: { ...textStyles(colors).body, flex: 1 },
        // Padding, not a margin: the space before the pinned tabs is part of the header's
        // measured height, which is where the tabs rest (ScreenGround).
        headerContent: { gap: spacing.md, paddingBottom: spacing.md },
        secondary: { ...textStyles(colors).caption },
        balanceHeadline: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
        },
        heroFigure: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
        chartToggle: {
            width: heroToggleSize,
            height: heroToggleSize,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.accent.primary + alpha.tint,
            alignItems: 'center',
            justifyContent: 'center',
        },
        balanceCard: {
            marginHorizontal: -layout.screenPadding,
            paddingVertical: heroCardInset,
            paddingHorizontal: layout.screenPadding,
            gap: spacing.xs,
        },
        balanceTao: {
            // Rewritten on every scrub frame: tabular figures keep it still, and AmountText
            // hands τ to the face that has it.
            ...amountFigures,
            fontSize: typography.fontSize.base,
            color: colors.text.secondary,
        },
        balanceTaoRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            alignSelf: 'flex-start',
        },
        warning: { ...textStyles(colors).caption, color: colors.status.warning },
        change: { fontFamily: typography.fontFamily.medium, fontSize: typography.fontSize.sm },
        scrubMoment: {
            fontFamily: typography.fontFamily.medium,
            fontSize: typography.fontSize.sm,
            color: colors.text.secondary,
        },
        actions: { flexDirection: 'row', gap: spacing.sm },
        // The page's three commands wear the command species' own tint — the
        // accent wash the swap's MAX and share chips wear — so the actions
        // outrank the segmented tabs below them in both themes. On a tile this
        // tall the capsule's 50% corner reads as a stadium, so the corner is the
        // control radius the theme gives every button (2026-09-24).
        action: {
            flex: 1,
            minHeight: componentSizes.touchTarget * 1.5,
            borderRadius: layout.radius.control,
            // The strongest wash on the page: the commands outrank the tabs below them.
            ...commandDress(colors).fill,
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
        },
        actionText: {
            fontFamily: typography.fontFamily.medium,
            fontSize: typography.fontSize.xs,
            // Full ink: accent text holds 4.5:1 only on the lightest wash, and the
            // wash and the icon already carry the hue.
            color: colors.text.primary,
        },
        // One data list row, from the theme: assets, trades and transfers line up.
        assetRow: dataListRow,
        // The section header already separates this row; keep its bottom rhythm unchanged.
        firstPositionRow: {
            paddingTop: 0,
            minHeight: dataListRow.minHeight - spacing.sm,
        },
        assetMark: dataListLeadingMarkSlot,
        basketMark: {
            ...SUBNET_LOGO_DIMENSIONS.lg,
            borderRadius: borderRadius.full,
            alignItems: 'center',
            justifyContent: 'center',
        },
        assetText: { flex: 1, minWidth: 0, gap: spacing.xs },
        assetName: textStyles(colors).rowTitle,
        assetInkQuiet: { color: colors.text.tertiary },
        assetValueColumn: { maxWidth: '50%', alignItems: 'flex-end', gap: spacing.xs },
        assetValue: {
            ...amountFigures,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
        },
        assetAmount: {
            ...textStyles(colors).caption,
            ...amountFigures,
            writingDirection: 'ltr',
        },
        message: {
            ...textStyles(colors).caption,
            paddingVertical: spacing.xl,
            textAlign: 'center',
        },
        // Layout only: the plate itself is the shell's pagination style, shared with
        // the trades tab so both histories end in one idiom.
        footerAction: {
            alignSelf: 'center',
            marginVertical: spacing.sm,
        },
    })
);
