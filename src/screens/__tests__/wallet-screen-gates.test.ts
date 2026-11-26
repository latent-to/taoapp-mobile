/**
 * The Wallet page, drawn with its hooks and children stood in: it keeps the active account
 * whatever its connection, counts the balances as read only when the snapshot is that
 * account's, blocks itself (and its position sheet) under the overlay until they are, and
 * offers a position's swipe by the same rule as its sheet — a sell opening the swap on
 * everything the seller holds, and never on another account than the row was opened on.
 * Its balance card states the holdings from rao in either currency, and its chart reads the
 * balance history once per account and network.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { positionLabel } from '@/src/lib/position-label';

let mockWindow = { width: 390, height: 844 };
let mockHarness: ReactHookHarness<any>;
const A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const B = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const TAO = 1_000_000_000n;
const mockPlatform = { OS: 'ios' };
const mockScope = { current: { id: 1 } };
let mockWallet: Record<string, any>;
let mockPortfolio: Record<string, any>;
let mockPositionHost: { sheet: any; openPosition: jest.Mock };
/** What the page hands its position sheet host. */
let mockPositionHostArgs: any = null;
const mockOpenSwap = jest.fn();
const mockUsdToggle = { isUsdMode: false, setUsdMode: jest.fn() };
/** Whether the chosen currency has a rate against the dollar. */
let mockFxKnown = true;
let mockGroundListener: ((event: unknown) => void) | undefined;
/** The tab the navigator stands on: 0 is Wallet. */
let mockTabIndex = 0;
const mockRefresh = jest.fn(async () => undefined);
const mockOnListMoving = jest.fn();
const mockSwipeHint = {
    peekNetuid: null,
    onPeekDone: jest.fn(),
    onManualOpen: jest.fn(),
    onListMoving: mockOnListMoving,
    onListSettled: jest.fn(),
};
const mockOpenSwipeRow = { onRowOpen: jest.fn(), closeOpenRow: jest.fn() };
const mockActionModals = {
    openReceive: jest.fn(),
    openSend: jest.fn(),
    openSwap: mockOpenSwap,
    openAccountSheet: jest.fn(),
    openAddAccount: jest.fn(),
};
const mockHistory = {
    items: [],
    restart: jest.fn(),
    firstLoading: false,
    error: null,
    retry: jest.fn(),
};
const mockValuation = {
    presentationSubnets: [{ netuid: 5, subnetName: 'Apex', tokenSymbol: 'α' }],
    spot: { rao: { '5': 250_000_000n }, source: { '5': 'live' } },
    chainPricesObservedAt: 1,
    screenerObservedAt: 1,
};
const mockFinney = () =>
    (jest.requireActual('@/src/config/tao-network') as typeof import('@/src/config/tao-network'))
        .TAO_NETWORK_PROFILES.finney;
