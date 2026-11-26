/**
 * Custom hook for table sorting functionality
 *
 * Provides type-aware sorting with immutability and performance optimization
 */

import { useState, useMemo, useCallback } from 'react';
import type { SubnetScreenerItem } from '@/src/types/api';

export type SortDirection = 'asc' | 'desc' | null;
export type SortConfig = {
    key: keyof SubnetScreenerItem;
    direction: SortDirection;
};

interface UseTableSortProps {
    data: SubnetScreenerItem[];
}

export const DEFAULT_TABLE_SORT: SortConfig = {
    key: 'price',
    direction: 'desc',
};

export function sortTableData(
    items: SubnetScreenerItem[],
    sortConfig: SortConfig
): SubnetScreenerItem[] {
    const { key, direction } = sortConfig;
    if (!direction) return [...items];

    return [...items].sort((a, b) => {
        const aValue = a[key];
        const bValue = b[key];

        if (aValue == null && bValue == null) return 0;
        if (aValue == null) return direction === 'asc' ? -1 : 1;
        if (bValue == null) return direction === 'asc' ? 1 : -1;

        if (typeof aValue === 'number' && typeof bValue === 'number') {
            return direction === 'asc' ? aValue - bValue : bValue - aValue;
        }

        if (typeof aValue === 'string' && typeof bValue === 'string') {
            const comparison = aValue.localeCompare(bValue);
            return direction === 'asc' ? comparison : -comparison;
        }

        const comparison = String(aValue).localeCompare(String(bValue));
        return direction === 'asc' ? comparison : -comparison;
    });
}

export function getNextTableSortConfig(
    sortConfig: SortConfig,
    key: keyof SubnetScreenerItem
): SortConfig {
    if (sortConfig.key !== key) return { key, direction: 'asc' };

    switch (sortConfig.direction) {
        case 'asc':
            return { key, direction: 'desc' };
        case 'desc':
        case null:
            return { key, direction: 'asc' };
        default:
            return { key, direction: 'desc' };
    }
}

/** The mark a sorted column shows, or none ('') — one drawn pair for every table in the app. */
export type SortMark = 'sorted-up' | 'sorted-down' | '';

export function sortArrow(direction: SortDirection): SortMark {
    if (direction === 'asc') return 'sorted-up';
    if (direction === 'desc') return 'sorted-down';
    return '';
}

/** What a screen reader says about a sortable column, in the same words everywhere. */
export function sortAccessibility(isSortKey: boolean, direction: SortDirection) {
    const selected = isSortKey && direction !== null;
    return {
        selected,
        valueText: selected
            ? `Sorted ${direction === 'asc' ? 'ascending' : 'descending'}`
            : 'Not sorted',
    };
}

export function getTableSortIndicator(
    sortConfig: SortConfig,
    key: keyof SubnetScreenerItem
): SortMark {
    return sortConfig.key === key ? sortArrow(sortConfig.direction) : '';
}

export function getTableSortAccessibility(sortConfig: SortConfig, key: keyof SubnetScreenerItem) {
    return sortAccessibility(sortConfig.key === key, sortConfig.direction);
}

export function useTableSort({ data }: UseTableSortProps) {
    const [sortConfig, setSortConfig] = useState<SortConfig>(DEFAULT_TABLE_SORT);

    const sortedData = useMemo(() => sortTableData(data, sortConfig), [data, sortConfig]);

    const handleSort = useCallback((key: keyof SubnetScreenerItem) => {
        setSortConfig(prevConfig => getNextTableSortConfig(prevConfig, key));
    }, []);

    const getSortIndicator = useCallback(
        (key: keyof SubnetScreenerItem) => getTableSortIndicator(sortConfig, key),
        [sortConfig]
    );

    /**
     * Back to the standard order. For a table whose set of visible columns can shrink
     * under a sort that was made on one of the columns now gone: rows ordered by a
     * column nobody can see read as no order at all.
     */
    const resetSort = useCallback(() => {
        setSortConfig(DEFAULT_TABLE_SORT);
    }, []);

    return {
        sortedData,
        sortConfig,
        handleSort,
        getSortIndicator,
        resetSort,
    };
}
