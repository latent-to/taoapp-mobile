/**
 * Sheets declared in screens and drawn by the one host, rendered for real: the content keeps the
 * declaring screen's navigation, follows what that screen types in the same paint, stacks in the
 * order the sheets opened, hides what lies beneath from a screen reader, takes Android's back on
 * the top sheet — after a help panel — and closes when its screen loses the focus.
 */
jest.mock('react-reconciler/node_modules/scheduler', () =>
    require('react-reconciler/node_modules/scheduler/unstable_mock')
);

const mockBackListeners: (() => boolean)[] = [];
/** The done callbacks of the tweens started and not yet finished. */
const mockTweens: ((finished: boolean) => void)[] = [];

jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    ScrollView: 'Scroll',
    TouchableWithoutFeedback: 'Backdrop',
    StyleSheet: { create: (value: unknown) => value, absoluteFill: { position: 'absolute' } },
    useWindowDimensions: () => ({ width: 390, height: 800, fontScale: 1 }),
    Keyboard: {
        addListener: () => ({ remove: () => undefined }),
        isVisible: () => false,
        dismiss: () => undefined,
    },
    LayoutAnimation: { configureNext: () => undefined, Types: {} },
    Platform: { OS: 'android' },
    I18nManager: { isRTL: false },
    AccessibilityInfo: { sendAccessibilityEvent: () => undefined },
    BackHandler: {
        addEventListener: (_event: string, listener: () => boolean) => {
            mockBackListeners.push(listener);
            return {
                remove: () => mockBackListeners.splice(mockBackListeners.indexOf(listener), 1),
            };
        },
    },
}));
jest.mock('@react-navigation/native', () => {
    const { createContext } = jest.requireActual('react');
    return {
        NavigationContext: createContext(undefined),
        NavigationRouteContext: createContext(undefined),
    };
});
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    useAnimatedStyle: (style: () => object) => style(),
    useSharedValue: (value: unknown) => ({ value }),
    withTiming: (target: unknown, _config: unknown, done?: (finished: boolean) => void) => {
        if (done) mockTweens.push(done);
        return target;
    },
}));
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));
jest.mock('react-native-gesture-handler', () => {
    const chain: any = new Proxy({}, { get: () => () => chain });
    return {
        Gesture: { Pan: () => chain, Native: () => chain },
        GestureDetector: ({ children }: { children: unknown }) => children,
    };
});
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('@/src/hooks/useKeyboardShown', () => ({ useKeyboardShown: () => false }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'IconButton' }));
jest.mock('@/src/components/ui/FoldingSearch', () => ({ FoldingSearch: 'FoldingSearch' }));
jest.mock('@/src/components/ui/HelpPanel', () => ({ HelpPanel: 'HelpPanel' }));

import React, { useContext, useState } from 'react';
import { NavigationContext } from '@react-navigation/native';
import { createTestRoot, isInside, type TestNode } from '@/src/lib/__tests__/react-test-root';
import { BottomModal } from '../BottomModal';
import { SheetCoveredApp, SheetHost } from '../SheetHost';
import { HelpProvider, useHelp } from '@/src/contexts/HelpContext';
import { getHostedSheets, subscribeHostedSheets } from '@/src/lib/sheet-stack';
import { getPresentSheets, subscribeSheets } from '@/src/lib/sheet-presence';

const h = React.createElement;
const frames: (() => void)[] = [];
const realFrame = (global as any).requestAnimationFrame;
beforeAll(() => {
    (global as any).requestAnimationFrame = (frame: () => void) => frames.push(frame);
    (global as any).cancelAnimationFrame = () => undefined;
});
afterAll(() => {
    (global as any).requestAnimationFrame = realFrame;
});

let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
    root = createTestRoot();
    mockBackListeners.length = 0;
    mockTweens.length = 0;
    frames.length = 0;
});
afterEach(() => {
    root.unmount();
    expect(getHostedSheets()).toEqual([]);
    expect(getPresentSheets()).toEqual([]);
});

