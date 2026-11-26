import { Animated } from 'react-native';
import { TransitionPresets, type StackCardInterpolationProps } from '@react-navigation/stack';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { WalletSetupNavigator } from '../WalletSetupNavigator';
import { walletSetupCardStyleInterpolator } from '../wallet-setup-transition';

let mockHarness: ReactHookHarness<any>;
let mockRouteParams: object = {};
let mockLockStatus = 'enabled';
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble()
);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useLayoutEffect: (effect: () => void | (() => void), deps: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
// Evaluate the Animated graph lazily: events and progress update the same graph,
// without calling the interpolator again (as with the native animation driver).
jest.mock('react-native', () => {
    const node = (read: () => number): any => ({
        get value() {
            return read();
        },
        interpolate: jest.fn(({ inputRange, outputRange }: any) =>
            node(
                () =>
                    outputRange[0] +
                    Math.max(
                        0,
                        Math.min(1, (read() - inputRange[0]) / (inputRange[1] - inputRange[0]))
                    ) *
                        (outputRange[1] - outputRange[0])
            )
        ),
    });
    const value = (v: any) => (typeof v === 'number' ? v : v.value);
    return {
        Animated: {
            Value: function (initial: number) {
                let current = initial;
                return Object.assign(
                    node(() => current),
                    {
                        setValue: jest.fn((next: number) => {
                            current = next;
                        }),
                    }
                );
            },
            add: jest.fn((a: any, b: any) => node(() => value(a) + value(b))),
            subtract: jest.fn((a: any, b: any) => node(() => value(a) - value(b))),
            multiply: jest.fn((a: any, b: any) => node(() => value(a) * value(b))),
        },
    };
});
jest.mock('@react-navigation/stack', () => ({
    createStackNavigator: () => ({ Navigator: 'Navigator', Screen: 'Screen' }),
    TransitionPresets: { DefaultTransition: { cardStyleInterpolator: jest.fn() } },
}));
jest.mock('@react-navigation/native', () => ({ useRoute: () => ({ params: mockRouteParams }) }));
jest.mock('@/src/theme', () => ({
    appLayout: { screenPadding: 24 },
    componentSizes: { sheet: { heightShare: 0.85 } },
    useTheme: () => ({ colors: { background: { primary: 'ground' } } }),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({
    ScreenGroundFrame: 'Ground',
    useScreenTopInset: () => 48,
}));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({ getState: () => ({ status: mockLockStatus }) }),
}));
jest.mock('@/src/screens/wallet/ConnectLedgerScreen', () => ({ ConnectLedgerScreen: 'Ledger' }));
jest.mock('@/src/screens/onboarding/WalletSetupPinScreen', () => ({ WalletSetupPinScreen: 'Pin' }));
jest.mock('@/src/screens/onboarding', () => ({
    CreateAccountScreen: 'Create',
    ImportAccountScreen: 'Import',
    WalletSuccessScreen: 'Success',
    RestoreBackupScreen: 'Restore',
    TransferFromExtensionScreen: 'Transfer',
    WatchAccountScreen: 'Watch',
}));

const defaultStyle = {
    cardStyle: { transform: [{ translateX: 195 }] },
    containerStyle: { opacity: 1 },
    overlayStyle: { opacity: 0.07 },
    shadowStyle: { shadowOpacity: 0.3 },
};
const read = (value: Animated.Value) => (value as any).value as number;
function props(progress: Animated.Value, covered = true, swiping = 0, closing = 0) {
    return {
        current: { progress: new Animated.Value(1) },
        next: covered ? { progress } : undefined,
        swiping: new Animated.Value(swiping),
        closing: new Animated.Value(closing),
    } as unknown as StackCardInterpolationProps;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = {};
    mockLockStatus = 'enabled';
    jest.mocked(TransitionPresets.DefaultTransition.cardStyleInterpolator).mockReturnValue(
        defaultStyle
    );
});

it.each([0, 1])('returns the exact default top-card style with returning=%s', returning => {
    for (const progress of [0, 0.01, 0.25, 0.5, 0.99, 1]) {
        for (const [swiping, closing] of [
            [0, 0],
            [1, 0],
            [0, 1],
        ]) {
            const input = props(new Animated.Value(progress), false, swiping, closing);
            input.current.progress = new Animated.Value(progress);
            const signal = new Animated.Value(returning);
            expect(walletSetupCardStyleInterpolator(input, signal)).toBe(defaultStyle);
            expect(
                TransitionPresets.DefaultTransition.cardStyleInterpolator
            ).toHaveBeenLastCalledWith(input);
            expect(signal.interpolate).not.toHaveBeenCalled();
        }
    }
    expect(Animated.add).not.toHaveBeenCalled();
    expect(Animated.subtract).not.toHaveBeenCalled();
    expect(Animated.multiply).not.toHaveBeenCalled();
});

