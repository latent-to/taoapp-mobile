/**
 * The Subnets page waits on its own source — the screener where the backend serves it, the
 * chain's list elsewhere — blocks itself under the overlay until that source shows, says a
 * failed refresh of a shown list in place with a Retry, and retries the source it waits on.
 * Its table settings sheet does not outlive a block.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { spacing } from '@/src/theme';

const mockSetTabOptions = jest.fn();
let mockHarness: ReactHookHarness<any>;
const mockPlatform = { OS: 'ios' };
let mockServes = true;
let mockMode = 'simple';
let mockFocused = true;
const mockWantsRotation = jest.fn();
let mockWindow = { width: 390, height: 844, fontScale: 1 };
let mockPortfolio: Record<string, any>;
let mockSubtensor: Record<string, any>;
const mockRetrySource = jest.fn(async (_input: unknown) => undefined);
const mockNavigate = jest.fn();
const mockDispatch = jest.fn();
const mockGoBack = jest.fn();
const mockRootDispatch = jest.fn();
let mockRootState: { index: number; routes: { name: string; params?: object }[] } | undefined;
type ListDetailOptions = {
    twoPane: boolean;
    enabled: boolean;
    chosen: { netuid: number } | null;
    open: (item: { netuid: number }) => string | null;
    close: (token: string) => void;
};
let mockListDetailOptions: ListDetailOptions | undefined;
const mockOpened = jest.fn();
const mockListDetail = (options: ListDetailOptions) => {
    mockListDetailOptions = options;
    return { opened: mockOpened };
};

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
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    get Platform() {
        return mockPlatform;
    },
    StyleSheet: { create: (value: unknown) => value },
    Animated: { ScrollView: 'AnimatedScroll', View: 'AnimatedView' },
    TouchableOpacity: 'Touch',
    RefreshControl: 'RefreshControl',
    useWindowDimensions: () => mockWindow,
}));
let mockInsets = { left: 0, right: 0, top: 0, bottom: 0 };
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => mockInsets,
}));
jest.mock('@/src/hooks/useChainLoadingLabel', () => ({
    useChainLoadingLabel: (label: string, chainServed?: boolean) =>
        chainServed ? `${label} (chain)` : label,
}));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/ActionSearchHeader', () => ({ ActionSearchHeader: 'SearchHeader' }));
jest.mock('@react-navigation/native', () => ({
    StackActions: {
        push: (name: string, params: object) => ({ type: 'PUSH', name, params }),
        pop: (count: number) => ({ type: 'POP', payload: { count } }),
    },
    useFocusEffect: (effect: () => void | (() => void)) => mockHarness.useEffect(effect, [effect]),
    useIsFocused: () => mockFocused,
    useNavigation: () => ({
        navigate: (...args: unknown[]) => mockNavigate(...args),
        dispatch: (...args: unknown[]) => mockDispatch(...args),
        getParent: () => ({ setOptions: mockSetTabOptions }),
        setOptions: jest.fn(),
    }),
}));
// The theme's own tokens and styles: a row's height is read from them.
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/components/Table', () => ({
    useStickyTable: () => ({ header: 'TableHeader', body: 'TableBody' }),
}));
jest.mock('@/src/components/ui/MarketHighlights', () => ({ MarketHighlights: 'Highlights' }));
jest.mock('@/src/components/ui/subnetTableColumns', () => ({ subnetTableColumns: () => [] }));
jest.mock('@/src/components/ui/SubnetTableHeader', () => ({ SubnetTableHeader: 'TableHead' }));
jest.mock('@/src/components/ui/WatchStarButton', () => ({ WatchStarButton: 'Star' }));
jest.mock('@/src/components/SubnetLogo', () => ({
    SubnetLogo: 'Logo',
    SUBNET_LOGO_DIMENSIONS: { sm: { width: 24, height: 24 }, md: { width: 32, height: 32 } },
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    useModeTabBarStyle: () => ({ seamed: true }),
    useSavantFootPadding: (rest: number) => rest,
}));
jest.mock('@/src/components/PriceSparkline', () => ({ PriceSparkline: 'Sparkline' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchSubnetSparklines: async () => [],
    fetchSubnetAboutSummaries: async () => [],
}));
jest.mock('@/src/hooks/useSubnetWatchlist', () => ({
    useSubnetWatchlist: () => ({ watchlist: [], toggleWatch: jest.fn(), reload: jest.fn() }),
}));
jest.mock('@/src/contexts/AppModeContext', () => ({ useAppMode: () => ({ mode: mockMode }) }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, generation: 4, profile: { id: 'testnet' } }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => mockPortfolio }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/backendless/OnChainSubnetList', () => ({ OnChainSubnetList: 'OnChainList' }));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({ taoUsdPrice: 400 }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({ fxNumber: 1, meta: { symbol: '$', code: 'USD' } }),
}));
jest.mock('@/src/components/ui/CurrencyToggleButton', () => ({
    currencyToggleWords: () => ({ label: 'USD' }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/hooks/useSearchResetOnTabLeave', () => ({
    useSearchResetOnTabLeave: () => ({ query: '', setQuery: jest.fn(), key: 0 }),
}));
jest.mock('@/src/hooks/useUsdToggle', () => ({
    useUsdToggle: () => ({ isUsdMode: false, toggleUsdMode: jest.fn() }),
}));
jest.mock('@/src/lib/preference-store', () => ({
    ...jest.requireActual('@/src/lib/preference-store'),
    usePreference: (store: { getCached?: () => unknown }) => store.getCached?.(),
    usePreferenceLoaded: () => true,
}));
jest.mock('@/src/hooks/useTableSort', () => ({
    getTableSortAccessibility: () => ({}),
    useTableSort: ({ data }: { data: unknown[] }) => ({
        sortedData: data,
        sortConfig: { key: 'netuid', direction: 'asc' },
        handleSort: jest.fn(),
        getSortIndicator: () => null,
        resetSort: jest.fn(),
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/backendless/subnet-source', () => ({
    retryCurrentSubnetsSource: (input: unknown) => mockRetrySource(input),
}));
jest.mock('../SubnetsScreen/TableViewSheet', () => ({ TableViewSheet: 'TableViewSheet' }));
jest.mock('@/src/components/ui/PinnedHeaderBand', () => ({ PinnedHeaderBand: 'PinnedBand' }));
jest.mock('@/src/components/ui/ScreenGround', () => ({
    StickyGround: 'StickyGround',
    StickyGroundHeader: 'StickyGroundHeader',
    useStickyGroundY: () => ({
        listRef: { current: null },
        onListLayout: () => undefined,
        onAboveLayout: () => undefined,
        onScroll: () => undefined,
        source: null,
    }),
}));
jest.mock('@/src/navigation/tab-bar-styles', () => ({ modeTabBarStyles: () => ({ bar: {} }) }));
jest.mock('@/src/hooks/useWindowLayout', () => ({
    ...require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => mockWindow),
    useWantsRotation: (wanted: boolean) => mockWantsRotation(wanted),
}));
jest.mock('@/src/hooks/use-subtensor', () => ({ useSubtensor: () => mockSubtensor }));
jest.mock('@/src/backendless/availability', () => ({ servesBackend: () => mockServes }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/TwoPane', () => ({ TwoPane: 'TwoPane' }));
jest.mock('@/src/components/ui/PageMessage', () => ({ PageMessage: 'PageMessage' }));
jest.mock('@/src/components/SubnetDetailPage', () => ({ SubnetDetailBody: 'SubnetDetailBody' }));
jest.mock('@/src/hooks/useListDetail', () => ({
    useListDetail: (options: ListDetailOptions) => mockListDetail(options),
}));
jest.mock('@/src/navigation/navigationRef', () => ({
    navigationRef: {
        isReady: () => true,
        getRootState: () => mockRootState,
        goBack: () => mockGoBack(),
        dispatch: (action: unknown) => mockRootDispatch(action),
    },
}));

const { SubnetsScreen } = require('../SubnetsScreen') as typeof import('../SubnetsScreen');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const find = (type: string) => nodes().find(node => node.type === type)?.props;
const gate = () =>
    nodes()
        .filter(node => node.type === 'View' && node.props.pointerEvents !== undefined)
        .at(-1)!.props;
/** The page's overlay, drawn: the element the page hands its pageStatus to. */
const overlay = () => {
    const element = nodes().find(
        node =>
            typeof node.type === 'function' &&
            'pageStatus' in node.props &&
            'onRetry' in node.props &&
            node.type.name === 'SubnetsPageOverlay'
    );
    return element.type(element.props).props;
};
/** The backend page as the outer screen hands it on (the list beside its detail). */
const backendPage = () => mockHarness.output;
/** The list-detail frame the backend page draws, and the list page inside it. */
const frame = () => {
    const wrapper = backendPage();
    const inner = new ReactHookHarness<any>();
    const saved = mockHarness;
    mockHarness = inner;
    const drawn = inner.render(() => wrapper.type(wrapper.props));
    mockHarness = saved;
    return drawn;
};
const render = () => mockHarness.render(() => SubnetsScreen());

