import { useCallback, useEffect, useState, useRef, useMemo } from 'react';
import {
    Animated,
    View,
    Text,
    StyleSheet,
    RefreshControl,
    type LayoutChangeEvent,
    type ScrollViewInstance,
} from 'react-native';
import { useRoute, useNavigation, useIsFocused } from '@react-navigation/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import {
    GroundFill,
    StickyGround,
    useStickyGroundY,
    StickyGroundHeader,
} from '@/src/components/ui/ScreenGround';
import { SEPARATOR_WIDTH, SeparatorLine } from '@/src/components/ui/SeparatorLine';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { CurrencyToggleButton } from '@/src/components/ui/CurrencyToggleButton';
import { IdentityHeader } from '@/src/components/ui/IdentityHeader';
import { SubnetLogo } from '@/src/components/SubnetLogo';
import { AppButton } from '@/src/components/ui/AppButton';
import { SubnetAboutModal } from '@/src/components/SubnetAboutModal';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { readOwnerAbout } from '@/src/lib/subnet-owner-profile';
import { SubnetAboutSummary } from '@/src/components/SubnetAboutSummary';
import { SubnetPriceChart, type SubnetChartRange } from '@/src/components/SubnetPriceChart';
import {
    DEFAULT_SUBNET_CHART_RANGE,
    SUBNET_CHART_RANGES,
    subnetChartRangeFallback,
} from '@/src/lib/subnet-chart-range';
import { AlertsModal } from '@/src/components/AlertsModal';
import { useActionModals } from '@/src/contexts/action-modals';
import { TRADE_ACTION_LABELS, tradeSides } from '@/src/lib/swap/sides';
import { ConnectWalletPrompt } from '@/src/components/ConnectWalletPrompt';
import {
    SocialTabContent,
    HoldersTabContent,
    ValidatorsTabContent,
    type SubnetDetailTab,
} from '@/src/components/subnet-detail';
import { DEFAULT_VALIDATOR_SORT, type ValidatorSort } from '@/src/lib/validator-lists';
import { createTabsFollow } from '@/src/lib/screen-ground';
import { TransactionList } from './ui/TransactionList';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import {
    amountFigures,
    ColorPalette,
    footerSafeBottom,
    type ModeLayout,
    scrollEventThrottleMs,
    spacing,
    stackFontScale,
    textStyles,
    typography,
    useTheme,
    figureFitProps,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { SubnetScreenerItem, HistoricalTaoUsdPrice, SubnetAboutData } from '@/src/types/api';
import {
    fetchSubnetOhlc,
    fetchSubnetAbout,
    fetchPriceSustainability,
} from '@/src/lib/tao-api-service';
import { loadSubnetWatchlist, toggleSubnetWatchlist } from '@/src/lib/watchlist';
import { useFastAlphaPrices } from '@/src/contexts/AlphaPricesContext';
import { useTaoUsdPrice } from '@/src/contexts/TaoUsdPriceContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useUsdToggle } from '@/src/hooks/useUsdToggle';
import { formatCompactTaoUsdPresentation } from '@/src/lib/currency-preference';
import { formatCompactNumber } from '@/src/lib/format-utils';
import { SegmentedControl } from './ui/SegmentedControl';
import { resolveWalletTradeCapability } from '@/src/lib/wallet-trade-capability';
import { useSigningRouteReach } from '@/src/hooks/useSigningRouteReach';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    captureNetworkCacheScope,
    deleteCustomSessionEntries,
    isNetworkCacheScopeActive,
    networkCacheKey,
    registerCustomSessionCache,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import { refreshSubnetLists } from '@/src/lib/history-feeds';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';
import { useSavantFootClearance } from '@/src/components/savant/savant-dock-state';
import { PinnedHeaderBand } from '@/src/components/ui/PinnedHeaderBand';

type TimeRange = SubnetChartRange;

// Polling intervals based on time range (in milliseconds)
const POLLING_INTERVALS: Record<TimeRange, number> = {
    '1D': 30_000, // 30 seconds
    '1W': 120_000, // 2 minutes
    '1M': 300_000, // 5 minutes
    '6M': 600_000, // 10 minutes
    ALL: 600_000, // 10 minutes
};

// The chart's own cache: a period seen before opens at once, from a copy refreshed when older
// than the TTL and never shown once older than MAX_AGE; one request per period is ever on its
// way, and a copy is only ever replaced by a newer read.
class OhlcCache {
    private static cache = new Map<string, { data: HistoricalTaoUsdPrice[]; timestamp: number }>();
    private static pendingRequests = new Map<string, Promise<HistoricalTaoUsdPrice[]>>();
    private static readonly TTL = 200_000;
    private static readonly MAX_AGE = 3_600_000;
    /** Every period of the last ten subnets opened, and no more. */
    private static readonly MAX_ENTRIES = 50;

    private static key(netuid: number, timeRange: TimeRange, scope: NetworkCacheScope): string {
        return networkCacheKey(scope, 'ohlc', netuid, timeRange);
    }

    static get(
        netuid: number,
        timeRange: TimeRange,
        scope: NetworkCacheScope
    ): HistoricalTaoUsdPrice[] | null {
        const kept = this.peek(netuid, timeRange, scope);
        return kept?.fresh ? kept.data : null;
    }

    /** What is kept for a period, up to an hour old: shown at once while a fresh copy loads. */
    static peek(
        netuid: number,
        timeRange: TimeRange,
        scope: NetworkCacheScope
    ): { data: HistoricalTaoUsdPrice[]; fresh: boolean; readAt: number } | null {
        const key = this.key(netuid, timeRange, scope);
        const cached = this.cache.get(key);
        if (!cached) return null;
        const age = Date.now() - cached.timestamp;
        if (age > this.MAX_AGE) {
            this.cache.delete(key);
            return null;
        }
        return { data: cached.data, fresh: age <= this.TTL, readAt: cached.timestamp };
    }

    /** Keeps a period's points read at `readAt` (now by default) — unless a newer read is kept. */
    static set(
        netuid: number,
        timeRange: TimeRange,
        data: HistoricalTaoUsdPrice[],
        scope: NetworkCacheScope,
        readAt = Date.now()
    ): void {
        const key = this.key(netuid, timeRange, scope);
        const kept = this.cache.get(key);
        if (kept && kept.timestamp > readAt) return;
        // Re-inserted, so the map's order is the order of last writes: the oldest goes first.
        this.cache.delete(key);
        this.cache.set(key, { data, timestamp: readAt });
        while (this.cache.size > this.MAX_ENTRIES) {
            const oldest = this.cache.keys().next().value;
            if (oldest === undefined) break;
            this.cache.delete(oldest);
        }
    }

    static getPending(
        netuid: number,
        timeRange: TimeRange,
        scope: NetworkCacheScope
    ): Promise<HistoricalTaoUsdPrice[]> | undefined {
        return this.pendingRequests.get(this.key(netuid, timeRange, scope));
    }

    static setPending(
        netuid: number,
        timeRange: TimeRange,
        promise: Promise<HistoricalTaoUsdPrice[]>,
        scope: NetworkCacheScope
    ): void {
        const key = this.key(netuid, timeRange, scope);
        this.pendingRequests.set(key, promise);
        const settle = () => {
            this.pendingRequests.delete(key);
        };
        // Handled both ways: a failed read leaves no unhandled rejection behind.
        promise.then(settle, settle);
    }

    static disposeCustomSession(sessionId: string): void {
        deleteCustomSessionEntries(sessionId, this.cache, this.pendingRequests);
    }
}

registerCustomSessionCache(sessionId => OhlcCache.disposeCustomSession(sessionId));

/**
 * Periods whose background read answered empty or failed, per network, subnet and period: they
 * are not asked for again behind the user's back — they load when picked. A read that brought
 * points leaves no mark, so the period is fetched again in the background once its copy ages.
 */
const prefetchedOhlc = new Set<string>();
registerCustomSessionCache(sessionId => deleteCustomSessionEntries(sessionId, prefetchedOhlc));

/**
 * A period's points: the request already on its way for it, or a new one. Points are kept
 * for the period; an empty answer is not — the cache would hold the week->day fallback's
 * re-ask, and every revisit, empty for its whole TTL. An answer older than what was kept
 * meanwhile (a pull, a poll) gives way to it.
 */
function requestOhlc(
    netuid: number,
    timeRange: TimeRange,
    scope: NetworkCacheScope
): Promise<HistoricalTaoUsdPrice[]> {
    const pending = OhlcCache.getPending(netuid, timeRange, scope);
    if (pending) return pending;
    const { start, end, intervalMinutes } = getTimeRangeParams(timeRange);
    const askedAt = Date.now();
    const promise = fetchSubnetOhlc({ netuid, start, end, interval_minutes: intervalMinutes }).then(
        response => {
            if (response.data.length === 0) return response.data;
            if (isNetworkCacheScopeActive(scope)) {
                OhlcCache.set(netuid, timeRange, response.data, scope, askedAt);
            }
            const kept = OhlcCache.peek(netuid, timeRange, scope);
            return kept && kept.readAt > askedAt ? kept.data : response.data;
        }
    );
    OhlcCache.setPending(netuid, timeRange, promise, scope);
    return promise;
}

// Simple cache for About data
class AboutCache {
    private static cache = new Map<string, { data: SubnetAboutData; timestamp: number }>();
    private static pendingRequests = new Map<string, Promise<SubnetAboutData>>();
    private static readonly TTL = 300_000; // 5 minutes

    private static key(netuid: number, scope: NetworkCacheScope) {
        return networkCacheKey(scope, 'about', netuid);
    }

    static get(netuid: number, scope: NetworkCacheScope): SubnetAboutData | null {
        const key = this.key(netuid, scope);
        const cached = this.cache.get(key);
        if (!cached || Date.now() - cached.timestamp > this.TTL) {
            if (cached) this.cache.delete(key);
            return null;
        }
        return cached.data;
    }

    static set(netuid: number, data: SubnetAboutData, scope: NetworkCacheScope): void {
        this.cache.set(this.key(netuid, scope), { data, timestamp: Date.now() });
    }

    static getPending(
        netuid: number,
        scope: NetworkCacheScope
    ): Promise<SubnetAboutData> | undefined {
        return this.pendingRequests.get(this.key(netuid, scope));
    }

    static setPending(
        netuid: number,
        promise: Promise<SubnetAboutData>,
        scope: NetworkCacheScope
    ): void {
        const key = this.key(netuid, scope);
        this.pendingRequests.set(key, promise);
        const settle = () => {
            this.pendingRequests.delete(key);
        };
        // Handled both ways: a failed read leaves no unhandled rejection behind.
        promise.then(settle, settle);
    }

    static disposeCustomSession(sessionId: string): void {
        deleteCustomSessionEntries(sessionId, this.cache, this.pendingRequests);
    }
}

registerCustomSessionCache(sessionId => AboutCache.disposeCustomSession(sessionId));

function getTimeRangeParams(range: TimeRange): {
    start: string;
    end: string;
    intervalMinutes: number;
} {
    const now = new Date();
    const end = now.toISOString();
    let start: Date;
    let intervalMinutes: number;

    switch (range) {
        case '1D':
            start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            intervalMinutes = 15;
            break;
        case '1W':
            start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
            intervalMinutes = 60;
            break;
        case '1M':
            start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
            intervalMinutes = 240;
            break;
        case '6M':
            start = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
            intervalMinutes = 720;
            break;
        case 'ALL':
            start = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
            intervalMinutes = 1440;
            break;
    }

    return {
        start: start.toISOString(),
        end,
        intervalMinutes,
    };
}

/**
 * The subnet page as a route: its params, the stack's title and back. The page itself is
 * `SubnetDetailBody`, which a two-pane Subnets tab also draws beside its list.
 */
export default function SubnetDetailPage() {
    const route = useRoute();
    const navigation = useNavigation();
    const isFocused = useIsFocused();
    const { subnetData, initialTab } = route.params as {
        subnetData: SubnetScreenerItem;
        initialTab?: SubnetDetailTab;
    };
    useEffect(() => {
        navigation.setOptions({
            title: subnetData.subnet_name || `Subnet ${subnetData.netuid}`,
        });
    }, [subnetData, navigation]);
    return (
        <SubnetDetailBody
            subnetData={subnetData}
            initialTab={initialTab}
            focused={isFocused}
            onBack={() => navigation.goBack()}
        />
    );
}

export function SubnetDetailBody({
    subnetData,
    initialTab,
    focused: isFocused,
    onBack,
    inPane = false,
}: {
    subnetData: SubnetScreenerItem;
    initialTab?: SubnetDetailTab;
    /** In front: what the page fetches and how fast it follows prices depend on it. */
    focused: boolean;
    /** Back, as a route; none in a pane beside the list. */
    onBack?: () => void;
    /** Beside the Subnets list, over the tab bar: its foot keeps clear of the Savant dock. */
    inPane?: boolean;
}) {
    const { colors } = useTheme();
    // The ground under the pinned tab bar.
    const subnetGround = useStickyGroundY();
    const layout = useModeLayout();
    // At large text the stat cells stack into one column.
    const statsStacked = useFontScale() >= stackFontScale;
    const insets = useSafeAreaInsets();
    const savantFootClearance = useSavantFootClearance();
    const { openSwap } = useActionModals();
    /**
     * Opened on a tab ("show validators of SN 64"), the page shows that tab, not the
     * chart: it scrolls to the tabs band as soon as the band's place is known, and keeps
     * following it while the blocks above (about, valuation) land and shift the layout —
     * until the person scrolls, whose hand then owns the position.
     */
    const [followTabs] = useState(() => createTabsFollow(initialTab != null));
    const scrollHostRef = useRef<ScrollViewInstance | null>(null);
    const tabsListRef = useCallback(
        (instance: ScrollViewInstance | null) => {
            scrollHostRef.current = instance;
            subnetGround.listRef(instance);
        },
        [subnetGround.listRef]
    );
    const onTabsBandLayout = useCallback(
        (event: LayoutChangeEvent) => {
            // The ground reads the band's place first; the follow is a reader, not the owner.
            subnetGround.onStickyLayout(event);
            const y = followTabs.onBandLayout(event.nativeEvent.layout.y);
            if (y !== null) scrollHostRef.current?.scrollTo({ y, animated: false });
        },
        [subnetGround.onStickyLayout, followTabs]
    );

    const { taoUsdPrice } = useTaoUsdPrice();
    const { fxNumber, meta: fiat } = useFiatCurrency();
    const { showToast } = useToast();
    const { activeWallet, address, isConnected } = useWallet();
    const { isUsdMode, toggleUsdMode } = useUsdToggle();
    // A fresh chain price for the chart's header the moment the page is in front.
    useFastAlphaPrices(isFocused);
    const { generation: networkGeneration, capabilities } = useNetwork();
    const cacheScope = useMemo(() => captureNetworkCacheScope(), [networkGeneration]);
    // One function per subnet: the swaps' rows are memoized on it, and sit out renders.
    const subnetSymbol = subnetData.symbol;
    const swapTokenSymbolFor = useCallback(() => subnetSymbol, [subnetSymbol]);

    const [timeRange, setTimeRange] = useState<TimeRange>(DEFAULT_SUBNET_CHART_RANGE);
    const userPickedRange = useRef(false);
    const rangeFallbackDone = useRef(false);
    // The chart that was last PUBLISHED; null until anything was, so the chart loads
    // rather than flash emptiness — or another subnet's points — in between.
    const loadedChartKey = useRef<string | null>(null);
    // A new subnet on this same instance (navigate() reaches an open page) or a new
    // network is a fresh page: the chart returns to its default period, the one-shot
    // fallback is armed again and nothing counts as published. Render-time, so the
    // load effect never sees a stale range — and the identity seen is STATE, not a
    // ref, so a render React throws away takes the period reset with it and the next
    // render does it again (React's "adjusting state while rendering").
    const chartIdentity = `${subnetData.netuid}:${networkGeneration}`;
    const [seenChartIdentity, setSeenChartIdentity] = useState(chartIdentity);
    if (seenChartIdentity !== chartIdentity) {
        setSeenChartIdentity(chartIdentity);
        userPickedRange.current = false;
        rangeFallbackDone.current = false;
        loadedChartKey.current = null;
        if (timeRange !== DEFAULT_SUBNET_CHART_RANGE) setTimeRange(DEFAULT_SUBNET_CHART_RANGE);
    }
    // The user's own touch on the selector; the fallback's setTimeRange goes around it.
    const handleRangeChange = useCallback(
        (range: TimeRange) => {
            // A tap on the already-active chip is not a choice: it must not disarm the
            // fallback while the default period is still answering.
            if (range === timeRange) return;
            userPickedRange.current = true;
            setTimeRange(range);
        },
        [timeRange]
    );
    const [ohlcData, setOhlcData] = useState<HistoricalTaoUsdPrice[]>([]);
    const consecutiveFailures = useRef(0);
    // The star, tagged with the page it was read for: a reused page never shows the
    // previous subnet's star, and a failed read leaves the new one empty.
    const [watchState, setWatchState] = useState<{ owner: string; watched: boolean } | null>(null);
    const isInWatchlist = watchState?.owner === chartIdentity && watchState.watched;
    const chartIdentityRef = useRef(chartIdentity);
    chartIdentityRef.current = chartIdentity;
    // The curated profile, tagged with the subnet it was read for: the page is reused
    // across subnets, and one subnet's copy must never stand in for another's.
    const [aboutData, setAboutData] = useState<{
        netuid: number;
        data: SubnetAboutData;
    } | null>(null);
    const [isAboutLoading, setIsAboutLoading] = useState(false);
    const [aboutError, setAboutError] = useState<string | null>(null);
    const [isSubnetAboutModalVisible, setIsSubnetAboutModalVisible] = useState(false);
    // The owner's own profile, read from the subnet's on-chain identity. It wins over the
    // curated one, as on the web; until its read settles neither is shown, so the sheet
    // never swaps one profile for the other under the reader.
    const { getSubnetIdentity } = useSubtensor();
    const [ownerAbout, setOwnerAbout] = useState<{
        netuid: number;
        scope: NetworkCacheScope;
        about: SubnetAboutData | null;
    } | null>(null);
    // Each read supersedes the ones before it: a slow answer for a subnet left behind, or
    // from before a refresh, never lands on the one on screen.
    const ownerReadGeneration = useRef(0);
    const [isAlertsModalVisible, setIsAlertsModalVisible] = useState(false);
    const [activeTab, setActiveTab] = useState<SubnetDetailTab>(initialTab ?? 'social');
    // Beside the tab for the same reason: switching tabs must not forget it.
    const [valsSort, setValsSort] = useState<ValidatorSort>(DEFAULT_VALIDATOR_SORT);
    const [taoToSustain, setTaoToSustain] = useState<number | null>(null);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [stickyBarHeight, setStickyBarHeight] = useState(0);
    // A watched account a key here reaches through a route trades by it.
    const reach = useSigningRouteReach(activeWallet?.source === 'viewonly' ? activeWallet : null);
    const tradeCapability = resolveWalletTradeCapability({
        activeWallet,
        address,
        isConnected,
        routed: reach === 'routes',
    });
    const isViewOnly = tradeCapability === 'view-only';
    const canTrade = tradeCapability === 'ready' || tradeCapability === 'routed';

    useEffect(() => {
        setOhlcData([]);
        setAboutData(null);
        setAboutError(null);
    }, [cacheScope]);

    // Which chart is on screen, and which one a request was made for: a late answer for
    // another range or subnet must never land on the chart in front.
    const chartKey = `${subnetData.netuid}:${timeRange}`;
    const chartKeyRef = useRef(chartKey);
    chartKeyRef.current = chartKey;

    // The chart for the picked period: a copy kept from before shows at once, and a stale one
    // is replaced when the fresh answer lands.
    useEffect(() => {
        let cancelled = false;
        const netuid = subnetData.netuid;
        const key = `${netuid}:${timeRange}`;
        const current = () => !cancelled && isNetworkCacheScopeActive(cacheScope);
        const show = (data: HistoricalTaoUsdPrice[]) => {
            loadedChartKey.current = key;
            setOhlcData(data);
        };
        async function loadOhlcData() {
            const kept = OhlcCache.peek(netuid, timeRange, cacheScope);
            if (kept) {
                show(kept.data);
                if (kept.fresh) {
                    setPrefetchAfter(networkCacheKey(cacheScope, 'ohlc-ready', netuid, timeRange));
                    return;
                }
            }
            try {
                const data = await requestOhlc(netuid, timeRange, cacheScope);
                if (!current()) return;
                const fallbackRange = subnetChartRangeFallback({
                    range: timeRange,
                    // A kept week on screen is not emptiness: an empty refresh keeps it.
                    empty: data.length === 0 && !kept,
                    userPicked: userPickedRange.current,
                    attempted: rangeFallbackDone.current,
                });
                if (fallbackRange) {
                    rangeFallbackDone.current = true;
                    setTimeRange(fallbackRange);
                    return;
                }
                // An empty refresh does not wipe the kept copy on screen.
                if (data.length > 0 || !kept) show(data);
                setPrefetchAfter(networkCacheKey(cacheScope, 'ohlc-ready', netuid, timeRange));
            } catch (error) {
                if (!current()) return;
                console.error('[SubnetDetail] Error fetching OHLC:', error);
                // A failed refresh leaves the kept copy shown.
                if (!kept) show([]);
            }
        }

        loadOhlcData();
        return () => {
            cancelled = true;
        };
    }, [cacheScope, timeRange, subnetData.netuid]);

    // Once the picked period is on screen, the other periods are read in the background so
    // a later pick opens at once: one per idle moment of the JS thread, each after the last
    // has answered, and only while this page is in front — leaving it stops the reads, and
    // coming back resumes them.
    const [prefetchAfter, setPrefetchAfter] = useState<string | null>(null);
    useEffect(() => {
        const netuid = subnetData.netuid;
        if (
            !isFocused ||
            prefetchAfter !== networkCacheKey(cacheScope, 'ohlc-ready', netuid, timeRange)
        )
            return;
        let cancelled = false;
        let idle: number | null = null;
        const current = () => !cancelled && isNetworkCacheScopeActive(cacheScope);
        const others = SUBNET_CHART_RANGES.filter(range => range !== timeRange);
        const next = (index: number) => {
            if (index >= others.length) return;
            idle = requestIdleCallback(() => {
                idle = null;
                if (!current()) return;
                const range = others[index];
                const tried = networkCacheKey(cacheScope, 'ohlc-prefetch', netuid, range);
                if (OhlcCache.get(netuid, range, cacheScope) || prefetchedOhlc.has(tried)) {
                    next(index + 1);
                    return;
                }
                // A read already on its way (a chain left by an earlier visit) is joined, not
                // doubled — requestOhlc hands back the one in flight. A failed or empty read is
                // not shown: the period loads as before when picked.
                void requestOhlc(netuid, range, cacheScope)
                    .then(
                        data => {
                            if (data.length === 0) prefetchedOhlc.add(tried);
                        },
                        () => {
                            prefetchedOhlc.add(tried);
                        }
                    )
                    .then(() => {
                        if (current()) next(index + 1);
                    });
            });
        };
        next(0);
        return () => {
            cancelled = true;
            if (idle !== null) cancelIdleCallback(idle);
        };
    }, [cacheScope, isFocused, prefetchAfter, subnetData.netuid, timeRange]);

    // Periodic polling with focus awareness and dynamic backoff
    useEffect(() => {
        if (!isFocused) return;

        let timeoutId: ReturnType<typeof setTimeout>;
        let cancelled = false;
        const netuid = subnetData.netuid;

        const poll = async () => {
            try {
                const { start, end, intervalMinutes } = getTimeRangeParams(timeRange);
                const response = await fetchSubnetOhlc({
                    netuid,
                    start,
                    end,
                    interval_minutes: intervalMinutes,
                });

                // Check cancellation before updating state/cache
                if (cancelled || !isNetworkCacheScopeActive(cacheScope)) return;

                const newData = response.data;
                // Merge only into the chart this poll belongs to: the load for a newly
                // picked range may not have landed yet.
                if (newData.length > 0 && loadedChartKey.current === `${netuid}:${timeRange}`) {
                    setOhlcData(prevData => {
                        let mergedData: HistoricalTaoUsdPrice[];

                        if (prevData.length === 0) {
                            mergedData = newData;
                        } else {
                            const lastPoint = prevData[prevData.length - 1];
                            const newLastPoint = newData[newData.length - 1];

                            if (
                                lastPoint.time_window_unix_ms === newLastPoint.time_window_unix_ms
                            ) {
                                mergedData = [...prevData.slice(0, -1), newLastPoint];
                            } else if (
                                newLastPoint.time_window_unix_ms > lastPoint.time_window_unix_ms
                            ) {
                                const newPoints = newData.filter(
                                    point =>
                                        point.time_window_unix_ms > lastPoint.time_window_unix_ms
                                );
                                mergedData = [...prevData, ...newPoints];
                            } else {
                                mergedData = prevData;
                            }
                        }

                        OhlcCache.set(netuid, timeRange, mergedData, cacheScope);
                        return mergedData;
                    });
                }

                consecutiveFailures.current = 0;
            } catch (error) {
                console.error('[SubnetDetail] Error refreshing OHLC:', error);
                consecutiveFailures.current += 1;
            }

            if (cancelled) return;

            // Schedule next poll with backoff
            const baseInterval = POLLING_INTERVALS[timeRange];
            const backoffMultiplier = Math.min(Math.pow(2, consecutiveFailures.current), 8);
            timeoutId = setTimeout(poll, baseInterval * backoffMultiplier);
        };

        timeoutId = setTimeout(poll, POLLING_INTERVALS[timeRange]);

        return () => {
            cancelled = true;
            clearTimeout(timeoutId);
        };
    }, [cacheScope, isFocused, timeRange, subnetData.netuid]);

    // The star of this subnet on this network.
    useEffect(() => {
        let cancelled = false;
        const owner = chartIdentity;
        const netuid = subnetData.netuid;
        loadSubnetWatchlist().then(
            watchlist => {
                if (!cancelled) setWatchState({ owner, watched: watchlist.includes(netuid) });
            },
            () => undefined
        );
        return () => {
            cancelled = true;
        };
    }, [chartIdentity, subnetData.netuid]);

    // Fetch price sustainability for the Valuation & liquidity block
    useEffect(() => {
        let active = true;
        setTaoToSustain(null);
        fetchPriceSustainability({ netuid: subnetData.netuid })
            .then(items => {
                if (!active) return;
                const item = items.find(entry => entry.netuid === subnetData.netuid);
                setTaoToSustain(item?.tao_needed ?? null);
            })
            .catch(error => {
                console.error('[SubnetDetail] Error fetching price sustainability:', error);
            });
        return () => {
            active = false;
        };
    }, [subnetData.netuid]);

    // Fetch about data on mount with caching
    useEffect(() => {
        let cancelled = false;
        const current = () => !cancelled && isNetworkCacheScopeActive(cacheScope);
        async function loadAboutData() {
            // A failure or a load left over from the subnet before says nothing about this one.
            setAboutError(null);
            setIsAboutLoading(false);
            // Check cache first
            const cached = AboutCache.get(subnetData.netuid, cacheScope);
            if (cached) {
                setAboutData({ netuid: subnetData.netuid, data: cached });
                return;
            }

            // Reuse pending request if available
            const pending = AboutCache.getPending(subnetData.netuid, cacheScope);
            if (pending) {
                setIsAboutLoading(true);
                try {
                    const data = await pending;
                    if (current()) {
                        setAboutData({ netuid: subnetData.netuid, data });
                        setAboutError(null);
                    }
                } catch {
                    // The request this load joined failed: say so here, or the sheet would
                    // read the missing profile as one never published.
                    if (current()) {
                        setAboutError('Failed to load subnet information. Please try again later.');
                    }
                } finally {
                    if (current()) setIsAboutLoading(false);
                }
                return;
            }

            setIsAboutLoading(true);
            const promise = fetchSubnetAbout(subnetData.netuid)
                .then(data => {
                    if (!isNetworkCacheScopeActive(cacheScope)) return data;
                    AboutCache.set(subnetData.netuid, data, cacheScope);
                    if (!cancelled) {
                        setAboutData({ netuid: subnetData.netuid, data });
                        setAboutError(null);
                    }
                    return data;
                })
                .catch(error => {
                    if (current()) {
                        console.error('[SubnetDetail] Error fetching about:', error);
                        setAboutError('Failed to load subnet information. Please try again later.');
                    }
                    throw error;
                })
                .finally(() => {
                    if (current()) setIsAboutLoading(false);
                });

            AboutCache.setPending(subnetData.netuid, promise, cacheScope);
        }

        loadAboutData();
        return () => {
            cancelled = true;
        };
    }, [cacheScope, subnetData.netuid]);

    const readOwnerProfile = useCallback(async () => {
        const netuid = subnetData.netuid;
        const scope = cacheScope;
        const generation = ++ownerReadGeneration.current;
        const result = await readOwnerAbout(
            () => getSubnetIdentity(netuid),
            netuid,
            subnetData.subnet_name
        );
        if (generation !== ownerReadGeneration.current || !isNetworkCacheScopeActive(scope)) {
            return;
        }
        if (result.read) {
            setOwnerAbout({ netuid, scope, about: result.about });
            return;
        }
        // A read that learned nothing keeps what this subnet already shows; with nothing
        // shown yet, it settles so the curated profile can stand in.
        setOwnerAbout(previous =>
            previous?.netuid === netuid && previous.scope === scope
                ? previous
                : { netuid, scope, about: null }
        );
    }, [cacheScope, getSubnetIdentity, subnetData.netuid, subnetData.subnet_name]);

    useEffect(() => {
        void readOwnerProfile();
    }, [readOwnerProfile]);

    const ownerSettled =
        ownerAbout?.netuid === subnetData.netuid && ownerAbout.scope === cacheScope;
    const ownerProfile = ownerSettled ? ownerAbout.about : null;
    const curatedAbout = aboutData?.netuid === subnetData.netuid ? aboutData.data : null;
    const shownAbout = ownerProfile ?? (ownerSettled ? curatedAbout : null);
    const isShownAboutLoading = !ownerSettled || (!ownerProfile && isAboutLoading);
    const shownAboutError = ownerProfile ? null : aboutError;

    const handleRefresh = async () => {
        setIsRefreshing(true);
        let hasError = false;
        // A refresh answers for the chart that was on screen when it started.
        const key = chartKeyRef.current;
        const requestNetuid = subnetData.netuid;
        const stillOnSubnet = () => chartKeyRef.current.startsWith(`${requestNetuid}:`);

        try {
            const { start, end, intervalMinutes } = getTimeRangeParams(timeRange);
            const ohlcPromise = fetchSubnetOhlc({
                netuid: subnetData.netuid,
                start,
                end,
                interval_minutes: intervalMinutes,
            })
                .then(response => {
                    if (!isNetworkCacheScopeActive(cacheScope)) return;
                    // An empty success is never cached — same rule as the load path,
                    // or a refresh would hold the fallback's re-ask empty for the TTL.
                    if (response.data.length > 0) {
                        OhlcCache.set(subnetData.netuid, timeRange, response.data, cacheScope);
                    }
                    if (chartKeyRef.current !== key) return;
                    loadedChartKey.current = key;
                    setOhlcData(response.data);
                })
                .catch(error => {
                    console.error('[SubnetDetail] ✗ Error refreshing OHLC:', error);
                    hasError = true;
                });

            const aboutPromise = fetchSubnetAbout(subnetData.netuid)
                .then(data => {
                    if (!isNetworkCacheScopeActive(cacheScope)) return;
                    AboutCache.set(subnetData.netuid, data, cacheScope);
                    if (!stillOnSubnet()) return;
                    setAboutData({ netuid: requestNetuid, data });
                    setAboutError(null);
                })
                .catch(error => {
                    console.error('[SubnetDetail] ✗ Error refreshing about:', error);
                    if (stillOnSubnet()) {
                        setAboutError('Failed to load subnet information. Please try again later.');
                    }
                    hasError = true;
                });

            const ownerPromise = readOwnerProfile();

            // The lists under the tabs are refreshed at their source, so a tab that is not
            // open shows the pulled data when it opens; a failure shows inside its tab.
            await Promise.all([
                ohlcPromise,
                aboutPromise,
                ownerPromise,
                refreshSubnetLists(subnetData.netuid),
            ]);

            if (hasError) {
                showToast('Some data failed to load. Please try again later.', {
                    type: 'info',
                    position: 'bottom',
                });
            }
        } finally {
            setIsRefreshing(false);
        }
    };

    // Toggle watchlist — the serialized writer, so rapid star taps cannot race.
    const toggleWatchlist = async () => {
        const owner = chartIdentity;
        const result = await toggleSubnetWatchlist(subnetData.netuid);
        // The page moved to another subnet or network meanwhile: this answer is not its.
        if (chartIdentityRef.current !== owner) return;
        if (!result.ok) {
            showToast('Watchlist not saved. Please try again.', {
                type: 'info',
                position: 'bottom',
            });
            return;
        }
        setWatchState({ owner, watched: result.isWatched });
        const subnetName = subnetData.subnet_name || `SN${subnetData.netuid}`;
        showToast(
            result.isWatched
                ? `${subnetName} added to favorites`
                : `${subnetName} removed from favorites`,
            { type: result.isWatched ? 'success' : 'info', position: 'bottom' }
        );
    };

    const handleOpenAbout = () => {
        setIsSubnetAboutModalVisible(true);
    };

    const identity = (
        <IdentityHeader
            onBack={onBack}
            backTestID="back-button"
            mark={<SubnetLogo netuid={subnetData.netuid} size="md" />}
            title={subnetData.subnet_name || `SN${subnetData.netuid}`}
            titleTestID="SubnetDetailTitle"
            inBand={inPane}
            subtitle={`SN${subnetData.netuid}${subnetData.symbol ? ` · ${subnetData.symbol}` : ''}`}
            actions={
                <>
                    {offers(capabilities, 'usd') && (
                        <CurrencyToggleButton
                            isUsd={isUsdMode}
                            fiat={fiat}
                            onPress={() => void toggleUsdMode()}
                            reads="prices"
                            testID="currency-toggle-button"
                        />
                    )}
                    <HeaderIconButton
                        testID="watchlist-filter-button"
                        icon="favorite"
                        active={isInWatchlist}
                        onPress={toggleWatchlist}
                        label="Toggle watchlist"
                        iconTestID={
                            isInWatchlist ? 'watchlist-star-filled' : 'watchlist-star-outline'
                        }
                    />
                    {/* Alerts open over the page they were asked from: this subnet's
                first, every other one under it, and the page still behind. */}
                    <HeaderIconButton
                        testID="notifications-button"
                        icon="notifications"
                        onPress={() => setIsAlertsModalVisible(true)}
                        label="Subnet alerts"
                    />
                </>
            }
        />
    );

    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
            <ScreenWrapper paddingTop={inPane ? 0 : undefined}>
                {/* Beside the Subnets list the title stands in the same band as the list's, so
                    the two hairlines run as one line across the seam (TwoPane). */}
                {inPane ? (
                    <PinnedHeaderBand>{identity}</PinnedHeaderBand>
                ) : (
                    <View style={styles(colors, layout).stickyHeader}>
                        <GroundFill />
                        {identity}
                        <SeparatorLine />
                    </View>
                )}

                <StickyGround source={subnetGround.source}>
                    <Animated.ScrollView
                        ref={tabsListRef}
                        onScroll={subnetGround.onScroll}
                        onScrollBeginDrag={followTabs.release}
                        onContentSizeChange={() => {
                            // Short content clamps the scroll; grown content re-pins it.
                            const y = followTabs.onContentSize();
                            if (y !== null) scrollHostRef.current?.scrollTo({ y, animated: false });
                        }}
                        StickyHeaderComponent={StickyGroundHeader}
                        onLayout={subnetGround.onListLayout}
                        scrollEventThrottle={scrollEventThrottleMs}
                        style={styles(colors, layout).container}
                        contentContainerStyle={styles(colors, layout).scrollContent}
                        // chart 0 · about 1 · valuation 2 · then the tab bar
                        stickyHeaderIndices={[3]}
                        refreshControl={
                            <RefreshControl
                                refreshing={isRefreshing}
                                onRefresh={handleRefresh}
                                tintColor={colors.accent.primary}
                                colors={[colors.accent.primary]}
                            />
                        }
                    >
                        <SubnetPriceChart
                            data={ohlcData}
                            // Loading until something was ever published: the week->day
                            // fallback re-asks without a frame of "No data" in between.
                            loading={
                                loadedChartKey.current === null ||
                                (loadedChartKey.current !== chartKey && ohlcData.length === 0)
                            }
                            // A chart is on screen but not the one asked for: the next
                            // range is loading, and the line on screen waits to morph.
                            // With no line on screen (an empty or failed range before),
                            // there is nothing to hold: the next range loads as above.
                            holding={
                                loadedChartKey.current !== null &&
                                loadedChartKey.current !== chartKey &&
                                ohlcData.length > 0
                            }
                            netuid={subnetData.netuid}
                            currentPriceFallback={subnetData.price}
                            range={timeRange}
                            onRangeChange={handleRangeChange}
                            isUsdMode={isUsdMode}
                            taoUsdPrice={taoUsdPrice}
                            onToggleCurrency={
                                offers(capabilities, 'usd') ? () => void toggleUsdMode() : undefined
                            }
                        />

                        <SubnetAboutSummary
                            subnet={subnetData}
                            aboutData={shownAbout}
                            isLoading={isShownAboutLoading}
                            error={shownAboutError}
                            onOpen={handleOpenAbout}
                        />
                        {/* Subnet Information */}
                        <View>
                            <Text style={styles(colors, layout).sectionTitle}>
                                Valuation & liquidity
                            </Text>
                            <View style={styles(colors, layout).statsGrid}>
                                <View
                                    style={[
                                        styles(colors, layout).statsRowPair,
                                        statsStacked && styles(colors, layout).statsRowStacked,
                                    ]}
                                >
                                    <View
                                        style={[
                                            styles(colors, layout).statCell,
                                            statsStacked && styles(colors, layout).statCellStacked,
                                        ]}
                                    >
                                        <Text style={styles(colors, layout).statLabel}>
                                            Market cap
                                        </Text>
                                        <AmountText
                                            style={styles(colors, layout).statValue}
                                            {...figureFitProps}
                                        >
                                            {formatCompactTaoUsdPresentation({
                                                taoAmount: subnetData.market_cap_tao,
                                                taoUsdPrice,
                                                isUsdMode,
                                                fiat,
                                                fxNumber,
                                            })}
                                        </AmountText>
                                    </View>
                                    <View
                                        style={[
                                            styles(colors, layout).statCell,
                                            statsStacked && styles(colors, layout).statCellStacked,
                                        ]}
                                    >
                                        <Text style={styles(colors, layout).statLabel}>FDV</Text>
                                        <AmountText
                                            style={styles(colors, layout).statValue}
                                            {...figureFitProps}
                                        >
                                            {formatCompactTaoUsdPresentation({
                                                taoAmount: subnetData.fdv_tao,
                                                taoUsdPrice,
                                                isUsdMode,
                                                fiat,
                                                fxNumber,
                                            })}
                                        </AmountText>
                                    </View>
                                </View>
                                <View
                                    style={[
                                        styles(colors, layout).statsRowPair,
                                        statsStacked && styles(colors, layout).statsRowStacked,
                                    ]}
                                >
                                    <View
                                        style={[
                                            styles(colors, layout).statCell,
                                            statsStacked && styles(colors, layout).statCellStacked,
                                        ]}
                                    >
                                        <Text style={styles(colors, layout).statLabel}>
                                            24H Volume
                                        </Text>
                                        <AmountText
                                            style={styles(colors, layout).statValue}
                                            {...figureFitProps}
                                        >
                                            {formatCompactTaoUsdPresentation({
                                                taoAmount: subnetData.total_volume_tao_1d,
                                                taoUsdPrice,
                                                isUsdMode,
                                                fiat,
                                                fxNumber,
                                            })}
                                        </AmountText>
                                    </View>
                                    <View
                                        style={[
                                            styles(colors, layout).statCell,
                                            statsStacked && styles(colors, layout).statCellStacked,
                                        ]}
                                    >
                                        <Text style={styles(colors, layout).statLabel}>
                                            Emission
                                        </Text>
                                        <AmountText
                                            style={styles(colors, layout).statValue}
                                            numberOfLines={1}
                                        >
                                            {subnetData.emission_pct?.toFixed(2) || '-'}%
                                        </AmountText>
                                    </View>
                                </View>
                                <View
                                    style={[
                                        styles(colors, layout).statsRowPair,
                                        statsStacked && styles(colors, layout).statsRowStacked,
                                    ]}
                                >
                                    <View
                                        style={[
                                            styles(colors, layout).statCell,
                                            statsStacked && styles(colors, layout).statCellStacked,
                                        ]}
                                    >
                                        <Text style={styles(colors, layout).statLabel}>
                                            Liquidity
                                        </Text>
                                        <AmountText
                                            style={styles(colors, layout).statValue}
                                            {...figureFitProps}
                                        >
                                            {formatCompactTaoUsdPresentation({
                                                taoAmount: subnetData.tao_in,
                                                taoUsdPrice,
                                                isUsdMode,
                                                fiat,
                                                fxNumber,
                                            })}
                                        </AmountText>
                                    </View>
                                    <View
                                        style={[
                                            styles(colors, layout).statCell,
                                            statsStacked && styles(colors, layout).statCellStacked,
                                        ]}
                                        testID="TaoToSustainCell"
                                    >
                                        <Text style={styles(colors, layout).statLabel}>
                                            TAO to sustain
                                        </Text>
                                        <AmountText
                                            style={styles(colors, layout).statValue}
                                            numberOfLines={1}
                                        >
                                            {taoToSustain !== null
                                                ? formatCompactNumber(taoToSustain) + ' τ'
                                                : '-'}
                                        </AmountText>
                                    </View>
                                </View>
                            </View>
                        </View>

                        {/* Tab Bar — its own scroll child, so the native sticky machinery
                        can pin it while the tab content scrolls beneath (the wallet
                        tabs' pattern). */}
                        {/* The sticky wrapper takes its child's style for its own and lays the
                            child out bare, so the band lives one View deeper: the child only
                            lifts the wrapper (the margin), the band keeps its ground, padding
                            and its whole slice of the wash. */}
                        <View
                            style={styles(colors, layout).tabsStickyLift}
                            onLayout={onTabsBandLayout}
                        >
                            <View style={styles(colors, layout).tabsSticky}>
                                <GroundFill sticky />
                                <SegmentedControl<SubnetDetailTab>
                                    tabs={[
                                        { label: 'Social', value: 'social' },
                                        { label: 'Holders', value: 'holders' },
                                        // Short: four segments share 375pt, and "Validators" fits
                                        // only shrunk below its neighbours (measured 2026-10-15).
                                        {
                                            label: 'Vals',
                                            value: 'validators',
                                            accessibilityLabel: 'Validators',
                                        },
                                        { label: 'Swaps', value: 'swaps' },
                                    ]}
                                    activeValue={activeTab}
                                    onValueChange={setActiveTab}
                                />
                            </View>
                        </View>

                        {/* Tab Content */}
                        <View style={styles(colors, layout).tabContent}>
                            {/* Every tab is a backend feed. Mounting one where there is
                             * no backend makes an absence look like a failure, which is
                             * what the portfolio's own list already avoids. */}
                            {!offers(capabilities, 'subnetAnalytics') ? (
                                <NetworkUnavailable feature="subnetAnalytics" />
                            ) : activeTab === 'social' ? (
                                <SocialTabContent netuid={subnetData.netuid} />
                            ) : activeTab === 'holders' ? (
                                <HoldersTabContent netuid={subnetData.netuid} />
                            ) : activeTab === 'validators' ? (
                                <ValidatorsTabContent
                                    netuid={subnetData.netuid}
                                    symbol={subnetSymbol}
                                    sort={valsSort}
                                    onSort={setValsSort}
                                />
                            ) : (
                                <TransactionList
                                    netuid={subnetData.netuid}
                                    tokenSymbolFor={swapTokenSymbolFor}
                                />
                            )}
                        </View>
                        {/* Clears exactly the sticky buttons: the scroll's own section gap
                        already puts the standard air between the last card and this. */}
                        <View style={{ height: stickyBarHeight }} />
                    </Animated.ScrollView>
                </StickyGround>

                {/* Sticky Buy/Sell buttons or the connection prompt */}
                <View
                    style={styles(colors, layout).stickyButtonsOuter}
                    pointerEvents="box-none"
                    onLayout={e => setStickyBarHeight(e.nativeEvent.layout.height)}
                >
                    <View
                        style={[
                            styles(colors, layout).stickyButtonsContainer,
                            // The bar sits on the physical edge; the shared footer
                            // recipe clears the home indicator. Beside the Subnets list it
                            // stands over the tab bar instead, a gutter above the Savant dock.
                            {
                                paddingBottom: inPane
                                    ? savantFootClearance
                                    : footerSafeBottom(insets.bottom),
                            },
                        ]}
                    >
                        <GroundFill />
                        {canTrade || isViewOnly ? (
                            /* View-only stays LIVE: the swap it opens explains the gap
                             * and offers "Switch account" — an entry point that looks
                             * interactive is interactive. */
                            <>
                                <AppButton
                                    variant="buy"
                                    label={TRADE_ACTION_LABELS.buy}
                                    style={styles(colors, layout).actionButton}
                                    onPress={() => openSwap(tradeSides(subnetData.netuid, 'buy'))}
                                    testID="subnet-detail-buy-button"
                                />
                                <AppButton
                                    variant="sell"
                                    label={TRADE_ACTION_LABELS.sell}
                                    style={styles(colors, layout).actionButton}
                                    onPress={() => openSwap(tradeSides(subnetData.netuid, 'sell'))}
                                    testID="subnet-detail-sell-button"
                                />
                            </>
                        ) : (
                            <ConnectWalletPrompt
                                containerStyle={styles(colors, layout).connectWalletPrompt}
                            />
                        )}
                    </View>
                </View>

                {/* About Modal */}
                <SubnetAboutModal
                    visible={isSubnetAboutModalVisible}
                    onClose={() => setIsSubnetAboutModalVisible(false)}
                    aboutData={shownAbout}
                    isLoading={isShownAboutLoading}
                    error={shownAboutError}
                    source={ownerProfile ? 'owner' : 'curated'}
                    onRetry={() => void handleRefresh()}
                />

                {/* Alerts Modal */}
                <AlertsModal
                    visible={isAlertsModalVisible}
                    onClose={() => setIsAlertsModalVisible(false)}
                    focusedNetuid={subnetData.netuid}
                    focusedSubnetName={subnetData.subnet_name}
                    currentPrice={ohlcData[ohlcData.length - 1]?.close ?? subnetData.price}
                />
            </ScreenWrapper>
        </GestureHandlerRootView>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            flex: 1,
        },
        // The pinned strip the shared header row (`IdentityHeader`) rides in: its ground,
        // and the strip its edge line (SeparatorLine) is drawn in.
        stickyHeader: {
            paddingVertical: spacing.sm,
            paddingBottom: spacing.sm + SEPARATOR_WIDTH,
            backgroundColor: colors.background.primary,
        },
        /* One vertical rhythm for the whole scroll: every section is a sibling and the
         * gap below is the only air between them — no section spaces itself. */
        scrollContent: {
            // The first section stands off the header by the screen's own gutter — the
            // same air the content keeps from the left and right edges.
            paddingTop: layout.screenPadding,
            gap: layout.sectionGap,
        },
        statsGrid: {
            gap: spacing.md,
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.card,
            paddingVertical: spacing.sm,
        },
        statsRowPair: {
            flexDirection: 'row',
            gap: spacing.sm,
        },
        statsRowStacked: { flexDirection: 'column' },
        // Sized by content: a flex basis of zero collapses in a column of unknown height.
        statCellStacked: { flex: 0 },
        statCell: {
            flex: 1,
            minWidth: 0,
            paddingHorizontal: spacing.base,
            alignItems: 'flex-start',
        },
        statLabel: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            marginBottom: spacing.xs,
        },
        statValue: {
            ...amountFigures,
            fontSize: typography.fontSize.base,
            color: colors.text.primary,
            writingDirection: 'ltr',
        },
        /* Inside a section there is one step: md — title to content, segment to content. */
        sectionTitle: {
            ...textStyles(colors).h3,

            marginBottom: spacing.md,
        },
        // The negative margin gives the band's top breath back to the flow, so the resting
        // rhythm holds; it lifts the sticky wrapper itself, which takes this style.
        tabsStickyLift: {
            marginTop: -spacing.sm,
        },
        // Solid ground: the pinned tabs cover the content scrolling beneath them.
        // paddingTop is the standard breath the pinned row keeps from the header line.
        tabsSticky: {
            backgroundColor: colors.background.primary,
            paddingTop: spacing.sm,
            paddingBottom: spacing.sm,
        },
        tabContent: {
            // The scroll's section gap applies between siblings; trimmed back so the
            // segment keeps the intra-section step (md) it had before going sticky.
            marginTop: spacing.md - layout.sectionGap,
            minHeight: 100,
        },
        linkText: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
        },
        // Pinned in the content's own box, like everything above it — an absolute `left: 0`
        // would sit on the wrapper's padding edge, past the gutter.
        stickyButtonsOuter: {
            position: 'absolute',
            bottom: 0,
            left: layout.screenPadding,
            right: layout.screenPadding,
        },
        // The strip cancels the gutter and repays it inside its fill, so the ground runs
        // to both edges while the buttons line up with the cards above.
        stickyButtonsContainer: {
            flexDirection: 'row',
            marginHorizontal: -layout.screenPadding,
            paddingHorizontal: layout.screenPadding,
            paddingTop: spacing.md,
            gap: spacing.md,
            backgroundColor: colors.background.primary,
        },
        actionButton: {
            flex: 1,
            paddingVertical: spacing.md,
            borderRadius: layout.radius.control,
            alignItems: 'center',
            justifyContent: 'center',
        },
        connectWalletPrompt: {
            flex: 1,
        },
    })
);
