/**
 * The loading overlay to VoiceOver and TalkBack: while it loads it is one progress element and
 * holds the focus over the page; once it fails, the failure is announced as an alert and Retry
 * stays a button of its own — the overlay never swallows it into one element.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    cancelAnimation: jest.fn(),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    useSharedValue: (value: unknown) => ({ value }),
    withTiming: (value: unknown) => value,
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('@/src/components/ui/ScreenGround', () => ({ GroundFill: 'Ground' }));
jest.mock('@/src/components/ui/OrbitSpinner', () => ({ OrbitSpinner: 'Spinner' }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({}) }));
jest.mock('@/src/theme', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

const { LoadingState } = require('../ui/LoadingState') as typeof import('../ui/LoadingState');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

function draw(props: Parameters<typeof LoadingState>[0]) {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => LoadingState(props));
    const root = mockHarness.output;
    const nodes = walk(root);
    return {
        root: root.props,
        alert: nodes.find(node => node.props?.accessibilityRole === 'alert')?.props,
        retry: nodes.find(node => node.props?.accessibilityRole === 'button')?.props,
    };
}

afterEach(() => mockHarness.unmount());

describe('the loading overlay to assistive technology', () => {
    it('is one progress element holding the focus while it loads', () => {
        const { root, alert, retry } = draw({
            status: 'loading',
            mode: 'overlay',
            loadingLabel: 'Reading balances',
        });
        expect(root).toMatchObject({
            accessible: true,
            accessibilityRole: 'progressbar',
            accessibilityLabel: 'Reading balances',
            accessibilityViewIsModal: true,
        });
        expect(alert).toBeUndefined();
        expect(retry).toBeUndefined();
    });

    it('announces a failure as an alert, and keeps Retry a button of its own', () => {
        const onRetry = jest.fn();
        const { root, alert, retry } = draw({
            status: 'failed',
            mode: 'overlay',
            failedLabel: 'Could not load balances.',
            retryLabel: 'Try again',
            onRetry,
        });
        // Still modal over the page, but no longer one element: its children are reachable.
        expect(root.accessibilityViewIsModal).toBe(true);
        expect(root.accessible).toBe(false);
        expect(root.accessibilityRole).toBeUndefined();
        expect(alert).toMatchObject({
            accessible: true,
            accessibilityLabel: 'Could not load balances.',
            accessibilityLiveRegion: 'assertive',
        });
        expect(retry.accessibilityLabel).toBe('Try again');
        retry.onPress();
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('lets go of the focus and the touches as soon as the page is ready', () => {
        let status: 'loading' | 'ready' = 'loading';
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => LoadingState({ status, mode: 'overlay' }));
        expect(mockHarness.output.props.accessibilityViewIsModal).toBe(true);
        status = 'ready';
        mockHarness.render();
        // Still fading out over the page: drawn, but neither modal nor touchable.
        expect(mockHarness.output.props).toMatchObject({
            accessibilityViewIsModal: false,
            accessible: false,
            pointerEvents: 'none',
            importantForAccessibility: 'no-hide-descendants',
        });
    });

    it('holds no focus as a page’s own fill', () => {
        expect(draw({ status: 'loading', mode: 'fill' }).root.accessibilityViewIsModal).toBe(false);
    });
});