beforeEach(() => {
    jest.clearAllMocks();
    mockPlatform.OS = 'ios';
    mockServes = true;
    mockMode = 'simple';
    mockFocused = true;
    mockWantsRotation.mockClear();
    mockWindow = { width: 390, height: 844, fontScale: 1 };
    mockInsets = { left: 0, right: 0, top: 0, bottom: 0 };
    mockPortfolio = {
        screenerObservedAt: 1,
        screenerFailed: false,
        screenerError: null,
        refresh: jest.fn(),
        subnetScreenerData: [],
    };
    mockSubtensor = {
        hasVisibleSubnetTradeData: true,
        subnetTradeError: null,
        subnetTradeErrorGeneration: null,
        retrySubnetTradeItems: jest.fn(),
    };
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the Subnets page where the backend serves it', () => {
    it('waits on the screener, and fails only on its failure', () => {
        mockPortfolio = { ...mockPortfolio, screenerObservedAt: null };
        render();
        expect(backendPage().props.pageStatus).toEqual({ kind: 'loading' });
        mockPortfolio = { ...mockPortfolio, screenerFailed: true };
        mockSubtensor = {
            ...mockSubtensor,
            hasVisibleSubnetTradeData: false,
            subnetTradeErrorGeneration: 4,
        };
        render();
        expect(backendPage().props.pageStatus).toMatchObject({ kind: 'failed' });
        mockPortfolio = { ...mockPortfolio, screenerObservedAt: 1 };
        render();
        expect(backendPage().props.pageStatus).toEqual({ kind: 'ready' });
    });

    it('retries the source it waits on', () => {
        mockPortfolio = { ...mockPortfolio, screenerObservedAt: null, screenerFailed: true };
        render();
        backendPage().props.onRetry();
        expect(mockRetrySource).toHaveBeenCalledWith(
            expect.objectContaining({
                pageStatus: backendPage().props.pageStatus,
                refreshPortfolio: mockPortfolio.refresh,
                retrySubnetTradeItems: mockSubtensor.retrySubnetTradeItems,
            })
        );
    });
});