/** The network in view, as the page reads it; a test may move it. */
let mockNetwork: {
    capabilities: (typeof TAO_NETWORK_PROFILES)['finney']['capabilities'];
    generation: number;
};
/** The balance history reads the page started, each answered by the test (or never). */
type HistoryRead = { resolve: (rows: unknown[]) => void; reject: (cause: Error) => void };
const mockHistoryReads: HistoryRead[] = [];
const mockFetchHistory = jest.fn(
    (_query: unknown) =>
        new Promise((resolve, reject) => mockHistoryReads.push({ resolve, reject }))
);
const mockSetChartRange = jest.fn();
const mockUseBalanceChartRange = jest.fn((_series: unknown) => ['1W', mockSetChartRange]);

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => mockWindow)
);
jest.mock('@/src/components/ui/TwoPane', () => ({ TwoPane: 'TwoPane' }));
jest.mock('react-native', () => ({
    ActionSheetIOS: { showActionSheetWithOptions: jest.fn() },
    Animated: { FlatList: 'FlatList', View: 'AnimatedView' },
    AppState: { addEventListener: () => ({ remove: () => undefined }) },
    get Platform() {
        return mockPlatform;
    },
    RefreshControl: 'RefreshControl',
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('react-native-svg', () => ({
    __esModule: true,
    default: 'Svg',
    Circle: 'Circle',
    Path: 'Path',
}));
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (effect: () => void | (() => void)) => mockHarness.useEffect(effect, [effect]),
    useNavigation: () => ({
        navigate: jest.fn(),
        getState: () => ({ index: mockTabIndex, routes: [{ key: 'wallet' }, { key: 'swap' }] }),
    }),
    useRoute: () => ({ key: 'wallet' }),
}));
jest.mock('@/src/hooks/useChainLoadingLabel', () => ({
    useChainLoadingLabel: (label: string) => label,
}));
jest.mock('@/src/components/AccountHeaderRow', () => ({ AccountHeaderRow: 'AccountHeaderRow' }));
jest.mock('@/src/components/ui/ScreenGround', () => ({
    GroundFill: 'GroundFill',
    StickyGround: 'StickyGround',
    StickyGroundHeader: 'StickyGroundHeader',
    useStickyGroundY: (options: { listener: (event: unknown) => void }) => {
        mockGroundListener = options.listener;
        return {
            onListLayout: () => undefined,
            onAboveLayout: () => undefined,
            onScroll: () => undefined,
            listRef: () => undefined,
            source: null,
        };
    },
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/AskSavantBar', () => ({ AskSavantBar: 'AskSavantBar' }));
// The room the list leaves under its last row, Savant floating over it: 60 pt.
const mockFootPadding = 60;
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    ...jest.requireActual('@/src/components/savant/savant-dock-state'),
    useSavantFootPadding: () => mockFootPadding,
}));
jest.mock('@/src/components/SubnetLogo', () => ({
    SUBNET_LOGO_DIMENSIONS: { sm: 24 },
    SubnetLogo: 'Logo',
}));
jest.mock('@/src/components/ui/Divider', () => ({ DIVIDER_HEIGHT: 1, Divider: 'Divider' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/WalletEmptyState', () => ({ WalletEmptyState: 'WalletEmptyState' }));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'IconButton' }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/lib/preference-store', () => ({
    ...jest.requireActual('@/src/lib/preference-store'),
    usePreference: () => 'value',
}));
jest.mock('@/src/lib/wallet/position-sort-preference', () => ({
    walletPositionSortStore: { getCached: () => 'value', set: async () => true },
}));
jest.mock('@/src/components/ui/SegmentedControl', () => ({ SegmentedControl: 'Segments' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWallet }));
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => mockPortfolio }));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({ taoUsdPrice: 400 }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxRatio: mockFxKnown ? { n: 1n, d: 1n } : null,
        fxNumber: mockFxKnown ? 1 : null,
        meta: jest.requireActual('@/src/lib/fiat-currencies').USD_META,
    }),
}));
// The theme's own tokens and styles: a row's height is read from them.
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default, themeMode: 'dark' }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/PaginatedListShell', () => ({
    ListEmptyState: 'ListEmptyState',
    ListErrorState: 'ListErrorState',
    ListLoadingState: 'ListLoadingState',
    shellStyles: () => ({}),
}));
jest.mock('@/src/components/lite/LiteTransfersList', () => ({ LiteTransferRow: 'TransferRow' }));
jest.mock('@/src/components/ui/TradeRow', () => ({ TradeRow: 'TradeRow' }));
/** The rank column's width, asked for the count of rows it numbers. */
const mockRankDigits = jest.fn((_rows: number) => 1);
jest.mock('@/src/components/ui/ListRank', () => ({
    ListRank: 'ListRank',
    useListRankDigits: (rows: number) => mockRankDigits(rows),
}));
/** Whether the page last asked each history to read. */
const mockHistoryAsked = { trades: false, transfers: false };
jest.mock('@/src/hooks/useWalletHistory', () => ({
    useWalletTrades: (_address: unknown, enabled: boolean) => {
        mockHistoryAsked.trades = enabled;
        return mockHistory;
    },
    useWalletTransfers: (_address: unknown, enabled: boolean) => {
        mockHistoryAsked.transfers = enabled;
        return mockHistory;
    },
}));
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchColdkeyHistoricalStake: (query: unknown) => mockFetchHistory(query),
}));
jest.mock('@/src/lib/historical-stake-cache', () => ({
    HistoricalStakeCache: { get: () => null, isStale: () => true, set: jest.fn() },
}));
jest.mock('@/src/components/ui/HeroBalance', () => ({ HeroBalance: 'HeroBalance' }));
jest.mock('@/src/hooks/useValuationInputs', () => ({ useValuationInputs: () => mockValuation }));
jest.mock('@/src/hooks/useMinStakeRao', () => ({ useMinStakeRao: () => 500_000n }));
jest.mock('@/src/components/ui/BalanceChart', () => ({}));
jest.mock('@/src/components/ui/ExpandedBalanceChart', () => ({
    ExpandedBalanceChart: 'ExpandedBalanceChart',
    useBalanceChartRange: (series: unknown) => mockUseBalanceChartRange(series),
}));
jest.mock('@/src/components/ui/BalanceTrendCorner', () => ({ BalanceTrendCorner: 'TrendCorner' }));
jest.mock('@/src/components/ui/FooterWebLink', () => ({ FooterWebLink: 'FooterWebLink' }));
jest.mock('@/src/hooks/useUsdToggle', () => ({
    useUsdToggle: () => mockUsdToggle,
}));
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModalOpen: () => false,
    useActionModals: () => mockActionModals,
}));
jest.mock('@/src/hooks/useSigningRouteReach', () => ({ useSigningRouteReach: () => 'none' }));
jest.mock('@/src/components/PositionSheet', () => ({ PositionSheet: 'PositionSheet' }));
jest.mock('@/src/hooks/usePositionSheetHost', () => ({
    usePositionSheetHost: (args: unknown) => {
        mockPositionHostArgs = args;
        return mockPositionHost;
    },
}));
jest.mock('@/src/components/ui/SwipeRow', () => ({ SwipeRow: 'SwipeRow' }));
jest.mock('@/src/hooks/useOpenSwipeRow', () => ({ useOpenSwipeRow: () => mockOpenSwipeRow }));
jest.mock('@/src/hooks/useWalletSwipeHint', () => ({ useWalletSwipeHint: () => mockSwipeHint }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ ...mockNetwork, profile: mockFinney() }),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockScope.current,
    isNetworkCacheScopeActive: (scope: unknown) => scope === mockScope.current,
}));
jest.mock('@/src/lib/proxy-relationships-store', () => ({ syncRelationshipsDue: jest.fn() }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));

const { WalletScreen } = require('../WalletScreen') as typeof import('../WalletScreen');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    // The frame draws the assets page always, the balance column beside it only in two.
    if (node.type === 'TwoPane')
        return [
            node,
            ...walk(node.props.twoPane ? node.props.list : null),
            ...walk(node.props.detail),
        ];
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const find = (type: string) => nodes().find(node => node.type === type)?.props;
const gate = () =>
    nodes()
        .filter(node => node.type === 'View' && node.props.pointerEvents !== undefined)
        .at(-1)!.props;
const list = () => find('FlatList');
/** The balance card, drawn as the list's header. */
const headerNodes = () => walk(list().ListHeaderComponent);
const inHeader = (type: string) => headerNodes().find(node => node.type === type)?.props;
/** Opens the chart inside the balance card; returns it as the page hands it its line. */
const openChart = () => {
    render();
    headerNodes()
        .find(node => node.props?.testID === 'lite-chart-toggle')!
        .props.onPress();
    render();
    return chart();
};
const chart = () => inHeader('ExpandedBalanceChart')!;
/** Answers the page's `index`-th balance history read, with rows or a failure. */
async function answerHistory(index: number, rows: unknown[] | Error) {
    if (rows instanceof Error) mockHistoryReads[index].reject(rows);
    else mockHistoryReads[index].resolve(rows);
    await mockHarness.flush();
}
/** The stake row's swipe, drawn as the list draws the position row for subnet 5. */
const stakeSwipe = () => {
    const { data, renderItem } = list();
    const index = data.findIndex((row: any) => row.kind === 'asset' && row.assetKind === 'stake');
    const row = renderItem({ item: data[index], index });
    // StakeSwipeRow is memoised: its render function is the memo's type.
    mockHarness2.render(() => row.type.type(row.props));
    return mockHarness2.output.props;
};
let mockHarness2: ReactHookHarness<any>;
const render = () => mockHarness.render(() => WalletScreen());

