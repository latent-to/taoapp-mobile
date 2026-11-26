/**
 * The Fear & Greed history, drawn through the real FearGreedModalContent with the canvas stood
 * in. An index is not a price: its line has no opening level to be read against.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
jest.mock('victory-native', () => ({
    CartesianChart: 'Chart',
    useChartPressState: () => ({
        state: { isActive: { value: false }, x: { value: { value: 0 } } },
        isActive: false,
    }),
}));
jest.mock('@shopify/react-native-skia', () => ({ Circle: 'Circle', useFont: () => null }));
jest.mock('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf', () => 1);
jest.mock('react-native-reanimated', () => ({ useAnimatedReaction: () => undefined }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: () => undefined }));
jest.mock('expo-haptics', () => ({ selectionAsync: async () => undefined }));
jest.mock('@/src/theme', () => ({
    borderRadius: {},
    chartAxisFontSize: () => 13,
    spacing: {},
    stackFontScale: 2,
    textStyles: () => ({}),
    typography: { fontSize: {} },
    useTheme: () => ({
        colors: {
            trend: { upText: 'up', downText: 'down' },
            status: { warning: 'warning', error: 'error' },
            text: { tertiary: 'tertiary' },
            background: { elevated: 'sheet' },
            chart: { baseline: 'baseline' },
        },
    }),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('../SentimentArc', () => ({ SentimentArc: 'SentimentArc' }));
jest.mock('@/src/components/ui/ChartAxisLabels', () => ({
    ChartAxisLabels: 'AxisLabels',
    xAxisLabelSpace: () => 0,
}));
jest.mock('@/src/components/ui/MorphingLine', () => ({ MorphingLine: 'MorphingLine' }));
jest.mock('@/src/components/ui/FigureText', () => ({ FigureText: 'FigureText' }));

const { FearGreedModalContent } =
    require('../FearGreedModalContent') as typeof import('../FearGreedModalContent');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

it('draws the index history with no opening line: an index has no opening to count from', () => {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() =>
        FearGreedModalContent({
            current: { fear_greed_index: 62, sentiment: 'Greed', timestamp: 't' } as any,
            history: [
                { timestamp: '2026-10-01', fear_greed_index: 40 },
                { timestamp: '2026-10-02', fear_greed_index: 55 },
                { timestamp: '2026-10-03', fear_greed_index: 62 },
            ] as any,
            historyLoading: false,
        })
    );
    const chart = walk(mockHarness.output).find(node => node.type === 'Chart');
    const line = chart.props.children({
        points: { index: [] },
        chartBounds: {},
        yScale: (value: number) => value * 100,
    });
    expect(line.type).toBe('MorphingLine');
    expect(line.props.baselineY ?? null).toBeNull();
    mockHarness.unmount();
});