describe('the Subnets page where the chain serves it', () => {
    beforeEach(() => {
        mockServes = false;
    });

    it('waits on the chain’s list, blocked and hidden, with the chain’s own wait label', () => {
        mockSubtensor = { ...mockSubtensor, hasVisibleSubnetTradeData: false };
        render();
        expect(gate()).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });
        expect(overlay()).toMatchObject({
            mode: 'overlay',
            status: 'loading',
            loadingLabel: 'Loading subnets... (chain)',
        });
        mockPlatform.OS = 'android';
        render();
        expect(gate()).toMatchObject({ importantForAccessibility: 'no-hide-descendants' });
    });

    it('fails on this network’s failed read, with Retry on the chain’s list', () => {
        mockSubtensor = {
            ...mockSubtensor,
            hasVisibleSubnetTradeData: false,
            subnetTradeErrorGeneration: 3,
        };
        render();
        expect(overlay().status).toBe('loading');
        mockSubtensor = { ...mockSubtensor, subnetTradeErrorGeneration: 4 };
        render();
        expect(overlay()).toMatchObject({
            status: 'failed',
            failedLabel: 'Could not load subnets.',
        });
        overlay().onRetry();
        expect(mockRetrySource).toHaveBeenCalledWith(
            expect.objectContaining({ pageStatus: expect.objectContaining({ kind: 'failed' }) })
        );
    });

    it('says a failed refresh of a list it shows in place, only for this network', () => {
        render();
        expect(gate().pointerEvents).toBe('auto');
        expect(find('OnChainList').refreshError).toBeNull();
        mockSubtensor = {
            ...mockSubtensor,
            subnetTradeError: 'Node unreachable',
            subnetTradeErrorGeneration: 3,
        };
        render();
        expect(find('OnChainList').refreshError).toBeNull();
        mockSubtensor = { ...mockSubtensor, subnetTradeErrorGeneration: 4 };
        render();
        expect(find('OnChainList').refreshError).toBe('Node unreachable');
        find('OnChainList').onRetryRefresh();
        expect(mockRetrySource).toHaveBeenCalledTimes(1);
    });
});

