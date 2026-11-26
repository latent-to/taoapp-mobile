import React from 'react';
import { ListRank, useListRankDigits } from '@/src/components/ui/ListRank';
import { appLayout, amountFigures, stackFontScale, typography } from '@/src/theme';

let mockFontScale = 1;
let mockLayout = appLayout;
const mockColors = { text: { tertiary: 'muted' } };
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    memo: (component: unknown) => component,
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: mockFontScale }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => mockLayout }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: mockColors }),
}));

const flatten = (style: any): any =>
    Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style || {};
const icon = React.createElement('Icon');
const draw = (rows: number, index = 0): any =>
    ListRank({ index, digits: useListRankDigits(rows), children: icon });

describe('Wallet rank and icon columns', () => {
    beforeEach(() => {
        mockFontScale = 1;
        mockLayout = appLayout;
    });

    it.each([1, 9, 10, 99, 100, 117, 999, 1000, 10000])(
        'sizes every row from the widest tabular number in a %i-row list',
        rows => {
            for (const index of [0, rows - 1]) {
                const leading = draw(rows, index);
                const [column, mark] = leading.props.children;
                const [sample, number] = column.props.children;
                expect(sample.props.children).toBe('8'.repeat(String(rows).length));
                expect(number.props.children).toBe(index + 1);
                expect(mark).toBe(icon);

                // The native Text sample supplies intrinsic width, with no guessed
                // box, padding, shrinking, or letter-spacing changing the result.
                expect(column.props.style).toBeUndefined();
                for (const text of [sample, number]) {
                    const style = flatten(text.props.style);
                    expect(style.fontVariant).toEqual(['tabular-nums']);
                    expect(style.fontFamily).toBe(amountFigures.fontFamily);
                    expect(style.fontSize).toBe(typography.fontSize.xs);
                    expect(style.textAlign).toBe('left');
                    for (const property of ['width', 'minWidth', 'padding', 'letterSpacing']) {
                        expect(style[property]).toBeUndefined();
                    }
                    expect(text.props.allowFontScaling).not.toBe(false);
                    expect(text.props.adjustsFontSizeToFit).not.toBe(true);
                }
                expect(flatten(sample.props.style).position).toBeUndefined();
                expect(flatten(number.props.style).position).toBe('absolute');
                expect(flatten(sample.props.style).opacity).toBe(0);
                expect(sample.props.accessible).toBe(false);
                expect(sample.props.accessibilityElementsHidden).toBe(true);
                expect(sample.props.importantForAccessibility).toBe('no-hide-descendants');
            }
        }
    );

    it('uses the page inset itself as the only gap before the icon', () => {
        for (const screenPadding of [appLayout.screenPadding, 19]) {
            mockLayout = { ...appLayout, screenPadding };
            expect(draw(117).props.style).toEqual({
                flexDirection: 'row',
                alignItems: 'center',
                gap: screenPadding,
            });
        }
    });

    it('recomputes for pagination, a shorter list and changing font scale', () => {
        for (const scale of [1, 1.2, stackFontScale - 0.01]) {
            mockFontScale = scale;
            expect(useListRankDigits(99)).toBe(2);
            expect(useListRankDigits(100)).toBe(3);
            expect(useListRankDigits(9)).toBe(1);
        }
        mockFontScale = stackFontScale;
        expect(useListRankDigits(117)).toBeNull();
        expect(draw(117).props.children).toBe(icon);
    });

    it('adds neither a number nor a gap to an unnumbered row', () => {
        const unnumbered: any = ListRank({ index: 0, digits: null, children: icon });
        expect(unnumbered.type).toBe(React.Fragment);
        expect(unnumbered.props.children).toBe(icon);
    });
});