beforeEach(() => {
    mockTabIndex = 0;
    jest.clearAllMocks();
    mockPlatform.OS = 'ios';
    mockScope.current = { id: 1 };
    mockWallet = {
        activeWallet: { id: 'a', address: A, source: 'created', label: 'A' },
        address: A,
        isConnected: true,
        isHydrated: true,
    };
    mockPortfolio = {
        unstakedRao: 2n * TAO,
        stakeInfo: [{ netuid: 5, hotkey: B, stakeRao: 40n * TAO }],
        basket: null,
        walletObservedAt: 1,
        snapshotAddress: A,
        hasVisibleWalletSnapshot: true,
        isWalletSnapshotReady: true,
        chainErrorGeneration: null,
        error: null,
        refresh: mockRefresh,
        subnetScreenerData: [],
    };
    mockPositionHost = { sheet: null, openPosition: jest.fn() };
    mockNetwork = { capabilities: mockFinney().capabilities, generation: 3 };
    mockHistoryReads.length = 0;
    mockUsdToggle.isUsdMode = false;
    mockFxKnown = true;
    mockUseBalanceChartRange.mockImplementation(() => ['1W', mockSetChartRange]);
    mockWindow = { width: 390, height: 844 };
    mockHarness = new ReactHookHarness();
    mockHarness2 = new ReactHookHarness();
});
afterEach(() => {
    mockHarness.unmount();
    mockHarness2.unmount();
});

describe('the Wallet page’s account', () => {
    it('keeps the active account in view while its signer is out of reach', () => {
        mockWallet = { ...mockWallet, isConnected: false };
        render();
        expect(find('WalletEmptyState')).toBeUndefined();
        expect(list()).toBeDefined();
        expect(gate().pointerEvents).toBe('auto');
    });

    it('offers to add an account only when there is none', () => {
        mockWallet = { ...mockWallet, activeWallet: null, address: null };
        render();
        expect(find('WalletEmptyState')).toBeDefined();
        expect(list()).toBeUndefined();
    });
});

describe('the Wallet page’s snapshot gate', () => {
    it('draws the holdings and lets the page be used once the account’s snapshot shows', () => {
        render();
        expect(gate()).toMatchObject({ pointerEvents: 'auto', accessibilityElementsHidden: false });
        expect(find('LoadingState')).toMatchObject({ mode: 'overlay', status: 'ready' });
        expect(list().data.some((row: any) => row.assetKind === 'stake')).toBe(true);
    });

    it('blocks the page, and draws no holdings, while the snapshot is another account’s', () => {
        mockPortfolio = { ...mockPortfolio, snapshotAddress: B };
        render();
        expect(gate()).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });
        expect(find('LoadingState').status).toBe('loading');
        expect(list().data.map((row: any) => row.kind)).toEqual(['tabs']);
    });

    it('hides the page from TalkBack the Android way while blocked', () => {
        mockPlatform.OS = 'android';
        mockWallet = { ...mockWallet, isHydrated: false };
        render();
        expect(gate()).toMatchObject({
            pointerEvents: 'none',
            accessibilityElementsHidden: undefined,
            importantForAccessibility: 'no-hide-descendants',
        });
    });

    it('fails only on this network’s live read, and retries the portfolio', () => {
        mockPortfolio = {
            ...mockPortfolio,
            hasVisibleWalletSnapshot: false,
            chainErrorGeneration: 2,
        };
        render();
        expect(find('LoadingState').status).toBe('loading');
        mockPortfolio = { ...mockPortfolio, chainErrorGeneration: 3 };
        render();
        expect(find('LoadingState')).toMatchObject({
            status: 'failed',
            failedLabel: 'Could not load wallet.',
        });
        find('LoadingState').onRetry();
        expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it('closes and hides an open position sheet while the page is blocked', () => {
        const onClose = jest.fn();
        mockPositionHost = {
            sheet: { visible: true, netuid: 5, onClose },
            openPosition: jest.fn(),
        };
        render();
        expect(find('PositionSheet').visible).toBe(true);
        expect(onClose).not.toHaveBeenCalled();
        mockPortfolio = { ...mockPortfolio, snapshotAddress: B };
        render();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(find('PositionSheet').visible).toBe(false);
    });
});

describe('a position’s trade, on the sheet and the swipe', () => {
    it('lets a signing account trade from the sheet and the row', () => {
        mockPositionHost = {
            sheet: { visible: true, netuid: 5, onClose: jest.fn() },
            openPosition: jest.fn(),
        };
        render();
        expect(find('PositionSheet').canTrade).toBe(true);
        expect(stakeSwipe().enabled).toBe(true);
    });

    it('offers no trade to a watched account, on the sheet or the row', () => {
        mockWallet = {
            ...mockWallet,
            activeWallet: { ...mockWallet.activeWallet, source: 'viewonly' },
        };
        mockPositionHost = {
            sheet: { visible: true, netuid: 5, onClose: jest.fn() },
            openPosition: jest.fn(),
        };
        render();
        expect(find('PositionSheet').canTrade).toBe(false);
        expect(stakeSwipe().enabled).toBe(false);
    });

    it('offers no swipe while the page is blocked, though its rows still show', () => {
        mockWallet = { ...mockWallet, isHydrated: false };
        render();
        expect(gate().pointerEvents).toBe('none');
        expect(stakeSwipe().enabled).toBe(false);
    });

    it('opens the swap on the position: a sell on everything the seller holds', () => {
        render();
        stakeSwipe().trailing.onPress();
        expect(mockOpenSwap).toHaveBeenLastCalledWith({
            source: { kind: 'netuid', netuid: 5 },
            dest: { kind: 'freeTao' },
            fillMaxFor: A,
        });
        stakeSwipe().leading.onPress();
        expect(mockOpenSwap.mock.calls.at(-1)![0]).not.toHaveProperty('fillMaxFor');
    });

    it('shuts an open row when the account changes', () => {
        render();
        stakeSwipe().onOpen(() => undefined);
        mockOpenSwipeRow.closeOpenRow.mockClear();
        mockWallet = {
            ...mockWallet,
            activeWallet: { id: 'b', address: B, source: 'created', label: 'B' },
            address: B,
        };
        mockPortfolio = { ...mockPortfolio, snapshotAddress: B };
        render();
        expect(mockOpenSwipeRow.closeOpenRow).toHaveBeenCalled();
    });

    it('shuts an open row at once when a page is pushed over the tabs', () => {
        render();
        mockOpenSwipeRow.closeOpenRow.mockClear();
        mockHarness.unmount();
        expect(mockOpenSwipeRow.closeOpenRow).toHaveBeenCalledTimes(1);
    });

    it('shuts an open row left for another tab only as the switch ends', () => {
        const { forgetTabSwitches, tabSwitchListeners } =
            require('@/src/navigation/tab-switch') as typeof import('@/src/navigation/tab-switch');
        render();
        mockOpenSwipeRow.closeOpenRow.mockClear();
        // The tabs stand on another tab, and the page hears it is left before anything is
        // told of the movement.
        mockTabIndex = 1;
        mockHarness.unmount();
        tabSwitchListeners.transitionStart();
        expect(mockOpenSwipeRow.closeOpenRow).not.toHaveBeenCalled();
        tabSwitchListeners.transitionEnd();
        expect(mockOpenSwipeRow.closeOpenRow).toHaveBeenCalledTimes(1);
        forgetTabSwitches();
    });

    it('never trades on another network than the row was opened on', () => {
        render();
        const swipe = stakeSwipe();
        swipe.onOpen(() => undefined);
        mockScope.current = { id: 2 };
        swipe.trailing.onPress();
        expect(mockOpenSwap).not.toHaveBeenCalled();
    });

    it('takes a fling’s coast as the list moving, for the first-visit hint', () => {
        render();
        list().onMomentumScrollBegin();
        expect(mockOnListMoving).toHaveBeenCalledTimes(1);
    });
});

