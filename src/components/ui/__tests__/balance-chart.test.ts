/**
 * The balance line follows a finger: the frame-by-frame reaction is driven by hand here, the
 * way Reanimated would run it, with the press state and the canvas stood in. It reports the
 * point of the series it draws that is nearest the finger, only when that point changes, ticks
 * at most once per 40 ms, and hides the end marker exactly while a finger is on the line.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { BalanceChartPoint } from '../BalanceChart';

let mockHarness: ReactHookHarness<any>;
const mockPress = { isActive: { value: false }, x: { value: { value: 0 } } };
let mockReaction: { prepare: () => any; react: (value: any) => void } | null = null;
const mockSelection = jest.fn(async () => undefined);

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
}));
jest.mock('victory-native', () => ({
    CartesianChart: 'Chart',
    useChartPressState: () => ({ state: mockPress }),
}));
jest.mock('react-native-reanimated', () => ({
    // A shared value lives as long as the component, as a ref does.
    useSharedValue: (value: unknown) => {
        const ref = mockHarness.useRef<{ value: unknown } | null>(null);
        if (ref.current === null) ref.current = { value };
        return ref.current;
    },
    useAnimatedReaction: (prepare: () => any, react: (value: any) => void) => {
        mockReaction = { prepare, react };
    },
}));
// Crossing back to React is synchronous here: the call lands where the worklet asked for it.
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => fn(...args),
}));
jest.mock('expo-haptics', () => ({ selectionAsync: () => mockSelection() }));
jest.mock('@/src/components/ui/ChartAxisLabels', () => ({
    ChartAxisLabels: 'AxisLabels',
    xAxisLabelSpace: () => 0,
}));
jest.mock('@/src/components/ui/ChartIndicator', () => ({ ChartIndicator: 'Indicator' }));
jest.mock('@/src/components/ui/MorphingLine', () => ({ MorphingLine: 'MorphingLine' }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({
        colors: {
            trend: { up: 'up', down: 'down' },
            text: {},
            background: {},
            chart: { baseline: 'baseline' },
        },
    }),
}));

const { BalanceChart } = require('../BalanceChart') as typeof import('../BalanceChart');

const series = (xs: number[]): BalanceChartPoint[] =>
    xs.map(x => ({ x, price: x * 2, timestamp: x }));
const SERIES = series([0, 10, 20, 30, 40]);
const onScrub = jest.fn();
const endMarker = jest.fn(() => 'marker');
let now = 1_000_000;

/** BalanceChart is memoised: its render function is the memo's type. */
function render(data: BalanceChartPoint[] = SERIES, handler = onScrub) {
    const memo = BalanceChart as unknown as { type: (props: unknown) => any };
    mockHarness.render(() => memo.type({ data, isPositive: true, onScrub: handler, endMarker }));
}
/** One frame of the reaction, with the finger where it is now. */
function frame(isActive: boolean, x = 0) {
    mockPress.isActive.value = isActive;
    mockPress.x.value.value = x;
    mockReaction!.react(mockReaction!.prepare());
    mockHarness.render();
}
/** The line as the chart draws it this render. */
const line = () => mockHarness.output.props.children({ points: { price: [] }, yScale: () => 0 });

beforeEach(() => {
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
    mockReaction = null;
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
    mockHarness.unmount();
    jest.restoreAllMocks();
});

describe('scrubbing the balance line', () => {
    it('keeps chart scrubbing bound to the series the chart draws', () => {
        render();
        expect(line().props.endMarker).toBeDefined();

        frame(true, 21);
        expect(onScrub).toHaveBeenLastCalledWith(SERIES[2]);
        // The end marker hides while a finger is on the line, and comes back when it lifts.
        expect(line().props.endMarker).toBeUndefined();
        frame(false);
        expect(onScrub).toHaveBeenLastCalledWith(null);
        expect(line().props.endMarker).toBeDefined();

        // A new series is the one read back: the same finger lands on its points.
        const next = series([100, 110, 120]);
        const later = jest.fn();
        render(next, later);
        frame(true, 118);
        expect(later).toHaveBeenLastCalledWith(next[2]);
        expect(onScrub).toHaveBeenCalledTimes(2);
    });

    it('reports nothing for an empty series, and nothing at all before a finger lands', () => {
        render([]);
        frame(true, 5);
        frame(false);
        expect(onScrub).not.toHaveBeenCalled();
    });
});

