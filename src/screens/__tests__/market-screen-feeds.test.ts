/**
 * The Metrics page waits under its overlay until every feed has settled on this network; a
 * blocked page closes its sheets; a feed that failed says so in place with Retry and its cell
 * opens nothing; a refresh that failed over figures still shown says so above them; and the
 * Fear & Greed history read for one network never lands on another.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { NetworkCacheScope } from '@/src/lib/network-cache-scope';
import { spacing } from '@/src/theme';

let mockHarness: ReactHookHarness<any>;
type Pending = { resolve: (value: unknown) => void; reject: (cause: Error) => void };
const mockCalls: Record<string, Pending[]> = {};
const mockFetch = (name: string) =>
    new Promise((resolve, reject) => (mockCalls[name] ??= []).push({ resolve, reject }));
let mockScopeCount = 0;
let mockScrollListener: ((event: unknown) => void) | undefined;
const newScope = (): NetworkCacheScope => ({
    generation: ++mockScopeCount,
    genesisHash: `0xm${mockScopeCount}`,
    backendIdentity: 'https://api',
    customSessionId: null,
    persistence: 'persistent',
});
const mockState = { scope: newScope(), generation: 1 };
const mockNavigate = jest.fn();
let mockDiscussions = {
    pageSource: { hasVisibleSource: true, liveLoading: false, liveReadFailed: false },
    header: null,
    items: [],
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
    Animated: { ScrollView: 'AnimatedScroll', View: 'AnimatedView' },
    Platform: { OS: 'ios' },
    RefreshControl: 'RefreshControl',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxNumber: 1,
        meta: jest.requireActual('@/src/lib/fiat-currencies').USD_META,
    }),
}));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/ScreenGround', () => ({
    StickyGround: 'StickyGround',
    StickyGroundHeader: 'StickyGroundHeader',
    useStickyGroundY: (options?: { listener?: (event: unknown) => void }) => ({
        listener: (mockScrollListener = options?.listener),
        listRef: { current: null },
        onListLayout: () => undefined,
        onAboveLayout: () => undefined,
        onScroll: () => undefined,
        source: null,
    }),
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('@/src/hooks/useAppForeground', () => ({ useAppForeground: jest.fn() }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({
        colors: { trend: {}, accent: {}, text: {}, background: {}, status: {} },
    }),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/AskSavantBar', () => ({
    AskSavantBar: 'AskSavantBar',
    useSavantFootClearance: () => 0,
}));
jest.mock('@/src/components/ui/PinnedHeaderBand', () => ({ PinnedHeaderBand: 'PinnedBand' }));
jest.mock('@/src/components/TaoPriceChart', () => ({ TaoPriceChart: 'TaoPriceChart' }));
jest.mock('@/src/components/TaoMarketStats', () => ({ TaoMarketStats: 'TaoMarketStats' }));
jest.mock('@/src/components/community/TrendingDiscussionsSection', () => ({
    useTrendingDiscussions: () => mockDiscussions,
}));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/MetricRow', () => ({
    MetricRow: 'MetricRow',
    MetricTile: 'MetricTile',
    MiniSparkline: 'MiniSparkline',
}));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/components/MacroAnalyticsCards', () => ({ MacroAnalyticsCards: 'MacroCards' }));
jest.mock('@/src/components/community/FearGreedModalContent', () => ({
    FearGreedModalContent: 'FearGreedContent',
}));
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchCurrentFearGreedIndex: () => mockFetch('fearGreed'),
    fetchCurrentTaoMetricsStrict: () => mockFetch('metrics'),
    fetchFearGreedIndex: () => mockFetch('fearGreedHistory'),
    fetchHistoricalTaoPrice: () => mockFetch('price'),
    fetchOverviewAnalytics: () => mockFetch('macro'),
    fetchBasketStats: () => mockFetch('baskets'),
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
/** Off, every style sheet is empty; on, the app's own palette and layout build it. */
let mockAppStyles = false;
jest.mock('@/src/theme/styles-cache', () => ({
    memoStyles: (factory: (...args: object[]) => unknown) => () => {
        if (!mockAppStyles) return {};
        const theme = jest.requireActual('@/src/theme');
        return factory(theme.default, theme.appLayout);
    },
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockState.generation }),
}));
jest.mock('@/src/lib/last-good-cache', () => ({
    createLastGoodCache: () => ({ load: async () => null, store: async () => undefined }),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockState.scope,
    isNetworkCacheScopeActive: (scope: unknown) => scope === mockState.scope,
}));

const { MarketScreen } = require('../MarketScreen') as typeof import('../MarketScreen');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children), ...walk(node.props?.actions)];
}
const nodes = () => walk(mockHarness.output);
const tile = (testID: string) =>
    nodes().find(node => node.type === 'MetricTile' && node.props.testID === testID)!.props;
const overlay = () => nodes().find(node => node.type === 'LoadingState')!.props;
const sheet = (title: string) =>
    nodes().find(node => node.type === 'BottomModal' && node.props.title === title)!.props;
