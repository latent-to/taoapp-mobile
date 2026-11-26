import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
let mockScale = 1;
let mockDeferRN = false;
let mockRNQueue: (() => void)[] = [];
let mockAnimation:
    { target: number; duration: number; finish: (done: boolean) => void } | undefined;
const mockOpen = jest.fn();
const mockListeners: Record<string, (value: any) => void> = {};
/** How the system answers a read; a test may hold the answer back. */
let mockRead: () => Promise<boolean> = async () => false;
function mockGesture() {
    const handlers: any = {};
    const gesture: any = { handlers };
    for (const name of [
        'enabled',
        'activeOffsetX',
        'failOffsetY',
        'onStart',
        'onUpdate',
        'onEnd',
        'onFinalize',
    ])
        gesture[name] = (value: unknown) => {
            handlers[name] = value;
            return gesture;
        };
    return gesture;
}
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    memo: (fn: any) => fn,
    useState: (v: any) => mockHarness.useState(v),
    useRef: (v: any) => mockHarness.useRef(v),
    useMemo: (fn: any, deps: any) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: any, deps: any) => mockHarness.useCallback(fn, deps),
    useEffect: (fn: any, deps: any) => mockHarness.useEffect(fn, deps),
    // The shared accessibility store, run for real over the mocked AccessibilityInfo.
    useSyncExternalStore: (subscribe: any, get: any) => {
        const [, bump] = mockHarness.useState(0);
        mockHarness.useEffect(() => subscribe(() => bump((n: number) => n + 1)), [subscribe]);
        return get();
    },
}));
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    TouchableOpacity: 'TouchableOpacity',
    StyleSheet: { create: (x: any) => x },
    useWindowDimensions: () => ({ fontScale: mockScale }),
    AccessibilityInfo: {
        isReduceMotionEnabled: () => mockRead(),
        isScreenReaderEnabled: () => mockRead(),
        announceForAccessibility: jest.fn(),
        addEventListener: (event: string, fn: any) => {
            mockListeners[event] = fn;
            return { remove: jest.fn() };
        },
    },
    AppState: {
        addEventListener: (_: string, fn: any) => {
            mockListeners.app = fn;
            return { remove: jest.fn() };
        },
    },
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    useSharedValue: (value: unknown) => mockHarness.useRef({ value }).current,
    useAnimatedStyle: (fn: any) => fn(),
    cancelAnimation: () => {},
    withTiming: (value: number, config: any, finish: any) => {
        mockAnimation = { target: value, duration: config.duration, finish };
        return value;
    },
}));
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: any, ...args: any[]) => {
        if (mockDeferRN) mockRNQueue.push(() => fn(...args));
        else fn(...args);
    },
    scheduleOnUI: (fn: any) => fn(),
}));
jest.mock('react-native-gesture-handler', () => ({
    Gesture: { Pan: mockGesture },
    GestureDetector: 'Detector',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/SubnetLogo', () => ({
    SubnetLogo: 'Logo',
    SUBNET_LOGO_DIMENSIONS: { sm: { width: 16, height: 16 } },
}));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'Amount' }));
/** The app's own style sheets, each built once from its palette and layout, as the app caches them. */
const mockSheets: Record<string, object>[] = [];
jest.mock('@/src/theme/styles-cache', () => ({
    memoStyles: (factory: (...args: object[]) => Record<string, object>) => {
        let sheet: Record<string, object> | undefined;
        return () => {
            if (!sheet) {
                const theme = jest.requireActual('@/src/theme');
                sheet = factory(theme.default, theme.appLayout);
                mockSheets.push(sheet);
            }
            return sheet;
        };
    },
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({
        colors: {
            text: { secondary: 'neutral' },
            status: { success: 'up', error: 'down' },
            accent: { primary: 'accent' },
        },
    }),
}));
let { MarketHighlights } = require('../ui/MarketHighlights');
const row = {
    netuid: 1,
    subnet_name: 'Test',
    price_1d_pct_change: -2,
    emission_pct: 3,
    total_volume_tao_1d: 10,
};
const props = {
    subnets: [row],
    listed: [row],
    fiat: { symbol: '$' },
    fxNumber: 1,
    isUsdMode: false,
    taoUsdPrice: 100,
    onOpen: mockOpen,
};
function elements(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(elements);
    return [node, ...elements(node.props?.children)];
}
const find = (id: string) => elements(mockHarness.output).find(x => x.props?.testID === id);
const slots = () =>
    elements(mockHarness.output).filter(x => x.type?.name === 'RankingSlot' && !x.props.title);