describe('the Wallet page’s holdings rows', () => {
    const theme = jest.requireActual('@/src/theme');
    const { flatStyle, innerFloor } = require('@/src/lib/__tests__/row-floor');
    /** Each holding's row as the list draws it, a position's through its swipe. */
    const assetRows = () => {
        const { data, renderItem } = list();
        const expand = (element: any) => element.type.type(element.props);
        return data.flatMap((item: any, index: number) => {
            if (item.kind !== 'asset') return [];
            const cell = renderItem({ item, index });
            if (item.assetKind !== 'stake') return [expand(cell)];
            // A position's row stands inside its swipe, drawn from what the swipe hands it.
            const swipe = mockHarness2.render(() => expand(cell));
            return [expand(swipe.props.children({}))];
        });
    };

    beforeEach(() => {
        mockPortfolio = {
            ...mockPortfolio,
            stakeInfo: [
                { netuid: 5, hotkey: B, stakeRao: 40n * TAO },
                { netuid: 7, hotkey: B, stakeRao: 20n * TAO },
            ],
        };
    });

    it('stand on the shared list row height, with nothing inside raising them', () => {
        render();
        const rows = assetRows();
        expect(rows.map((row: any) => row.props.testID)).toEqual([
            'wallet-asset-liquid',
            'wallet-asset-5',
            'wallet-asset-7',
        ]);
        const [liquid, firstPosition, position] = rows.map((row: any) =>
            flatStyle(row.props.style)
        );
        expect(liquid.minHeight).toBe(theme.listRowHeight);
        expect(position.minHeight).toBe(theme.listRowHeight);
        // Under its section's title, the first position gives up its top air, and as much
        // of the floor with it: its line under the title is where every other row's is.
        expect(firstPosition.paddingTop).toBe(0);
        expect(firstPosition.minHeight).toBe(
            theme.listRowHeight - theme.dataListRow.paddingVertical
        );
        for (const row of rows) expect(innerFloor(row)).toBeLessThanOrEqual(theme.listRowHeight);
    });

    it('wear the data list’s mark: a slot as wide as the disc, the logo the disc itself', () => {
        render();
        const [, position] = assetRows();
        const slot = walk(position).find(
            node =>
                walk(node.props?.children).some(inner => inner.type === 'Logo') &&
                node.type === 'View'
        );
        expect(flatStyle(slot.props.style)).toMatchObject({
            width: theme.dataListMark.disc,
            height: theme.dataListMark.slot,
        });
        expect(walk(slot).find(node => node.type === 'Logo').props.size).toBe('lg');
    });
});

