/**
 * The TAO/USD chart, drawn through the real TaoPriceChart with the canvas stood in. Its line is
 * read against its opening — the level the header's change is counted from — only while the
 * header names that change; a range on its way holds the last line drawn for the same owner,
 * opening line included, and never one drawn for another network.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
/** The scrub reactions each render registers, newest last; and what they hand to the JS side. */
const mockReactions: Array<(value: { pressed: boolean; timestamp: number }) => void> = [];
const mockScheduled: unknown[] = [];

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
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
jest.mock('@shopify/react-native-skia', () => ({ useFont: () => null }));
jest.mock('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf', () => 1);
jest.mock('expo-haptics', () => ({ selectionAsync: async () => undefined }));
jest.mock('victory-native', () => ({
    CartesianChart: 'Chart',
    useChartPressState: () => ({
        state: { isActive: { value: false }, x: { value: { value: 0 } } },
        isActive: false,
    }),
}));
jest.mock('react-native-reanimated', () => ({
    useAnimatedReaction: (_prepare: unknown, react: (typeof mockReactions)[number]) =>
        void mockReactions.push(react),
    useSharedValue: (initial: unknown) => ({ value: initial }),
}));
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: unknown) => void mockScheduled.push(fn),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({
        colors: {
            trend: { up: 'up', down: 'down', upText: 'upText', downText: 'downText' },
            accent: { primary: 'accent' },
            text: { tertiary: 'tertiary' },
            background: { elevated: 'sheet' },
            chart: { baseline: 'baseline' },
        },
    }),
    chartAxisFontSize: () => 13,
    spacing: {},
    textStyles: () => ({}),
    typography: { fontSize: {} },
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/hooks/useLongHold', () => ({ useLongHold: (held: boolean) => held }));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxNumber: 1,
        meta: jest.requireActual('@/src/lib/fiat-currencies').USD_META,
    }),
}));
jest.mock('@/src/components/ui/ChartIndicator', () => ({ ChartDot: 'Dot' }));
jest.mock('@/src/components/ui/ChartAxisLabels', () => ({
    ChartAxisLabels: 'AxisLabels',
    xAxisLabelSpace: () => 0,
}));
jest.mock('@/src/components/ui/SecondaryButton', () => ({ SecondaryButtonGroup: 'Ranges' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));
jest.mock('@/src/components/ui/HeldFigure', () => ({ HeldFigure: 'Held' }));
jest.mock('@/src/components/ui/MorphingLine', () => ({ MorphingLine: 'MorphingLine' }));
jest.mock('@/src/components/ui/FigureText', () => ({ FigureText: 'FigureText' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));

const { TaoPriceChart } = require('../TaoPriceChart') as typeof import('../TaoPriceChart');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const prices = (...values: number[]) =>
    values.map((price, at) => ({ timestamp: `2026-10-${String(at + 1).padStart(2, '0')}`, price }));
/** A price scale that reads a value as its own number of hundredths. */
const yScale = (value: number) => value * 100;
/** The line as the chart draws it this render; null while no chart is drawn. */
function line() {
    const chart = walk(mockHarness.output).find(node => node.type === 'Chart');
    return chart ? chart.props.children({ points: { price: [] }, chartBounds: {}, yScale }) : null;
}

type Props = Parameters<typeof TaoPriceChart>[0];
const NETWORK = 'owner:finney';
let props: Props;
function render(next: Partial<Props>) {
    props = { ...props, ...next };
    mockHarness.render(() => TaoPriceChart(props));
}

beforeEach(() => {
    mockReactions.length = 0;
    mockScheduled.length = 0;
    mockHarness = new ReactHookHarness();
    props = {
        data: prices(400, 410, 390),
        currentPrice: 395,
        rangeChange: -5,
        rangePercentChange: -1.25,
        selectedRange: '2W',
        holdIdentity: NETWORK,
    };
});
afterEach(() => mockHarness.unmount());

describe('the TAO/USD opening line', () => {
    it('is drawn at the range’s first price while the header names the change', () => {
        render({});
        expect(line().type).toBe('MorphingLine');
        expect(line().props.baselineY).toBe(yScale(400));
    });

    it('goes with the change: no change named, no opening line', () => {
        render({ rangeChange: undefined, rangePercentChange: undefined });
        expect(line().props.baselineY).toBeNull();
    });

    it('stays with the held line while the next range loads', () => {
        render({});
        render({
            data: [],
            selectedRange: '1M',
            historyLoading: true,
            rangeChange: undefined,
            rangePercentChange: undefined,
        });
        expect(line().props).toMatchObject({ dimmed: true, baselineY: yScale(400) });
    });
});

describe('a held TAO/USD line', () => {
    it('is held while the next range of the same owner loads', () => {
        render({});
        render({ data: [], selectedRange: '1M', historyLoading: true });
        expect(line().props.dimmed).toBe(true);
    });

    it('is never held for another network', () => {
        render({});
        render({ data: [], selectedRange: '1M', historyLoading: true, holdIdentity: 'owner:test' });
        expect(line()).toBeNull();
    });
});

describe('the TAO/USD scrub', () => {
    it('commits and clicks only under a finger, never when the series rebuilds at rest', () => {
        render({});
        const react = mockReactions[mockReactions.length - 1];
        const at = new Date('2026-10-02').getTime();
        // A range or refresh re-runs the reaction with the chart untouched: nothing happens.
        react({ pressed: false, timestamp: at });
        expect(mockScheduled).toHaveLength(0);
        // A finger on the chart: one commit and one click for the point it lands on.
        react({ pressed: true, timestamp: at });
        expect(mockScheduled).toHaveLength(2);
    });
});
