import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
let mockRtl = false;
/** Springs started, in order; each settles when the test says so. */
let mockSprings: { to: number; done?: (finished: boolean) => void }[] = [];
function mockGesture() {
    const handlers: any = {};
    const gesture: any = { handlers };
    for (const name of [
        'enabled',
        'activeOffsetX',
        'enableTrackpadTwoFingerGesture',
        'maxDistance',
        'onBegin',
        'onStart',
        'onUpdate',
        'onEnd',
    ]) {
        gesture[name] = (value: unknown) => {
            handlers[name] = value;
            return gesture;
        };
    }
    return gesture;
}
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useState: (v: unknown) => mockHarness.useState(v),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('react-native', () => ({
    I18nManager: {
        get isRTL() {
            return mockRtl;
        },
        doLeftAndRightSwapInRTL: true,
    },
    Pressable: 'Pressable',
    StyleSheet: { create: (v: unknown) => v },
    Text: 'Text',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1 }),
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    cancelAnimation: () => undefined,
    useSharedValue: (value: unknown) => mockHarness.useRef({ value }).current,
    useAnimatedReaction: () => undefined,
    // Read at render from the shared values, so a test sees what the UI thread would draw.
    useAnimatedStyle: (style: () => unknown) => style(),
    useAnimatedProps: (props: () => unknown) => props(),
    withSpring: (to: number, _config: unknown, done?: (finished: boolean) => void) => {
        mockSprings.push({ to, done });
        return to;
    },
    withTiming: (v: unknown) => v,
    ReduceMotion: { Always: 'always', Never: 'never', System: 'system' },
}));
jest.mock('@/src/hooks/useLiveAccessibility', () => ({
    useLiveAccessibility: () => ({ reduceMotion: false, screenReader: false }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => ({ screenPadding: 12 }),
}));
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: Function, ...args: unknown[]) => fn(...args),
    scheduleOnUI: (fn: Function) => fn(),
}));
jest.mock('react-native-gesture-handler', () => ({
    Gesture: { Pan: mockGesture, Tap: mockGesture },
    GestureDetector: 'Detector',
}));
jest.mock('expo-haptics', () => ({
    impactAsync: jest.fn(),
    selectionAsync: jest.fn(),
    ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('@/src/components/ui/AppButton', () => ({ variantColors: () => ({}) }));
jest.mock('@/src/theme', () => ({
    chromeMaxFontMultiplier: 1.2,
    componentSizes: { touchTarget: 44 },
    spacing: { xs: 4, sm: 8, lg: 20, xxl: 32 },
    typography: { fontSize: { base: 15 }, fontFamily: {} },
    useTheme: () => ({ colors: {} }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
const Haptics = require('expo-haptics');
let {
    SwipeRow,
    actionPaneWidth,
    swipeAccessibilityActions,
    paneEdgeAnchor,
} = require('../ui/SwipeRow');

const PANE = actionPaneWidth(1);
let props: any;
const buy = jest.fn();
const sell = jest.fn();
const action = (label: string, onPress: () => void) => ({
    label,
    variant: 'buy',
    onPress,
});

const panDetector = () => mockHarness.output.props;
const pan = () => panDetector().gesture.handlers;
const parts = () => panDetector().children.props.children;
const content = () => parts()[2].props;
const accessibility = () => content().children[0];
/** The lid over an open row's content: present only while the row is open. */
const lid = () => content().children[1];
const leftPane = () => parts()[0] && parts()[0].props.children.props;
const rightPane = () => parts()[1] && parts()[1].props.children.props;
const translation = () => leftPane().translation.value;
const lastSpring = () => mockSprings[mockSprings.length - 1]?.to;

/** A pane as drawn: its fill and its label box, each with the edge keys it is pinned by. */
const pinned = (pane: any) => {
    const row = mockHarness;
    mockHarness = new ReactHookHarness();
    try {
        const drawn = mockHarness.render(() => pane.type(pane.props));
        const [fill, label] = drawn.props.children;
        const keys = (node: any) =>
            Object.keys(Object.assign({}, ...[node.props.style].flat(Infinity))).filter(
                key => key === 'left' || key === 'right'
            );
        return { fill: keys(fill), label: keys(label) };
    } finally {
        mockHarness.unmount();
        mockHarness = row;
    }
};

function render() {
    mockHarness.render(() => SwipeRow(props));
}
/** Lets every running spring arrive, as the UI thread would, then renders what changed. */
function settle() {
    const springs = mockSprings;
    mockSprings = [];
    for (const spring of springs) spring.done?.(true);
    render();
}
function drag(translationX: number) {
    const handlers = pan();
    handlers.onBegin();
    handlers.onStart();
    // The start engages the row: the panes mount, as the scheduled state flip would.
    render();
    handlers.onUpdate({ translationX });
    return {
        move: (to: number) => handlers.onUpdate({ translationX: to }),
        release: (velocityX = 0, success = true) => {
            handlers.onEnd({ velocityX }, success);
            render();
        },
    };
}
/** Opens the left pane by hand and lets it come to rest. */
function standOpen() {
    drag(30).release();
    settle();
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockSprings = [];
    props = {
        leading: action('Buy', buy),
        trailing: action('Sell', sell),
        enabled: true,
        onOpen: jest.fn(),
        onPeekDone: jest.fn(),
        children: (a11y: unknown) => a11y,
    };
    mockHarness = new ReactHookHarness();
    render();
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
});

describe('SwipeRow', () => {
    it('gives the row one accessibility action per swipe action, and none when disabled', () => {
        expect(accessibility().accessibilityActions).toEqual([
            { name: 'leading', label: 'Buy' },
            { name: 'trailing', label: 'Sell' },
        ]);
        accessibility().onAccessibilityAction({ nativeEvent: { actionName: 'trailing' } });
        expect(sell).toHaveBeenCalledTimes(1);
        accessibility().onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
        expect(buy).not.toHaveBeenCalled();
        expect(swipeAccessibilityActions(false, props.leading, props.trailing)).toBeUndefined();
        props.enabled = false;
        render();
        expect(accessibility().accessibilityActions).toBeUndefined();
        expect(pan().enabled).toBe(false);
    });

    it('arms a full pull past the open pane, with one click, and runs it on release', () => {
        const line = PANE + 100;
        const row = drag(line);
        expect(Haptics.impactAsync).not.toHaveBeenCalled();
        row.move(line + 1);
        row.move(line + 40);
        expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
        row.release();
        expect(buy).toHaveBeenCalledTimes(1);
        expect(sell).not.toHaveBeenCalled();
        expect(lastSpring()).toBe(0);
    });

    it('buzzes once for a committed swipe: the arming click, nothing when it runs', () => {
        drag(300).release();
        settle();
        expect(buy).toHaveBeenCalledTimes(1);
        expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
        expect(Haptics.selectionAsync).not.toHaveBeenCalled();
    });

    it('stays silent on a drag that never reaches the line', () => {
        drag(60).release();
        settle();
        expect(Haptics.impactAsync).not.toHaveBeenCalled();
        expect(Haptics.selectionAsync).not.toHaveBeenCalled();
    });

    it('tells the host of a full swipe before running it, so the gesture counts as learnt', () => {
        const order: string[] = [];
        props.onOpen.mockImplementation(() => order.push('open'));
        buy.mockImplementation(() => order.push('buy'));
        render();
        drag(300).release();
        expect(order).toEqual(['open', 'buy']);
    });

    it('runs an armed swipe let go with a flick the same way', () => {
        drag(300).release(800);
        expect(buy).toHaveBeenCalledTimes(1);
    });

    it('runs the trailing action on an armed release the other way', () => {
        drag(-300).release();
        expect(sell).toHaveBeenCalledTimes(1);
        expect(buy).not.toHaveBeenCalled();
    });

    it('runs again on the next row swipe, and the one after — nothing is spent', () => {
        drag(300).release();
        settle();
        drag(300).release();
        settle();
        drag(-300).release();
        expect(buy).toHaveBeenCalledTimes(2);
        expect(sell).toHaveBeenCalledTimes(1);
    });

    it('only reveals below the line, and a drag drawn back disarms with a tick', () => {
        const row = drag(300);
        row.move(120);
        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
        row.release();
        expect(buy).not.toHaveBeenCalled();
        expect(lastSpring()).toBe(PANE);
    });

    it('does not run an armed swipe flicked back, and closes the row', () => {
        drag(300).release(-500);
        expect(buy).not.toHaveBeenCalled();
        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
        expect(lastSpring()).toBe(0);
    });

    it('does not run an armed swipe the list or the system took away', () => {
        drag(300).release(0, false);
        expect(buy).not.toHaveBeenCalled();
        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    });

    it('sends a drag taken away back to where it began, without opening or reporting it', () => {
        drag(60).release(0, false);
        expect(lastSpring()).toBe(0);
        expect(props.onOpen).not.toHaveBeenCalled();
        standOpen();
        drag(-30).release(0, false);
        expect(lastSpring()).toBe(PANE);
    });

    it('never moves, arms or draws a side without an action', () => {
        props.trailing = undefined;
        render();
        drag(-300).release();
        expect(translation()).toBe(0);
        expect(Haptics.impactAsync).not.toHaveBeenCalled();
        expect(rightPane()).toBeFalsy();
    });

    it('opens from rest on a slow release, tells the host, and its close shuts it', () => {
        standOpen();
        expect(translation()).toBe(PANE);
        expect(props.onOpen).toHaveBeenCalledTimes(1);
        expect(lid()).toBeTruthy();
        props.onOpen.mock.calls[0][0]();
        render();
        expect(lastSpring()).toBe(0);
        expect(lid()).toBeFalsy();
    });

    it('closes a short drag out that is flicked back', () => {
        drag(30).release(-500);
        expect(lastSpring()).toBe(0);
        expect(props.onOpen).not.toHaveBeenCalled();
    });

    it('counts from where the row stands when it is grabbed again', () => {
        standOpen();
        drag(300 - PANE).release();
        expect(buy).toHaveBeenCalledTimes(1);
    });

    it('shuts an open row pulled back, never flipping it to the other side', () => {
        standOpen();
        drag(-300).release();
        expect(translation()).toBe(0);
        expect(sell).not.toHaveBeenCalled();
        expect(lastSpring()).toBe(0);
    });

    it('closes an open row on a tap on its content, and only then', () => {
        // Shut, there is no lid: the content takes its own touches.
        expect(lid()).toBeFalsy();
        standOpen();
        expect(lid()).toBeTruthy();
        lid().props.onPress();
        render();
        expect(lastSpring()).toBe(0);
        expect(buy).not.toHaveBeenCalled();
        expect(lid()).toBeFalsy();
    });

    it('closes the row, then runs the action, on a tap on a revealed pane', () => {
        standOpen();
        leftPane().onPress();
        expect(lastSpring()).toBe(0);
        expect(buy).toHaveBeenCalledTimes(1);
    });

    it('peeks the leading action: opens, holds, closes, and says it was seen', () => {
        props.peek = true;
        render();
        expect(lastSpring()).toBe(PANE);
        settle();
        expect(props.onOpen).not.toHaveBeenCalled();
        expect(mockSprings).toHaveLength(0);
        jest.runOnlyPendingTimers();
        expect(lastSpring()).toBe(0);
        settle();
        expect(props.onPeekDone).toHaveBeenCalledWith(true);
    });

    it('stops the peek at a touch and does not count it as seen', () => {
        props.peek = true;
        render();
        settle();
        pan().onBegin();
        expect(props.onPeekDone).toHaveBeenCalledWith(false);
        expect(lastSpring()).toBe(0);
        expect(mockSprings).toHaveLength(1);
        jest.runOnlyPendingTimers();
        settle();
        expect(props.onPeekDone).toHaveBeenCalledTimes(1);
    });

    it('ends the peek, unseen, on a tap on the row while it holds open', () => {
        // Any touch lands on the pan first (it wraps the row): the worklet path.
        props.peek = true;
        render();
        settle();
        pan().onBegin();
        expect(props.onPeekDone).toHaveBeenCalledWith(false);
        jest.runOnlyPendingTimers();
        settle();
        expect(props.onPeekDone).not.toHaveBeenCalledWith(true);
    });

    it('ends the peek, unseen, through the lid too, should a press land there', () => {
        props.peek = true;
        render();
        settle();
        jest.advanceTimersByTime(499);
        lid().props.onPress();
        // The hold would expire before the closing spring arrives: dismissal must
        // already have cancelled it, rather than letting it count the hint as seen.
        jest.advanceTimersByTime(1);
        settle();
        expect(props.onPeekDone.mock.calls).toEqual([[false]]);
        expect(buy).not.toHaveBeenCalled();
        expect(sell).not.toHaveBeenCalled();
        expect(props.onOpen).not.toHaveBeenCalled();
    });

    it('sends a row grabbed on its way home after a peek back home when the drag is taken away', () => {
        props.peek = true;
        render();
        settle();
        pan().onBegin();
        // Caught half way home by the drag that ended the peek.
        leftPane().translation.value = PANE / 2;
        drag(10).release(0, false);
        expect(lastSpring()).toBe(0);
        expect(props.onOpen).not.toHaveBeenCalled();
        render();
        expect(lid()).toBeFalsy();
    });

    it('judges a row grabbed on its way shut from rest, not from the open side it is leaving', () => {
        standOpen();
        props.onOpen.mock.calls[0][0]();
        props.onOpen.mockClear();
        leftPane().translation.value = PANE / 2;
        drag(-10).release(0, false);
        expect(lastSpring()).toBe(0);
        drag(10).release();
        expect(lastSpring()).toBe(PANE);
        expect(props.onOpen).toHaveBeenCalledTimes(1);
    });

    it("takes no press on the peek's pane: the peek only shows the gesture", () => {
        props.peek = true;
        render();
        settle();
        leftPane().onPress();
        expect(buy).not.toHaveBeenCalled();
    });

    it('takes no press on a pane whose row is already on its way shut', () => {
        standOpen();
        props.onOpen.mock.calls[0][0]();
        leftPane().onPress();
        expect(buy).not.toHaveBeenCalled();
    });

    it('stops the peek when the host takes it back', () => {
        props.peek = true;
        render();
        props.peek = false;
        render();
        expect(props.onPeekDone).toHaveBeenCalledWith(false);
        expect(lastSpring()).toBe(0);
    });

    it('widens the pane with the label only as far as chrome text grows', () => {
        expect(actionPaneWidth(1)).toBe(76);
        expect(actionPaneWidth(1.2)).toBe(actionPaneWidth(3));
        expect(actionPaneWidth(0.8)).toBe(76);
    });

    it('closes an open row when its actions are taken away', () => {
        standOpen();
        props.enabled = false;
        render();
        expect(lastSpring()).toBe(0);
    });

    it('carries no pane machinery at rest, and dismounts it once the row settles shut', () => {
        // At rest neither pane exists: a frozen wallet thaws without their mappers.
        expect(parts()[0]).toBeFalsy();
        expect(parts()[1]).toBeFalsy();
        const row = drag(30);
        expect(parts()[0]).toBeTruthy();
        row.release(-500);
        expect(lastSpring()).toBe(0);
        settle();
        expect(parts()[0]).toBeFalsy();
        expect(parts()[1]).toBeFalsy();
    });

    it('stands shut when its tab is paused on its way home, and comes back with no machinery', () => {
        standOpen();
        const at = leftPane().translation;
        // The host sends the row home as the tabs come to rest, and lets go of it.
        props.onOpen.mock.calls[0][0]();
        render();
        expect(lastSpring()).toBe(0);
        // Half a second on the tab is paused: the spring is cut where the row stands.
        at.value = 3;
        mockHarness.pause();
        for (const spring of mockSprings.splice(0)) spring.done?.(false);
        render();
        expect(at.value).toBe(0);
        expect(parts()[0]).toBeFalsy();
        expect(parts()[1]).toBeFalsy();
    });

    it('stays open through a pause that finds it standing open', () => {
        standOpen();
        mockHarness.pause();
        render();
        expect(translation()).toBe(PANE);
        expect(lid()).toBeTruthy();
        expect(props.onOpen).toHaveBeenCalledTimes(1);
    });

    it('pins the panes it draws to the edges their swipes uncover', () => {
        drag(30);
        expect(pinned(parts()[0].props.children)).toEqual({ fill: ['left'], label: ['left'] });
        expect(pinned(parts()[1].props.children)).toEqual({ fill: ['right'], label: ['right'] });
    });
});

describe('SwipeRow in a right-to-left layout', () => {
    beforeEach(() => {
        mockRtl = true;
        jest.isolateModules(() => {
            ({ SwipeRow } = require('../ui/SwipeRow'));
        });
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        render();
    });
    afterAll(() => {
        mockRtl = false;
    });

    it('puts the leading action on the right edge, uncovered by a swipe to the left', () => {
        const row = drag(-300);
        expect(rightPane().action.label).toBe('Buy');
        expect(leftPane().action.label).toBe('Sell');
        row.release();
        expect(buy).toHaveBeenCalledTimes(1);
        drag(300).release();
        expect(sell).toHaveBeenCalledTimes(1);
    });

    it('keeps the actions named by the edge they lead from, not by where they are drawn', () => {
        expect(accessibility().accessibilityActions).toEqual([
            { name: 'leading', label: 'Buy' },
            { name: 'trailing', label: 'Sell' },
        ]);
    });

    it('pins each pane by the mirrored key, so it lands on the physical edge it is drawn at', () => {
        drag(-30);
        // React Native swaps left and right here: the key that lands on the right is `left`.
        expect(rightPane().action.label).toBe('Buy');
        expect(pinned(parts()[1].props.children)).toEqual({ fill: ['left'], label: ['left'] });
        expect(pinned(parts()[0].props.children)).toEqual({ fill: ['right'], label: ['right'] });
    });

    it('peeks the leading action from the right edge', () => {
        props.peek = true;
        render();
        expect(lastSpring()).toBe(-PANE);
    });
});

describe('paneEdgeAnchor', () => {
    it('pins each pane to the physical edge the swipe uncovers, mirrored layout or not', () => {
        expect(paneEdgeAnchor(1, false, true)).toEqual({ left: 0 });
        expect(paneEdgeAnchor(-1, false, true)).toEqual({ right: 0 });
        // React Native mirrors left/right in RTL: the opposite key lands on the meant edge.
        expect(paneEdgeAnchor(1, true, true)).toEqual({ right: 0 });
        expect(paneEdgeAnchor(-1, true, true)).toEqual({ left: 0 });
        // Told not to mirror, the keys mean what they say.
        expect(paneEdgeAnchor(1, true, false)).toEqual({ left: 0 });
    });
});