/** The app: screens under the navigator's place, then the host, all under the root help. */
function App({ children }: { children: React.ReactNode }) {
    return h(HelpProvider, null, h(SheetCoveredApp, null, children), h(SheetHost));
}
/** Android's back as Android delivers it: newest listener first, until one takes it. */
const pressBack = () => [...mockBackListeners].reverse().some(listener => listener());
/** A screen's navigation, with the focus events a test fires itself. */
function fakeNavigation() {
    const listeners = new Map<string, Set<() => void>>();
    let focused = true;
    return {
        isFocused: () => focused,
        addListener: (event: string, listener: () => void) => {
            if (!listeners.has(event)) listeners.set(event, new Set());
            listeners.get(event)!.add(listener);
            return () => listeners.get(event)!.delete(listener);
        },
        emit: (event: 'focus' | 'blur') => {
            focused = event === 'focus';
            listeners.get(event)?.forEach(listener => listener());
        },
    };
}
const host = () => root.find(node => node.type === 'View' && node.props.collapsable === false)!;
const app = () => root.container.children[0].children[0];
/** The view the host keeps around each sheet it holds, bottom to top; it hides one away. */
const places = () => host().children;
/** Each sheet drawn in the host, bottom to top: a sheet that has slid away draws nothing. */
const layers = () => places().flatMap(place => place.children);
const layerOf = (testID: string) =>
    layers().find(layer => root.all(layer).some(node => node.props.testID === testID))!;
const placeOf = (testID: string) =>
    places().find(place => root.all(place).some(node => node.props.testID === testID))!;
/** The slides and settles of every sheet up: frames run, tweens finish, React catches up. */
async function settleSheets() {
    for (let round = 0; round < 4; round += 1) {
        frames.splice(0).forEach(frame => frame());
        mockTweens.splice(0).forEach(done => done(true));
        await root.settle();
    }
}

