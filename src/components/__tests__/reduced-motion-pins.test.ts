/**
 * Reduce Motion reaches the old-Animated components too: each one reads the house flag and,
 * with it on, jumps straight to the end state instead of animating there. The Toast, Savant's
 * inline spinner and the deliberate exceptions (HelpPanel's crossfade, SwapReviewSummary's
 * colour flash: fades carry no motion) are drawn in their own harnesses (toast-lifecycle,
 * savant-chat-recovery, help-panel, swap-transaction-details).
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockReducedMotion = false;
/** Every animation started, and whether it was stopped since. */
const mockRuns: { kind: string; to?: number; stopped: boolean }[] = [];

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => {
    class Value {
        value: number;
        constructor(value: number) {
            this.value = value;
        }
        setValue(value: number) {
            this.value = value;
        }
        interpolate(config: unknown) {
            return { interpolated: this, config };
        }
    }
    const run = (kind: string, to?: number) => {
        const entry = { kind, to, stopped: false };
        return {
            start: () => mockRuns.push(entry),
            stop: () => {
                entry.stopped = true;
            },
        };
    };
    return {
        Animated: {
            Value,
            View: 'AnimatedView',
            timing: (_value: unknown, config: { toValue: number }) => run('timing', config.toValue),
            loop: () => run('loop'),
        },
        Easing: { linear: 'linear' },
        Pressable: 'Pressable',
        StyleSheet: { create: (styles: unknown) => styles },
        Text: 'Text',
        View: 'View',
    };
});
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => mockReducedMotion }));
jest.mock('react-native-svg', () => ({
    __esModule: true,
    default: 'Svg',
    Circle: 'Circle',
    Path: 'Path',
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

const { AppSwitch } = require('../ui/AppSwitch') as typeof import('../ui/AppSwitch');
const { ArcSpinner } = require('../ui/ArcSpinner') as typeof import('../ui/ArcSpinner');
const { LoadingSpinner } = require('../LoadingSpinner') as typeof import('../LoadingSpinner');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

beforeEach(() => {
    mockRuns.length = 0;
    mockReducedMotion = false;
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('reduce motion on the old Animated components', () => {
    it('AppSwitch snaps to its end state', () => {
        let props = { value: false, onValueChange: jest.fn() };
        const thumbAt = () =>
            walk(mockHarness.output).find(node =>
                node.props?.style?.flat?.(Infinity).some((s: any) => s?.transform)
            ).props;
        mockReducedMotion = true;
        mockHarness.render(() => AppSwitch(props));
        props = { ...props, value: true };
        mockHarness.render();
        expect(mockRuns).toEqual([]);
        // The progress behind the drawing stands at "on" at once.
        const translate = thumbAt()
            .style.flat(Infinity)
            .find((style: any) => style?.transform).transform[0].translateX;
        expect(translate.interpolated.value).toBe(1);
        // With motion on, the same change slides.
        mockHarness.unmount();
        mockReducedMotion = false;
        mockHarness = new ReactHookHarness();
        props = { ...props, value: false };
        mockHarness.render(() => AppSwitch(props));
        props = { ...props, value: true };
        mockHarness.render();
        expect(mockRuns.map(run => [run.kind, run.to])).toEqual([
            ['timing', 0],
            ['timing', 1],
        ]);
    });

    it('the one spinner holds a static arc instead of looping, and loops with motion on', () => {
        const rotation = () =>
            walk(mockHarness.output)[0].props.style.transform[0].rotate.interpolated.value;
        mockReducedMotion = true;
        mockHarness.render(() => ArcSpinner({ size: 16 }));
        expect(mockRuns).toEqual([]);
        expect(rotation()).toBe(0);
        mockHarness.unmount();
        mockReducedMotion = false;
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => ArcSpinner({ size: 16 }));
        expect(mockRuns.map(run => run.kind)).toEqual(['loop']);
        // Turned on while it spins: the loop stops and the arc rests where it began.
        mockReducedMotion = true;
        mockHarness.render();
        expect(mockRuns[0].stopped).toBe(true);
        expect(mockRuns).toHaveLength(1);
        expect(rotation()).toBe(0);
    });

    it('LoadingSpinner draws that same arc and turns nothing of its own', () => {
        const drawn: any = LoadingSpinner({ size: 20, color: 'ink', message: 'Loading' });
        const nodes = walk(drawn);
        const arcs = nodes.filter(node => node.type === ArcSpinner);
        expect(arcs.map(arc => arc.props)).toEqual([{ size: 20, color: 'ink' }]);
        expect(nodes.filter(node => String(node.type).startsWith('Animated'))).toEqual([]);
    });
});