describe('the backend Subnets page itself', () => {
    let inner: ReactHookHarness<any>;
    const draw = (pageStatus: unknown, onRetry = jest.fn()) => {
        const element = {
            type: backendPageType as any,
            props: {
                pageStatus,
                onRetry,
                onChoose: jest.fn(),
                advancedControls: mockMode === 'pro',
            },
        };
        inner.render(() => element.type(element.props));
        return onRetry;
    };
    let backendPageType: unknown;
    const innerNodes = () => walk(inner.output);
    const innerFind = (type: string) => innerNodes().find(node => node.type === type)?.props;
    const innerGate = () =>
        innerNodes()
            .filter(node => node.type === 'View' && node.props.pointerEvents !== undefined)
            .at(-1)!.props;

    beforeEach(() => {
        render();
        backendPageType = frame().props.list.type;
        mockHarness.unmount();
        // The inner page's hooks run on its own harness.
        inner = new ReactHookHarness();
        mockHarness = inner;
    });

    it('says a failed refresh in place, with a Retry of the source', () => {
        mockPortfolio = { ...mockPortfolio, screenerFailed: true, screenerError: 'Screener down' };
        const onRetry = draw({ kind: 'ready' });
        const banner = innerNodes().find(node => node.type?.name === 'InlineRefreshError');
        expect(banner.props.message).toBe('Screener down');
        banner.props.onRetry();
        expect(onRetry).toHaveBeenCalledTimes(1);
        expect(innerGate().pointerEvents).toBe('auto');
    });

    it('says no refresh failure while the page itself waits or failed', () => {
        mockPortfolio = { ...mockPortfolio, screenerFailed: true, screenerError: 'Screener down' };
        draw({ kind: 'loading' });
        expect(innerNodes().some(node => node.type?.name === 'InlineRefreshError')).toBe(false);
        expect(innerGate().pointerEvents).toBe('none');
    });

    it('leaves the sideways table alone: the tab bar, and the Savant dock on it, step aside', () => {
        // The dock rides on the tab bar (`SavantDock`): the page never draws it, and hiding the
        // bar takes the dock with it.
        const tabBarStyle = () => mockSetTabOptions.mock.calls.at(-1)?.[0].tabBarStyle;
        draw({ kind: 'ready' });
        expect(innerFind('AskSavantBar')).toBeUndefined();
        expect(tabBarStyle()).toEqual({ seamed: true });
        // Turned sideways, the simple list stays a list, with its bar.
        mockWindow = { width: 844, height: 390, fontScale: 1 };
        draw({ kind: 'ready' });
        expect(tabBarStyle()).toEqual({ seamed: true });
        // The full table turned sideways takes the whole screen.
        mockMode = 'pro';
        draw({ kind: 'ready' });
        expect(tabBarStyle()).toEqual([{ seamed: true }, { display: 'none' }]);
        // An unfolded foldable on its side is wide AND tall: the full table keeps its bar.
        mockWindow = { width: 883, height: 852, fontScale: 1 };
        draw({ kind: 'ready' });
        expect(tabBarStyle()).toEqual({ seamed: true });
        mockWindow = { width: 390, height: 844, fontScale: 1 };
        draw({ kind: 'ready' });
        expect(tabBarStyle()).toEqual({ seamed: true });
    });

    it('asks to turn only while it is in front with the full table', () => {
        const asks = () => mockWantsRotation.mock.calls.at(-1)?.[0];
        draw({ kind: 'ready' });
        expect(asks()).toBe(false);
        mockMode = 'pro';
        draw({ kind: 'ready' });
        expect(asks()).toBe(true);
        mockFocused = false;
        draw({ kind: 'ready' });
        expect(asks()).toBe(false);
    });

    it('says “-” where a subnet has no value in the chosen column, never a made-up +0.0%', () => {
        // The simple view's column, as it opens: the day's price change.
        mockPortfolio = {
            ...mockPortfolio,
            subnetScreenerData: [
                { netuid: 7, subnet_name: 'Seven', price: 0.03, price_1d_pct_change: 2.5 },
                { netuid: 8, subnet_name: 'Eight', price: 0.02, price_1d_pct_change: null },
                { netuid: 9, subnet_name: 'Nine', price: 0.01 },
            ],
        };
        draw({ kind: 'ready' });
        const shown = innerNodes()
            .filter(node => node.props && 'formattedValue' in node.props)
            .map(node => [node.props.item.netuid, node.props.formattedValue, node.props.valueTone]);
        expect(shown).toEqual([
            [7, '+2.5%', 'up'],
            [8, '-', 'neutral'],
            [9, '-', 'neutral'],
        ]);
    });

    it('stands each subnet of the simple list on the shared list row height, nothing inside raising it', () => {
        const { listRowHeight } = jest.requireActual('@/src/theme');
        const { flatStyle, innerFloor } = require('@/src/lib/__tests__/row-floor');
        mockPortfolio = {
            ...mockPortfolio,
            subnetScreenerData: [3, 8].map(netuid => ({
                netuid,
                subnet_name: `Subnet ${netuid}`,
                price: 0.01,
            })),
        };
        draw({ kind: 'ready' });
        const rows = innerNodes()
            .filter(node => node.type?.type?.name === 'SimpleSubnetRow')
            // A memoised row: drawn through the component it wraps.
            .flatMap(node => walk(node.type.type(node.props)))
            .filter(node => /^subnet-row-\d+$/.test(node.props?.testID ?? ''));
        expect(rows.map(row => row.props.testID)).toEqual(['subnet-row-0', 'subnet-row-1']);
        for (const row of rows) {
            expect(flatStyle(row.props.style).minHeight).toBe(listRowHeight);
            expect(innerFloor(row)).toBeLessThanOrEqual(listRowHeight);
        }
    });

    it('leaves the landscape hardware edges to the page frame, adding none of its own', () => {
        // The side insets are the window layout's (ScreenWrapper takes them, on a phone on its
        // side as on a Duo's rail: window-layout.test.ts); the page adds no second one.
        const sides = () => {
            const style = Object.assign({}, ...[innerGate().style].flat(Infinity).filter(Boolean));
            return { left: style.paddingLeft, right: style.paddingRight };
        };
        mockInsets = { left: 59, right: 0, top: 0, bottom: 0 };
        mockMode = 'pro';
        mockWindow = { width: 844, height: 390, fontScale: 1 };
        draw({ kind: 'ready' });
        expect(sides()).toEqual({ left: undefined, right: undefined });
    });

    it('titles itself with the search header, pinned in the band', () => {
        draw({ kind: 'ready' });
        const band = innerNodes().find(node => node.type === 'PinnedBand');
        expect(band.props.children.type).toBe('SearchHeader');
        expect(band.props.children.props.title).toBe('Subnets');
    });

    it('opens on its highlights right under the band: the scroll adds nothing on top', () => {
        draw({ kind: 'ready' });
        const scroll = innerFind('AnimatedScroll');
        const content = Object.assign({}, ...[scroll.contentContainerStyle].flat(Infinity));
        expect(content.paddingTop ?? content.paddingVertical ?? content.padding ?? 0).toBe(0);
        expect(content.marginTop ?? 0).toBe(0);
        // Child 0 of the scroll, everything above the table, opens on the highlights.
        const above = [scroll.children].flat()[0].props.children;
        expect([above.props.children].flat()[0].type).toBe('Highlights');
    });

    it('keeps the words of a failed refresh off its banner’s edges', () => {
        mockPortfolio = { ...mockPortfolio, screenerFailed: true, screenerError: 'Screener down' };
        draw({ kind: 'ready' });
        const element = innerNodes().find(node => node.type?.name === 'InlineRefreshError');
        const banner = element.type(element.props);
        const style = Object.assign({}, ...[banner.props.style].flat(Infinity));
        expect(style.paddingHorizontal).toBe(spacing.base);
        for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
            expect(style[side]).toBeUndefined();
    });

    it('closes its table settings when the page is blocked, and keeps them shut', () => {
        draw({ kind: 'ready' });
        const columns = innerFind('SearchHeader').actions.find(
            (action: any) => action.key === 'columns'
        );
        columns.onPress();
        draw({ kind: 'ready' });
        expect(innerFind('TableViewSheet').visible).toBe(true);
        draw({ kind: 'loading' });
        expect(innerFind('TableViewSheet').visible).toBe(false);
        draw({ kind: 'ready' });
        expect(innerFind('TableViewSheet').visible).toBe(false);
    });
});

