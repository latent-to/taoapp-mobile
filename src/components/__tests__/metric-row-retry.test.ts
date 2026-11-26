/**
 * A Market row whose feed could not be read says so in place with a Retry of its own: the row
 * itself is then no button, so a tap meant for Retry never opens the row's sheet, and a loading
 * or disabled row is no button either.
 */
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('@shopify/react-native-skia', () => ({ Canvas: 'Canvas' }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { accent: {}, text: {} } }),
    typography: { fontSize: { xs: 13 }, lineHeight: { normal: 1.4 } },
    spacing: { xs: 4 },
    amountFigures: {},
    componentSizes: {},
    figureFitProps: {},
    textStyles: () => ({}),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ radius: {} }) }));
jest.mock('@/src/hooks/useLongHold', () => ({ useLongHold: () => ({}) }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
jest.mock('@/src/components/community/SentimentArc', () => ({ SentimentArc: 'Arc' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'Amount' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/HeldFigure', () => ({ HeldFigure: 'Held' }));
jest.mock('@/src/components/ui/MorphingLine', () => ({ MorphingLine: 'Line' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'Skeleton' }));

const { MetricRow, Unavailable } = require('../MetricRow') as typeof import('../MetricRow');

/** The element tree, with the in-place failure drawn as it renders. */
function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    if (node.type === Unavailable) return [node, ...walk(Unavailable(node.props))];
    return [node, ...walk(node.props?.children)];
}

function draw(props: Parameters<typeof MetricRow>[0]) {
    const nodes = walk(MetricRow(props));
    const row = nodes.find(node => node.props?.testID === 'metric');
    return {
        rowIsButton: row.type === 'Touch',
        row: row.props,
        buttons: nodes.filter(node => node.type === 'Touch').map(node => node.props),
        spinner: nodes.some(node => node.type === 'Spinner'),
    };
}

describe('a Market metric row', () => {
    it('opens its sheet when it can', () => {
        const onPress = jest.fn();
        const { rowIsButton, row } = draw({
            title: 'Price',
            value: '$1',
            onPress,
            testID: 'metric',
        });
        expect(rowIsButton).toBe(true);
        expect(row.accessibilityRole).toBe('button');
        expect(row.accessibilityState).toEqual({ disabled: false });
        row.onPress();
        expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('keeps Retry apart from the row when its feed could not be read', () => {
        const onPress = jest.fn();
        const onRetry = jest.fn();
        const { rowIsButton, buttons } = draw({
            title: 'Price',
            onPress,
            unavailableState: { label: 'Price unavailable', retryLabel: 'Retry price', onRetry },
            testID: 'metric',
        });
        expect(rowIsButton).toBe(false);
        expect(buttons).toHaveLength(1);
        expect(buttons[0].accessibilityLabel).toBe('Retry price');
        buttons[0].onPress();
        expect(onRetry).toHaveBeenCalledTimes(1);
        expect(onPress).not.toHaveBeenCalled();
    });

    it('is no button while it loads, or when it is disabled', () => {
        const onPress = jest.fn();
        const loading = draw({ title: 'Price', onPress, isLoading: true, testID: 'metric' });
        expect(loading.rowIsButton).toBe(false);
        expect(loading.spinner).toBe(true);
        expect(loading.buttons).toEqual([]);

        // Loading wins over a failure: no Retry while the next answer is on its way.
        const retrying = draw({
            title: 'Price',
            onPress,
            isLoading: true,
            unavailableState: { onRetry: jest.fn() },
            testID: 'metric',
        });
        expect(retrying.buttons).toEqual([]);

        const disabled = draw({ title: 'Price', onPress, disabled: true, testID: 'metric' });
        expect(disabled.rowIsButton).toBe(false);
        expect(disabled.buttons).toEqual([]);
    });
});
