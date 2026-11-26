import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
const mockStart = jest.fn();
let mockReducedMotion = false;
/** What the toast told its pan responder to do with a finger. */
let mockPan: any = {};
const mockAnimation = () => ({
    start: (cb?: () => void) => {
        mockStart();
        cb?.();
    },
});
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble()
);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useState: (v: unknown) => mockHarness.useState(v),
    useEffect: (f: () => void, d: readonly unknown[]) => mockHarness.useEffect(f, d),
}));
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    StyleSheet: { create: (v: unknown) => v },
    PanResponder: {
        create: (config: unknown) => {
            mockPan = config;
            return { panHandlers: {} };
        },
    },
    Animated: {
        Value: class {
            value: number;
            constructor(value: number) {
                this.value = value;
            }
            setValue(value: number) {
                this.value = value;
            }
        },
        View: 'Animated',
        parallel: mockAnimation,
        timing: mockAnimation,
        spring: mockAnimation,
    },
}));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => mockReducedMotion }));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 62, bottom: 34 }),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').getModeLayout(),
}));
const { Toast } = require('../Toast');
let props: any;
const render = () => mockHarness.render(() => Toast(props));
beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(1000);
    mockStart.mockClear();
    mockReducedMotion = false;
    mockHarness = new ReactHookHarness();
    props = {
        visible: true,
        message: 'Copied',
        duration: 2500,
        expiresAt: 3500,
        onHide: jest.fn(),
    };
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
});
it('same-toast rerenders do not restart entrance or extend its deadline', () => {
    render();
    expect(mockStart).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1000);
    render();
    render();
    expect(mockStart).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1499);
    expect(props.onHide).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(props.onHide).toHaveBeenCalledTimes(1);
});
it('a new native-window mount uses the original absolute deadline', () => {
    render();
    jest.advanceTimersByTime(1000);
    mockHarness.unmount();
    mockHarness = new ReactHookHarness();
    render();
    jest.advanceTimersByTime(1499);
    expect(props.onHide).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(props.onHide).toHaveBeenCalledTimes(1);
});
it('direct callers without a deadline retain duration and loading semantics', () => {
    delete props.expiresAt;
    props.loading = true;
    render();
    jest.advanceTimersByTime(10000);
    expect(props.onHide).not.toHaveBeenCalled();
    props = { ...props, loading: false };
    render();
    jest.advanceTimersByTime(2500);
    expect(props.onHide).toHaveBeenCalledTimes(1);
});

describe('the toast under Reduce Motion', () => {
    /** Where the toast stands now: its offsets and how much of it shows. */
    const stands = () => {
        const card = mockHarness.output.props.children;
        const [{ translateY }, { translateX }] = card.props.style[1].transform;
        return {
            y: translateY.value,
            x: translateX.value,
            opacity: card.props.style[1].opacity.value,
        };
    };
    beforeEach(() => {
        mockReducedMotion = true;
        render();
    });

    it('lands shown on entry, and jumps away on its deadline, still reporting onHide', () => {
        expect(mockStart).not.toHaveBeenCalled();
        expect(stands()).toEqual({ y: 0, x: 0, opacity: 1 });
        jest.advanceTimersByTime(2500);
        expect(mockStart).not.toHaveBeenCalled();
        expect(props.onHide).toHaveBeenCalledTimes(1);
        expect(stands()).toEqual({ y: -100, x: 0, opacity: 0 });
    });

    it('follows the finger, then jumps on a fling and on a spring-back', () => {
        // The finger-follow is direct manipulation: it moves with the finger all the same.
        mockPan.onPanResponderMove(null, { dx: 40, dy: -10 });
        expect(stands()).toMatchObject({ x: 40, y: -10 });
        // Let go short of the line: straight back, nothing animated.
        mockPan.onPanResponderRelease(null, { dx: 40, dy: -10 });
        expect(stands()).toEqual({ y: 0, x: 0, opacity: 1 });
        expect(props.onHide).not.toHaveBeenCalled();
        // Flung past it: gone at once, and reported.
        mockPan.onPanResponderMove(null, { dx: 300, dy: 0 });
        mockPan.onPanResponderRelease(null, { dx: 300, dy: 0 });
        expect(stands()).toEqual({ y: -100, x: 0, opacity: 0 });
        expect(props.onHide).toHaveBeenCalledTimes(1);
        expect(mockStart).not.toHaveBeenCalled();
    });

    it('animates all of it with motion on', () => {
        mockHarness.unmount();
        mockReducedMotion = false;
        mockHarness = new ReactHookHarness();
        render();
        expect(mockStart).toHaveBeenCalledTimes(1);
        mockPan.onPanResponderRelease(null, { dx: 40, dy: 0 });
        mockPan.onPanResponderRelease(null, { dx: 300, dy: 0 });
        expect(mockStart).toHaveBeenCalledTimes(3);
    });
});

