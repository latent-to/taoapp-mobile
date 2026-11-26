/**
 * The subnet page wears the shared identity header: its logo, its name over its netuid and
 * symbol, pinned over its own ground.
 *
 * It acts only on answers to its current request: a chart or About read made
 * for another range, subnet or network never lands on the page in front — nor does its
 * failure — and a poll or a pull lands only on the chart it was made for. A custom endpoint's
 * session takes its charts and profiles with it when it is retired.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { NetworkCacheScope } from '@/src/lib/network-cache-scope';
import { spacing } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;
let mockScopes = 0;
const newScope = (customSessionId: string | null = null): NetworkCacheScope => ({
    generation: ++mockScopes,
    genesisHash: `0xg${mockScopes}`,
    backendIdentity: 'https://api',
    customSessionId,
    persistence: customSessionId ? 'memory-only' : 'persistent',
});
const mockState = {
    scope: newScope(),
    generation: 1,
    focused: false,
    subnet: null as any,
    initialTab: undefined as string | undefined,
};
/** What the page did, in order: the ground reading the band, and the scrolls it asked for. */
const mockOrder: string[] = [];
/** The features this network does not offer. */
let mockMissing: string[] = [];
type Pending = { resolve: (value: unknown) => void; reject: (cause: Error) => void; args: any };
const mockOhlc: Pending[] = [];
const mockAbout: Pending[] = [];
const mockGoBack = jest.fn();
const deferred = (list: Pending[], args: unknown) =>
    new Promise((resolve, reject) => list.push({ resolve, reject, args }));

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
    Animated: { ScrollView: 'AnimatedScroll', View: 'AnimatedView' },
    ScrollView: 'Scroll',
    View: 'View',
    Text: 'Text',
    StyleSheet: { create: (value: unknown) => value },
    RefreshControl: 'RefreshControl',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@react-navigation/native', () => ({
    useRoute: () => ({
        params: { subnetData: mockState.subnet ?? mockSubnet, initialTab: mockState.initialTab },
    }),
    useNavigation: () => ({
        goBack: mockGoBack,
        navigate: jest.fn(),
        setOptions: jest.fn(),
        addListener: () => () => undefined,
    }),
    useIsFocused: () => mockState.focused,
}));
const mockSubnet = { netuid: 5, subnet_name: 'Apex', symbol: 'α', price: 0.25 };
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: 'GestureRoot' }));
jest.mock('@/src/components/savant/savant-dock-state', () => ({ useSavantFootClearance: () => 0 }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenGround', () => ({
    GroundFill: 'GroundFill',
    StickyGround: 'StickyGround',
    StickyGroundHeader: 'StickyGroundHeader',
    useStickyGroundY: () => ({
        listRef: () => undefined,
        onStickyLayout: (event: any) => mockOrder.push(`ground ${event.nativeEvent.layout.y}`),
        onScroll: () => undefined,
        onListLayout: () => undefined,
        onAboveLayout: () => undefined,
        source: null,
    }),
}));
jest.mock('@/src/components/ui/SeparatorLine', () => ({
    SEPARATOR_WIDTH: 1,
    SeparatorLine: 'Line',
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ bottom: 0, top: 0 }),
}));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'IconButton' }));
jest.mock('@/src/components/ui/CurrencyToggleButton', () => ({ CurrencyToggleButton: 'Toggle' }));
jest.mock('@/src/components/ui/IdentityHeader', () => ({ IdentityHeader: 'IdentityHeader' }));
jest.mock('@/src/components/SubnetLogo', () => ({ SubnetLogo: 'Logo' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/SubnetAboutModal', () => ({ SubnetAboutModal: 'AboutModal' }));
jest.mock('@/src/hooks/use-subtensor', () => ({
    useSubtensor: () => ({ getSubnetIdentity: mockIdentity }),
}));
const mockIdentity = async () => null;
jest.mock('@/src/lib/subnet-owner-profile', () => ({
    readOwnerAbout: async () => ({ read: false }),
}));
jest.mock('@/src/components/SubnetAboutSummary', () => ({ SubnetAboutSummary: 'AboutSummary' }));
jest.mock('@/src/components/SubnetPriceChart', () => ({ SubnetPriceChart: 'PriceChart' }));
jest.mock('@/src/components/AlertsModal', () => ({ AlertsModal: 'AlertsModal' }));
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({ openSwap: jest.fn() }),
}));
jest.mock('@/src/components/ConnectWalletPrompt', () => ({ ConnectWalletPrompt: 'Connect' }));
jest.mock('@/src/components/subnet-detail', () => ({
    SocialTabContent: 'Social',
    HoldersTabContent: 'Holders',
    ValidatorsTabContent: 'Validators',
}));
jest.mock('@/src/components/ui/TransactionList', () => ({ TransactionList: 'Transactions' }));
jest.mock('@/src/backendless/NetworkUnavailable', () => ({ NetworkUnavailable: 'Unavailable' }));
jest.mock('@/src/backendless/features', () => ({
    offers: (_capabilities: unknown, feature: string) => !mockMissing.includes(feature),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: { accent: {}, text: {}, background: {}, status: {} } }),
    footerSafeBottom: () => 0,
    stackFontScale: 2,
}));
/** Off, every style sheet is empty; on, the app's own palette and layout build it. */
let mockAppStyles = false;
jest.mock('@/src/theme/styles-cache', () => ({
    memoStyles: (factory: (...args: object[]) => unknown) => () => {
        if (!mockAppStyles) return {};
        const theme = jest.requireActual('@/src/theme');
        return factory(theme.default, theme.appLayout);
    },
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchSubnetOhlc: (args: unknown) => deferred(mockOhlc, args),
    fetchSubnetAbout: (netuid: unknown) => deferred(mockAbout, netuid),
    fetchPriceSustainability: async () => [],
}));
jest.mock('@/src/lib/watchlist', () => ({
    loadSubnetWatchlist: async () => [],
    toggleSubnetWatchlist: jest.fn(),
}));
jest.mock('@/src/contexts/AlphaPricesContext', () => ({ useFastAlphaPrices: jest.fn() }));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({ taoUsdPrice: 400 }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({ fxNumber: 1, meta: { symbol: '$' } }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ activeWallet: null, address: null, isConnected: false }),
}));
jest.mock('@/src/hooks/useUsdToggle', () => ({
    useUsdToggle: () => ({ isUsdMode: false, toggleUsdMode: jest.fn() }),
}));
jest.mock('@/src/lib/currency-preference', () => ({ formatCompactTaoUsdPresentation: () => '' }));
jest.mock('@/src/lib/format-utils', () => ({ formatCompactNumber: () => '' }));
jest.mock('@/src/components/ui/SegmentedControl', () => ({ SegmentedControl: 'Segments' }));
jest.mock('@/src/hooks/useSigningRouteReach', () => ({ useSigningRouteReach: () => 'none' }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockState.generation, capabilities: {} }),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockState.scope,
    isNetworkCacheScopeActive: (scope: unknown) => scope === mockState.scope,
}));
jest.mock('@/src/lib/history-feeds', () => ({
    refreshSubnetLists: jest.fn(async () => undefined),
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));

const SubnetDetailPage = (require('../SubnetDetailPage') as typeof import('../SubnetDetailPage'))
    .default;
const { disposeCustomSessionCaches } = jest.requireActual(
    '@/src/lib/network-cache-scope'
) as typeof import('@/src/lib/network-cache-scope');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const find = (type: string) => walk(mockHarness.output).find(node => node.type === type)?.props;
const chart = () => find('PriceChart');
const about = () => find('AboutSummary');
// The route draws the page's body; both run in one render here, the body's hooks after the
// route's, as React would run them.
const render = () =>
    mockHarness.render(() => {
        const route = SubnetDetailPage() as any;
        return route.type(route.props);
    });
const points = (price: number) => [{ time_window_unix_ms: 1, close: price }];
const lastOhlc = () => mockOhlc[mockOhlc.length - 1];
/** A network switch: a new generation, a new verified scope. */
function switchNetwork() {
    mockState.generation += 1;
    mockState.scope = newScope();
    render();
}
let errors: jest.SpyInstance;

/** Idle moments the page asked for, run when the test says the JS thread is idle. */
const mockIdle: (() => void)[] = [];
const realIdle = {
    request: (global as any).requestIdleCallback,
    cancel: (global as any).cancelIdleCallback,
};
beforeAll(() => {
    (global as any).requestIdleCallback = (callback: () => void) => mockIdle.push(callback);
    (global as any).cancelIdleCallback = () => undefined;
});
afterAll(() => {
    (global as any).requestIdleCallback = realIdle.request;
    (global as any).cancelIdleCallback = realIdle.cancel;
});
beforeEach(async () => {
    mockAppStyles = false;
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    mockOhlc.length = 0;
    mockAbout.length = 0;
    mockIdle.length = 0;
    mockState.scope = newScope();
    mockState.generation += 1;
    mockState.focused = false;
    mockState.subnet = null;
    mockState.initialTab = undefined;
    mockOrder.length = 0;
    mockGoBack.mockClear();
    mockMissing = [];
    errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockHarness = new ReactHookHarness();
    render();
    await mockHarness.flush();
});
afterEach(() => {
    mockHarness.unmount();
    errors.mockRestore();
    jest.useRealTimers();
});

describe('the subnet page’s header', () => {
    it('shows its logo, its name over its netuid and symbol', () => {
        const header = find('IdentityHeader');
        expect(header).toMatchObject({
            title: 'Apex',
            titleTestID: 'SubnetDetailTitle',
            subtitle: 'SN5 · α',
        });
        expect(header.mark.type).toBe('Logo');
        expect(header.mark.props).toEqual({ netuid: 5, size: 'md' });
        header.onBack();
        expect(mockGoBack).toHaveBeenCalledTimes(1);
        // Pinned over its own ground, with its edge line drawn around the shared row.
        const kids = (node: any) =>
            [node.props?.children]
                .flat(Infinity)
                .filter(child => child && typeof child === 'object');
        const strip = walk(mockHarness.output).find(node =>
            kids(node).some(child => child.type === 'IdentityHeader')
        );
        expect(kids(strip).map(child => child.type)).toEqual([
            'GroundFill',
            'IdentityHeader',
            'Line',
        ]);
    });
});

describe('the subnet page’s figures', () => {
    it('keeps each figure off its cell’s edges, every one of them', async () => {
        mockAppStyles = true;
        render();
        await mockHarness.flush();
        const labels = [
            'Market cap',
            'FDV',
            '24H Volume',
            'Emission',
            'Liquidity',
            'TAO to sustain',
        ];
        const cells = walk(mockHarness.output).filter(node =>
            [node.props?.children]
                .flat()
                .some(
                    (child: any) => child?.type === 'Text' && labels.includes(child.props.children)
                )
        );
        expect(cells).toHaveLength(labels.length);
        for (const cell of cells) {
            const style = Object.assign({}, ...[cell.props.style].flat(Infinity).filter(Boolean));
            expect(style.paddingHorizontal).toBe(spacing.base);
            for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
                expect(style[side]).toBeUndefined();
        }
    });
});

describe('the subnet chart', () => {
    it('shows the range asked for, never a late answer for the range before', async () => {
        const week = lastOhlc();
        chart().onRangeChange('1M');
        render();
        const month = lastOhlc();
        expect(month).not.toBe(week);
        month.resolve({ data: points(2) });
        await mockHarness.flush();
        expect(chart().data).toEqual(points(2));
        week.resolve({ data: points(1) });
        await mockHarness.flush();
        expect(chart().data).toEqual(points(2));
    });

    it('drops an answer and a failure from before a network switch', async () => {
        const answered = lastOhlc();
        switchNetwork();
        const failed = lastOhlc();
        switchNetwork();
        const after = lastOhlc();
        expect(new Set([answered, failed, after]).size).toBe(3);
        // An answer read on a network left behind never lands.
        answered.resolve({ data: points(1) });
        await mockHarness.flush();
        expect(chart()).toMatchObject({ data: [], loading: true });
        // Nor does a failure: nothing said, still loading.
        failed.reject(new Error('old network'));
        await mockHarness.flush();
        expect(errors).not.toHaveBeenCalled();
        expect(chart().loading).toBe(true);
        after.resolve({ data: points(3) });
        await mockHarness.flush();
        expect(chart().data).toEqual(points(3));
        expect(chart().loading).toBe(false);
    });

    it('says a failure of its own request', async () => {
        lastOhlc().reject(new Error('backend down'));
        await mockHarness.flush();
        expect(errors).toHaveBeenCalledWith(
            '[SubnetDetail] Error fetching OHLC:',
            expect.any(Error)
        );
        expect(chart()).toMatchObject({ data: [], loading: false });
    });

    it('lands a poll only on the chart it was made for', async () => {
        mockState.focused = true;
        render();
        lastOhlc().resolve({ data: points(1) });
        await mockHarness.flush();
        chart().onRangeChange('1M');
        render();
        const monthLoad = lastOhlc();
        // The month's poll fires before its load has answered.
        jest.advanceTimersByTime(300_000);
        lastOhlc().resolve({ data: points(9) });
        await mockHarness.flush();
        expect(chart()).toMatchObject({ data: points(1), holding: true });
        monthLoad.resolve({ data: points(2) });
        await mockHarness.flush();
        expect(chart().data).toEqual(points(2));
    });

    it('lands a pull only on the chart it was made for', async () => {
        lastOhlc().resolve({ data: points(1) });
        await mockHarness.flush();
        void find('AnimatedScroll').refreshControl.props.onRefresh();
        const pull = mockOhlc.find(request => request !== mockOhlc[0])!;
        chart().onRangeChange('1M');
        render();
        pull.resolve({ data: points(7) });
        await mockHarness.flush();
        expect(chart().data).not.toEqual(points(7));
    });
});

describe('the chart’s period', () => {
    const DAY_MS = 86_400_000;
    /** The period a chart request asked for, read off the span it covers. */
    const periodOf = (request: Pending) =>
        ({ 1: '1D', 7: '1W', 30: '1M', 180: '6M', 365: 'ALL' })[
            Math.round((Date.parse(request.args.end) - Date.parse(request.args.start)) / DAY_MS)
        ];
    const pick = (range: string) => {
        chart().onRangeChange(range);
        render();
    };
    const answer = async (request: Pending, data: unknown[]) => {
        request.resolve({ data });
        await mockHarness.flush();
    };

    it('opens on a week, asked for and loading', () => {
        expect(chart()).toMatchObject({ range: '1W', loading: true, holding: false });
        expect(mockOhlc.map(periodOf)).toEqual(['1W']);
    });

    it('falls back to the day view when the week answers empty, with no frame of it empty', async () => {
        await answer(lastOhlc(), []);
        expect(chart()).toMatchObject({ range: '1D', loading: true, holding: false });
        expect(periodOf(lastOhlc())).toBe('1D');
        await answer(lastOhlc(), []);
        expect(chart()).toMatchObject({ range: '1D', data: [], loading: false });
    });

    it('decides only on a success: a failed week stays on the week', async () => {
        lastOhlc().reject(new Error('backend down'));
        await mockHarness.flush();
        expect(chart()).toMatchObject({ range: '1W', data: [], loading: false });
        expect(mockOhlc).toHaveLength(1);
    });

    it('keeps no empty answer: the week is asked again, a period with points is not', async () => {
        await answer(lastOhlc(), []);
        await answer(lastOhlc(), points(1));
        pick('1W');
        expect(periodOf(lastOhlc())).toBe('1W');
        expect(mockOhlc).toHaveLength(3);
        await answer(lastOhlc(), points(2));
        pick('1D');
        await mockHarness.flush();
        expect(mockOhlc).toHaveLength(3);
        expect(chart().data).toEqual(points(1));
    });

    it('keeps no empty pull either', async () => {
        await answer(lastOhlc(), points(1));
        void find('AnimatedScroll').refreshControl.props.onRefresh();
        await answer(lastOhlc(), []);
        expect(chart().data).toEqual([]);
        pick('1M');
        await answer(lastOhlc(), points(3));
        pick('1W');
        await mockHarness.flush();
        // The week kept from its load, not the empty pull over it.
        expect(chart().data).toEqual(points(1));
    });

    it.each(['network', 'subnet'])(
        'arms afresh on a new %s: back on the week, nothing shown yet, the fallback again',
        async change => {
            pick('1M');
            await answer(lastOhlc(), points(2));
            expect(chart()).toMatchObject({ range: '1M', loading: false });
            if (change === 'network') switchNetwork();
            else {
                mockState.subnet = { netuid: 6, subnet_name: 'Bolt', symbol: 'β', price: 0.5 };
                render();
            }
            await mockHarness.flush();
            expect(chart()).toMatchObject({ range: '1W', loading: true, holding: false });
            expect(periodOf(lastOhlc())).toBe('1W');
            await answer(lastOhlc(), []);
            expect(chart().range).toBe('1D');
        }
    );

    it('takes a tap on the lit chip for no choice', async () => {
        pick('1W');
        await answer(lastOhlc(), []);
        expect(chart().range).toBe('1D');
    });

    it('never moves a period the user picked', async () => {
        const week = lastOhlc();
        pick('1M');
        pick('1W');
        await answer(week, []);
        expect(chart()).toMatchObject({ range: '1W', data: [], loading: false });
    });

    it('holds the line on screen while the next period loads, so it can morph', async () => {
        await answer(lastOhlc(), points(1));
        expect(chart()).toMatchObject({ loading: false, holding: false });
        pick('1M');
        expect(chart()).toMatchObject({ data: points(1), loading: false, holding: true });
        await answer(lastOhlc(), points(2));
        expect(chart()).toMatchObject({ data: points(2), loading: false, holding: false });
    });

    it('loads rather than holds when no line is on screen', async () => {
        await answer(lastOhlc(), []);
        await answer(lastOhlc(), []);
        pick('1M');
        expect(chart()).toMatchObject({ loading: true, holding: false });
    });

    it('asks for a fresh chain price the moment the page is in front', () => {
        const { useFastAlphaPrices } = jest.requireMock('@/src/contexts/AlphaPricesContext');
        expect(useFastAlphaPrices).toHaveBeenLastCalledWith(false);
        mockState.focused = true;
        render();
        expect(useFastAlphaPrices).toHaveBeenLastCalledWith(true);
    });
});

describe('the other periods, read in the background', () => {
    const idle = () => {
        for (const run of mockIdle.splice(0)) run();
    };

    it('reads them one by one once the period picked is on screen', async () => {
        mockState.focused = true;
        render();
        const picked = lastOhlc().args;
        lastOhlc().resolve({ data: points(1) });
        await mockHarness.flush();
        idle();
        // Another period of the same subnet, not the one already on screen asked again.
        expect(lastOhlc().args).not.toBe(picked);
        expect(lastOhlc().args.netuid).toBe(picked.netuid);
        expect(lastOhlc().args.start).not.toBe(picked.start);
        const first = mockOhlc.length;
        lastOhlc().resolve({ data: points(1) });
        await mockHarness.flush();
        idle();
        expect(mockOhlc.length).toBe(first + 1);
    });

    it('stops once the network scope it read for is no longer active', async () => {
        mockState.focused = true;
        render();
        lastOhlc().resolve({ data: points(1) });
        await mockHarness.flush();
        idle();
        const asked = mockOhlc.length;
        mockState.scope = newScope();
        lastOhlc().resolve({ data: points(1) });
        await mockHarness.flush();
        idle();
        expect(mockOhlc.length).toBe(asked);
    });
});

describe('the subnet’s About', () => {
    it('drops an answer from before a network switch, and waits for its own', async () => {
        const before = mockAbout[mockAbout.length - 1];
        switchNetwork();
        const after = mockAbout[mockAbout.length - 1];
        before.resolve({ name: 'old network' });
        await mockHarness.flush();
        expect(about().aboutData).toBeNull();
        after.resolve({ name: 'this network' });
        await mockHarness.flush();
        expect(about()).toMatchObject({ aboutData: { name: 'this network' }, isLoading: false });
    });

    it('drops a failure from before a network switch, and keeps waiting for its own', async () => {
        const before = mockAbout[mockAbout.length - 1];
        switchNetwork();
        const after = mockAbout[mockAbout.length - 1];
        expect(after).not.toBe(before);
        before.reject(new Error('old network'));
        await mockHarness.flush();
        expect(errors).not.toHaveBeenCalled();
        expect(about()).toMatchObject({ aboutData: null, isLoading: true, error: null });
        after.resolve({ name: 'this network' });
        await mockHarness.flush();
        expect(about()).toMatchObject({
            aboutData: { name: 'this network' },
            isLoading: false,
            error: null,
        });
    });

    it('says a failure of its own request, and stops waiting', async () => {
        mockAbout[mockAbout.length - 1].reject(new Error('offline'));
        await mockHarness.flush();
        expect(errors).toHaveBeenCalledTimes(1);
        expect(about()).toMatchObject({
            aboutData: null,
            isLoading: false,
            error: 'Failed to load subnet information. Please try again later.',
        });
    });
});

describe('a custom endpoint’s session', () => {
    it('takes its charts and profiles with it when it is retired', async () => {
        mockHarness.unmount();
        mockState.scope = newScope('sess-retired');
        mockOhlc.length = 0;
        mockAbout.length = 0;
        mockHarness = new ReactHookHarness();
        render();
        await mockHarness.flush();
        lastOhlc().resolve({ data: points(4) });
        mockAbout[0].resolve({ name: 'kept' });
        await mockHarness.flush();

        // Opened again in the same session: both come from what was kept, nothing is asked.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        render();
        await mockHarness.flush();
        expect(mockOhlc).toHaveLength(1);
        expect(mockAbout).toHaveLength(1);
        expect(chart().data).toEqual(points(4));

        // Retired: opened again, both are asked for afresh.
        mockHarness.unmount();
        disposeCustomSessionCaches('sess-retired');
        mockHarness = new ReactHookHarness();
        render();
        await mockHarness.flush();
        expect(mockOhlc).toHaveLength(2);
        expect(mockAbout).toHaveLength(2);
    });
});

describe('the subnet page’s tabs', () => {
    const segments = () => find('Segments');
    const shown = () =>
        ['Social', 'Holders', 'Validators', 'Transactions'].filter(type => find(type));
    const choose = (tab: string) => {
        segments().onValueChange(tab);
        render();
    };

    it('speaks the segment shortened to fit by its full name', () => {
        expect(segments().tabs).toEqual([
            { label: 'Social', value: 'social' },
            { label: 'Holders', value: 'holders' },
            { label: 'Vals', value: 'validators', accessibilityLabel: 'Validators' },
            { label: 'Swaps', value: 'swaps' },
        ]);
    });

    it('keeps the Vals sort with the page, so switching tabs does not forget it', () => {
        choose('validators');
        expect(find('Validators').sort).toEqual({ key: 'stake', direction: 'desc' });
        find('Validators').onSort({ key: 'apy', direction: 'asc' });
        render();
        expect(find('Validators').sort).toEqual({ key: 'apy', direction: 'asc' });
        choose('social');
        expect(find('Validators')).toBeUndefined();
        choose('validators');
        expect(find('Validators').sort).toEqual({ key: 'apy', direction: 'asc' });
    });

    describe('opened on a named tab', () => {
        const scrollTo = jest.fn((to: { y: number }) => mockOrder.push(`scroll ${to.y}`));
        const scroll = () => find('AnimatedScroll');
        const bandLayout = (y: number) =>
            // The innermost box that lays out around the segments: the band itself.
            walk(mockHarness.output)
                .filter(
                    node =>
                        node.props?.onLayout &&
                        walk(node.props.children).some(child => child.type === 'Segments')
                )
                .pop()
                .props.onLayout({ nativeEvent: { layout: { y } } });
        async function open(initialTab?: string) {
            mockHarness.unmount();
            mockState.initialTab = initialTab;
            mockHarness = new ReactHookHarness();
            render();
            await mockHarness.flush();
            scroll().ref({ scrollTo });
            scrollTo.mockClear();
        }

        it('shows that tab and follows its band, after the ground reads the band’s place', async () => {
            await open('validators');
            expect(shown()).toEqual(['Validators']);
            expect(segments().activeValue).toBe('validators');
            bandLayout(640);
            expect(mockOrder).toEqual(['ground 640', 'scroll 640']);
            expect(scrollTo).toHaveBeenLastCalledWith({ y: 640, animated: false });
            // The blocks above land and move the band: it is followed there.
            bandLayout(700);
            scroll().onContentSizeChange();
            expect(scrollTo.mock.calls.map(([to]) => to.y)).toEqual([640, 700, 700]);
        });

        it('lets the hand own the position once the person scrolls', async () => {
            await open('validators');
            bandLayout(640);
            scroll().onScrollBeginDrag();
            bandLayout(700);
            scroll().onContentSizeChange();
            expect(scrollTo).toHaveBeenCalledTimes(1);
            // The ground still reads every place of the band.
            expect(mockOrder).toEqual(['ground 640', 'scroll 640', 'ground 700']);
        });

        it('opens on Social and stays at the top when no tab is named', async () => {
            await open(undefined);
            expect(shown()).toEqual(['Social']);
            bandLayout(640);
            scroll().onContentSizeChange();
            expect(scrollTo).not.toHaveBeenCalled();
            expect(mockOrder).toEqual(['ground 640']);
        });
    });
});

describe('the subnet’s backend tabs', () => {
    const TABS = ['social', 'holders', 'validators', 'swaps'];
    const drawn = () => ['Social', 'Holders', 'Validators', 'Transactions'].filter(find);

    it('draws each tab where the network serves subnet analytics', () => {
        expect(find('Unavailable')).toBeUndefined();
        for (const [index, tab] of TABS.entries()) {
            find('Segments').onValueChange(tab);
            render();
            expect(drawn()).toEqual([['Social', 'Holders', 'Validators', 'Transactions'][index]]);
        }
    });

    it('labels every tab as unavailable off such a network, instead of mounting its feed', () => {
        mockMissing = ['subnetAnalytics'];
        render();
        for (const tab of TABS) {
            find('Segments').onValueChange(tab);
            render();
            expect(find('Unavailable')).toEqual({ feature: 'subnetAnalytics' });
            expect(drawn()).toEqual([]);
        }
    });
});
