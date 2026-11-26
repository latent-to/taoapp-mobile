/**
 * The panel a (?) opens is an overlay drawn inside whatever hosts it — never a native modal of
 * its own, which iOS refuses to show over an open sheet — and it reads a topic's paragraphs and
 * lists in order, each list item with its mark hanging beside the text.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { helpTopics, type HelpContent } from '@/src/lib/help-topics';

let mockHarness: ReactHookHarness<any>;
const mockFill = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 };
/** The fades the panel started: where each goes and how long it takes. */
const mockFades: { toValue: number; duration: number }[] = [];

jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble()
);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('react-native', () => ({
    Animated: {
        View: 'AnimatedView',
        Value: jest.fn(),
        timing: (_value: unknown, config: { toValue: number; duration: number }) => ({
            start: () => mockFades.push({ toValue: config.toValue, duration: config.duration }),
        }),
    },
    Modal: 'Modal',
    Pressable: 'Pressable',
    ScrollView: 'Scroll',
    StyleSheet: { create: (value: unknown) => value, absoluteFill: mockFill },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
// Reduce Motion on, wherever the panel might ask: a fade carries no motion and stays.
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => true }));
jest.mock('@/src/hooks/useLiveAccessibility', () => ({
    useLiveAccessibility: () => ({ reduceMotion: true, screenReader: false }),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => {
    const actual = jest.requireActual('@/src/theme');
    return { ...actual, useTheme: () => ({ colors: actual.colorPalettes.dark }) };
});

const { HelpPanel } = require('../HelpPanel') as typeof import('../HelpPanel');
const { colorPalettes } = jest.requireActual('@/src/theme') as typeof import('@/src/theme');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const flatten = (style: any): Record<string, unknown> =>
    Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : (style ?? {});
const children = (node: any): any[] => [node.props.children].flat(Infinity);

const onClose = jest.fn();
function draw(topic: HelpContent) {
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => HelpPanel({ topic, onClose }));
    return walk(mockHarness.output);
}

beforeEach(() => {
    onClose.mockClear();
    mockFades.length = 0;
});
afterEach(() => mockHarness.unmount());

describe('the help panel', () => {
    it('crossfades in under Reduce Motion as well: a fade carries no motion', () => {
        draw({ tone: 'help', title: 'Help', body: ['A line.'] });
        expect(mockFades).toEqual([{ toValue: 1, duration: 140 }]);
    });

    it('draws itself over its host without a second native modal, and closes from the dimmed ground', () => {
        const nodes = draw({ tone: 'help', title: 'Help', body: ['A line.'] });

        // A native modal inside an open sheet never appears on iOS, and help opens from sheets.
        expect(nodes.some(node => node.type === 'Modal')).toBe(false);
        const root = mockHarness.output;
        expect(root.type).toBe('AnimatedView');
        expect(flatten(root.props.style)).toMatchObject(mockFill);

        const scrim = nodes.find(node => node.type === 'Pressable');
        expect(flatten(scrim.props.style)).toMatchObject({
            ...mockFill,
            backgroundColor: colorPalettes.dark.background.scrim,
        });
        expect(scrim.props.accessibilityLabel).toBe('Close');
        scrim.props.onPress();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('reads paragraphs and lists in order, each item with its mark hanging beside the text', () => {
        const nodes = draw({
            tone: 'help',
            title: 'Two ways',
            body: ['Choose one:', { list: ['One — first way', 'Two — second way'] }, 'Then go.'],
        });
        const body = children(nodes.find(node => node.type === 'Scroll')).filter(Boolean);

        expect(body[0].type).toBe('Text');
        expect(body[0].props.children).toBe('Choose one:');
        expect(body[2].props.children).toBe('Then go.');

        const items = children(body[1]);
        expect(items).toHaveLength(2);
        for (const [index, item] of items.entries()) {
            // The mark beside the text, the text taking the rest: a wrapped line starts under
            // the text, not under the mark.
            expect(flatten(item.props.style).flexDirection).toBe('row');
            const [mark, text] = children(item);
            expect(mark.props.children).toBe('•');
            expect(text.props.children).toBe(['One — first way', 'Two — second way'][index]);
            expect(flatten(text.props.style).flex).toBe(1);
        }
    });

    it('offers the transfer topic’s two ways as such a list', () => {
        const lists = helpTopics['transfer-from-extension'].body.filter(
            block => typeof block !== 'string'
        );
        expect(lists).toHaveLength(1);
        const [ways] = lists as { list: readonly string[] }[];
        expect(ways.list.map(item => item.split(' — ')[0])).toEqual([
            'One account',
            'All accounts',
        ]);
    });
});
