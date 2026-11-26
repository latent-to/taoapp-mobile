/**
 * A details row, drawn: its figure shrinks to fit on one line, in the amount style, and its box
 * is never read as a hair too short for the line — iOS shrinks fitted text to a speck when the
 * frame comes out at 20.99997 against a line of 21.
 */
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useContext: () => false,
    useState: (value: unknown) => [value, () => undefined],
    useEffect: () => undefined,
    useId: () => 'row',
}));
jest.mock('react-native', () => ({
    ...jest.requireActual('@/src/lib/__mocks__/react-native'),
    Animated: { View: 'AnimatedView' },
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 0.333 },
    Text: 'Text',
    TouchableOpacity: 'TouchableOpacity',
    View: 'View',
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/ui/HelpHint', () => ({
    HelpHint: 'HelpHint',
    HelpHintButton: 'HelpHintButton',
}));
jest.mock('@/src/contexts/HelpContext', () => ({
    useHelp: () => ({ showHelpContent: jest.fn(), hideHelpFor: jest.fn() }),
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/CopyGlyph', () => ({
    COPY_ADDRESS_HINT: '',
    COPY_VALUE_HINT: '',
    CopyGlyph: 'CopyGlyph',
}));
jest.mock('@/src/components/ui/AccountInline', () => ({ AccountInline: 'AccountInline' }));
jest.mock('@/src/hooks/useCopyValue', () => ({ useCopyValue: () => jest.fn() }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));

const { DetailsRow } = require('../DetailsGroup') as typeof import('../DetailsGroup');
const theme = jest.requireActual('@/src/theme');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const figureOf = (props: Record<string, unknown>) =>
    walk(DetailsRow({ label: 'Fee', value: '0.000125 τ', ...props } as never)).find(
        node => node.type === 'AmountText'
    )!.props;
const flatStyle = (style: unknown): Record<string, unknown> =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

describe('a details row’s figure', () => {
    it('fits on one line in the amount style, its box never shorter than the line plus a hair', () => {
        for (const copy of [undefined, { value: '0.000125', copied: 'Fee copied' }]) {
            const figure = figureOf({ copy });
            expect(figure).toMatchObject(theme.figureFitProps);
            const style = flatStyle(figure.style);
            expect(style).toMatchObject(theme.amountFigures);
            const line = theme.textStyles(theme.default).body.lineHeight;
            expect(style.minHeight).toBe(line + 0.333);
        }
    });
});
