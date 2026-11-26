/**
 * A subnet's top holders (`HoldersTabContent`), drawn with its feed stood in: each holder's row
 * stands on the shared list row height with nothing inside raising it, its figures shrink to
 * fit their columns rather than wrap mid-number, and the column titles are the one sort label,
 * on one line.
 */
let mockHolders: unknown[] = [];

jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Text: 'Text',
    TouchableOpacity: 'Touchable',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/src/lib/open-link', () => ({ openLink: jest.fn() }));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxNumber: 1,
        meta: jest.requireActual('@/src/lib/fiat-currencies').fiatMeta('usd'),
    }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/hooks/useCachedFeed', () => ({
    useCachedFeed: () => ({
        data: mockHolders,
        loading: false,
        failed: false,
        refresh: jest.fn(),
    }),
}));
jest.mock('@/src/lib/cached-feed', () => ({ awaitsFirstData: () => false }));
jest.mock('@/src/lib/history-feeds', () => ({
    fetchSubnetTopHolders: jest.fn(),
    SUBNET_HOLDERS_SHOWN: 20,
    subnetHoldersFeed: {},
}));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/SortHeaderLabel', () => ({ SortHeaderLabel: 'SortHeaderLabel' }));
jest.mock('@/src/components/ui/PaginatedListShell', () => ({ ListErrorState: 'ListErrorState' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/LoadingSpinner', () => ({ LoadingSpinner: 'Spinner' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import React from 'react';
import { figureFitProps, listRowHeight } from '@/src/theme';
import { flatStyle, innerFloor } from '@/src/lib/__tests__/row-floor';
import { HoldersTabContent } from '../HoldersTabContent';

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const holder = (coldkey: string, identity = '') => ({
    coldkey,
    identity,
    total_alpha_stake: 1_234_567,
    pct: 12.5,
    total_tao_stake: 2_500,
    total_usd_stake: 1_000_000,
});
const draw = () => walk(HoldersTabContent({ netuid: 5 }));
/** Each holder's row: the first thing its fragment draws, the divider after it. */
const rows = () =>
    draw()
        .filter(node => node.type === React.Fragment)
        .map(fragment => [fragment.props.children].flat()[0]);
const said = (node: any) => [node.props.children].flat().join('');

beforeEach(() => {
    mockHolders = [holder('5First', 'First'), holder('5Second')];
});

describe('a subnet’s holders', () => {
    it('stand each on the shared list row height, with nothing inside raising it', () => {
        const drawn = rows();
        expect(drawn).toHaveLength(2);
        for (const row of drawn) {
            expect(flatStyle(row.props.style).minHeight).toBe(listRowHeight);
            expect(innerFloor(row)).toBeLessThanOrEqual(listRowHeight);
        }
    });

    it('fit their rank and every figure to its column, never wrapping one', () => {
        const [first] = rows();
        const texts = walk(first.props.children).filter(
            node => node.type === 'Text' || node.type === 'AmountText'
        );
        const figures = ['1', '1.23M', '12.50%', '2.50Kτ', '$1.00M'].map(figure =>
            texts.find(node => said(node) === figure)
        );
        expect(figures.every(Boolean)).toBe(true);
        for (const figure of figures) expect(figure!.props).toMatchObject(figureFitProps);
    });

    it('are titled through the one sort label, each on one line', () => {
        const titles = draw().filter(node => node.type === 'SortHeaderLabel');
        expect(titles.map(title => [title.props.title, title.props.wrap])).toEqual([
            ['#', undefined],
            ['Holder', undefined],
            ['Alpha', undefined],
            ['%', undefined],
            ['Value', undefined],
        ]);
    });
});
