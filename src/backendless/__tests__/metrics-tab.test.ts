let mockBackend = false;
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: { backendAnalytics: mockBackend } }),
}));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/PinnedHeaderBand', () => ({ PinnedHeaderBand: 'Band' }));
jest.mock('@/src/components/MetricRow', () => ({ MetricRow: 'Row' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'Help' }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: {} }),
}));
/** Off, every style sheet is empty; on, the app's own palette and layout build it. */
let mockAppStyles = false;
jest.mock('@/src/theme/styles-cache', () => ({
    memoStyles: (factory: (...args: object[]) => unknown) => () => {
        if (!mockAppStyles) return {};
        const theme = jest.requireActual('@/src/theme');
        return factory(theme.default, theme.appLayout);
    },
}));
jest.mock('react-native', () => ({ StyleSheet: { create: (v: unknown) => v }, View: 'View' }));

const { BackendlessMetricsScreen, MetricsTab } = require('@/src/backendless/MetricsScreen');

function Market() {
    return null;
}

beforeEach(() => {
    mockAppStyles = false;
});

describe('the Metrics tab, decided in src/backendless', () => {
    it('is the full market screen where the backend serves it', () => {
        mockBackend = true;
        expect(MetricsTab({ Market }).type).toBe(Market);
    });

    it('keeps only what the chain answers where there is no backend', () => {
        mockBackend = false;
        expect(MetricsTab({ Market }).type).toBe(BackendlessMetricsScreen);
    });

    it('explains what is missing behind a (?) in the header, not in a paragraph', () => {
        const screen = BackendlessMetricsScreen();
        const header = screen.props.children[0].props.children;
        expect(header.props.help).toBe('backendless-metrics');
        expect(
            JSON.stringify(screen, (_key, value) =>
                typeof value === 'function' ? undefined : value
            )
        ).not.toContain('TAO.app');
    });

    it('starts its doors right under the band: their rows carry their own weight', () => {
        mockAppStyles = true;
        const [band, doors] = BackendlessMetricsScreen().props.children;
        expect(band.type).toBe('Band');
        expect(doors.props.children.map((door: any) => door.props.testID)).toEqual([
            'MarketValidators',
            'MarketHalvings',
        ]);
        const style = Object.assign({}, ...[doors.props.style].flat(Infinity));
        for (const side of [
            'paddingTop',
            'marginTop',
            'paddingVertical',
            'marginVertical',
            'padding',
            'margin',
        ])
            expect(style[side] ?? 0).toBe(0);
    });
});
