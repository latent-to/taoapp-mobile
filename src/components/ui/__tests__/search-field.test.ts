/**
 * The one search input, drawn with its children stood in: its loupe beside the text, its two
 * ✕s at a control's size, each with the reach its place asks for.
 */
import { componentSizes, touchHitSlopIconButton, touchHitSlopWide } from '@/src/theme';

jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    TextInput: 'TextInput',
    TouchableOpacity: 'Touch',
    View: 'View',
}));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'Input' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/KeyboardDoneBar', () => ({
    useKeyboardDone: () => ({ inputAccessoryViewID: 'done', doneBar: null }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

const { SearchField } = require('../SearchField') as typeof import('../SearchField');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const draw = (props: Partial<Parameters<typeof SearchField>[0]> = {}) =>
    walk(SearchField({ value: '', onChangeText: jest.fn(), placeholder: 'Search', ...props }));
const button = (nodes: any[], label: string) =>
    nodes.find(node => node.type === 'Touch' && node.props.accessibilityLabel === label);

describe('the search field', () => {
    it('draws its loupe beside the text, at the text’s size', () => {
        const loupe = draw().find(node => node.type === 'Icon');
        expect(loupe.props).toMatchObject({ name: 'search', role: 'inline' });
    });

    it('closes from a ✕ at a control’s size, reached from a little past it', () => {
        const close = button(draw({ onClose: jest.fn() }), 'Close search');
        expect(close.props.hitSlop).toBe(touchHitSlopWide);
        expect(componentSizes.touchHitSlopWide).toBe(10);
        expect(close.props.children.props).toMatchObject({ name: 'close', role: 'control' });
    });

    it('clears what is typed from a ✕ at a control’s size, at an icon button’s reach', () => {
        expect(button(draw(), 'Clear search')).toBeUndefined();
        const clear = button(draw({ value: 'apex' }), 'Clear search');
        expect(clear.props.hitSlop).toBe(touchHitSlopIconButton);
        expect(clear.props.children.props).toMatchObject({ name: 'close', role: 'control' });
        // Icon sizes are the roles of `iconSizes`; no point size of their own is left here.
        expect('icon' in componentSizes).toBe(false);
    });
});