describe('a toast that opens its Activity row', () => {
    const card = () => mockHarness.output.props.children;
    const shown = (node: any): any[] =>
        !node || typeof node !== 'object'
            ? []
            : Array.isArray(node)
              ? node.flatMap(shown)
              : [node, ...shown(node.props?.children)];
    const wearsChevron = () =>
        shown(card()).some(node => node.type === 'Icon' && node.props.name === 'open');
    beforeEach(() => {
        mockReducedMotion = true;
    });

    it('wears the open chevron, stands a finger tall and is a button, only when it opens something', () => {
        render();
        expect(wearsChevron()).toBe(false);
        expect(card().props.accessibilityRole).toBe('alert');

        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        props = { ...props, onOpen: jest.fn(() => true) };
        render();
        expect(wearsChevron()).toBe(true);
        expect(card().props.accessibilityRole).toBe('button');
        expect(card().props.accessibilityHint).toBe('Opens Activity');
        expect(card().props.style.flat().filter(Boolean)).toContainEqual({ minHeight: 44 });
    });

    it('a tap hides it and opens; a swipe only hides it', () => {
        props = { ...props, onOpen: jest.fn(() => true) };
        render();
        mockPan.onPanResponderGrant?.();
        mockPan.onPanResponderRelease(null, { dx: 2, dy: 1 });
        expect(props.onOpen).toHaveBeenCalledTimes(1);
        expect(props.onHide).toHaveBeenCalledTimes(1);

        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        props = { ...props, onOpen: jest.fn(() => true), onHide: jest.fn() };
        render();
        mockPan.onPanResponderMove(null, { dx: 300, dy: 0 });
        mockPan.onPanResponderRelease(null, { dx: 300, dy: 0 });
        expect(props.onHide).toHaveBeenCalledTimes(1);
        expect(props.onOpen).not.toHaveBeenCalled();
    });

    it('stays when its way there could not be asked for', () => {
        props = { ...props, onOpen: jest.fn(() => false) };
        render();
        mockPan.onPanResponderRelease(null, { dx: 0, dy: 0 });
        expect(props.onOpen).toHaveBeenCalledTimes(1);
        expect(props.onHide).not.toHaveBeenCalled();
    });

    it('a tap on a toast with nothing to open does nothing', () => {
        render();
        mockPan.onPanResponderRelease(null, { dx: 0, dy: 0 });
        expect(props.onHide).not.toHaveBeenCalled();
    });

    it("opens from a screen reader's activate, which never reaches the finger's pan", () => {
        props = { ...props, onOpen: jest.fn(() => true) };
        render();
        card().props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
        expect(props.onOpen).toHaveBeenCalledTimes(1);
        expect(props.onHide).toHaveBeenCalledTimes(1);
    });

    it('dims while pressed, and not once the finger drags or the gesture is taken away', () => {
        props = { ...props, onOpen: jest.fn(() => true) };
        render();
        const dimmed = () =>
            mockHarness.output.props.style
                .filter(Boolean)
                .some((style: any) => style.opacity === 0.7);
        mockPan.onPanResponderGrant();
        render();
        expect(dimmed()).toBe(true);
        mockPan.onPanResponderMove(null, { dx: 30, dy: 0 });
        render();
        expect(dimmed()).toBe(false);
        mockPan.onPanResponderGrant();
        mockPan.onPanResponderTerminate();
        render();
        expect(dimmed()).toBe(false);
    });
});