describe('the Wallet page’s balances, straight from rao', () => {
    const headerTexts = () =>
        headerNodes()
            .filter(node => node.type === 'Text')
            .flatMap(node => [node.props.children].flat());
    const secondLine = () =>
        headerNodes().find(node => node.type === 'Touch' && node.props.accessibilityValue)!.props
            .accessibilityValue.text;
    const asset = (assetKind: string, netuid?: number) =>
        list().data.find(
            (row: any) =>
                row.kind === 'asset' &&
                row.assetKind === assetKind &&
                (netuid === undefined || row.netuid === netuid)
        );

    beforeEach(() => {
        // 1.999999999 τ free, and 40.000000001 α at 0.25 τ: 10.00000000025 τ of stake.
        mockPortfolio = {
            ...mockPortfolio,
            unstakedRao: 1_999_999_999n,
            stakeInfo: [{ netuid: 5, hotkey: B, stakeRao: 40_000_000_001n }],
            // The Root baskets read, paying nothing: no holding of unknown worth.
            basket: { redeemableRao: 0n, validators: 0 },
        };
    });

    it('states the held balance from rao at the same precision, never rounded up', () => {
        render();
        // 11.999999999 τ held: four places cut, never 12.0000.
        expect(inHeader('HeroBalance').parts).toEqual({
            digits: '11.9999',
            symbol: 'τ',
            symbolFirst: false,
        });
        // × $400 = $4,799.9999996: cents cut, never $4,800.00.
        expect(secondLine()).toBe('$4,799.99');
        expect(asset('liquid')).toMatchObject({ value: '1.9999 τ', secondary: '$799.99' });
        expect(asset('stake', 5)).toMatchObject({ value: '10.0000 τ', secondary: '40.00 α' });
        expect(headerTexts()).not.toContain('Some positions have no current valuation.');
    });

    it('states the same holdings in dollars, rounded down, the τ reading under them', () => {
        mockUsdToggle.isUsdMode = true;
        render();
        expect(inHeader('HeroBalance').parts).toEqual({
            digits: '4,799.99',
            symbol: '$',
            symbolFirst: true,
        });
        expect(secondLine()).toBe('11.9999 τ');
        expect(asset('liquid')).toMatchObject({ value: '$799.99', secondary: '1.9999 τ' });
        // 10.00000000025 τ × $400 = $4,000.0000001: cut to cents.
        expect(asset('stake', 5)).toMatchObject({ value: '$4,000.00', secondary: '40.00 α' });
    });

    it('states no total while a holding has no price, only what is known, and says why', () => {
        mockPortfolio = {
            ...mockPortfolio,
            stakeInfo: [...mockPortfolio.stakeInfo, { netuid: 9, hotkey: B, stakeRao: 3n * TAO }],
        };
        render();
        expect(inHeader('HeroBalance').parts).toBeNull();
        expect(secondLine()).toBe('Known: 11.9999 τ');
        expect(headerTexts()).toContain('Some positions have no current valuation.');
    });

    it('labels holdings with the subnet name from the presentation source', () => {
        mockPortfolio = {
            ...mockPortfolio,
            stakeInfo: [...mockPortfolio.stakeInfo, { netuid: 9, hotkey: B, stakeRao: 3n * TAO }],
        };
        render();
        // The rule the position sheet names it by: its name where the subnet has one, else
        // "Subnet N" — and the token symbol it is counted in.
        expect(asset('stake', 5)).toMatchObject({
            name: positionLabel(5, mockValuation.presentationSubnets[0]).name,
        });
        expect(asset('stake', 5).name).toBe('Apex');
        expect(asset('stake', 9).name).toBe(positionLabel(9, undefined).name);
        expect(asset('stake', 9).name).toBe('Subnet 9');
    });

    it('opens a position’s sheet on the very holding and spot its row is valued from', () => {
        render();
        const target = mockPositionHostArgs.resolveTarget(5);
        expect(target).toMatchObject({
            netuid: 5,
            subnetName: 'Apex',
            priceRao: 250_000_000n,
            holding: { netuid: 5, alphaRao: 40_000_000_001n, taoValueRao: 10_000_000_000n },
        });
        expect(target.holding.positions).toEqual([
            expect.objectContaining({ hotkey: B, alphaRao: 40_000_000_001n }),
        ]);
        // A subnet the account does not hold opens on nothing held, not on another's figures.
        expect(mockPositionHostArgs.resolveTarget(9)).toMatchObject({ netuid: 9, holding: null });
    });
});