const selected = () =>
    slots()
        .filter(x => x.props.visible)
        .map(x => x.props.category);
const pan = () => mockHarness.output.props.gesture.handlers;
const settle = () => {
    mockAnimation!.finish(true);
    mockHarness.render();
};
let renderCarousel: () => any;
function mountCarousel() {
    mockHarness = new ReactHookHarness();
    const outer = mockHarness.render(() => MarketHighlights(props));
    const child = elements(outer).find(x => x.type?.name === 'RankingCarousel');
    mockHarness.unmount();
    mockHarness = new ReactHookHarness();
    renderCarousel = () => child.type(child.props);
    mockHarness.render(renderCarousel);
    find('market-rankings').props.onLayout({ nativeEvent: { layout: { width: 386 } } });
}
beforeEach(async () => {
    mockRead = async () => false;
    mockScale = 1;
    mockDeferRN = false;
    mockRNQueue = [];
    mockOpen.mockClear();
    mockAnimation = undefined;
    mountCarousel();
    await mockHarness.flush();
});
afterEach(() => mockHarness.unmount());
it('wraps in both directions and accepts only one rapid arrow request', () => {
    expect(selected()).toEqual([0, 1]);
    const next = find('rankings-next').props.onPress;
    next();
    next();
    next();
    expect(mockAnimation!.target).toBe(1);
    settle();
    expect(selected()).toEqual([1, 2]);
    find('rankings-previous').props.onPress();
    settle();
    find('rankings-previous').props.onPress();
    settle();
    expect(selected()).toEqual([0, 3]);
});
it('a cancelled pan returns to the same category; dragging cannot open a subnet', () => {
    const open = elements(slots()[0]).find(x => x.type === 'TouchableOpacity').props.onPress;
    pan().onStart();
    pan().onUpdate({ translationX: -150 });
    open();
    expect(mockOpen).not.toHaveBeenCalled();
    pan().onFinalize();
    expect(mockAnimation!.target).toBe(0);
    settle();
    expect(selected()).toEqual([0, 1]);
    open();
    expect(mockOpen).toHaveBeenCalledWith(row);
});
it('completed swipes move one category and settle hidden columns out of accessibility', () => {
    pan().onStart();
    pan().onUpdate({ translationX: -120 });
    pan().onEnd({ translationX: -120, velocityX: 0 }, true);
    pan().onFinalize();
    settle();
    expect(selected()).toEqual([1, 2]);
    const hidden = slots().find(x => x.props.category === 0);
    const view = hidden.type(hidden.props);
    expect(view.props.pointerEvents).toBe('none');
    expect(view.props.accessibilityElementsHidden).toBe(true);
});
it('invalidates an in-flight completion on resize and preserves the settled category', () => {
    find('rankings-next').props.onPress();
    const old = mockAnimation!;
    find('market-rankings').props.onLayout({ nativeEvent: { layout: { width: 320 } } });
    mockHarness.render();
    old.finish(true);
    mockHarness.render();
    expect(selected()).toEqual([0]);
    find('rankings-next').props.onPress();
    settle();
    expect(selected()).toEqual([1]);
});
it('uses one readable column with large text and disables custom pan for screen readers', () => {
    mockScale = 1.5;
    mockHarness.render();
    expect(selected()).toEqual([0]);
    mockListeners.screenReaderChanged(true);
    mockHarness.render();
    expect(pan().enabled).toBe(false);
    find('rankings-next').props.onPress();
    settle();
    expect(selected()).toEqual([1]);
});
it('stacks the market totals into one column at large text, side by side below it', () => {
    // Each style an element wears, named by the entry of the app's sheets it is.
    const styleNames = (node: any) =>
        [node.props.style]
            .flat()
            .filter(Boolean)
            .map(
                (style: object) =>
                    mockSheets
                        .flatMap(sheet => Object.entries(sheet))
                        .find(([, entry]) => entry === style)?.[0]
            );
    const totals = (scale: number) => {
        mockScale = scale;
        const band = new ReactHookHarness<any>();
        const drawn = elements(band.render(() => MarketHighlights(props)));
        band.unmount();
        const bar = drawn.find(node => styleNames(node).includes('metricsBar'));
        const blocks = drawn
            .filter(node => node.type?.name === 'MarketMetric')
            .map(metric => metric.type(metric.props));
        return { bar: styleNames(bar), blocks: blocks.map(styleNames) };
    };
    expect(totals(1.3)).toEqual({
        bar: ['metricsBar', 'stacked'],
        blocks: [
            ['metricBlock', 'stackedBlock'],
            ['metricBlock', 'stackedBlock'],
        ],
    });
    expect(totals(1.2)).toEqual({
        bar: ['metricsBar'],
        blocks: [['metricBlock'], ['metricBlock']],
    });
});
it('backgrounding cancels a pending navigation instead of replaying it on return', () => {
    find('rankings-next').props.onPress();
    const old = mockAnimation!;
    mockListeners.app('background');
    old.finish(true);
    mockHarness.render();
    expect(selected()).toEqual([0, 1]);
});