describe('a sheet declared in a screen', () => {
    it('is drawn by the host, above the app, with the declaring screen’s navigation', async () => {
        const navigation = fakeNavigation() as any;
        function Probe() {
            return h('Probe', { testID: 'probe', navigation: useContext(NavigationContext) });
        }
        root.render(
            h(
                App,
                null,
                h(
                    NavigationContext.Provider,
                    { value: navigation },
                    h(
                        'Screen',
                        { testID: 'screen' },
                        h(
                            BottomModal,
                            { visible: true, title: 'Pick', onClose: jest.fn() },
                            h(Probe)
                        )
                    )
                )
            )
        );
        await settleSheets();
        const probe = root.find(node => node.props.testID === 'probe')!;
        expect(probe.props.navigation).toBe(navigation);
        expect(isInside(probe, host())).toBe(true);
        // Nothing is left where the sheet was declared.
        expect(root.find(node => node.props.testID === 'screen')!.children).toEqual([]);
    });

    it('shows what the screen typed in the same paint, never a frame behind', async () => {
        let type: (text: string) => void = () => undefined;
        function Screen() {
            const [text, setText] = useState('');
            type = setText;
            return h(
                BottomModal,
                { visible: true, title: 'Amount', onClose: jest.fn() },
                h('TextInput', { testID: 'amount', value: text, onChangeText: setText })
            );
        }
        root.render(h(App, null, h(Screen)));
        await settleSheets();
        // A keystroke at default priority, the case React may otherwise split across paints: the
        // screen re-renders, the sheet is handed over from a layout effect, and the host's
        // re-render is flushed before React hands the commit over to be drawn.
        root.find(node => node.props.testID === 'amount')!.props.onChangeText('12');
        await root.flushUntilPaint();
        expect(root.find(node => node.props.testID === 'amount')!.props.value).toBe('12');
        type('12.5');
        await root.flushUntilPaint();
        expect(root.find(node => node.props.testID === 'amount')!.props.value).toBe('12.5');
    });

    it('leaves at once when its screen does, and says nothing', async () => {
        const onCloseComplete = jest.fn();
        let leave: () => void = () => undefined;
        function Screen() {
            const [here, setHere] = useState(true);
            leave = () => setHere(false);
            return here
                ? h(BottomModal, {
                      visible: true,
                      title: 'Pick',
                      onClose: jest.fn(),
                      onCloseComplete,
                  })
                : null;
        }
        root.render(h(App, null, h(Screen)));
        await settleSheets();
        expect(layers()).toHaveLength(1);
        leave();
        await root.flushUntilPaint();
        expect(layers()).toHaveLength(0);
        expect(onCloseComplete).not.toHaveBeenCalled();
    });

    it('calls onOpen on the opening, before the sheet settles', async () => {
        const calls: string[] = [];
        let setVisible: (visible: boolean) => void = () => undefined;
        function Screen() {
            const [visible, set] = useState(false);
            setVisible = set;
            return h(BottomModal, {
                visible,
                title: 'Pick',
                onClose: () => set(false),
                onOpen: () => calls.push('open'),
            });
        }
        root.render(h(App, null, h(Screen)));
        expect(calls).toEqual([]);
        setVisible(true);
        await root.settle();
        expect(calls).toEqual(['open']);
        await settleSheets();
        expect(calls).toEqual(['open']);
    });

    it('costs the host nothing while closed, and leaves it once it has slid away', async () => {
        let setVisible: (visible: boolean) => void = () => undefined;
        function Screen() {
            const [visible, set] = useState(false);
            setVisible = set;
            return h(BottomModal, { visible, title: 'Pick', onClose: () => set(false) });
        }
        root.render(h(App, null, h(Screen)));
        expect(getHostedSheets()).toEqual([]);
        setVisible(true);
        await settleSheets();
        expect(getHostedSheets()).toHaveLength(1);
        setVisible(false);
        await root.settle();
        // Sliding away it is still drawn; gone, it is gone from the host too.
        expect(getHostedSheets()).toHaveLength(1);
        await settleSheets();
        expect(getHostedSheets()).toEqual([]);
        expect(layers()).toHaveLength(0);
    });

    it('closes when its screen loses the focus, as its ✕ would', async () => {
        const navigation = fakeNavigation();
        const onClose = jest.fn();
        root.render(
            h(
                App,
                null,
                h(
                    NavigationContext.Provider,
                    { value: navigation as any },
                    h(BottomModal, { visible: true, title: 'Pick', onClose })
                )
            )
        );
        await settleSheets();
        navigation.emit('blur');
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['refused', { dismissBlocked: true }],
        ['refused only to closing', { dismissBlocked: 'close-only' as const }],
        ['under a blocking overlay', { blockingOverlay: h('Overlay') }],
        ['already closed', { visible: false }],
    ])('stays its screen’s when the screen loses the focus while %s', async (_case, extra) => {
        const navigation = fakeNavigation();
        const onClose = jest.fn();
        root.render(
            h(
                App,
                null,
                h(
                    NavigationContext.Provider,
                    { value: navigation as any },
                    h(BottomModal, { visible: true, title: 'Pick', onClose, ...extra })
                )
            )
        );
        await settleSheets();
        navigation.emit('blur');
        expect(onClose).not.toHaveBeenCalled();
    });

    it('that refuses to close hides with its screen, over nothing, and is back with it', async () => {
        const navigation = fakeNavigation();
        root.render(
            h(
                App,
                null,
                h(
                    NavigationContext.Provider,
                    { value: navigation as any },
                    h(BottomModal, {
                        visible: true,
                        title: 'Pick',
                        onClose: jest.fn(),
                        dismissBlocked: true,
                        children: h('Content', { testID: 'content' }),
                    })
                )
            )
        );
        await settleSheets();
        const sheet = layerOf('content');
        expect(placeOf('content').props.style).toEqual({ position: 'absolute' });
        expect(getPresentSheets()).toHaveLength(1);

        // The app moved to another page: the sheet is drawn over nothing, takes no back
        // press and hides nothing from a screen reader — but it is still its screen's,
        // mounted as it was, and still open: nothing may open a second sheet over it.
        navigation.emit('blur');
        await settleSheets();
        expect(placeOf('content').props.style).toEqual({ display: 'none' });
        expect(layerOf('content')).toBe(sheet);
        expect(getPresentSheets()).toHaveLength(1);
        expect(pressBack()).toBe(false);
        expect(app().props.accessibilityElementsHidden).toBe(false);

        navigation.emit('focus');
        await settleSheets();
        expect(placeOf('content').props.style).toEqual({ position: 'absolute' });
        expect(layerOf('content')).toBe(sheet);
        expect(getPresentSheets()).toHaveLength(1);
        expect(app().props.accessibilityElementsHidden).toBe(true);
    });

    it('calls onCloseComplete only after the commit that took it off the screen', async () => {
        let drawnAtComplete: TestNode[] | null = null;
        let close: () => void = () => undefined;
        function Screen() {
            const [visible, setVisible] = useState(true);
            close = () => setVisible(false);
            return h(BottomModal, {
                visible,
                title: 'Pick',
                onClose: () => setVisible(false),
                onCloseComplete: () => {
                    drawnAtComplete = [...layers()];
                },
                children: h('Content', { testID: 'content' }),
            });
        }
        root.render(h(App, null, h(Screen)));
        await settleSheets();
        close();
        await root.settle();
        await settleSheets();
        expect(drawnAtComplete).toEqual([]);
    });
});