describe('the Wallet page’s balance', () => {
    const { formatBalanceParts } = jest.requireActual(
        '@/src/lib/format-utils'
    ) as typeof import('@/src/lib/format-utils');
    const { formatScrubbedMoment } = jest.requireActual(
        '@/src/lib/chart-utils'
    ) as typeof import('@/src/lib/chart-utils');
    /** The page and the list's header, where the balance card is drawn. */
    const drawn = () => [...nodes(), ...headerNodes()];
    const inCard = (type: string) => drawn().find(node => node.type === type)?.props;
    const hero = () => inCard('HeroBalance');
    const textNodes = () => drawn().filter(node => node.type === 'Text');
    const switchLine = () =>
        drawn().find(
            node => node.type === 'Touch' && node.props.accessibilityLabel?.startsWith('Showing')
        );
    const holding = (assetKind: string) =>
        list().data.find((row: any) => row.kind === 'asset' && row.assetKind === assetKind);
    /** The readings a holding's row draws on its right, in order. */
    const drawnReadings = (assetKind: string) => {
        const { data, renderItem } = list();
        const index = data.indexOf(holding(assetKind));
        let row = renderItem({ item: data[index], index });
        if (assetKind === 'stake') {
            // A position's row is its swipe around the same AssetRow.
            mockHarness2.render(() => row.type.type(row.props));
            row = mockHarness2.output.props.children({});
        }
        // AssetRow is memoised: its render function is the memo's type.
        return walk(row.type.type(row.props))
            .filter(node => node.type === 'AmountText')
            .map(node => node.props.children);
    };

    beforeEach(() => {
        // The baskets read as empty, so every holding is priced and the total is known.
        mockPortfolio = { ...mockPortfolio, basket: { redeemableRao: 0n, validators: 0 } };
    });

    it('switches currency from the balance itself, where the network has a USD price', () => {
        render();
        expect(hero().onToggleCurrency).toEqual(expect.any(Function));
        hero().onToggleCurrency();
        expect(mockUsdToggle.setUsdMode).toHaveBeenLastCalledWith(true);
        // The second reading under it switches the same way, and says so by the code.
        expect(switchLine().props.accessibilityLabel).toBe('Showing TAO, tap for USD');
        switchLine().props.onPress();
        expect(mockUsdToggle.setUsdMode).toHaveBeenCalledTimes(2);
    });

    it('offers no switch where there is no USD price, and reads in TAO whatever was saved', () => {
        mockUsdToggle.isUsdMode = true;
        mockNetwork = {
            ...mockNetwork,
            capabilities: { ...mockFinney().capabilities, taoUsd: false },
        };
        render();
        expect(hero().onToggleCurrency).toBeUndefined();
        expect(hero().isUsd).toBe(false);
        expect(switchLine()).toBeUndefined();
    });

    it('keeps every holding two readings tall in either currency, the two swapping places', () => {
        render();
        const inTao = { liquid: drawnReadings('liquid'), stake: drawnReadings('stake') };
        expect(inTao.liquid).toHaveLength(2);
        expect(inTao.stake).toHaveLength(2);
        expect(inTao.liquid[0]).toMatch(/τ$/);
        expect(inTao.liquid[1]).toMatch(/^\$/);
        expect(inTao.stake[1]).toMatch(/α$/);
        mockHarness.unmount();

        mockUsdToggle.isUsdMode = true;
        mockHarness = new ReactHookHarness();
        render();
        expect(drawnReadings('liquid')).toEqual([inTao.liquid[1], inTao.liquid[0]]);
        const stake = drawnReadings('stake');
        expect(stake).toHaveLength(2);
        expect(stake[0]).toMatch(/^\$/);
        // Alpha is counted in its own token, which no toggle restates.
        expect(stake[1]).toBe(inTao.stake[1]);
    });

    it('leads with one balance figure, and the pinned header states the very same', () => {
        render();
        expect(drawn().filter(node => node.type === 'HeroBalance')).toHaveLength(1);
        // No second currency control beside the figure: the figure is the switch.
        expect(drawn().filter(node => /toggle/i.test(node.type?.name ?? ''))).toEqual([]);
        expect(find('AccountHeaderRow').balance).toBeNull();
        // Nothing is signed from the Wallet page itself: the header shows the kind only.
        expect(find('AccountHeaderRow').signing).toBeUndefined();

        mockGroundListener!({ nativeEvent: { contentOffset: { y: 400 } } });
        render();
        expect(find('AccountHeaderRow').balance).toBe(formatBalanceParts(hero().parts));
        expect(find('AccountHeaderRow').balance).toBe('12.0000 τ');
    });

    it('states the moment under the finger while the line is scrubbed', () => {
        render();
        const present = hero().parts;
        openChart();
        const point = {
            timestamp: Date.UTC(2026, 9, 1, 12),
            price: 7.5,
            tao: 7.5,
            usd: 3000,
            live: false,
        };
        chart().onScrub(point);
        render();
        const moment = formatScrubbedMoment(point.timestamp);
        expect(textNodes().some(node => node.props.children === moment)).toBe(true);
        expect(formatBalanceParts(hero().parts)).toBe('7.5000 τ');

        chart().onScrub(null);
        render();
        expect(textNodes().some(node => node.props.children === moment)).toBe(false);
        expect(hero().parts).toEqual(present);
    });

    it.each([false, true])(
        'states the line’s live end as the headline itself, and a past point as drawn (in dollars: %s)',
        isUsdMode => {
            mockUsdToggle.isUsdMode = isUsdMode;
            render();
            const present = formatBalanceParts(hero().parts);
            expect(present).toBe(isUsdMode ? '$4,800.00' : '12.0000 τ');
            openChart();
            // The live end carries the chart's own float; the headline states the rao reading.
            const now = Date.UTC(2026, 9, 2, 12);
            chart().onScrub({
                timestamp: now,
                price: isUsdMode ? 4_799.99 : 11.99999,
                tao: 11.99999,
                usd: 4_799.99,
                live: true,
            });
            render();
            expect(formatBalanceParts(hero().parts)).toBe(present);
            const past = { timestamp: now - 3_600_000, tao: 7.5, usd: 3_000, live: false };
            chart().onScrub({ ...past, price: isUsdMode ? past.usd : past.tao });
            render();
            expect(formatBalanceParts(hero().parts)).toBe(isUsdMode ? '$3,000.00' : '7.5000 τ');
            expect(hero().isUsd).toBe(isUsdMode);
        }
    );

    it('states a past point in τ where the currency has no rate, whatever the toggle says', () => {
        mockUsdToggle.isUsdMode = true;
        mockFxKnown = false;
        openChart();
        // Without a rate the chart is drawn in τ: the point under the finger is τ too.
        chart().onScrub({
            timestamp: Date.UTC(2026, 9, 1, 12),
            price: 7.5,
            tao: 7.5,
            usd: 3_000,
            live: false,
        });
        render();
        expect(formatBalanceParts(hero().parts)).toBe('7.5000 τ');
        expect(hero().isUsd).toBe(false);
    });
});

describe('the Wallet page’s history, by its feature', () => {
    /** Opens a history tab from the tabs row the list leads with. */
    const openTab = (tab: 'trades' | 'transfers') => {
        const { data, renderItem } = list();
        const tabs = walk(renderItem({ item: data[0], index: 0 })).find(
            node => node.type === 'Segments'
        )!;
        tabs.props.onValueChange(tab);
        render();
    };
    const offFinney = () => {
        mockNetwork = {
            ...mockNetwork,
            capabilities: { ...mockFinney().capabilities, backendAnalytics: false },
        };
    };

    it.each(['trades', 'transfers'] as const)(
        'reads the %s where the network serves wallet history',
        tab => {
            render();
            openTab(tab);
            expect(mockHistoryAsked[tab]).toBe(true);
            expect(list().data[1]).toMatchObject({ kind: 'empty' });
        }
    );

    it.each(['trades', 'transfers'] as const)(
        'reads no %s and says why, where the network serves no wallet history',
        tab => {
            offFinney();
            render();
            openTab(tab);
            expect(mockHistoryAsked[tab]).toBe(false);
            expect(list().data).toHaveLength(2);
            expect(list().data[1]).toMatchObject({
                kind: 'message',
                text: expect.stringMatching(/^Unavailable/),
            });
        }
    );
});

describe('the Wallet page’s opening line', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const row = (daysAgo: number, tao: number) => ({
        timestamp: new Date(Date.now() - daysAgo * DAY).toISOString(),
        value_tao: tao,
        value_usd: tao * 400,
    });

    it('is drawn only once the page names the window’s change', async () => {
        expect(openChart().showBaseline).toBe(false);
        await answerHistory(0, [row(3, 40), row(2, 42)]);
        expect(chart().showBaseline).toBe(true);
    });

    it('is not drawn over a window whose change the page cannot name', async () => {
        openChart();
        await answerHistory(0, [row(3, 0), row(2, 42)]);
        expect(chart().data.length).toBeGreaterThan(1);
        expect(chart().showBaseline).toBe(false);
    });
});

