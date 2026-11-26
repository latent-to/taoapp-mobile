import type { SubnetScreenerItem } from '@/src/types/api';
import {
    DEFAULT_TABLE_SORT,
    getNextTableSortConfig,
    getTableSortAccessibility,
    getTableSortIndicator,
    sortTableData,
} from '@/src/hooks/useTableSort';

const subnets = [
    { netuid: 1, price: 1, price_1d_pct_change: 5 },
    { netuid: 2, price: 3, price_1d_pct_change: -2 },
    { netuid: 3, price: 2, price_1d_pct_change: 12 },
] as SubnetScreenerItem[];

describe('useTableSort contract', () => {
    it('defaults to price descending without mutating the input', () => {
        const sorted = sortTableData(subnets, DEFAULT_TABLE_SORT);

        expect(DEFAULT_TABLE_SORT).toEqual({ key: 'price', direction: 'desc' });
        expect(sorted.map(item => item.netuid)).toEqual([2, 3, 1]);
        expect(subnets.map(item => item.netuid)).toEqual([1, 2, 3]);
    });

    it('toggles PRICE and 24H independently', () => {
        const priceAscending = getNextTableSortConfig(DEFAULT_TABLE_SORT, 'price');
        const changeAscending = getNextTableSortConfig(priceAscending, 'price_1d_pct_change');
        const changeDescending = getNextTableSortConfig(changeAscending, 'price_1d_pct_change');

        expect(priceAscending).toEqual({ key: 'price', direction: 'asc' });
        expect(sortTableData(subnets, priceAscending).map(item => item.netuid)).toEqual([1, 3, 2]);
        expect(changeAscending).toEqual({
            key: 'price_1d_pct_change',
            direction: 'asc',
        });
        expect(sortTableData(subnets, changeAscending).map(item => item.netuid)).toEqual([2, 1, 3]);
        expect(changeDescending).toEqual({
            key: 'price_1d_pct_change',
            direction: 'desc',
        });
        expect(sortTableData(subnets, changeDescending).map(item => item.netuid)).toEqual([
            3, 1, 2,
        ]);
    });

    it('exposes visible indicators and selected direction accessibility', () => {
        expect(getTableSortIndicator(DEFAULT_TABLE_SORT, 'price')).toBe('sorted-down');
        expect(getTableSortIndicator(DEFAULT_TABLE_SORT, 'price_1d_pct_change')).toBe('');
        expect(getTableSortAccessibility(DEFAULT_TABLE_SORT, 'price')).toEqual({
            selected: true,
            valueText: 'Sorted descending',
        });
        expect(getTableSortAccessibility(DEFAULT_TABLE_SORT, 'price_1d_pct_change')).toEqual({
            selected: false,
            valueText: 'Not sorted',
        });

        const changeAscending = getNextTableSortConfig(DEFAULT_TABLE_SORT, 'price_1d_pct_change');
        expect(getTableSortIndicator(changeAscending, 'price_1d_pct_change')).toBe('sorted-up');
        expect(getTableSortAccessibility(changeAscending, 'price_1d_pct_change')).toEqual({
            selected: true,
            valueText: 'Sorted ascending',
        });
    });
});
