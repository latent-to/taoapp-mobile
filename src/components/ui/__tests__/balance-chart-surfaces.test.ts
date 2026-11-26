/**
 * The surfaces around the balance line, drawn with the canvas stood in: the opened chart offers
 * one set of windows and opens on the one its history calls for, it mounts the line itself only
 * for a history worth charting, and both it and the shut corner draw the quiet wave — which
 * VoiceOver reads as words — for a history that never held value, whatever its rows.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { PortfolioHistoryPoint } from '@/src/lib/portfolio-change';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1 }),
}));
jest.mock('@shopify/react-native-skia', () => ({
    Canvas: 'Canvas',
    Circle: 'Circle',
    Path: 'Path',
    useFont: () => null,
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    Easing: { inOut: () => undefined, out: () => undefined, in: () => undefined, ease: 0 },
    useAnimatedStyle: () => ({}),
    useDerivedValue: () => ({ value: 0 }),
    useReducedMotion: () => true,
    useSharedValue: (value: unknown) => ({ value }),
    withRepeat: () => 0,
    withSequence: () => 0,
    withTiming: () => 0,
}));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: () => undefined }));
jest.mock('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf', () => 1, {
    virtual: true,
});
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({ meta: jest.requireActual('@/src/lib/fiat-currencies').USD_META }),
}));
jest.mock('@/src/components/ui/BalanceChart', () => ({ BalanceChart: 'BalanceChart' }));
jest.mock('@/src/components/ui/SecondaryButton', () => ({ SecondaryButtonGroup: 'Windows' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({
        colors: { text: {}, status: {}, trend: { up: 'up', down: 'down' } },
    }),
    alpha: { overlay: '66' },
    borderRadius: {},
    spacing: {},
    textStyles: () => ({}),
    chartAxisFontSize: () => 10,
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));

const { ExpandedBalanceChart, useBalanceChartRange } =
    require('../ExpandedBalanceChart') as typeof import('../ExpandedBalanceChart');
const { BalanceTrendCorner } =
    require('../BalanceTrendCorner') as typeof import('../BalanceTrendCorner');
const { EmptyHistoryWave } = require('../EmptyHistoryWave') as typeof import('../EmptyHistoryWave');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const nodes = () => walk(mockHarness.output);
const find = (type: unknown) => nodes().find(node => node.type === type)?.props;

const HOUR = 60 * 60 * 1000;
const point = (hoursAgo: number, tao = 1): PortfolioHistoryPoint => ({
    timestamp: Date.now() - hoursAgo * HOUR,
    tao,
    usd: tao * 400,
});
const chartPoints = [1, 2, 3].map(index => ({ x: index, price: index, timestamp: index }));

/** The opened chart; it is memoised, so its render function is the memo's type. */
function renderChart(props: Record<string, unknown> = {}) {
    const memo = ExpandedBalanceChart as unknown as { type: (props: unknown) => any };
    mockHarness.render(() =>
        memo.type({
            data: chartPoints,
            loading: false,
            isPositive: true,
            isUsd: false,
            onScrub: jest.fn(),
            activeRange: '1W',
            onRangeChange: jest.fn(),
            ...props,
        })
    );
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the opened balance chart’s windows', () => {
    it('offers one set of chart windows, and hands a pick back to its host', () => {
        const onRangeChange = jest.fn();
        renderChart({ activeRange: '1M', onRangeChange });
        const windows = find('Windows');
        expect(windows.buttons.map((button: { value: string }) => button.value)).toEqual([
            '24H',
            '1W',
            '1M',
            '3M',
        ]);
        expect(windows.buttons.map((button: { label: string }) => button.label)).toEqual([
            '24H',
            '1W',
            '1M',
            '3M',
        ]);
        expect(windows.activeValue).toBe('1M');
        windows.onValueChange('3M');
        expect(onRangeChange).toHaveBeenCalledWith('3M');
    });

    it('opens on the window its history calls for, until a window is picked', () => {
        let series: PortfolioHistoryPoint[] | null = null;
        mockHarness.render(() => useBalanceChartRange(series));
        // Still loading: a day.
        expect(mockHarness.output[0]).toBe('24H');
        // A history reaching past a day opens on the week.
        series = [point(72), point(2)];
        mockHarness.render();
        expect(mockHarness.output[0]).toBe('1W');
        // Another account's history, all inside a day, settles again.
        series = [point(5), point(1)];
        mockHarness.render();
        expect(mockHarness.output[0]).toBe('24H');
        // Picked by hand, it stays, whatever history lands next.
        mockHarness.output[1]('3M');
        series = [point(72), point(2)];
        mockHarness.render();
        expect(mockHarness.output[0]).toBe('3M');
    });
});

describe('the opened balance chart’s opening line', () => {
    it('is the first balance of the window, only while its host names the change', () => {
        renderChart({ showBaseline: true });
        expect(find('BalanceChart').baseline).toBe(chartPoints[0].price);
        renderChart({ showBaseline: false });
        expect(find('BalanceChart').baseline).toBeNull();
    });

    it('is not drawn under a single point, which has nothing to count from', () => {
        renderChart({ showBaseline: true, data: chartPoints.slice(0, 1) });
        expect(find('BalanceChart').baseline).toBeNull();
    });
});

describe('the empty balance history', () => {
    it('draws the wave in the opened chart for a history that never held value, rows or not', () => {
        renderChart({ emptyHistory: true });
        expect(find(EmptyHistoryWave)).toBeDefined();
        expect(find('BalanceChart')).toBeUndefined();
    });

    it('charts a history that held value, and says so plainly when a window is empty', () => {
        renderChart();
        expect(find('BalanceChart').data).toBe(chartPoints);
        expect(find(EmptyHistoryWave)).toBeUndefined();
        renderChart({ data: [] });
        expect(find(EmptyHistoryWave)).toBeUndefined();
        expect(find('Text').children).toBe('No data available');
    });

    it('keeps the skeleton while the history loads, wave or not', () => {
        renderChart({ loading: true, emptyHistory: true });
        expect(find('Skeleton')).toBeDefined();
        expect(find(EmptyHistoryWave)).toBeUndefined();
    });

    it('draws the wave in the shut corner too, with no percent or window to state', () => {
        mockHarness.render(() =>
            BalanceTrendCorner({
                prices: [0, 0, 0],
                isPositive: true,
                changePercent: 0,
                rangeLabel: '1W',
                emptyHistory: true,
            })
        );
        expect(find(EmptyHistoryWave)).toBeDefined();
        expect(find('Text')).toBeUndefined();

        mockHarness.render(() =>
            BalanceTrendCorner({
                prices: [1, 2, 3],
                isPositive: true,
                changePercent: 4.25,
                rangeLabel: '1W',
            })
        );
        expect(find(EmptyHistoryWave)).toBeUndefined();
        expect(nodes().filter(node => node.type === 'Text')).toHaveLength(1);
    });

    it('tells VoiceOver what the wave means', () => {
        mockHarness.render(() => EmptyHistoryWave({ width: 64, height: 24 }));
        expect(mockHarness.output.props).toMatchObject({
            accessible: true,
            accessibilityLabel: 'No balance history yet',
        });
    });
});
