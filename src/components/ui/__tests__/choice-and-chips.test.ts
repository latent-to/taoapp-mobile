/**
 * The small option controls (`ChoiceField`, `FilterChips`), drawn: each option's word and a
 * filter chip's word with its count follow the system font only up to the chrome cap and stay
 * on one line, shrinking a little rather than wrapping.
 */
jest.mock('react-native', () => ({
    ScrollView: 'Scroll',
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Touchable',
    View: 'View',
}));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { chromeLabelProps } from '@/src/theme';
import { ChoiceField } from '../ChoiceField';
import { FilterChips } from '../FilterChips';

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const texts = (tree: unknown) => walk(tree).filter(node => node.type === 'Text');
/** The words a text says, its nested texts included. */
const said = (node: any): string =>
    [node.props.children]
        .flat()
        .map((child: any) =>
            child && typeof child === 'object' ? said(child) : child === undefined ? '' : child
        )
        .join('');

describe('one-line chrome labels in the option controls', () => {
    it('caps each of a choice field’s options to one line', () => {
        const field = ChoiceField({
            label: 'Network',
            options: [
                { value: 'finney', label: 'Finney' },
                { value: 'testnet', label: 'Testnet' },
            ],
            value: 'finney',
            onChange: jest.fn(),
        });
        const words = texts(field);
        expect(words.map(said)).toEqual(['Finney', 'Testnet']);
        for (const word of words) expect(word.props).toMatchObject(chromeLabelProps);
    });

    it('caps a filter chip’s word and its count as one line', () => {
        const chips = FilterChips({
            chips: [{ key: 'watch', label: 'Watch', count: 2 }],
            chosen: new Set<'watch'>(),
            total: 5,
            countWords: count => `${count} accounts`,
            onToggle: jest.fn(),
        });
        // The count is nested in the word's text: one line, one cap, for both.
        const lines = walk(chips)
            .filter(node => node.type === 'Touchable')
            .map(chip => chip.props.children);
        expect(lines.map(line => [line.type, said(line)])).toEqual([
            ['Text', 'All 5'],
            ['Text', 'Watch 2'],
        ]);
        for (const line of lines) expect(line.props).toMatchObject(chromeLabelProps);
    });
});
