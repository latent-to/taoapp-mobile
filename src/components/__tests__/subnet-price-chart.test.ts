/**
 * The subnet chart's header and line, drawn through the real SubnetPriceChart with the canvas
 * stood in.
 *
 * The price now is the pool's chain price — the same on every period, held or not — and only
 * before the chain first answers is it the last candle. The line is read against its opening:
 * the level the header's change is counted from.
 *
 * One currency per block — the headline, the period's Low/High and the chart's own axis all
 * read the same denomination — with the same price in the other one as a quieter second line,
 * and the block itself as the currency switch.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
/** Dollars per τ in the chosen currency's terms; null where it has no rate. */
let mockFxNumber: number | null = 1;
let mockChainPrices: Record<string, bigint> | null = null;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
jest.mock('@shopify/react-native-skia', () => ({ Circle: 'Circle', useFont: () => null }));
jest.mock('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf', () => 1);
jest.mock('expo-haptics', () => ({ selectionAsync: async () => undefined }));
jest.mock('victory-native', () => ({
    CartesianChart: 'Chart',
    useChartPressState: () => ({
        state: { isActive: { value: false }, x: { value: { value: 0 } } },
    }),
}));
jest.mock('react-native-reanimated', () => ({
    Easing: { inOut: () => undefined, ease: undefined },
    useAnimatedReaction: () => undefined,
    useDerivedValue: (compute: () => unknown) => ({ value: compute() }),
    useSharedValue: (value: unknown) => ({ value }),
    withRepeat: (value: unknown) => value,
    withTiming: (value: unknown) => value,
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: () => undefined }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/hooks/useLongHold', () => ({ useLongHold: (held: boolean) => held }));
jest.mock('@/src/contexts/AlphaPricesContext', () => ({
    useAlphaPrices: () => ({ chainAlphaPrices: mockChainPrices }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxNumber: mockFxNumber,
        meta: jest.requireActual('@/src/lib/fiat-currencies').USD_META,
    }),
}));
jest.mock('@/src/components/LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
jest.mock('@/src/components/ui/ChartAxisLabels', () => ({
    ChartAxisLabels: 'AxisLabels',
    xAxisLabelSpace: () => 0,
}));
jest.mock('@/src/components/ui/ChartIndicator', () => ({ ChartIndicator: 'Indicator' }));
jest.mock('@/src/components/ui/HeldFigure', () => ({ HeldFigure: 'Held' }));
jest.mock('@/src/components/ui/MorphingLine', () => ({ MorphingLine: 'MorphingLine' }));
jest.mock('@/src/components/ui/SecondaryButton', () => ({ SecondaryButtonGroup: 'Ranges' }));
jest.mock('@/src/components/ui/RangeTrack', () => ({ RangeTrack: 'RangeTrack' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/FigureText', () => ({ FigureText: 'FigureText' }));

const { SubnetPriceChart } = require('../SubnetPriceChart') as typeof import('../SubnetPriceChart');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const find = (type: string) => walk(mockHarness.output).find(node => node.type === type);
const byType = (type: string) => find(type)?.props;
const candles = (...closes: number[]) =>
    closes.map((close, at) => ({
        time_window_unix_ms: 1_700_000_000_000 + at * 3_600_000,
        close,
        low: close,
        high: close,
    }));

const HOUR = 3_600_000;
// Three hourly candles of SN7, in τ per alpha.
const DATA = [0.0321, 0.0335, 0.0323].map((close, index) => ({
    time_window_unix_ms: 1_790_000_000_000 + index * HOUR,
    close,
    low: close - 0.0002,
    high: close + 0.0004,
}));
const onToggleCurrency = jest.fn();

type Drawn = {
    data: unknown[];
    holding?: boolean;
    netuid?: number;
    currentPriceFallback?: number;
    range?: '1D' | '1W';
    isUsdMode?: boolean;
    taoUsdPrice?: number;
    /** Whether the network has a currency to switch to. */
    toggles?: boolean;
};

function render({
    data,
    holding,
    netuid = 5,
    currentPriceFallback = 0.1,
    range = '1W',
    isUsdMode = false,
    taoUsdPrice = 400,
    toggles = false,
}: Drawn) {
    mockHarness.render(() =>
        SubnetPriceChart({
            data: data as never,
            loading: false,
            holding,
            netuid,
            currentPriceFallback,
            range,
            onRangeChange: () => undefined,
            isUsdMode,
            taoUsdPrice,
            ...(toggles ? { onToggleCurrency } : {}),
        })
    );
}
/** SN7's three candles over a day, as the header is read against them. */
const renderSn7 = (isUsdMode: boolean, taoUsdPrice = 400, toggles = true) =>
    render({
        data: DATA,
        netuid: 7,
        currentPriceFallback: 0.0323,
        range: '1D',
        isUsdMode,
        taoUsdPrice,
        toggles,
    });

const headline = () => find('FigureText').props.value;
/** A price scale that reads a value as its own number of hundredths. */
const yScale = (value: number) => value * 100;
/** The line, drawn as the chart hands it its points and scale. */
const line = () => find('Chart').props.children({ points: { price: [] }, chartBounds: {}, yScale });
/** The scrub's indicator, drawn on the canvas's top layer. */
const indicator = () =>
    walk(
        find('Chart').props.renderOutside({
            chartBounds: {},
            xTicks: [],
            yTicks: [],
            xScale: (value: number) => value,
            yScale,
        })
    ).find(node => node.type === 'Indicator');

/** Every price the block shows, as it reads them: headline, Low/High and an axis label. */
function shownPrices() {
    const axis = byType('Chart')!.renderOutside({
        chartBounds: { left: 0, right: 1, top: 0, bottom: 1 },
        xTicks: [],
        yTicks: [0.0325],
        xScale: () => 0,
        yScale: () => 0,
    });
    const labels = walk(axis).find(node => node.type === 'AxisLabels')!.props;
    return {
        headline: byType('FigureText')!.value as string,
        low: byType('RangeTrack')!.formatValue(0.0319) as string,
        axis: labels.formatY(0.0325) as string,
        counterpart: byType('AmountText')?.children as string | undefined,
    };
}

beforeEach(() => {
    jest.clearAllMocks();
    mockFxNumber = 1;
    mockChainPrices = null;
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('the subnet chart’s price now', () => {
    it('reads the chain price, the same on every period, held or not', () => {
        mockChainPrices = { '5': 250_000_000n, '6': 900_000_000n };
        render({ data: candles(0.2, 0.3) });
        expect(headline()).toBe('0.250000 τ');
        render({ data: candles(0.1, 0.4, 0.45) });
        expect(headline()).toBe('0.250000 τ');
        render({ data: candles(0.1, 0.4, 0.45), holding: true });
        expect(headline()).toBe('0.250000 τ');
    });

    it('reads the last candle until the chain first answers', () => {
        render({ data: candles(0.2, 0.3) });
        expect(headline()).toBe('0.300000 τ');
        mockChainPrices = {};
        render({ data: candles(0.2, 0.3) });
        expect(headline()).toBe('0.300000 τ');
    });
});

describe('the subnet chart’s opening line', () => {
    it('is drawn at the first price, the one the header counts its change from', () => {
        render({ data: candles(0.2, 0.3, 0.25) });
        expect(line().type).toBe('MorphingLine');
        expect(line().props.baselineY).toBe(yScale(0.2));
        // The finger's line reads gain and loss against the same level.
        expect(indicator().props.split.baselineY).toBe(yScale(0.2));
    });

    it('is not drawn under a single candle, which has nothing to count from', () => {
        render({ data: candles(0.2) });
        expect(line().props.baselineY).toBeNull();
    });
});

describe('the subnet price header', () => {
    it('reads every price in τ while τ is chosen, with the dollars as the second line', () => {
        renderSn7(false);
        expect(shownPrices()).toEqual({
            headline: '0.032300 τ',
            low: '0.031900 τ',
            // The axis only sheds the trailing zeros of the same reading.
            axis: '0.0325 τ',
            counterpart: '$12.9200',
        });
    });

    it('reads every price in the currency while it is chosen, with τ as the second line', () => {
        renderSn7(true);
        expect(shownPrices()).toEqual({
            headline: '$12.9200',
            low: '$12.7600',
            axis: '$13',
            counterpart: '0.032300 τ',
        });
    });

    it('falls back to τ everywhere, with no second line, where the currency has no rate', () => {
        mockFxNumber = null;
        renderSn7(true);
        expect(shownPrices()).toEqual({
            headline: '0.032300 τ',
            low: '0.031900 τ',
            axis: '0.0325 τ',
            counterpart: undefined,
        });
        // The switch says what is shown, not what the toggle is set to.
        expect(byType('Touch')!.accessibilityLabel).toBe(
            'Price 0.032300 τ. Showing TAO, tap for USD'
        );
    });

    it('is the currency switch itself, saying what it shows and what a tap shows', () => {
        renderSn7(true);
        const block = byType('Touch')!;
        expect(block.accessibilityRole).toBe('button');
        expect(block.accessibilityLabel).toBe('Price $12.9200. Showing USD, tap for TAO');
        block.onPress();
        expect(onToggleCurrency).toHaveBeenCalledTimes(1);
        renderSn7(false);
        expect(byType('Touch')!.accessibilityLabel).toBe(
            'Price 0.032300 τ. Showing TAO, tap for USD'
        );
    });

    it('is plain text where the network has no currency to switch to', () => {
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        renderSn7(false, 400, false);
        const block = byType('Touch')!;
        expect(block.disabled).toBe(true);
        expect(block.accessibilityRole).toBeUndefined();
        expect(block.accessibilityLabel).toBeUndefined();
    });
});
