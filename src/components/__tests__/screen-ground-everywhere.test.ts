import * as fs from 'fs';
import * as path from 'path';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import {
    GroundFill,
    ScreenGroundProvider,
    StickyGroundHeader,
} from '@/src/components/ui/ScreenGround';
import { GroundContext } from '@/src/components/ui/screen-ground-context';
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockContexts: (context: unknown) => unknown = () => null;
const mockUseScreenBackground = jest.fn((kind: string): string | null => kind);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useContext: (context: unknown) => mockContexts(context),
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
}));
// The Animated graph, evaluated lazily: a scroll moves every node built on it, with no render.
jest.mock('react-native', () => {
    const node = (read: () => number): any => ({
        get value() {
            return read();
        },
        interpolate: ({ inputRange, outputRange, extrapolateLeft, extrapolateRight }: any) =>
            node(() => {
                const [x0, x1] = inputRange;
                const [y0, y1] = outputRange;
                let x = read();
                if (x < x0 && extrapolateLeft === 'clamp') x = x0;
                if (x > x1 && extrapolateRight === 'clamp') x = x1;
                return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
            }),
    });
    const value = (v: any) => (typeof v === 'number' ? v : v.value);
    return {
        Animated: {
            Value: function (initial: number) {
                let current = initial;
                return Object.assign(
                    node(() => current),
                    { setValue: (next: number) => (current = next) }
                );
            },
            add: (a: any, b: any) => node(() => value(a) + value(b)),
            multiply: (a: any, b: any) => node(() => value(a) * value(b)),
            event: jest.fn(),
            attachNativeEvent: jest.fn(),
            View: 'AnimatedView',
        },
        StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
        View: 'View',
        useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    };
});
jest.mock('react-native/Libraries/Components/ScrollView/ScrollViewStickyHeader', () => ({
    default: 'StickyHeader',
}));
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => false }));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('@/src/theme', () => ({
    alpha: { overlay: '66', soft: '33' },
    spacing: { sm: 8 },
    appLayout: { screenPadding: 12 },
    componentSizes: { sheet: { heightShare: 0.85 } },
    useTheme: () => ({
        colors: { background: { primary: 'page' }, accent: { primary: 'accent' } },
        themeMode: 'dark',
    }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ screenPadding: 12 }) }));
jest.mock('@/src/hooks/useAccountGroundTint', () => ({ useAccountGroundTint: () => 'tint' }));
jest.mock('@/src/lib/screen-background', () => ({
    useScreenBackground: (kind: string) => mockUseScreenBackground(kind),
}));

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockContexts = () => null;
    mockUseScreenBackground.mockClear();
});

/** An element drawn down to what its function components render, one level at a time. */
const drawn = (element: any) => element.type(element.props);
function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

/**
 * Every screen stands on the washed ground (ScreenGround): ScreenWrapper draws it unless
 * a screen opts out with `ground={false}` — and an opt-out is named here with its reason,
 * so a new screen gets the wash without anyone remembering to ask for it.
 */
const SRC = path.join(__dirname, '..', '..');
const PLAIN_GROUND = new Map<string, string>([]);

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === '__tests__' || entry.name === '__mocks__'
                ? []
                : sourceFiles(full);
        }
        return /\.tsx$/.test(entry.name) ? [full] : [];
    });
}

describe('the washed ground', () => {
    it('is ScreenWrapper’s default', () => {
        // ScreenWrapper → its frame → the washed ground, as React would draw them.
        const frame = ScreenWrapper({ children: 'page' }) as any;
        const washed = drawn(frame);
        mockHarness.render(() => drawn(washed));
        expect(mockUseScreenBackground).toHaveBeenCalledWith('page');
        const provider = walk(mockHarness.output).find(node => node.type === ScreenGroundProvider);
        expect(provider.props).toMatchObject({ tint: 'accent', drawn: true });
        const inside = [provider.props.children].flat();
        expect(inside[0].type).toBe(GroundFill);
        expect(inside).toContain('page');
    });

    it('stands a screen that opts out on its plain ground', () => {
        const plain = drawn(ScreenWrapper({ children: 'page', ground: false }) as any);
        // A plain view on the page's colour, with no wash drawn into it.
        expect(plain.type).toBe('View');
        expect(walk(plain).some(node => node.type === ScreenGroundProvider)).toBe(false);
        expect(walk(plain).some(node => node.type === GroundFill)).toBe(false);
        expect(plain.props.children).toBe('page');
    });

    it('is on every screen but the named exceptions', () => {
        const optedOut = sourceFiles(SRC)
            .filter(file =>
                // Any `ground={false}` counts: the prop is ScreenWrapper's alone, and a JSX
                // scan stopping at the first `>` would miss one after an arrow prop.
                /\bground=\{false\}/.test(fs.readFileSync(file, 'utf8'))
            )
            .map(file => path.relative(SRC, file));
        expect(optedOut.sort()).toEqual([...PLAIN_GROUND.keys()].sort());
    });

    it('washes an account’s own screens, and only them, as the account’s', () => {
        const accountScreens = sourceFiles(SRC)
            .filter(file => fs.readFileSync(file, 'utf8').includes('ground="account"'))
            .map(file => path.relative(SRC, file));
        expect(accountScreens.sort()).toEqual([
            'screens/SendScreen.tsx',
            'screens/SwapScreen.tsx',
            'screens/WalletScreen.tsx',
        ]);
    });

    it('lets no screen of the create and import stack cover that ground', () => {
        // The navigator stands on the frame with transparent cards (drawn in
        // wallet-setup-transition.test.ts); its screens add no opaque ground of their own,
        // which would cover it. Their styles are not drawn by their harnesses, so it is read.
        for (const screen of [
            'screens/onboarding/CreateAccountScreen.tsx',
            'screens/onboarding/ImportAccountScreen.tsx',
            'screens/onboarding/RestoreBackupScreen.tsx',
            'screens/onboarding/WalletSuccessScreen.tsx',
        ]) {
            expect(fs.readFileSync(path.join(SRC, screen), 'utf8')).not.toContain(
                'backgroundColor: colors.background.primary'
            );
        }
    });
});