describe('two sheets', () => {
    let setOpen: (open: { a: boolean; b: boolean }) => void = () => undefined;
    const onInternalBack = { a: jest.fn(() => true), b: jest.fn(() => true) };
    function Screens() {
        const [open, set] = useState({ a: false, b: false });
        setOpen = set;
        return h(
            React.Fragment,
            null,
            h(
                BottomModal,
                {
                    visible: open.a,
                    title: 'A',
                    onClose: jest.fn(),
                    onInternalBack: onInternalBack.a,
                },
                h('Content', { testID: 'a' })
            ),
            h(
                BottomModal,
                {
                    visible: open.b,
                    title: 'B',
                    onClose: jest.fn(),
                    onInternalBack: onInternalBack.b,
                },
                h('Content', { testID: 'b' })
            )
        );
    }
    const order = () =>
        layers().map(layer =>
            root.all(layer).some(node => node.props.testID === 'a') ? 'a' : 'b'
        );
    beforeEach(() => {
        onInternalBack.a.mockClear();
        onInternalBack.b.mockClear();
    });

    it('stack in the order they opened, not the order they were declared', async () => {
        root.render(h(App, null, h(Screens)));
        setOpen({ a: false, b: true });
        await settleSheets();
        setOpen({ a: true, b: true });
        await settleSheets();
        expect(order()).toEqual(['b', 'a']);
    });

    it('leave only the top one to a screen reader, and the app behind to none', async () => {
        root.render(h(App, null, h(Screens)));
        expect(app().props.importantForAccessibility).toBe('auto');
        setOpen({ a: true, b: false });
        await settleSheets();
        setOpen({ a: true, b: true });
        await settleSheets();
        expect(app().props).toMatchObject({
            accessibilityElementsHidden: true,
            importantForAccessibility: 'no-hide-descendants',
        });
        expect(layerOf('a').props).toMatchObject({
            accessibilityViewIsModal: false,
            importantForAccessibility: 'no-hide-descendants',
        });
        expect(layerOf('b').props).toMatchObject({
            accessibilityViewIsModal: true,
            importantForAccessibility: 'auto',
        });
    });

    it('send Android back to the top sheet through one listener, kept while any is up', async () => {
        root.render(h(App, null, h(Screens)));
        expect(mockBackListeners).toHaveLength(0);
        setOpen({ a: true, b: false });
        await settleSheets();
        const listener = mockBackListeners[0];
        setOpen({ a: true, b: true });
        await settleSheets();
        // The same one listener: a sheet coming up never jumps ahead of anything.
        expect(mockBackListeners).toEqual([listener]);
        expect(pressBack()).toBe(true);
        expect(onInternalBack.b).toHaveBeenCalledTimes(1);
        expect(onInternalBack.a).not.toHaveBeenCalled();
        setOpen({ a: false, b: false });
        await settleSheets();
        expect(mockBackListeners).toHaveLength(0);
    });

    it('let a help panel over everything close first on back', async () => {
        let help: ReturnType<typeof useHelp> | null = null;
        function HelpReader() {
            help = useHelp();
            return null;
        }
        root.render(h(App, null, h(HelpReader), h(Screens)));
        // A panel opened under a sheet a site's request then brought up: its listener is older
        // than the host's, so the host asks it first.
        help!.showHelp('support-id');
        await root.settle();
        setOpen({ a: true, b: false });
        await settleSheets();
        expect(pressBack()).toBe(true);
        await root.settle();
        expect(onInternalBack.a).not.toHaveBeenCalled();
        expect(root.find(node => node.type === 'HelpPanel')).toBeUndefined();
        pressBack();
        expect(onInternalBack.a).toHaveBeenCalledTimes(1);
    });
});