const inlineErrors = () =>
    nodes()
        .filter(node => typeof node.type === 'function' && node.type.name === 'InlineFeedError')
        .map(node => node.props.label);
const render = () => mockHarness.render(() => MarketScreen());
const last = (name: string) => mockCalls[name][mockCalls[name].length - 1];
const METRICS = { price: 400, market_cap: 1, volume: 1 };

/** Every feed answers its newest request. */
async function settleAll() {
    last('fearGreed').resolve({ fear_greed_index: 50, sentiment: 'Neutral', timestamp: 't' });
    last('metrics').resolve(METRICS);
    last('price').resolve({ data: [{ timestamp: '2026-11-01', price: 390 }] });
    last('macro').resolve({ data: [{ timestamp: '2026-11-01', sum_price: 2 }] });
    last('baskets').resolve([]);
    await mockHarness.flush();
}

beforeEach(async () => {
    mockAppStyles = false;
    for (const key of Object.keys(mockCalls)) delete mockCalls[key];
    mockState.scope = newScope();
    mockState.generation += 1;
    mockDiscussions = {
        pageSource: { hasVisibleSource: true, liveLoading: false, liveReadFailed: false },
        header: null,
        items: [],
    };
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockHarness = new ReactHookHarness();
    render();
    await mockHarness.flush();
});
afterEach(() => {
    mockHarness.unmount();
    jest.restoreAllMocks();
});

describe('the Metrics page', () => {
    it('waits under its overlay until every feed has settled', async () => {
        expect(overlay()).toMatchObject({ mode: 'overlay', status: 'loading' });
        last('metrics').resolve(METRICS);
        await mockHarness.flush();
        expect(overlay().status).toBe('loading');
        await settleAll();
        expect(overlay().status).toBe('ready');
    });

    it('closes every sheet once the page waits again, and keeps them shut', async () => {
        await settleAll();
        tile('TAOPrice').onPress();
        tile('MacroAnalytics').onPress();
        tile('FearGreedIndex').onPress();
        render();
        expect(sheet('TAO/USD').visible).toBe(true);
        expect(sheet('Macro Analytics').visible).toBe(true);
        // A network switch: the page waits on the new network's feeds.
        mockState.generation += 1;
        mockState.scope = newScope();
        render();
        await mockHarness.flush();
        expect(overlay().status).toBe('loading');
        expect(sheet('TAO/USD').visible).toBe(false);
        expect(sheet('Macro Analytics').visible).toBe(false);
        await settleAll();
        expect(sheet('TAO/USD').visible).toBe(false);
        expect(sheet('Macro Analytics').visible).toBe(false);
    });

    it('pins the price once its row scrolls away, a live button only once the page is ready', async () => {
        const scrollAway = () => {
            mockScrollListener!({ nativeEvent: { contentOffset: { y: 10 } } });
            render();
        };
        const pinned = () =>
            nodes().find(
                node => node.type === 'Touch' && node.props.accessibilityLabel === 'TAO price'
            )?.props;
        last('metrics').resolve(METRICS);
        await mockHarness.flush();
        scrollAway();
        expect(overlay().status).toBe('loading');
        expect(pinned()).toMatchObject({ disabled: true, accessibilityState: { disabled: true } });
        pinned().onPress();
        render();
        expect(sheet('TAO/USD').visible).toBe(false);

        await settleAll();
        scrollAway();
        // The tap made while it waited opened nothing, now either.
        expect(sheet('TAO/USD').visible).toBe(false);
        expect(pinned()).toMatchObject({
            disabled: false,
            accessibilityState: { disabled: false },
        });
        pinned().onPress();
        render();
        expect(sheet('TAO/USD').visible).toBe(true);
    });

    it('says a failed feed in its cell with Retry, and the cell opens nothing', async () => {
        last('fearGreed').reject(new Error('down'));
        last('metrics').reject(new Error('down'));
        last('price').resolve({ data: [] });
        last('macro').reject(new Error('down'));
        last('baskets').resolve([]);
        await mockHarness.flush();
        for (const id of ['TAOPrice', 'FearGreedIndex', 'MacroAnalytics']) {
            expect(tile(id).onPress).toBeUndefined();
            expect(tile(id).unavailableState).toMatchObject({ label: 'Unavailable' });
        }
        const before = mockCalls.metrics.length;
        tile('TAOPrice').unavailableState.onRetry();
        expect(mockCalls.metrics.length).toBe(before + 1);
    });

    it('says a failed refresh above the figures it keeps, and lets the price sheet go', async () => {
        await settleAll();
        tile('TAOPrice').onPress();
        render();
        expect(sheet('TAO/USD').visible).toBe(true);
        void nodes()
            .find(node => node.type === 'AnimatedScroll')!
            .props.refreshControl.props.onRefresh();
        last('metrics').reject(new Error('down'));
        last('fearGreed').reject(new Error('down'));
        last('price').resolve({ data: [{ timestamp: '2026-11-01', price: 390 }] });
        last('macro').resolve({ data: [{ timestamp: '2026-11-01', sum_price: 2 }] });
        last('baskets').resolve([]);
        await mockHarness.flush();
        expect(inlineErrors()).toEqual(
            expect.arrayContaining([
                'Current price refresh failed.',
                'Fear & Greed refresh failed.',
            ])
        );
        expect(tile('TAOPrice').unavailableState).toBeUndefined();
        expect(tile('TAOPrice').onPress).toBeUndefined();
        expect(sheet('TAO/USD').visible).toBe(false);
    });

    it('drops a Fear & Greed history read on another network', async () => {
        await settleAll();
        tile('FearGreedIndex').onPress();
        render();
        await mockHarness.flush();
        const read = last('fearGreedHistory');
        mockState.generation += 1;
        mockState.scope = newScope();
        render();
        read.resolve([{ timestamp: '2026-11-01', value: 70 }]);
        await settleAll();
        tile('FearGreedIndex').onPress();
        render();
        await mockHarness.flush();
        const history = () => nodes().find(node => node.type === 'FearGreedContent')!.props.history;
        expect(history()).toEqual([]);
        // This network's own read lands.
        last('fearGreedHistory').resolve([{ timestamp: '2026-11-02', value: 40 }]);
        await mockHarness.flush();
        expect(history()).toEqual([{ timestamp: '2026-11-02', value: 40 }]);
    });
});

