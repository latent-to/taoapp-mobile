/**
 * Every headline figure — balance, price, index value, amount being typed — wears one style:
 * `FigureText` for display, `figureStyle` for inputs that cannot nest a unit. The figures under
 * it wear `amountFigures`, drawn by `AmountText`, which hands τ, α and token signs to the face
 * that carries them.
 *
 * Drawn elsewhere, each in its own setup: FigureText's unit size and face (hero-balance.test.ts),
 * the amount card's field in the figure style (swap-amount-card.test.ts), and a details row's
 * fitted figure and its box (details-group.test.ts).
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('react-native', () => ({
    ...jest.requireActual('@/src/lib/__mocks__/react-native'),
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
}));

const readSource = (relativePath: string) =>
    fs.readFileSync(path.join(__dirname, '..', '..', relativePath), 'utf8');

describe('headline figures', () => {
    // The one style rule over every host of a headline figure.
    it.each([
        'components/ui/HeroBalance.tsx',
        'components/TaoPriceChart.tsx',
        'components/SubnetPriceChart.tsx',
        'components/PositionHistoryChart.tsx',
        'components/community/FearGreedModalContent.tsx',
    ])('draws its figure through FigureText in %s', file => {
        expect(readSource(file)).toContain('<FigureText');
    });
});

describe('the figure styles', () => {
    const { amountFigures, figureStyle, fontFaces, typography } =
        require('@/src/theme') as typeof import('@/src/theme');

    it('sets a headline figure in one face with equal-width digits, left to right, at any size', () => {
        for (const fontSize of [typography.fontSize.xxl, typography.fontSize.hero]) {
            expect(figureStyle(fontSize)).toEqual({
                fontFamily: typography.fontFamily.semiBold,
                fontSize,
                fontVariant: ['tabular-nums'],
                writingDirection: 'ltr',
            });
        }
    });

    it('sets the smaller figures in the UI face with equal-width digits, the Greek in the mono face', () => {
        expect(typography.fontFamily.amount).toBe(fontFaces.ui.medium);
        expect(typography.fontFamily.symbol).toBe(fontFaces.mono.medium);
        expect(amountFigures).toEqual({
            fontFamily: typography.fontFamily.amount,
            fontVariant: ['tabular-nums'],
        });
    });

    it('draws a τ or α inside a smaller figure in the symbol face, the digits around it untouched', () => {
        const { AmountText } =
            require('@/src/components/ui/AmountText') as typeof import('@/src/components/ui/AmountText');
        const drawn = AmountText({ children: '1.5 τ · 3 α', style: amountFigures }) as any;
        expect(drawn.props.style).toBe(amountFigures);
        const runs = [drawn.props.children].flat(Infinity);
        const symbols = runs.filter((run: any) => typeof run === 'object' && run !== null);
        expect(symbols.map((run: any) => run.props.children)).toEqual(['τ', 'α']);
        for (const run of symbols) {
            expect(run.props.style).toEqual({ fontFamily: typography.fontFamily.symbol });
        }
        expect(runs.filter((run: unknown) => typeof run === 'string').join('')).toBe('1.5  · 3 ');
    });
});