describe('the registry and the host never disagree', () => {
    // The back listener consumes a press whenever anything is on record, and a press arrives
    // only between frames — so at every paint, every present sheet must have its layer in the
    // host. Registration and hosting both happen before paint for exactly this reason.
    it('keeps every present sheet backed by a hosted layer at every paint', async () => {
        const audit = () => {
            const hostedIds = new Set(getHostedSheets().map(sheet => sheet.id));
            return getPresentSheets()
                .filter(sheet => !hostedIds.has(sheet.id))
                .map(sheet => sheet.id);
        };
        let set: (next: { a: boolean; here: boolean }) => void = () => undefined;
        function Screen() {
            const [state, setState] = useState({ a: false, here: true });
            set = setState;
            return state.here
                ? h(BottomModal, {
                      visible: state.a,
                      title: 'Pick',
                      onClose: () => setState(current => ({ ...current, a: false })),
                  })
                : null;
        }
        root.render(h(App, null, h(Screen)));
        const steps: (() => void)[] = [
            () => set({ a: true, here: true }),
            () => getPresentSheets()[0]?.dismiss(),
            () => set({ a: true, here: true }),
            () => set({ a: false, here: true }),
            () => set({ a: true, here: true }),
            () => set({ a: true, here: false }),
        ];
        const breaches: string[] = [];
        for (const step of steps) {
            step();
            // The frame right after the change, and every frame while tweens settle.
            await root.flushUntilPaint();
            breaches.push(...audit());
            await settleSheets();
            breaches.push(...audit());
        }
        expect(breaches).toEqual([]);
    });
});

describe('help opened inside a sheet', () => {
    it('closes on back before the sheet, however often the screen redraws meanwhile', async () => {
        const onInternalBack = jest.fn(() => true);
        let help: ReturnType<typeof useHelp> | null = null;
        let redraw: () => void = () => undefined;
        function Hint() {
            help = useHelp();
            return null;
        }
        function Screen() {
            const [count, setCount] = useState(0);
            redraw = () => setCount(value => value + 1);
            return h(
                BottomModal,
                { visible: true, title: `Pick ${count}`, onClose: jest.fn(), onInternalBack },
                h(Hint)
            );
        }
        root.render(h(App, null, h(Screen)));
        await settleSheets();
        // The hint reaches the sheet's own panel host, drawn in the sheet's layer.
        help!.showHelp('support-id');
        await root.settle();
        const panel = root.find(node => node.type === 'HelpPanel')!;
        expect(isInside(panel, layers()[0])).toBe(true);
        // Redraws hand the sheet over again; a listener registered anew would now come first.
        redraw();
        redraw();
        await root.settle();
        expect(pressBack()).toBe(true);
        await root.settle();
        expect(root.find(node => node.type === 'HelpPanel')).toBeUndefined();
        expect(onInternalBack).not.toHaveBeenCalled();
        pressBack();
        expect(onInternalBack).toHaveBeenCalledTimes(1);
    });
});