describe('the Metrics page’s frame', () => {
    const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

    it('titles itself with the screen header, pinned in the band', () => {
        const band = nodes().find(node => node.type === 'PinnedBand')!;
        expect(band.props.children.type).toBe('Header');
        expect(band.props.children.props).toMatchObject({
            title: 'Metrics',
            testID: 'MarketTitle',
        });
    });

    it('starts its figures right under the band: their own weight needs no gap', async () => {
        mockAppStyles = true;
        render();
        await settleAll();
        const scroll = nodes().find(node => node.type === 'AnimatedScroll')!.props;
        const above = [scroll.children].flat()[0];
        const figures = [above.props.children].flat()[0];
        const style = flat(figures.props.style);
        for (const side of [
            'paddingTop',
            'marginTop',
            'paddingVertical',
            'marginVertical',
            'padding',
            'margin',
        ])
            expect(style[side] ?? 0).toBe(0);
        expect(flat(scroll.contentContainerStyle).paddingTop ?? 0).toBe(0);
    });

    it('keeps the words of a failed refresh off its banner’s edges', async () => {
        mockAppStyles = true;
        render();
        await settleAll();
        void nodes()
            .find(node => node.type === 'AnimatedScroll')!
            .props.refreshControl.props.onRefresh();
        last('metrics').reject(new Error('down'));
        last('fearGreed').resolve({ fear_greed_index: 50, sentiment: 'Neutral', timestamp: 't' });
        last('price').resolve({ data: [{ timestamp: '2026-11-01', price: 390 }] });
        last('macro').resolve({ data: [{ timestamp: '2026-11-01', sum_price: 2 }] });
        last('baskets').resolve([]);
        await mockHarness.flush();
        const element = nodes().find(
            node => typeof node.type === 'function' && node.type.name === 'InlineFeedError'
        )!;
        const style = flat(element.type(element.props).props.style);
        expect(style.paddingHorizontal).toBe(spacing.base);
        for (const side of ['paddingLeft', 'paddingRight', 'paddingStart', 'paddingEnd'])
            expect(style[side]).toBeUndefined();
    });
});

describe('a range on its way', () => {
    const priceChart = () => nodes().find(node => node.type === 'TaoPriceChart')!.props;
    const switchNetwork = async () => {
        mockState.generation += 1;
        mockState.scope = newScope();
        render();
        await mockHarness.flush();
    };

    it('holds the cells and the price chart’s line by the network, not by the range', async () => {
        await settleAll();
        const owner = priceChart().holdIdentity;
        priceChart().onRangeChange('1M');
        render();
        await mockHarness.flush();
        expect(priceChart().holdIdentity).toBe(owner);
        expect(tile('TAOPrice')).toMatchObject({ holding: true, isLoading: false });
        expect(tile('MacroAnalytics')).toMatchObject({ holding: true, isLoading: false });
    });

    it('holds nothing read on another network', async () => {
        await settleAll();
        const owner = priceChart().holdIdentity;
        await switchNetwork();
        expect(priceChart().holdIdentity).not.toBe(owner);
        // This network's own figures answer; its price and macro history are on their way.
        last('fearGreed').resolve({ fear_greed_index: 50, sentiment: 'Neutral', timestamp: 't' });
        last('metrics').resolve(METRICS);
        last('baskets').resolve([]);
        await mockHarness.flush();
        expect(tile('TAOPrice')).toMatchObject({ holding: false, isLoading: true });
        expect(tile('MacroAnalytics')).toMatchObject({ holding: false, isLoading: true });
    });
});
