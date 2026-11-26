/**
 * A position's chart, drawn through the real PositionHistoryChart with the canvas stood in.
 *
 * Its line is read against its opening, the level its change badge is counted from. At rest its
 * header states the live figure it is handed (never a $0.00 for a dollar price it does not
 * have); under a finger, the value of the point touched.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
/** The chart's scrub reaction, as the page hands it to Reanimated. */
let mockReaction: ((state: { isActive: boolean; xValue: number }) => void) | null = null;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
}));
jest.mock('victory-native', () => ({
    CartesianChart: 'Chart',
    useChartPressState: () => ({
        state: { isActive: { value: false }, x: { value: { value: 0 } } },
    }),
}));
jest.mock('react-native-reanimated', () => ({
    useAnimatedReaction: (_prepare: unknown, react: typeof mockReaction) => {
        mockReaction = react;
    },
    useSharedValue: (initial: unknown) => ({ value: initial }),
}));
jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn: (arg?: unknown) => void, arg?: unknown) => fn(arg),
}));
jest.mock('expo-haptics', () => ({ selectionAsync: async () => undefined }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, profile: { id: 'finney' } }),
}));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
jest.mock('@/src/components/ui/SecondaryButton', () => ({ SecondaryButtonGroup: 'Ranges' }));
jest.mock('@/src/components/ui/ChartIndicator', () => ({ ChartIndicator: 'Indicator' }));
jest.mock('@/src/components/ui/MorphingLine', () => ({ MorphingLine: 'MorphingLine' }));
jest.mock('@/src/components/ui/InlineSegmented', () => ({ InlineSegmented: 'Modes' }));
jest.mock('@/src/components/ui/FigureText', () => ({ FigureText: 'FigureText' }));

const { PositionHistoryChart } =
    require('../PositionHistoryChart') as typeof import('../PositionHistoryChart');
const { USD_META } = jest.requireActual('@/src/lib/fiat-currencies');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const byType = (type: string) => walk(mockHarness.output).find(node => node.type === type)?.props;
const headline = () => byType('FigureText')!.value as string;

const HOUR = 60 * 60 * 1000;
/** Stake read hours ago, oldest first. */
const history = (...stakes: number[]) =>
    stakes.map((stake, at) => ({
        timestamp: new Date(Date.now() - (stakes.length - at + 1) * 4 * HOUR).toISOString(),
        stake,
        value_tao: stake,
        value_usd: stake * 400,
    }));
/** A value scale that reads a value as its own number of hundredths. */
const yScale = (value: number) => value * 100;

/** The chart over these readings: its line and its scrub indicator, drawn. */
function draw(historicalData: ReturnType<typeof history>) {
    mockHarness.render(() =>
        PositionHistoryChart({
            historicalData: historicalData as any,
            currentStakeText: '1',
            currentTaoText: '1',
            currentUsdText: '$1',
            fiat: USD_META,
            fxNumber: 1,
        })
    );
    const chart = walk(mockHarness.output).find(node => node.type === 'Chart');
    return {
        line: chart.props.children({ points: { price: [] }, chartBounds: {}, yScale }),
        indicator: chart.props.renderOutside({ chartBounds: {}, yScale }),
    };
}

const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * HOUR).toISOString();
// Three readings of the position over the last day, each older than the hour left out.
const HISTORY = [
    { timestamp: at(20), stake: 10, value_tao: 2.5, value_usd: 1_000 },
    { timestamp: at(10), stake: 11, value_tao: 2.75, value_usd: 1_100 },
    { timestamp: at(3), stake: 12.34, value_tao: 3.085, value_usd: 1_234 },
];

function render(props: Record<string, unknown> = {}) {
    mockHarness.render(() =>
        PositionHistoryChart({
            historicalData: HISTORY as never,
            currentStakeText: '12.3456',
            currentTaoText: '3.0864',
            currentUsdText: '$1,234.56',
            fiat: USD_META,
            fxNumber: 1,
            stakeUnit: 'α',
            ...props,
        })
    );
}
function showIn(mode: 'stake' | 'tao' | 'usd') {
    byType('Modes')!.onChange(mode);
    mockHarness.render();
}

beforeEach(() => {
    mockReaction = null;
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('a position’s opening line', () => {
    it('is drawn at the first value, the one the change badge counts from', () => {
        const { line, indicator } = draw(history(20, 24, 22));
        expect(line.type).toBe('MorphingLine');
        expect(line.props.baselineY).toBe(yScale(20));
        expect(indicator.props.split.baselineY).toBe(yScale(20));
    });

    it('is not drawn under a single reading', () => {
        expect(draw(history(20)).line.props.baselineY).toBeNull();
    });
});

describe('a position chart’s headline', () => {
    it('states the live figures it is handed, in the mode chosen', () => {
        render();
        expect(headline()).toBe('12.3456 α');
        showIn('tao');
        expect(headline()).toBe('3.0864 τ');
        showIn('usd');
        expect(headline()).toBe('$1,234.56');
    });

    it('says unknown at rest, never a dollar figure, while the dollar price is unknown', () => {
        // Whatever figure it still holds: the price behind it is not there.
        render({ usdAvailable: false, currentUsdText: '$0.00' });
        showIn('usd');
        expect(headline()).toBe('—');
    });

    it('states the point under the finger while the line is scrubbed, then the live figure again', () => {
        render();
        const points = byType('Chart')!.data as { x: number; price: number }[];
        mockReaction!({ isActive: true, xValue: points[2].x });
        mockHarness.render();
        expect(headline()).toBe('12.3400 α');
        mockReaction!({ isActive: false, xValue: 0 });
        mockHarness.render();
        expect(headline()).toBe('12.3456 α');
    });
});