it('holds RestoreBackup in the setup flow, behind the PIN gate while App Lock is off', () => {
    mockLockStatus = 'disabled';
    mockRouteParams = { initialRoute: 'RestoreBackup' };
    mockHarness = new ReactHookHarness();
    mockHarness.render(WalletSetupNavigator);
    const stack = mockHarness.output.props.children;
    expect(stack.type).toBe('Navigator');
    const screens = [stack.props.children].flat().filter((node: any) => node?.type === 'Screen');
    expect(screens.find(node => node.props.name === 'RestoreBackup')?.props.component).toBe(
        'Restore'
    );
    expect(stack.props.initialRouteName).toBe('PinSetup');
    expect(screens.find(node => node.props.name === 'PinSetup')?.props.initialParams).toEqual({
        next: 'RestoreBackup',
    });
    mockHarness.unmount();
});

it.each([
    ['enabled', 'RestoreBackup'],
    ['enabled', undefined],
    ['disabled', 'ConnectLedger'],
    ['disabled', 'WatchAccount'],
])(
    'opens the flow itself with no gate (App Lock %s, %s), the PIN screen left on its default next',
    (status, initialRoute) => {
        mockLockStatus = status;
        mockRouteParams = initialRoute ? { initialRoute } : {};
        mockHarness = new ReactHookHarness();
        mockHarness.render(WalletSetupNavigator);
        const stack = mockHarness.output.props.children;
        const screens = [stack.props.children]
            .flat()
            .filter((node: any) => node?.type === 'Screen');
        expect(stack.props.initialRouteName).toBe(initialRoute ?? 'CreateIntro');
        // Not opened, the gate names no flow it would lead to: a Ledger or a watched account is
        // never a PIN ceremony's next step.
        expect(screens.find(node => node.props.name === 'PinSetup')?.props.initialParams).toEqual({
            next: 'CreateIntro',
        });
        mockHarness.unmount();
    }
);

it('stands the setup stack on the screen’s own ground, its cards clear over it', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(WalletSetupNavigator);
    expect(mockHarness.output.type).toBe('Ground');
    expect(mockHarness.output.props.backgroundColor).toBe('ground');
    // The frame's own default: the washed page ground.
    expect(mockHarness.output.props.ground).toBeUndefined();
    const stack = mockHarness.output.props.children;
    expect(stack.type).toBe('Navigator');
    expect(stack.props.screenOptions.cardStyle.backgroundColor).toBe('transparent');
    mockHarness.unmount();
});

it('clears the notch by the screen’s top inset, less the gutter its screens pad themselves by', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(WalletSetupNavigator);
    const stack = mockHarness.output.props.children;
    // useScreenTopInset 48, the gutter 24.
    expect(stack.props.screenOptions.cardStyle.paddingTop).toBe(24);
    mockHarness.unmount();
});

it('hosts only the screens laid out for its inset: those that put the gutter back, Transfer and Success', () => {
    // Six put the gutter the stack's inset leaves out back themselves, each held to it in
    // title-first-box (WALLET_SETUP_GUTTER); Transfer is Restore drawn in its transfer mode, and
    // Success is a centred page with no title at its top. A screen added here is checked anew.
    mockHarness = new ReactHookHarness();
    mockHarness.render(WalletSetupNavigator);
    const stack = mockHarness.output.props.children;
    const screens = [stack.props.children].flat().filter((node: any) => node?.type === 'Screen');
    expect(screens.map((node: any) => node.props.component).sort()).toEqual(
        ['Create', 'Import', 'Ledger', 'Pin', 'Restore', 'Success', 'Transfer', 'Watch'].sort()
    );
    mockHarness.unmount();
});

// Mount the actual navigator and its screenLayout, then emit route-scoped events.
// Unlike screenListeners, addListener receives events after a route leaves state.
function setup() {
    const navigator = new ReactHookHarness<any>();
    mockHarness = navigator;
    navigator.render(WalletSetupNavigator);
    const stack = navigator.output.props.children.props;
    let routes = [{ key: 'covered' }, { key: 'top' }];
    const mounted: { unmount: () => void }[] = [];
    function mount(key: string) {
        const listeners = new Map<string, Set<(event: any) => void>>();
        const navigation = {
            getState: () => ({ routes, index: routes.length - 1 }),
            addListener: (type: string, callback: (event: any) => void) => {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type)!.add(callback);
                return () => listeners.get(type)!.delete(callback);
            },
        };
        const screen = stack.screenLayout({ navigation, children: 'content' });
        const harness = new ReactHookHarness<any>();
        mockHarness = harness;
        harness.render(() => screen.type(screen.props));
        const result = {
            signal: screen.props.returning as Animated.Value,
            emit: (type: string, closing = false) => {
                for (const callback of listeners.get(type) ?? []) {
                    callback({ type, target: key, data: { closing } });
                }
            },
            unmount: () => harness.unmount(),
        };
        mounted.push(result);
        return result;
    }
    const covered = mount('covered');
    const top = mount('top');
    const progress = new Animated.Value(1);
    const style = stack.screenOptions.cardStyleInterpolator(props(progress));
    expect(style.containerStyle).toBe(defaultStyle.containerStyle);
    expect(style.overlayStyle).toBe(defaultStyle.overlayStyle);
    expect(style.shadowStyle).toBe(defaultStyle.shadowStyle);
    expect(style.cardStyle[0]).toBe(defaultStyle.cardStyle);
    return {
        top,
        covered,
        mount,
        setRoutes: (keys: string[]) => {
            routes = keys.map(key => ({ key }));
        },
        opacity: (p: number) => {
            progress.setValue(p);
            return style.cardStyle[1].opacity.value;
        },
        dispose: () => {
            mounted.forEach(screen => screen.unmount());
            navigator.unmount();
        },
    };
}

