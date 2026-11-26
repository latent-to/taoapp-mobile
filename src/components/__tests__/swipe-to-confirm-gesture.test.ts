import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
let mockProps: any;
const mockConfirm = jest.fn();
function mockGesture() {
    const handlers: any = {};
    const gesture: any = { handlers };
    for (const name of [
        'enabled',
        'activeOffsetX',
        'maxDistance',
        'onBegin',
        'onUpdate',
        'onEnd',
        'onFinalize',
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
    useState: (v: unknown) => mockHarness.useState(v as never),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('react-native', () => ({
    Text: 'Text',
    Pressable: 'Pressable',
    StyleSheet: { create: (v: unknown) => v },
    useWindowDimensions: () => ({ fontScale: 1 }),
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView', Text: 'AnimatedText' },
    useSharedValue: (value: unknown) => mockHarness.useRef({ value }).current,
    useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => true,
    withSpring: (v: unknown) => v,
    withTiming: (v: unknown) => v,
}));
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: Function, ...args: unknown[]) => fn(...args),
}));
jest.mock('react-native-gesture-handler', () => ({
    Gesture: {
        Pan: mockGesture,
        Tap: mockGesture,
        Race: (...gestures: unknown[]) => gestures,
        Simultaneous: (...gestures: unknown[]) => gestures.flat(),
    },
    GestureDetector: 'Detector',
}));
jest.mock('expo-haptics', () => ({
    impactAsync: jest.fn(),
    selectionAsync: jest.fn(),
    ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/ArcSpinner', () => ({ ArcSpinner: 'Spinner' }));
jest.mock('@/src/theme', () => ({
    componentSizes: { touchTarget: 44 },
    swipeTrackHeight: () => 52,
    chromeLabelProps: { numberOfLines: 1, adjustsFontSizeToFit: true },
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
const { SwipeToConfirm } = require('../SwipeToConfirm');
const pan = () => mockHarness.output.props.gesture[0].handlers;
const blockedTap = () => mockHarness.output.props.gesture[1].handlers;
const backGuard = () => mockHarness.output.props.gesture[2].handlers;
const activate = () =>
    mockHarness.output.props.children.props.onAccessibilityAction({
        nativeEvent: { actionName: 'activate' },
    });
function arm() {
    const gesture = pan();
    gesture.onBegin();
    gesture.onUpdate({ translationX: 280 });
    return gesture;
}
beforeEach(() => {
    jest.clearAllMocks();
    mockProps = {
        onConfirm: mockConfirm,
        status: 'idle',
        resetToken: 'first',
        colors: { background: { primary: 'ground' }, text: { tertiary: 'muted' } },
    };
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => SwipeToConfirm(mockProps));
    mockHarness.output.props.children.props.onLayout({ nativeEvent: { layout: { width: 320 } } });
});
afterEach(() => mockHarness.unmount());

describe('Transaction slider gesture contract', () => {
    it('keeps one fixed track and one line of words, never a wrap', () => {
        mockProps.slideLabel = 'Transfer failed';
        mockProps.labelTone = 'error';
        mockHarness.render();
        const track = mockHarness.output.props.children.props;
        expect(track.style[1]).toEqual({ height: 52 });
        expect(track.accessibilityLabel).toBe('Transfer failed');
        const label = track.children.find(
            (child: any) => child && child.props && child.props.children === 'Transfer failed'
        );
        expect(label.props.numberOfLines).toBe(1);
    });
    it('says signing where the host gives no words, and leaves the telling to the signing slider', () => {
        delete mockProps.slideLabel;
        mockHarness.render();
        const track = mockHarness.output.props.children.props;
        expect(track.accessibilityLabel).toBe('Slide to sign');
        // No live region: `useSigningSlider` is the one voice, on both platforms.
        expect(track.accessibilityLiveRegion).toBeUndefined();
    });
    it('confirms once only after an armed release, including a competing VoiceOver activation', () => {
        const gesture = arm();
        expect(mockConfirm).not.toHaveBeenCalled();
        gesture.onEnd({}, true);
        activate();
        gesture.onEnd({}, true);
        expect(mockConfirm).toHaveBeenCalledTimes(1);
    });
    it('does not confirm an incomplete or cancelled gesture', () => {
        let gesture = pan();
        gesture.onBegin();
        gesture.onUpdate({ translationX: 10 });
        gesture.onEnd({}, true);
        gesture = arm();
        gesture.onEnd({}, false);
        expect(mockConfirm).not.toHaveBeenCalled();
    });
    it('voids an armed gesture when the reviewed state changes and allows a fresh gesture', () => {
        const old = arm();
        mockProps.resetToken = 'new-account-or-amounts';
        mockHarness.render();
        old.onEnd({}, true);
        expect(mockConfirm).not.toHaveBeenCalled();
        arm().onEnd({}, true);
        expect(mockConfirm).toHaveBeenCalledTimes(1);
    });
    it('blocks release while figures are held and allows retry once ready', () => {
        const gesture = arm();
        mockProps.held = true;
        mockHarness.render();
        gesture.onEnd({}, true);
        activate();
        expect(mockConfirm).not.toHaveBeenCalled();
        mockProps.held = false;
        mockHarness.render();
        arm().onEnd({}, true);
        expect(mockConfirm).toHaveBeenCalledTimes(1);
    });
    it('disables gestures and VoiceOver during signing, then rearms after failure returns to idle', () => {
        activate();
        expect(mockConfirm).toHaveBeenCalledTimes(1);
        mockProps.status = 'signing';
        mockHarness.render();
        expect(pan().enabled).toBe(false);
        activate();
        expect(mockConfirm).toHaveBeenCalledTimes(1);
        mockProps.status = 'idle';
        mockHarness.render();
        activate();
        expect(mockConfirm).toHaveBeenCalledTimes(2);
    });
    it('holds a horizontal swipe on a disabled track, so the screen behind it stays', () => {
        expect(backGuard().enabled).toBe(false);
        mockProps.disabled = true;
        mockHarness.render();
        expect(backGuard().enabled).toBe(true);
        // It must wake before the stack's Back gesture, which wakes at 5 points.
        expect(backGuard().activeOffsetX).toEqual([-1, 1]);
        // It only holds the touch: nothing it does can sign.
        expect(backGuard().onEnd).toBeUndefined();
        // Signing has the track of its own: nothing else to hold.
        mockProps.status = 'signing';
        mockHarness.render();
        expect(backGuard().enabled).toBe(false);
    });
    it('takes only a touch that stays put as a tap on a disabled track', () => {
        mockProps.disabled = true;
        mockProps.onBlockedPress = jest.fn();
        mockHarness.render();
        expect(blockedTap().maxDistance).toBe(10);
    });
    it('never confirms a disabled action, but preserves its optional remedy', () => {
        mockProps.disabled = true;
        mockProps.onBlockedPress = jest.fn();
        mockHarness.render();
        expect(pan().enabled).toBe(false);
        activate();
        expect(mockConfirm).not.toHaveBeenCalled();
        expect(mockProps.onBlockedPress).toHaveBeenCalledTimes(1);
    });
});

describe('the pen beside the slider', () => {
    it('is not covered by the status line drawn over the track', () => {
        mockProps.trailingAction = {
            onPress: jest.fn(),
            accessibilityLabel: 'Change signer',
            testID: 'pen',
        };
        mockProps.colors = { ...mockProps.colors, accent: { primary: 'accent' } };
        mockHarness.render();
        const layers = mockHarness.output.props.children.props.children.filter(Boolean);
        const pen = layers.findIndex((layer: any) =>
            [layer.props.children].flat().some((child: any) => child?.props?.testID === 'pen')
        );
        const status = layers.findIndex((layer: any) =>
            [layer.props.children].flat().some((child: any) => child?.type === 'Spinner')
        );
        // Drawn after the pen, so above it: Android hands a touch to a transparent view.
        expect(status).toBeGreaterThan(pen);
        expect(pen).toBeGreaterThanOrEqual(0);
        expect(layers[status].props.pointerEvents).toBe('none');
    });
});

describe('SwipeToConfirm for assistive tech', () => {
    /**
     * A screen reader cannot slide a thumb. Ready, the slider answers the standard `activate`
     * action — a VoiceOver double-tap — with the same confirmation a slide makes; blocked, the
     * same action keeps offering the way out it always did.
     */
    const track = () => mockHarness.output.props.children.props;
    const say = (actionName: string) =>
        track().onAccessibilityAction({ nativeEvent: { actionName } });

    it('is a button with an activate action while it can confirm', () => {
        // iOS reports a view with no role as enabled, whatever its state says.
        expect(track().accessibilityRole).toBe('button');
        expect(track().accessibilityActions).toEqual([{ name: 'activate' }]);
        expect(track().accessibilityState).toEqual({ disabled: false });
        // Blocked with nowhere to go: nothing to activate, and said as dimmed.
        mockProps.disabled = true;
        mockHarness.render();
        expect(track().accessibilityActions).toBeUndefined();
        expect(track().accessibilityState).toEqual({ disabled: true });
        // Blocked with a way out: the action is the way out, and the control is live.
        mockProps.onBlockedPress = jest.fn();
        mockHarness.render();
        expect(track().accessibilityActions).toEqual([{ name: 'activate' }]);
        expect(track().accessibilityState).toEqual({ disabled: false });
        // On its way: nothing to activate.
        mockProps.disabled = false;
        mockProps.status = 'submitting';
        mockHarness.render();
        expect(track().accessibilityActions).toBeUndefined();
        expect(track().accessibilityState).toEqual({ disabled: true });
    });

    it('confirms through the guarded path: once, never while the figures are held', () => {
        const Haptics = require('expo-haptics');
        say('magicTap');
        expect(mockConfirm).not.toHaveBeenCalled();
        // Held, the activation is refused and felt, exactly as a release in that frame is.
        mockProps.held = true;
        mockHarness.render();
        say('activate');
        expect(mockConfirm).not.toHaveBeenCalled();
        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
        mockProps.held = false;
        mockHarness.render();
        say('activate');
        say('activate');
        expect(mockConfirm).toHaveBeenCalledTimes(1);
        // A slide after the double-tap confirms nothing more.
        arm().onEnd({}, true);
        expect(mockConfirm).toHaveBeenCalledTimes(1);
    });
});