it('ignores a queued start after a resize instead of leaving the buttons disabled', () => {
    mockDeferRN = true;
    find('rankings-next').props.onPress();
    find('market-rankings').props.onLayout({ nativeEvent: { layout: { width: 360 } } });
    mockHarness.render();
    mockRNQueue.forEach(fn => fn());
    mockHarness.render();
    expect(find('rankings-next').props.disabled).toBe(false);
    expect(selected()).toEqual([0, 1]);
});
it('honors Reduce Motion changes without losing arrow navigation', () => {
    mockListeners.reduceMotionChanged(true);
    mockHarness.render();
    find('rankings-next').props.onPress();
    expect(mockAnimation!.duration).toBe(0);
    settle();
    expect(selected()).toEqual([1, 2]);
});
it('ignores completion and queued callbacks after unmount', () => {
    mockDeferRN = true;
    find('rankings-next').props.onPress();
    const old = mockAnimation!;
    mockHarness.unmount();
    expect(() => {
        old.finish(true);
        mockRNQueue.forEach(fn => fn());
    }).not.toThrow();
});
it.each(['reduceMotionChanged', 'screenReaderChanged'])(
    'drops a transition under way when the system changes %s',
    event => {
        find('rankings-next').props.onPress();
        const old = mockAnimation!;
        mockListeners[event](true);
        mockHarness.render();
        old.finish(true);
        mockHarness.render();
        expect(selected()).toEqual([0, 1]);
        expect(find('rankings-next').props.disabled).toBe(false);
    }
);
it('keeps a transition through an answer that changes nothing', () => {
    find('rankings-next').props.onPress();
    const old = mockAnimation!;
    mockListeners.reduceMotionChanged(false);
    mockHarness.render();
    old.finish(true);
    mockHarness.render();
    expect(selected()).toEqual([1, 2]);
});
it("does not drop a transition for the system's first answer, only for a change", async () => {
    mockHarness.unmount();
    // A fresh app: the accessibility store has not heard from the system yet.
    const held: Array<(value: boolean) => void> = [];
    mockRead = () => new Promise<boolean>(resolve => held.push(resolve));
    jest.isolateModules(() => {
        ({ MarketHighlights } = require('../ui/MarketHighlights'));
    });
    mountCarousel();
    mockHarness.render();
    find('rankings-next').props.onPress();
    const old = mockAnimation!;
    expect(held).toHaveLength(2);
    held.forEach(answer => answer(false));
    await mockHarness.flush();
    old.finish(true);
    mockHarness.render();
    expect(selected()).toEqual([1, 2]);
});

it('starts its band right under the page’s pinned band, loading or loaded: its weight needs no gap', () => {
    for (const loading of [false, true]) {
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        const band = mockHarness.render(() => MarketHighlights({ ...props, loading }));
        const container = loading ? band.props.container : band.props.style;
        const style = Object.assign({}, ...[container].flat(Infinity));
        for (const side of [
            'paddingTop',
            'marginTop',
            'paddingVertical',
            'marginVertical',
            'padding',
            'margin',
        ])
            expect(style[side] ?? 0).toBe(0);
    }
});