describe('the balance line’s frames', () => {
    it('crosses back to React on a new point, not on a new frame', () => {
        render();
        for (const x of [9, 10, 11, 12, 14]) frame(true, x);
        // Five frames over the same point: one report.
        expect(onScrub).toHaveBeenCalledTimes(1);
        expect(onScrub).toHaveBeenLastCalledWith(SERIES[1]);
        frame(true, 16);
        expect(onScrub).toHaveBeenCalledTimes(2);
        expect(onScrub).toHaveBeenLastCalledWith(SERIES[2]);
        // Lifting reports once, and further frames without a finger report nothing.
        frame(false);
        frame(false);
        expect(onScrub).toHaveBeenCalledTimes(3);
    });

    it('ticks once per new point, never faster than one tick per 40 ms', () => {
        render();
        frame(true, 0);
        expect(mockSelection).toHaveBeenCalledTimes(1);
        now += 10;
        frame(true, 10);
        now += 10;
        frame(true, 20);
        // Two new points inside 40 ms of the last tick: reported, not ticked.
        expect(onScrub).toHaveBeenCalledTimes(3);
        expect(mockSelection).toHaveBeenCalledTimes(1);
        now += 20;
        frame(true, 30);
        expect(mockSelection).toHaveBeenCalledTimes(2);
        // A frame on the same point never ticks, however long after.
        now += 1_000;
        frame(true, 31);
        expect(mockSelection).toHaveBeenCalledTimes(2);
    });

    it('finds the point nearest the finger, as a scan of the series would', () => {
        let seed = 7;
        const random = () => {
            seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
            return seed / 2_147_483_648;
        };
        for (let run = 0; run < 40; run += 1) {
            const xs: number[] = [];
            let x = Math.floor(random() * 10);
            for (let i = 0, n = 1 + Math.floor(random() * 30); i < n; i += 1) {
                xs.push(x);
                x += 1 + Math.floor(random() * 20);
            }
            const data = series(xs);
            mockHarness.unmount();
            mockHarness = new ReactHookHarness();
            const seen = jest.fn();
            render(data, seen);
            for (let probe = 0; probe < 25; probe += 1) {
                const finger = random() * (x + 20) - 10;
                // The scan: the nearest point, the earlier of two equally near.
                let nearest = 0;
                data.forEach((point, index) => {
                    if (Math.abs(point.x - finger) < Math.abs(data[nearest].x - finger)) {
                        nearest = index;
                    }
                });
                frame(false);
                frame(true, finger);
                expect(seen).toHaveBeenLastCalledWith(data[nearest]);
            }
        }
    });
});

describe('the balance line’s opening', () => {
    /** The line and the finger's indicator, as the chart draws them on a scale of hundredths. */
    function drawn(baseline?: number | null) {
        const memo = BalanceChart as unknown as { type: (props: unknown) => any };
        mockHarness.render(() =>
            memo.type({ data: SERIES, isPositive: true, onScrub, endMarker, baseline })
        );
        const chart = mockHarness.output;
        const yScale = (value: number) => value * 100;
        const outside = chart.props.renderOutside({
            chartBounds: {},
            xTicks: [],
            yTicks: [],
            yScale,
        });
        return {
            line: chart.props.children({ points: { price: [] }, chartBounds: {}, yScale }),
            indicator: [outside.props.children]
                .flat()
                .find((node: any) => node?.type === 'Indicator'),
        };
    }

    it('is drawn at the level it is handed, the finger reading its side of it', () => {
        const { line, indicator } = drawn(6);
        expect(line.props.baselineY).toBe(600);
        expect(indicator.props.split.baselineY).toBe(600);
    });

    it('is not drawn when no level is handed', () => {
        const { line, indicator } = drawn();
        expect(line.props.baselineY).toBeNull();
        expect(indicator.props.split).toBeUndefined();
    });
});