describe('the Wallet page’s balance history', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const row = (daysAgo: number, tao: number) => ({
        timestamp: new Date(Date.now() - daysAgo * DAY).toISOString(),
        value_tao: tao,
        value_usd: tao * 400,
    });
    const HELD = [row(3, 40), row(2, 42)];
    const corner = () => inHeader('TrendCorner');
    /** Another network under the same account: a new identity and a new cache scope. */
    function moveNetwork() {
        mockNetwork = { ...mockNetwork, generation: mockNetwork.generation + 1 };
        mockScope.current = { id: mockScope.current.id + 1 };
        render();
    }

    it('reads the history once per account and network, and again when the network changes', () => {
        openChart();
        expect(mockFetchHistory).toHaveBeenCalledTimes(1);
        expect(mockFetchHistory.mock.calls[0][0]).toEqual(expect.objectContaining({ coldkey: A }));
        render();
        expect(mockFetchHistory).toHaveBeenCalledTimes(1);
        moveNetwork();
        expect(mockFetchHistory).toHaveBeenCalledTimes(2);
    });

    it('keeps the skeleton only while the first read is in flight', async () => {
        openChart();
        expect(chart()).toMatchObject({ loading: true, emptyHistory: false });
        await answerHistory(0, HELD);
        expect(chart().loading).toBe(false);
        expect(chart().data.map((point: any) => point.tao)).toEqual([40, 42]);
    });

    it('keeps the drawn line while a later read is in flight, and when it fails', async () => {
        openChart();
        await answerHistory(0, HELD);
        moveNetwork();
        expect(chart().loading).toBe(false);
        expect(chart().data).toHaveLength(2);
        await answerHistory(1, new Error('offline'));
        expect(chart()).toMatchObject({ loading: false, emptyHistory: false });
        expect(chart().data).toHaveLength(2);
    });

    it('draws the empty wave for a confirmed empty history, and keeps it past a failed read', async () => {
        openChart();
        await answerHistory(0, []);
        expect(chart()).toMatchObject({ loading: false, emptyHistory: true });
        moveNetwork();
        await answerHistory(1, new Error('offline'));
        expect(chart()).toMatchObject({ loading: false, emptyHistory: true });
    });

    it('ends the skeleton on a failed first read without calling it an empty history', async () => {
        openChart();
        await answerHistory(0, new Error('offline'));
        expect(chart()).toMatchObject({ loading: false, emptyHistory: false });
        expect(chart().data).toEqual([]);
    });

    it('reads nothing and shows no skeleton where the network serves no history', () => {
        mockNetwork = {
            ...mockNetwork,
            capabilities: { ...mockFinney().capabilities, backendAnalytics: false },
        };
        openChart();
        expect(mockFetchHistory).not.toHaveBeenCalled();
        expect(chart()).toMatchObject({ loading: false, emptyHistory: false });
    });

    it('draws the empty wave only for a history that never held value', async () => {
        render();
        await answerHistory(0, [row(3, 0), row(2, 0)]);
        expect(corner().emptyHistory).toBe(true);
        // The opened chart reads the same gate, whatever rows the history has.
        expect(openChart()).toMatchObject({ emptyHistory: true });
    });

    it('keeps the chart for a history that held value, even if it holds none now', async () => {
        render();
        await answerHistory(0, [row(3, 5), row(2, 0)]);
        expect(corner().emptyHistory).toBe(false);
        expect(openChart()).toMatchObject({ emptyHistory: false });
    });

    it('never presents a failed load as a history that never held value', async () => {
        render();
        await answerHistory(0, new Error('offline'));
        expect(corner().emptyHistory).toBe(false);
        expect(openChart()).toMatchObject({ emptyHistory: false, loading: false });
    });

    it('draws no wave while the history loads, nor on a network that serves none', async () => {
        render();
        await mockHarness.flush();
        expect(corner().emptyHistory).toBe(false);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockNetwork = {
            ...mockNetwork,
            capabilities: { ...mockFinney().capabilities, backendAnalytics: false },
        };
        render();
        await mockHarness.flush();
        expect(corner().emptyHistory).toBe(false);
    });

    it('opens on the window the chart decides, for the history it loaded', async () => {
        const history = [row(3, 5), row(2, 6)];
        mockUseBalanceChartRange.mockImplementation(() => ['1M', mockSetChartRange]);
        render();
        await answerHistory(0, history);
        expect(mockUseBalanceChartRange).toHaveBeenLastCalledWith(
            history.map(item => ({
                timestamp: Date.parse(item.timestamp),
                tao: item.value_tao,
                usd: item.value_usd,
            }))
        );
        expect(corner().rangeLabel).toBe('1M');
        const opened = openChart();
        expect(opened.activeRange).toBe('1M');
        // A tap on a window goes back to the chart's own state, not to one of the page's.
        expect(opened.onRangeChange).toBe(mockSetChartRange);
    });
});

