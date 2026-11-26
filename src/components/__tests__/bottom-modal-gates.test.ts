/**
 * The sheet as the host draws it (`SheetView`). It opens with its content in place: the content
 * mounts right after the surface, the slide starts on the frame after, and the sheet tells its
 * content once it has settled. Its header is spaced by the one title gap.
 *
 * The sheet's two gates. Until its open animation has finished, the content swallows taps and
 * the drag is off — a close must not start mid-open. And while a blocking overlay is up, no path
 * closes it or steps back inside it: not the backdrop, not the ✕, not Android's back, not the
 * drag. A help panel opened inside it is drawn in the sheet's own layer, and Android's back
 * closes that panel before anything else. On top it is the one thing a screen reader walks.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
/** The tweens started and not yet finished: where each goes, and the callback it ends on. */
const mockTweens: { target: unknown; done?: (finished: boolean) => void }[] = [];
/** The last pan gesture the sheet built, with what it was told. */
let mockPan: {
    enabled: boolean;
    onStart?: () => void;
    onUpdate?: (e: any) => void;
    onEnd?: (e: any) => void;
    alongside: unknown[];
};
/** The last gesture the sheet gave its content's own scroll. */
let mockNative: { onBegin?: () => void; onFinalize?: () => void };
/** Whether another sheet lies over this one, as the host says. */
let mockCovered = false;
/** What the sheet put on record while on screen (`sheet-presence`). */
const mockPresent: any[] = [];
const mockKeyboard = { visible: false, dismiss: jest.fn() };
const mockFocus = jest.fn();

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
    useLayoutEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    useContext: () => ({ covered: mockCovered }),
}));
jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'TouchableOpacity',
    StyleSheet: { create: (value: unknown) => value, absoluteFill: { position: 'absolute' } },
    TouchableWithoutFeedback: 'Backdrop',
    ScrollView: 'Scroll',
    useWindowDimensions: () => ({ width: 390, height: 800, fontScale: 1 }),
    Keyboard: {
        addListener: () => ({ remove: () => undefined }),
        isVisible: () => mockKeyboard.visible,
        dismiss: () => mockKeyboard.dismiss(),
    },
    LayoutAnimation: { configureNext: jest.fn(), Types: {} },
    Platform: { OS: 'android' },
    I18nManager: { isRTL: false },
    AccessibilityInfo: { sendAccessibilityEvent: (...a: unknown[]) => mockFocus(...a) },
}));
jest.mock('@react-navigation/native', () => ({
    NavigationContext: {},
    NavigationRouteContext: {},
}));
jest.mock('@/src/components/SheetHost', () => ({ SheetLayerContext: {} }));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    useAnimatedStyle: (style: () => object) => style(),
    useSharedValue: (value: unknown) => ({ value }),
    withTiming: (target: unknown, _config: unknown, done?: (finished: boolean) => void) => {
        mockTweens.push({ target, done });
        return target;
    },
}));
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));
jest.mock('react-native-gesture-handler', () => ({
    Gesture: {
        Pan: () => {
            const pan: any = { enabled: true, alongside: [] };
            mockPan = pan;
            const builder: any = {
                enabled: (on: boolean) => ((pan.enabled = on), builder),
                onStart: (fn: any) => ((pan.onStart = fn), builder),
                onUpdate: (fn: any) => ((pan.onUpdate = fn), builder),
                onEnd: (fn: any) => ((pan.onEnd = fn), builder),
                simultaneousWithExternalGesture: (other: unknown) => (
                    pan.alongside.push(other),
                    builder
                ),
            };
            return builder;
        },
        Native: () => {
            const native: any = {};
            mockNative = native;
            const builder: any = {
                native,
                onBegin: (fn: any) => ((native.onBegin = fn), builder),
                onFinalize: (fn: any) => ((native.onFinalize = fn), builder),
            };
            return builder;
        },
    },
    GestureDetector: 'GestureDetector',
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('@/src/hooks/useKeyboardShown', () => ({ useKeyboardShown: () => false }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/components/ui/HeaderIconButton', () => ({ HeaderIconButton: 'IconButton' }));
jest.mock('@/src/components/ui/FoldingSearch', () => ({ FoldingSearch: 'FoldingSearch' }));
jest.mock('@/src/contexts/HelpContext', () => ({ HelpProvider: 'HelpProvider' }));
jest.mock('@/src/lib/sheet-presence', () => ({
    registerSheet: (sheet: unknown) => {
        mockPresent.push(sheet);
        return () => mockPresent.splice(mockPresent.indexOf(sheet), 1);
    },
}));
// The real theme and styles: the title gap is read off the drawn styles.
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

const { SheetView, sheetTitleGap } = require('../BottomModal') as typeof import('../BottomModal');
const { SheetSettledContext } = jest.requireActual(
    '@/src/contexts/SheetSettledContext'
) as typeof import('@/src/contexts/SheetSettledContext');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
/** The sheet's layer in the host. */
const layer = () => nodes()[0].props;
/** Android's back, as the host sends it while this sheet is on top. */
const androidBack = () => mockPresent[mockPresent.length - 1].back();
const backdrop = () => nodes().find(node => node.type === 'Backdrop')!.props;
const closeButton = () => nodes().find(node => node.props?.testID === 'sheet-close')!.props;
const surface = () =>
    nodes().find(node => node.type === 'AnimatedView' && node.props.pointerEvents)!.props;
const finishTweens = () => {
    for (const tween of mockTweens.splice(0)) tween.done?.(true);
};

/** Frames asked for and not run yet. */
const frames = new Map<number, () => void>();
let nextFrame = 0;
const runFrames = () => {
    const due = [...frames.values()];
    frames.clear();
    due.forEach(frame => frame());
    mockHarness.render();
};

let visible = true;
let props: Record<string, unknown> = {};
const onClose = jest.fn(() => {
    visible = false;
});
const onInternalBack = jest.fn(() => false);
const render = () =>
    mockHarness.render(() =>
        SheetView({
            sheetId: 'sheet',
            visible,
            onClose,
            onInternalBack,
            title: 'Sheet',
            children: null,
            ...props,
        })
    );

/** Up to the moment the slide has started, not finished. */
async function openMidway() {
    render();
    await mockHarness.flush();
    runFrames();
}
async function open() {
    await openMidway();
    finishTweens();
    await mockHarness.flush();
}

const realFrames = {
    request: (global as any).requestAnimationFrame,
    cancel: (global as any).cancelAnimationFrame,
};
beforeAll(() => {
    (global as any).requestAnimationFrame = (frame: () => void) => {
        nextFrame += 1;
        frames.set(nextFrame, frame);
        return nextFrame;
    };
    (global as any).cancelAnimationFrame = (id: number) => frames.delete(id);
});
afterAll(() => {
    (global as any).requestAnimationFrame = realFrames.request;
    (global as any).cancelAnimationFrame = realFrames.cancel;
});
beforeEach(() => {
    jest.clearAllMocks();
    mockTweens.length = 0;
    frames.clear();
    visible = true;
    props = {};
    mockCovered = false;
    mockPresent.length = 0;
    mockKeyboard.visible = false;
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('a sheet opens with its content in place', () => {
    const content = { type: 'Content', props: {}, key: null };
    const contentShown = () => nodes().some(node => node.type === 'Content');
    const settled = () =>
        nodes().find(node => node.type === SheetSettledContext.Provider)?.props.value;
    /** The slide in: the sheet's timing towards its open place. */
    const slides = () => mockTweens.filter(tween => tween.target === 0 && tween.done);
    beforeEach(() => {
        props = { children: content };
        render();
    });

    it('mounts the content right after the surface and slides on the frame after', () => {
        // A layer of the app's window, not a native one.
        expect(nodes()[0].type).toBe('View');
        expect(nodes().some(node => node.type === 'Modal')).toBe(false);
        // The content is up, and the slide waits for the next frame.
        expect(contentShown()).toBe(true);
        expect(slides()).toHaveLength(0);
        runFrames();
        expect(slides()).toHaveLength(1);
        // Nothing waits for the slide to end before it appears, and nothing fades in.
        expect(contentShown()).toBe(true);
        expect(nodes().filter(node => node.props?.entering !== undefined)).toEqual([]);
    });

    it('does not slide in a sheet closed before its frame came', () => {
        visible = false;
        render();
        runFrames();
        expect(slides()).toHaveLength(0);
    });

    it('tells its content whether it has settled', () => {
        runFrames();
        expect(settled()).toBe(false);
        // The slide in ends.
        slides()[0].done!(true);
        mockHarness.render();
        expect(settled()).toBe(true);
    });
});

describe('a sheet’s header is spaced by the one title gap', () => {
    const header = { type: 'HeaderContent', props: {}, key: null };
    const flat = (node: any) =>
        Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
    /** The sheet opened, then its title block and the block holding its header. */
    function drawSheet(extra: Record<string, unknown>) {
        props = { header, ...extra };
        render();
        const views = nodes().filter(node => node.type === 'View');
        const title = nodes().find(node => node.type === 'Text' && node.props.children === 'Sheet');
        return {
            titleSection: views.filter(
                view => walk(view).includes(title) && flat(view).marginBottom !== undefined
            )[0],
            headerBlock: views.find(view => [view.props.children].flat().includes(header)),
        };
    }

    it('keeps the gap under the title the same under the header', () => {
        const { titleSection, headerBlock } = drawSheet({});
        expect(sheetTitleGap).toBeGreaterThan(0);
        expect(flat(titleSection).marginBottom).toBe(sheetTitleGap);
        expect(flat(headerBlock).paddingBottom).toBe(sheetTitleGap);
        expect(flat(headerBlock).gap).toBeUndefined();
    });

    it('spaces a header by the gap its host asks for, between its items and under it', () => {
        const { titleSection, headerBlock } = drawSheet({ headerGap: 0 });
        expect(flat(titleSection).marginBottom).toBe(sheetTitleGap);
        expect(flat(headerBlock)).toMatchObject({ gap: 0, paddingBottom: 0 });
    });
});

describe('the sheet’s edges', () => {
    const { appLayout } = jest.requireActual('@/src/theme') as typeof import('@/src/theme');
    const flat = (node: any) =>
        Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
    const header = { type: 'HeaderContent', props: {}, key: null };
    const footer = { type: 'FooterContent', props: {}, key: null };
    const holding = (child: unknown) =>
        nodes().find(node => node.type === 'View' && [node.props.children].flat().includes(child))!;

    it('holds every horizontal content edge on the page gutter, the ✕ on the title row’s edge', () => {
        props = { header, footer };
        render();
        const title = nodes().find(node => node.type === 'Text' && node.props.children === 'Sheet');
        const titleSection = nodes().find(
            node => node.type === 'View' && walk(node).includes(title) && flat(node).marginBottom
        )!;
        const edges = [
            flat(titleSection),
            flat(holding(header)),
            flat(holding(footer)),
            Object.assign(
                {},
                ...[nodes().find(node => node.type === 'Scroll').props.contentContainerStyle]
                    .flat(Infinity)
                    .filter(Boolean)
            ),
        ];
        expect(edges.map(edge => edge.paddingHorizontal)).toEqual(
            Array(4).fill(appLayout.screenPadding)
        );
        // The ✕ ends on the title row's edge, the one gap under the title.
        const x = nodes().find(node => node.props?.testID === 'sheet-close');
        const close = nodes()
            .filter(node => node.type === 'View' && walk(node).includes(x))
            .pop();
        expect(flat(close).right).toBe(0);
        expect(sheetTitleGap).toBe(appLayout.titleGap);
    });
});

describe('the sheet reporting its scroll', () => {
    const scrolled = (y: number) => ({ nativeEvent: { contentOffset: { y } } });

    it('reports every offset it keeps, from the one scroll handler it has', () => {
        const scrollOffsetRef = { current: 0 };
        const onScrollOffset = jest.fn();
        props = { scrollOffsetRef, onScrollOffset };
        render();
        const handlers = nodes().filter(node => node.props?.onScroll);
        expect(handlers.map(node => node.type)).toEqual(['Scroll']);
        handlers[0].props.onScroll(scrolled(10));
        handlers[0].props.onScroll(scrolled(30));
        expect(scrollOffsetRef.current).toBe(30);
        expect(onScrollOffset.mock.calls).toEqual([[10], [30]]);
    });

    it('reports once a frame, at the throttle the theme names', () => {
        const { scrollEventThrottleMs } = jest.requireActual('@/src/theme');
        expect(scrollEventThrottleMs).toBe(16);
        render();
        expect(nodes().find(node => node.type === 'Scroll').props.scrollEventThrottle).toBe(
            scrollEventThrottleMs
        );
    });
});

describe('the sheet until it has opened', () => {
    it('swallows taps and takes no drag while it slides in', async () => {
        await openMidway();
        expect(surface().pointerEvents).toBe('box-only');
        expect(mockPan.enabled).toBe(false);
    });

    it('becomes touchable and draggable once the slide has finished', async () => {
        await open();
        expect(surface().pointerEvents).toBe('auto');
        expect(mockPan.enabled).toBe(true);
    });

    it('goes untouchable again as it closes', async () => {
        await open();
        visible = false;
        render();
        expect(surface().pointerEvents).toBe('box-only');
        expect(mockPan.enabled).toBe(false);
    });
});

describe('the page behind a sheet', () => {
    it('dims by half, in either mode', async () => {
        const { colorPalettes } = jest.requireActual('@/src/theme') as typeof import('@/src/theme');
        await open();
        const veil = backdrop().children;
        const style = Object.assign({}, ...[veil.props.style].flat(Infinity).filter(Boolean));
        expect(style.backgroundColor).toBe(colorPalettes.dark.background.sheetScrim);
        for (const palette of Object.values(colorPalettes))
            expect(palette.background.sheetScrim).toBe('rgba(0, 0, 0, 0.5)');
    });
});

describe('a sheet longer than the screen, on Android', () => {
    const scrolled = (y: number) => ({ nativeEvent: { contentOffset: { y } } });
    const scroll = () => nodes().find(node => node.type === 'Scroll')!;
    /** A drag down, let go far and fast enough to close a sheet that follows it. */
    const dragDown = (onContent: boolean) => {
        if (onContent) mockNative.onBegin!();
        mockPan.onStart!();
        mockPan.onUpdate!({ translationY: 700, translationX: 0 });
        mockPan.onEnd!({ translationY: 700, translationX: 0, velocityY: 2000, velocityX: 0 });
        if (onContent) mockNative.onFinalize!();
        finishTweens();
    };

    it('lets its content scroll by finger: the content’s own scroll runs alongside the drag', async () => {
        await open();
        const detector = nodes().find(
            node => node.type === 'GestureDetector' && node.props.children?.type === 'Scroll'
        )!;
        expect(detector.props.gesture.native).toBe(mockNative);
        expect(mockPan.alongside).toEqual([detector.props.gesture]);
        // At its top the sheet, not a stretch of the content, follows a downward drag.
        expect(scroll().props.overScrollMode).toBe('never');
    });

    it('scrolls a scrolled list back rather than close the sheet', async () => {
        await open();
        scroll().props.onScroll(scrolled(400));
        dragDown(true);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('follows a drag on the content once it stands at its top', async () => {
        await open();
        scroll().props.onScroll(scrolled(400));
        scroll().props.onScroll(scrolled(0));
        dragDown(true);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('follows a drag on its title wherever its content stands', async () => {
        await open();
        scroll().props.onScroll(scrolled(400));
        dragDown(false);
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe('the sheet under a blocking overlay', () => {
    it.each([
        ['the backdrop', () => backdrop().onPress(), 0],
        ['the ✕', () => closeButton().onPress(), 0],
        // Android back asks the sheet to step back first; with nowhere to step, it closes.
        ['Android back', () => androidBack(), 1],
    ] as const)('closes from %s while nothing blocks it', async (_way, close, stepsBack) => {
        await open();
        expect(backdrop().disabled).toBe(false);
        expect(closeButton().disabled).toBe(false);
        close();
        finishTweens();
        expect(onInternalBack).toHaveBeenCalledTimes(stepsBack);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('offers no way out and no way back while an overlay is up', async () => {
        props = { blockingOverlay: 'Overlay' };
        await open();
        expect(backdrop().disabled).toBe(true);
        expect(closeButton().disabled).toBe(true);
        expect(mockPan.enabled).toBe(false);
        backdrop().onPress();
        closeButton().onPress();
        androidBack();
        finishTweens();
        expect(onInternalBack).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('snaps a drag back rather than close under the overlay', async () => {
        props = { blockingOverlay: 'Overlay' };
        await open();
        mockPan.onEnd!({ translationY: 700, translationX: 0, velocityY: 2000, velocityX: 0 });
        finishTweens();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('still steps back inside a sheet blocked from closing only', async () => {
        props = { dismissBlocked: 'close-only' };
        await open();
        expect(closeButton().disabled).toBe(true);
        expect(mockPan.enabled).toBe(true);
        androidBack();
        finishTweens();
        expect(onInternalBack).toHaveBeenCalledTimes(1);
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe('help inside the sheet', () => {
    const content = () => require('react').createElement('Content', { testID: 'sheet-content' });
    const helpHost = () => nodes().find(node => node.type === 'HelpProvider')!;

    it('hosts a help panel in its own layer, around everything the sheet shows', async () => {
        props = { children: content() };
        await open();
        expect(walk(nodes()[0]).filter(node => node.type === 'HelpProvider')).toHaveLength(1);
        const hosted = walk(helpHost().props.children);
        expect(hosted.some(node => node.props?.testID === 'sheet-content')).toBe(true);
        expect(hosted.some(node => node.props?.testID === 'sheet-close')).toBe(true);
    });

    it('closes an open panel on Android back before stepping back or closing', async () => {
        await open();
        const closeIfOpen = jest.fn(() => true);
        helpHost().props.backRef.current = { closeIfOpen };
        androidBack();
        finishTweens();
        expect(closeIfOpen).toHaveBeenCalledTimes(1);
        expect(onInternalBack).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();

        // No panel open: back goes on to the sheet as before.
        closeIfOpen.mockReturnValue(false);
        androidBack();
        finishTweens();
        expect(onInternalBack).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe('the sheet to a screen reader under a blocking overlay', () => {
    const hidden = (props: any) => ({
        hidden: props.accessibilityElementsHidden,
        important: props.importantForAccessibility,
    });

    it('hides the backdrop and the sheet beneath, leaving the overlay the one surface', async () => {
        props = { blockingOverlay: { type: 'Overlay', props: {} } };
        await open();
        expect(hidden(backdrop())).toEqual({ hidden: true, important: 'no-hide-descendants' });
        expect(hidden(surface())).toEqual({ hidden: true, important: 'no-hide-descendants' });
        expect(nodes().some(node => node.type === 'Overlay')).toBe(true);
    });

    it.each([true, 'close-only'] as const)(
        'keeps announcing a disabled Close, the backdrop and the ✕, on a sheet blocked (%s) with no overlay',
        async dismissBlocked => {
            props = { dismissBlocked };
            await open();
            expect(backdrop()).toMatchObject({ disabled: true, accessibilityLabel: 'Close' });
            expect(hidden(backdrop())).toEqual({ hidden: false, important: 'auto' });
            // The ✕ stays on the surface a screen reader still reads, disabled and named.
            expect(closeButton()).toMatchObject({ disabled: true, label: 'Close' });
            expect(hidden(surface())).toEqual({ hidden: false, important: 'auto' });
        }
    );
});

describe('the sheet closing and reopening', () => {
    const onCloseComplete = jest.fn();

    it('unmounts once its close has run, and says so', async () => {
        props = { onCloseComplete };
        await open();
        visible = false;
        render();
        finishTweens();
        await mockHarness.flush();
        expect(mockHarness.output).toBeNull();
        expect(onCloseComplete).toHaveBeenCalledTimes(1);
    });

    it('unmounts even when a drag cuts its close animation short', async () => {
        await open();
        visible = false;
        render();
        for (const tween of mockTweens.splice(0)) tween.done?.(false);
        await mockHarness.flush();
        expect(mockHarness.output).toBeNull();
    });

    it('stays mounted when it is reopened before its close animation ends', async () => {
        props = { onCloseComplete };
        await open();
        visible = false;
        render();
        const closing = mockTweens.splice(0);
        expect(closing).not.toHaveLength(0);
        visible = true;
        render();
        // The reopen cancels the close tween, which still reports in.
        for (const tween of closing) tween.done?.(false);
        await mockHarness.flush();
        expect(mockHarness.output).not.toBeNull();
        expect(onCloseComplete).not.toHaveBeenCalled();
    });

    it('is on record while on screen, under the id the host knows it by', async () => {
        await open();
        expect(mockPresent.map(sheet => sheet.id)).toEqual(['sheet']);
        visible = false;
        render();
        finishTweens();
        await mockHarness.flush();
        expect(mockPresent).toEqual([]);
    });
});

describe('a keyboard up behind a sheet that opens', () => {
    it('goes down: nothing behind the scrim can be typed into', async () => {
        mockKeyboard.visible = true;
        await open();
        expect(mockKeyboard.dismiss).toHaveBeenCalledTimes(1);
    });

    it('is left alone when none is up, and by a reopen catching a closing sheet', async () => {
        await open();
        expect(mockKeyboard.dismiss).not.toHaveBeenCalled();
        visible = false;
        render();
        mockKeyboard.visible = true;
        visible = true;
        render();
        expect(mockKeyboard.dismiss).not.toHaveBeenCalled();
    });
});

describe('the sheet to a screen reader', () => {
    it('is the one thing walked while on top, its title a header', async () => {
        await open();
        expect(layer()).toMatchObject({
            accessibilityViewIsModal: true,
            accessibilityElementsHidden: false,
            importantForAccessibility: 'auto',
        });
        const title = nodes().find(node => node.type === 'Text' && node.props.children === 'Sheet');
        expect(title.props.accessibilityRole).toBe('header');
    });

    it('is out of reach under a sheet opened over it', async () => {
        mockCovered = true;
        await open();
        expect(layer()).toMatchObject({
            accessibilityViewIsModal: false,
            accessibilityElementsHidden: true,
            importantForAccessibility: 'no-hide-descendants',
        });
    });

    it('brings a screen reader to the title once settled, not before', async () => {
        await openMidway();
        const title = nodes().find(node => node.type === 'Text' && node.props.children === 'Sheet');
        const drawn = { tag: 'title' };
        title.props.ref.current = drawn;
        expect(mockFocus).not.toHaveBeenCalled();
        finishTweens();
        await mockHarness.flush();
        expect(mockFocus).toHaveBeenCalledWith(drawn, 'focus');
        expect(mockFocus).toHaveBeenCalledTimes(1);
    });
});

describe('Android back, as the host sends it to the sheet on top', () => {
    const helpHost = () => nodes().find(node => node.type === 'HelpProvider')!;
    it.each([
        { blocked: true, help: true, internal: true, calls: [] },
        { blocked: false, help: true, internal: true, calls: ['help'] },
        { blocked: false, help: false, internal: true, calls: ['help', 'internal'] },
        { blocked: false, help: false, internal: false, calls: ['help', 'internal'] },
        // Only closing refused: back still walks the inner page, and never closes.
        {
            blocked: 'close-only' as const,
            help: false,
            internal: false,
            calls: ['help', 'internal'],
        },
    ])('respects block, help, inner page and sheet order: %j', async scenario => {
        const calls: string[] = [];
        props = {
            dismissBlocked: scenario.blocked,
            onInternalBack: () => {
                calls.push('internal');
                return scenario.internal;
            },
        };
        await open();
        helpHost().props.backRef.current = {
            closeIfOpen: () => {
                calls.push('help');
                return scenario.help;
            },
        };
        mockTweens.length = 0;
        androidBack();
        expect(calls).toEqual(scenario.calls);
        const closes = scenario.blocked === false && !scenario.help && !scenario.internal;
        // A close is two tweens: the sheet down, the backdrop out.
        expect(mockTweens).toHaveLength(closes ? 2 : 0);
        if (closes) {
            // A second back while it closes changes nothing.
            androidBack();
            expect(calls).toEqual(scenario.calls);
            expect(mockTweens).toHaveLength(2);
        }
    });
});
