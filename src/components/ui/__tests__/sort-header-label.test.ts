/**
 * The title of a sortable column (`SortHeaderLabel`), drawn: every table's column title gets
 * the same cap at large system font sizes: one line that shrinks a little, or, for a title
 * that may take two lines, the cap alone.
 */
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { chromeLabelProps, chromeMaxFontMultiplier } from '@/src/theme';
import { SortHeaderLabel } from '../SortHeaderLabel';

const draw = (props: Partial<Parameters<typeof SortHeaderLabel>[0]> = {}) =>
    ([] as any[]).concat(
        (
            SortHeaderLabel({
                title: 'PRICE',
                indicator: '',
                selected: false,
                align: 'right',
                titleStyle: {},
                ...props,
            }) as any
        ).props.children
    );
const titleOf = (parts: any[]) => parts.find(part => part?.type === 'Text');

describe('a column title at large system font sizes', () => {
    it('stays on one line, capped, shrinking a little rather than breaking', () => {
        const title = titleOf(draw());
        expect(title.props.children).toBe('PRICE');
        expect(title.props).toMatchObject(chromeLabelProps);
    });

    it('keeps only the cap for a title that may take two lines', () => {
        const { style, children, ...props } = titleOf(draw({ wrap: true })).props;
        expect(children).toBe('PRICE');
        expect(props).toEqual({ maxFontSizeMultiplier: chromeMaxFontMultiplier });
    });
});