describe('the Wallet page’s lists', () => {
    /** Three positions, each drawn as the list draws its row. */
    const positions = (): any[] => {
        const { data, renderItem } = list();
        return data
            .map((row: any, index: number) => ({ row, index }))
            .filter(({ row }: any) => row.kind === 'asset' && row.assetKind === 'stake')
            .map(({ row, index }: any) => renderItem({ item: row, index }).props);
    };
    const layout = (height: number, y = 0) => ({ nativeEvent: { layout: { height, y } } });
    beforeEach(() => {
        mockPortfolio.stakeInfo = [5, 6, 7].map(netuid => ({
            netuid,
            hotkey: B,
            stakeRao: BigInt(netuid) * 10n * TAO,
        }));
        mockValuation.spot = {
            rao: { '5': 250_000_000n, '6': 250_000_000n, '7': 250_000_000n },
            source: { '5': 'live', '6': 'live', '7': 'live' },
        } as typeof mockValuation.spot;
    });
    afterEach(() => {
        mockValuation.spot = { rao: { '5': 250_000_000n }, source: { '5': 'live' } };
    });

    it('numbers the positions only while they do not all show at once, as measured', () => {
        mockRankDigits.mockImplementation(rows => String(rows).length);
        render();
        // The rank column is sized for the positions, the only rows it numbers.
        expect(mockRankDigits).toHaveBeenLastCalledWith(3);
        // Until measured, the numbers stay; only the second position reports its height.
        expect(positions().map(row => row.rankDigits)).toEqual([1, 1, 1]);
        expect(positions().map(row => typeof row.onLayout)).toEqual([
            'undefined',
            'function',
            'undefined',
        ]);
        const liquid = list().data.findIndex((row: any) => row.assetKind === 'liquid');
        const free = list().renderItem({ item: list().data[liquid], index: liquid });
        expect(free.props.rankDigits).toBeNull();

        // Room for all three under the pinned tabs: no numbers.
        list().onLayout(layout(600));
        mockHarness.render();
        const tabs = list().renderItem({ item: list().data[0], index: 0 });
        tabs.props.onLayout(layout(40, -8));
        mockHarness.render();
        positions()[1].onLayout(layout(60));
        mockHarness.render();
        expect(positions().map(row => row.rankDigits)).toEqual([null, null, null]);

        // Shorter than two row steps past the tabs and the list's foot, Savant's room
        // included: numbered again.
        list().onLayout(layout(40 + 60 + 2 * 61));
        mockHarness.render();
        expect(positions().map(row => row.rankDigits)).toEqual([1, 1, 1]);
        list().onLayout(layout(40 + 60 + 2 * 61 + 1));
        mockHarness.render();
        expect(positions().map(row => row.rankDigits)).toEqual([null, null, null]);
    });

    it('lines the trades’ marks up with the positions’, numbered over the trades alone', () => {
        mockHistory.items = [{ id: 't1' }, { id: 't2' }] as any;
        try {
            render();
            const tabs = list().renderItem({ item: list().data[0], index: 0 });
            walk(tabs)
                .find(node => node.type === 'Segments')
                .props.onValueChange('trades');
            render();
            expect(mockRankDigits).toHaveBeenLastCalledWith(2);
            const { data, renderItem } = list();
            const trades = data
                .map((item: any, index: number) => renderItem({ item, index }))
                .filter((row: any) => row.type === 'TradeRow')
                .map((row: any) => row.props);
            expect(trades.map((row: any) => [row.alignLeadingMark, row.rankIndex])).toEqual([
                [true, 0],
                [true, 1],
            ]);
            expect(trades.every((row: any) => row.rankDigits === 1)).toBe(true);
        } finally {
            mockHistory.items = [];
        }
    });

    it('starts every row’s first column on the page inset, across the full-width list', () => {
        const theme = jest.requireActual('@/src/theme') as typeof import('@/src/theme');
        const flat = (style: unknown) =>
            Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
        render();
        // The list runs edge to edge; its content takes the one gutter back, on both sides.
        expect(flat(list().style)).toEqual({ marginHorizontal: -theme.appLayout.screenPadding });
        expect(flat(list().contentContainerStyle)).toMatchObject({
            paddingHorizontal: theme.appLayout.screenPadding,
        });
        // A holding's row adds no inset of its own; its mark, numbered or not, starts the row.
        const liquid = list().data.findIndex((row: any) => row.assetKind === 'liquid');
        const element = list().renderItem({ item: list().data[liquid], index: liquid });
        const row = element.type.type(element.props);
        const style = flat(row.props.style);
        for (const side of ['padding', 'paddingHorizontal', 'paddingLeft', 'paddingStart'])
            expect(style[side] ?? 0).toBe(0);
        expect(style.minHeight).toBe(theme.dataListRow.minHeight);
        const rank = [row.props.children].flat()[0];
        expect(rank.type).toBe('ListRank');
        expect(rank.props).toMatchObject({ index: 0, digits: null });
        // The mark's slot is as wide as its disc: the air after it is the row's own gap.
        expect(flat(rank.props.children.props.style)).toEqual(theme.dataListLeadingMarkSlot);
        expect(theme.dataListLeadingMarkSlot.width).toBe(theme.dataListMark.disc);
    });
});

describe('the Wallet page on a window with room', () => {
    beforeEach(() => {
        mockWindow = { width: 852, height: 883 };
    });

    it('stands the balance in a column of its own beside the list, its chart open', () => {
        render();
        const frame = mockHarness.output;
        expect(frame.type).toBe('TwoPane');
        const left = walk(frame.props.list);
        const right = walk(frame.props.detail);
        expect(left.some(node => node.type === 'ExpandedBalanceChart')).toBe(true);
        // Open for good: no corner to shut it.
        expect(left.some(node => node.props?.testID === 'lite-chart-toggle')).toBe(false);
        const listProps = right.find(node => node.type === 'FlatList')!.props;
        expect(listProps.ListHeaderComponent).toBeUndefined();
        // The tabs lead the list on their own: the one pinned row is the first.
        expect(listProps.stickyHeaderIndices).toEqual([0]);
        expect(listProps.data[0].kind).toBe('tabs');
    });

    it('stays the one column a phone shows while the page waits', () => {
        mockPortfolio = { ...mockPortfolio, snapshotAddress: B };
        render();
        expect(mockHarness.output.props.twoPane).toBe(false);
        expect(find('LoadingState').status).toBe('loading');
    });

    it('moves the list by the balance a fold takes off or puts back, keeping its row in view', () => {
        const scrollToOffset = jest.fn();
        const listProps = () => find('FlatList');
        const scrolled = (y: number) =>
            mockGroundListener!({ nativeEvent: { contentOffset: { y } } });
        const headerDrawn = (height: number) =>
            listProps().ListHeaderComponent.props.onLayout({ nativeEvent: { layout: { height } } });
        mockWindow = { width: 390, height: 844 };
        render();
        listProps().ref({ scrollToOffset });
        headerDrawn(300);
        scrolled(500);
        // Unfolded: the balance leaves the list for its own column.
        mockWindow = { width: 852, height: 883 };
        render();
        expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 200, animated: false });
        scrolled(200);
        // Folded: it comes back above the rows, as tall as it is drawn now.
        mockWindow = { width: 390, height: 844 };
        render();
        headerDrawn(280);
        expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 480, animated: false });
        // At the top, the list stays at its top.
        scrollToOffset.mockClear();
        scrolled(0);
        mockWindow = { width: 852, height: 883 };
        render();
        expect(scrollToOffset).not.toHaveBeenCalled();
    });

    it('keeps the list in one place across a fold, so it is never remounted', () => {
        const listSlot = () => {
            const frame = mockHarness.output;
            expect(frame.type).toBe('TwoPane');
            expect(frame.props.kept).toBe('detail');
            return walk(frame.props.detail).some(node => node.type === 'FlatList');
        };
        render();
        expect(listSlot()).toBe(true);
        mockWindow = { width: 390, height: 844 };
        render();
        expect(mockHarness.output.props.twoPane).toBe(false);
        expect(listSlot()).toBe(true);
    });
});
