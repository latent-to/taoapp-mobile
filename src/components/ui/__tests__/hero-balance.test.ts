/**
 * The balance a wallet leads with: one figure, drawn from the parts it is handed so the unit
 * stands apart from the digits, and the switch to the other currency only where there is one.
 * The unit's face follows the glyph: τ in the face that carries Greek, "$" in the UI face.
 */
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({ meta: { name: 'US Dollar', code: 'usd' } }),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { text: { primary: 'ink-1', secondary: 'ink-2' } } }),
    figureStyle: (fontSize: number) => ({ fontFamily: 'figure', fontSize }),
    pressedOpacity: 0.7,
    spacing: { sm: 8 },
    typography: {
        fontSize: { xs: 13, lg: 19, hero: 48 },
        lineHeight: { tight: 1.2 },
        fontFamily: {
            address: 'mono-regular',
            symbol: 'mono-medium',
            body: 'ui-regular',
            display: 'ui-light',
        },
    },
}));

const { HeroBalance } = require('../HeroBalance') as typeof import('../HeroBalance');
const { FigureText } = require('../FigureText') as typeof import('../FigureText');

const TAO = { digits: '12.0000', symbol: 'τ', symbolFirst: false };
const USD = { digits: '4,800.00', symbol: '$', symbolFirst: true };

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
/** The unit as FigureText draws it: the inner Text holding only the sign. */
const unitOf = (parts: typeof TAO) => {
    const figure = FigureText({ value: parts, fontSize: 48 }) as any;
    const unit = walk(figure.props.children).find(
        node => node.type === 'Text' && node.props.children === parts.symbol
    );
    return {
        text: [figure.props.children].flat().filter((item: unknown) => typeof item === 'string'),
        face: Object.assign({}, ...[unit.props.style].flat()).fontFamily,
    };
};

describe('hero balance', () => {
    it('draws the parts it is handed, and a dash before there is anything to state', () => {
        const figure = HeroBalance({ parts: TAO, isUsd: false }) as any;
        expect(figure.type).toBe(FigureText);
        expect(figure.props.value).toBe(TAO);
        expect((HeroBalance({ parts: null, isUsd: false }) as any).props.value).toBe('—');
    });

    it('is the currency switch only where one is offered, reading the figure out', () => {
        const onToggleCurrency = jest.fn();
        const control = HeroBalance({ parts: USD, isUsd: true, onToggleCurrency }) as any;
        expect(control.type).toBe('Touch');
        expect(control.props.accessibilityLabel).toBe('Showing USD, tap for TAO');
        expect(control.props.accessibilityValue).toEqual({ text: '$4,800.00' });
        control.props.onPress();
        expect(onToggleCurrency).toHaveBeenCalledTimes(1);
        expect(control.props.children.props.value).toBe(USD);

        expect((HeroBalance({ parts: TAO, isUsd: false }) as any).type).toBe(FigureText);
    });

    it('draws τ in the face that carries Greek and "$" in the UI face, apart from the digits', () => {
        expect(unitOf(TAO).face).toBe('mono-medium');
        expect(unitOf(USD).face).not.toBe('mono-medium');
        expect(unitOf(USD).text.join('')).toContain('4,800.00');
        expect(unitOf(USD).text.join('')).not.toContain('$');
        expect(unitOf(TAO).text.join('')).not.toContain('τ');
    });

    it('sets the unit at half the figure, never under the smallest size, in the face for its glyph', () => {
        const unit = (symbol: string, fontSize: number, symbolFirst = false) => {
            const figure = FigureText({
                value: { digits: '1.00', symbol, symbolFirst },
                fontSize,
            }) as any;
            const drawn = walk(figure.props.children).find(
                node => node.type === 'Text' && node.props.children === symbol
            );
            const style = Object.assign({}, ...[drawn.props.style].flat());
            return { size: style.fontSize, face: style.fontFamily };
        };
        // Greek goes to the face that carries it, at any size.
        expect(unit('τ', 48)).toEqual({ size: 24, face: 'mono-medium' });
        expect(unit('α', 20)).toEqual({ size: 13, face: 'mono-medium' });
        // Latin and currency signs stay in the UI face: light at display sizes, regular under.
        expect(unit('$', 48, true)).toEqual({ size: 24, face: 'ui-light' });
        expect(unit('$', 38, true)).toEqual({ size: 19, face: 'ui-light' });
        expect(unit('$', 32, true)).toEqual({ size: 16, face: 'ui-regular' });
        expect(unit('CHF', 20)).toEqual({ size: 13, face: 'ui-regular' });
    });

    it('sets the digits in the figure style, at the size the place asks', () => {
        const figure = FigureText({ value: TAO, fontSize: 32 }) as any;
        expect(Object.assign({}, ...[figure.props.style].flat())).toMatchObject({
            fontFamily: 'figure',
            fontSize: 32,
        });
    });
});