describe('the list beside its detail, on a window with room', () => {
    const unfolded = { width: 852, height: 883, fontScale: 1 };
    const rows = [3, 8].map(netuid => ({ netuid, subnet_name: `Subnet ${netuid}`, price: 0.01 }));
    let wrapper: ReactHookHarness<any>;
    const draw = () => {
        render();
        const element = backendPage();
        const saved = mockHarness;
        mockHarness = wrapper;
        const drawn = wrapper.render(() => element.type(element.props));
        mockHarness = saved;
        return drawn;
    };
    const choose = (drawn: any, netuid: number) => {
        const saved = mockHarness;
        mockHarness = wrapper;
        drawn.props.list.props.onChoose(rows.find(row => row.netuid === netuid));
        const next = wrapper.render();
        mockHarness = saved;
        return next;
    };

    beforeEach(() => {
        wrapper = new ReactHookHarness();
        mockWindow = unfolded;
        mockPortfolio = { ...mockPortfolio, subnetScreenerData: rows };
        mockRootState = undefined;
        mockListDetailOptions = undefined;
    });

    it('keeps one pane for the detailed table, whatever the window', () => {
        mockMode = 'pro';
        const drawn = draw();
        expect(drawn.props.twoPane).toBe(false);
        expect(mockListDetailOptions?.enabled).toBe(false);
    });

    it('asks for a subnet until one is chosen, then shows the list’s own row beside it', () => {
        mockDispatch.mockClear();
        let drawn = draw();
        expect(drawn.props.twoPane).toBe(true);
        // Nothing is chosen by index: a market list reorders with live prices.
        expect(drawn.props.detail.type).toBe('Screen');
        expect(drawn.props.detail.props.children.props.text).toBe('Choose a subnet');
        drawn = choose(drawn, 8);
        expect(drawn.props.detail.type).toBe('SubnetDetailBody');
        expect(drawn.props.detail.props.subnetData).toBe(rows[1]);
        expect(drawn.props.detail.props.inPane).toBe(true);
        // Beside the list the choice opens nothing over it.
        expect(mockDispatch).not.toHaveBeenCalled();
    });

    it('shows the subnet last chosen this session when the pane opens again', () => {
        choose(draw(), 3);
        wrapper = new ReactHookHarness();
        const drawn = draw();
        expect(drawn.props.detail.props.subnetData?.netuid).toBe(3);
    });

    it('keeps one pane on a phone, the page opening over the list, handed back on unfold', () => {
        mockWindow = { width: 390, height: 844, fontScale: 1 };
        mockDispatch.mockClear();
        mockOpened.mockClear();
        const drawn = draw();
        expect(drawn.props.twoPane).toBe(false);
        choose(drawn, 8);
        const pushed = mockDispatch.mock.calls[0][0];
        expect(pushed).toMatchObject({ type: 'PUSH', name: 'SubnetDetail' });
        expect(pushed.params.subnetData).toBe(rows[1]);
        // The list's own page: the second pane takes it back like the one a fold pushed.
        expect(mockOpened).toHaveBeenCalledWith(pushed.params.fromPane);
    });

    it('pushes the page with a token on a fold, and takes back that page with what stands over it', () => {
        draw();
        const options = mockListDetailOptions!;
        const token = options.open(rows[0])!;
        // A push: `navigate` would reuse a subnet page already on top.
        expect(mockDispatch).toHaveBeenCalledWith({
            type: 'PUSH',
            name: 'SubnetDetail',
            params: { subnetData: rows[0], fromPane: token },
        });
        expect(mockNavigate).not.toHaveBeenCalled();
        mockRootDispatch.mockClear();
        // A subnet page opened from elsewhere, and nothing the fold handed over: left alone.
        mockRootState = { index: 1, routes: [{ name: 'Tabs' }, { name: 'SubnetDetail' }] };
        options.close(token);
        expect(mockRootDispatch).not.toHaveBeenCalled();
        // The handed-over page on top: it goes.
        mockRootState = {
            index: 1,
            routes: [{ name: 'Tabs' }, { name: 'SubnetDetail', params: { fromPane: token } }],
        };
        options.close(token);
        expect(mockRootDispatch).toHaveBeenLastCalledWith({ type: 'POP', payload: { count: 1 } });
        // A page opened over it while folded (Savant, a deeper page): both go.
        mockRootState = {
            index: 2,
            routes: [
                { name: 'Tabs' },
                { name: 'SubnetDetail', params: { fromPane: token } },
                { name: 'SubnetDetail' },
            ],
        };
        options.close(token);
        expect(mockRootDispatch).toHaveBeenLastCalledWith({ type: 'POP', payload: { count: 2 } });
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('pushes nothing over a page that covers the list', () => {
        mockFocused = false;
        draw();
        expect(mockListDetailOptions!.open(rows[0])).toBeNull();
        expect(mockDispatch).not.toHaveBeenCalled();
    });
});
