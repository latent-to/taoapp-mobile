/**
 * One validator in a list (`ValidatorRow`) and the titles over such a list
 * (`ValidatorSortTitles`), drawn: the row stands on the shared list row height with nothing
 * inside raising it, its figures shrink to fit their columns rather than wrap mid-number, and
 * every title is the one sort label, on one line.
 */
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
    Text: 'Text',
    TouchableOpacity: 'Touchable',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/SortHeaderLabel', () => ({ SortHeaderLabel: 'SortHeaderLabel' }));
jest.mock('@/src/components/ui/ValidatorLogo', () => ({ ValidatorLogo: 'ValidatorLogo' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { figureFitProps, listRowHeight } from '@/src/theme';
import { flatStyle, innerFloor } from '@/src/lib/__tests__/row-floor';
import { ValidatorRow, ValidatorSortTitles } from '../ValidatorRow';

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

const widths = { apy: { width: 70 }, stake: { width: 90 } };
const draw = (onPress?: () => void) =>
    ValidatorRow({
        hotkey: '5Validator',
        name: 'Validator',
        named: true,
        logoUrl: '',
        apy: 18,
        stake: '1.23M CA$',
        widths,
        onPress,
    }) as any;

describe('a validator row', () => {
    it('stands on the shared list row height, with nothing inside raising it', () => {
        for (const row of [draw(), draw(jest.fn())]) {
            expect(flatStyle(row.props.style).minHeight).toBe(listRowHeight);
            expect(innerFloor(row)).toBeLessThanOrEqual(listRowHeight);
        }
    });

    it('fits its APY and its stake to their columns, never wrapping a figure', () => {
        const drawn = walk(draw());
        const figures = [
            drawn.find(node => node.type === 'Text' && node.props.children === '18.00%'),
            drawn.find(node => node.type === 'AmountText'),
        ];
        expect(figures.map(node => node?.props.children)).toEqual(['18.00%', '1.23M CA$']);
        for (const figure of figures) expect(figure.props).toMatchObject(figureFitProps);
    });
});

describe('the titles over a validator list', () => {
    it('are the one sort label each, on one line, and no text of their own', () => {
        const titles = walk(
            ValidatorSortTitles({
                sort: { key: 'stake', direction: 'desc' },
                onSort: jest.fn(),
                widths,
                testIDPrefix: 'validators-sort',
            })
        );
        expect(
            titles
                .filter(node => node.type === 'SortHeaderLabel')
                .map(node => [node.props.title, node.props.wrap])
        ).toEqual([
            ['Name', undefined],
            ['APY', undefined],
            ['Stake', undefined],
        ]);
        expect(titles.some(node => node.type === 'Text')).toBe(false);
    });
});