it.each(['push', 'replace'])('fades only the covered card over the first half of %s', action => {
    const flow = setup();
    if (action === 'replace') flow.setRoutes(['top']);
    // StackView's default replace keeps the old route underneath, not closing.
    flow.top.emit('transitionStart', false);
    expect(read(flow.top.signal)).toBe(0);
    for (const [progress, opacity] of [
        [0, 1],
        [0.01, 0.98],
        [0.25, 0.5],
        [0.5, 0],
        [0.75, 0],
        [1, 0],
    ]) {
        expect(flow.opacity(progress)).toBeCloseTo(opacity);
    }
    flow.top.emit('transitionEnd', false);
    expect(read(flow.top.signal)).toBe(0);
    flow.dispose();
});

it('uses only the covering route signal, even if the covered card has stale local flags', () => {
    const style = walletSetupCardStyleInterpolator(
        props(new Animated.Value(0.75), true, 1, 1),
        new Animated.Value(0)
    );
    expect((style.cardStyle as any)[1].opacity.value).toBe(0);
});

it.each(['gestureEnd', 'gestureCancel'])(
    'keeps a cancelled swipe linear through %s and resets at settling end',
    event => {
        const flow = setup();
        flow.top.emit('gestureStart');
        for (const p of [1, 0.999, 0.99, 0.9, 0.75]) expect(flow.opacity(p)).toBeCloseTo(1 - p);
        // Card.animate runs before onGestureEnd/onGestureCanceled.
        flow.top.emit('transitionStart', false);
        flow.top.emit(event);
        expect(read(flow.top.signal)).toBe(1);
        flow.covered.emit('transitionEnd', false); // An unrelated card cannot end this return.
        for (const p of [0.8, 0.9, 0.99, 1]) expect(flow.opacity(p)).toBeCloseTo(1 - p);
        flow.top.emit('transitionEnd', false);
        expect(read(flow.top.signal)).toBe(0);
        expect(flow.opacity(1)).toBe(0);
        flow.top.emit('transitionStart', false);
        expect(flow.opacity(0.75)).toBe(0);
        flow.dispose();
    }
);

it('keeps a completed swipe linear past the early close event until the animation finishes', () => {
    const flow = setup();
    flow.top.emit('gestureStart');
    expect(flow.opacity(0.999)).toBeCloseTo(0.001);
    flow.top.emit('transitionStart', true);
    flow.top.emit('gestureEnd');
    // Card.tsx calls onClose after 16ms, before StackView dispatches pop.
    flow.top.emit('transitionEnd', true);
    expect(read(flow.top.signal)).toBe(1);
    flow.setRoutes(['covered']);
    for (const p of [0.6, 0.25, 0.01, 0]) expect(flow.opacity(p)).toBeCloseTo(1 - p);
    flow.top.emit('transitionEnd', true);
    expect(read(flow.top.signal)).toBe(0);
    expect(flow.opacity(0)).toBe(1);
    flow.dispose();
});

it('reveals from the first progress change after the covering route is removed', () => {
    const flow = setup();
    flow.setRoutes(['covered']);
    flow.top.emit('transitionStart', true);
    for (const p of [1, 0.999, 0.99, 0.75, 0.5, 0]) expect(flow.opacity(p)).toBeCloseTo(1 - p);
    flow.top.emit('transitionEnd', true);
    expect(read(flow.top.signal)).toBe(0);
    flow.dispose();
});

it.each(['push', 'replace'])(
    'clears an interrupted return for a new %s and ignores old cleanup',
    action => {
        const flow = setup();
        flow.top.emit('gestureStart');
        expect(read(flow.top.signal)).toBe(1);
        flow.setRoutes(action === 'push' ? ['covered', 'top', 'new'] : ['covered', 'new']);
        const next = flow.mount('new');
        next.emit('transitionStart', false);
        expect(read(next.signal)).toBe(0);
        expect(flow.opacity(0.75)).toBe(0);
        next.emit('gestureStart');
        flow.top.emit('transitionEnd', false);
        flow.top.unmount();
        expect(read(next.signal)).toBe(1);
        next.emit('transitionStart', false);
        next.emit('transitionEnd', false);
        expect(read(next.signal)).toBe(0);
        flow.dispose();
    }
);

it('resets an unfinished return when its card unmounts and unsubscribes the events', () => {
    const flow = setup();
    flow.top.emit('gestureStart');
    flow.top.unmount();
    expect(read(flow.top.signal)).toBe(0);
    flow.top.emit('gestureStart');
    expect(read(flow.top.signal)).toBe(0);
    flow.dispose();
});