describe('the page gutter', () => {
    it('is ScreenWrapper’s own, the app layout’s, whatever a screen hands it', () => {
        // A screen cannot re-add a gutter of its own: what it passes is not taken.
        for (const props of [{}, { paddingHorizontal: 40 }, { paddingTop: 0, paddingBottom: 8 }]) {
            const frame = ScreenWrapper({ children: 'page', ...props } as any) as any;
            const style = Object.assign({}, ...[frame.props.style].flat(Infinity));
            // On a phone the column adds nothing: the gutter on both sides is all there is.
            expect(style.paddingLeft).toBe(12);
            expect(style.paddingRight).toBe(12);
            expect(style.paddingHorizontal).toBeUndefined();
        }
    });
});

describe('the slice under a pinned row', () => {
    it('rides the very scroll its row is pinned by, never a tie of its own', () => {
        // A second tie on a ScrollView's onScroll is dropped by React Native's own bookkeeping
        // (removing the last tie on a view removes it, whoever's it is): the slice then stood
        // still until the scroll ended. The row's own value cannot be lost while it pins.
        const { Animated } = jest.requireMock('react-native');
        const scroll = new Animated.Value(0);
        const header = StickyGroundHeader({
            scrollAnimatedValue: scroll,
            stickyHeaderIndex: 1,
        }) as any;
        expect(header.props.value).toBe(scroll);
        expect(header.props.children.props).toMatchObject({ scrollAnimatedValue: scroll });

        // The slice inside it, on a list whose pinned row rests 100 down, measured 40 down.
        const pinnedContext = header.type._context ?? header.type;
        const frame = {};
        const list = {
            measureLayout: (_frame: unknown, done: (x: number, y: number) => void) => done(0, 40),
        };
        const ground = { frameRef: { current: frame }, height: 844, layers: [], strength: 0.4 };
        const source = {
            restY: 100,
            listRef: { current: { getNativeScrollRef: () => list } },
            listLayout: 0,
        };
        mockContexts = context =>
            context === GroundContext ? ground : context === pinnedContext ? scroll : source;
        mockHarness.render(() => GroundFill({ sticky: true }));
        const wash = walk(mockHarness.output).find(node => node.type === 'AnimatedView');
        const slice = wash.props.style[1].transform[0].translateY;
        // At rest under what scrolls above it, carried up as that scrolls away, pinned once
        // it has, and pulled down with the content on a refresh — on every scroll, no render.
        for (const [at, y] of [
            [0, -140],
            [60, -80],
            [300, -40],
            [-20, -160],
        ]) {
            scroll.setValue(at);
            expect(slice.value).toBe(y);
        }
        expect(Animated.event).not.toHaveBeenCalled();
        expect(Animated.attachNativeEvent).not.toHaveBeenCalled();
    });

    it('is handed that scroll on every list that pins a slice', () => {
        // Every list wrapped in <StickyGround> pins its row through StickyGroundHeader.
        const lists = sourceFiles(SRC).filter(file =>
            fs.readFileSync(file, 'utf8').includes('<StickyGround source=')
        );
        expect(lists.length).toBeGreaterThanOrEqual(6);
        const count = (text: string, needle: string) => text.split(needle).length - 1;
        // One StickyGroundHeader per <StickyGround> list in the file, not one for all.
        const offenders = lists
            .filter(file => {
                const text = fs.readFileSync(file, 'utf8');
                return (
                    count(text, '<StickyGround source=') !==
                    count(text, 'StickyHeaderComponent={StickyGroundHeader}')
                );
            })
            .map(file => path.relative(SRC, file));
        expect(offenders).toEqual([]);
    });
});
