/** The Macro sheet keeps one layout — the six rows — loading, held, failed and read. */
import React from 'react';

// The sheet is drawn by calling its parts: a ref is a plain box here.
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (current: unknown) => ({ current }),
}));

jest.mock('react-native', () => ({
    View: 'View',
    Text: 'Text',
    TouchableOpacity: 'TouchableOpacity',
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
}));
jest.mock('react-native-svg', () => ({
    __esModule: true,
    default: 'Svg',
    Polyline: 'Polyline',
    Rect: 'Rect',
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useLongHold', () => ({ useLongHold: (holding: boolean) => holding }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => ({ radius: { control: 16 } }),
}));
jest.mock('@/src/components/ui/HeldFigure', () => ({ HeldFigure: 'HeldFigure' }));
jest.mock('@/src/components/ui/MorphingLine', () => ({ DIMMED_OPACITY: 0.4 }));
jest.mock('@/src/components/MetricRow', () => ({
    Unavailable: 'Unavailable',
    MiniSparkline: 'MiniSparkline',
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    FadeIn: { duration: () => 'fade-in' },
    FadeOut: { duration: () => 'fade-out' },
}));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/SecondaryButton', () => ({ SecondaryButtonGroup: 'Group' }));

import { MacroAnalyticsCards } from '../MacroAnalyticsCards';

const point = {
    timestamp: '2026-10-01T00:00:00Z',
    sum_price: 1.5,
    total_trading_volume_tao: 10,
    sum_tao_in_pct: 20,
    root_tao: 1000,
    root_tao_pct: 30,
    pct_relative: 40,
    average_price: 1,
    cumsum_tao_emission: 1,
    sum_tao_in: 1,
    other_pct: 1,
};

type Node = React.ReactElement<Record<string, unknown>>;
const flatten = (node: unknown): Node[] => {
    if (Array.isArray(node)) return node.flatMap(flatten);
    if (!React.isValidElement<Record<string, unknown>>(node)) return [];
    if (typeof node.type === 'function') {
        return flatten((node.type as (props: unknown) => unknown)(node.props));
    }
    return [node, ...flatten(node.props.children)];
};
const draw = (props: Partial<React.ComponentProps<typeof MacroAnalyticsCards>>) =>
    flatten(
        React.createElement(MacroAnalyticsCards, {
            data: [],
            onRangeChange: () => undefined,
            ...props,
        })
    );
const held = (nodes: Node[]) => nodes.filter(node => node.type === 'HeldFigure');
const failure = (nodes: Node[]) => nodes.find(node => node.type === 'Unavailable');
const SPINNERS = /Spinner|ActivityIndicator/;

describe('the Macro sheet', () => {
    it('loads its first range as its six rows, covered — never a spinner', () => {
        const nodes = draw({ isLoading: true });
        expect(held(nodes)).toHaveLength(6);
        expect(held(nodes).every(node => node.props.held === true)).toBe(true);
        expect(nodes.some(node => SPINNERS.test(String(node.type)))).toBe(false);
    });

    it('keeps the rows of the range on its way out, covered, while the next one loads', () => {
        const nodes = draw({ data: [point, point], holding: true });
        expect(held(nodes).every(node => node.props.held === true)).toBe(true);
        expect(failure(nodes)).toBeUndefined();
    });

    it('says a failed range over its rows, with Retry, the rows standing with "—"', () => {
        const onRetry = jest.fn();
        const nodes = draw({ data: [point, point], failedRange: '3M', onRetry });
        expect(failure(nodes)?.props.state).toMatchObject({ label: 'Couldn’t load 3M', onRetry });
        expect(held(nodes)).toHaveLength(6);
        const values = nodes.filter(node => node.type === 'AmountText').map(n => n.props.children);
        expect(values).toEqual(Array(6).fill('—'));
    });

    it('reads its six figures once the range is read', () => {
        const nodes = draw({ data: [point, point] });
        expect(held(nodes).every(node => node.props.held === false)).toBe(true);
        const values = nodes.filter(node => node.type === 'AmountText').map(n => n.props.children);
        expect(values[0]).toBe('1.50');
        expect(failure(nodes)).toBeUndefined();
    });
});
