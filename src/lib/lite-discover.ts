import type { SubnetTradeItem } from './subnet-trade';

export interface OnChainDiscoverRow {
    readonly netuid: number;
    readonly subnetName: string;
    readonly tokenSymbol: string;
    readonly priceTao: number | null;
    readonly alphaLiquidityAlpha: number | null;
}

export type OnChainDiscoverSort = 'subnet' | 'price';
export type OnChainDiscoverSortDirection = 'ascending' | 'descending';

export function getOnChainDiscoverEmptyMessage({
    isLoading,
    error,
    hasOnChainRows,
}: {
    isLoading: boolean;
    error: string | null;
    hasOnChainRows: boolean;
}): string {
    if (isLoading) return 'Loading on-chain subnets…';
    if (error && !hasOnChainRows) return 'Unable to load on-chain subnets. Please try again.';
    return 'No subnets found';
}

const finiteOrNull = (value: number): number | null =>
    Number.isFinite(value) && value >= 0 ? value : null;

export function buildOnChainDiscoverRows(items: readonly SubnetTradeItem[]): OnChainDiscoverRow[] {
    return items
        .filter(item => item.netuid !== 0 && item.isActiveDiscover !== false)
        .map(item => ({
            netuid: item.netuid,
            subnetName: item.subnetName || `Subnet ${item.netuid}`,
            tokenSymbol: item.tokenSymbol || (item.netuid === 0 ? 'TAO' : `SN${item.netuid}`),
            priceTao: finiteOrNull(item.price),
            alphaLiquidityAlpha: finiteOrNull(item.alphaLiquidity),
        }));
}

export function selectOnChainDiscoverRows({
    rows,
    query,
    watchlist,
    watchlistOnly,
    sort,
    direction,
}: {
    rows: readonly OnChainDiscoverRow[];
    query: string;
    watchlist: readonly number[];
    watchlistOnly: boolean;
    sort: OnChainDiscoverSort;
    direction: OnChainDiscoverSortDirection;
}): OnChainDiscoverRow[] {
    const normalizedQuery = query.trim().toLowerCase().replace(/τ/g, 't');
    const watched = new Set(watchlist);
    const filtered = rows.filter(row => {
        if (watchlistOnly && !watched.has(row.netuid)) return false;
        if (!normalizedQuery) return true;
        const searchable = `${row.subnetName} ${row.tokenSymbol} ${row.netuid}`
            .toLowerCase()
            .replace(/τ/g, 't');
        return searchable.includes(normalizedQuery);
    });
    const sign = direction === 'ascending' ? 1 : -1;
    return filtered.sort((left, right) => {
        if (sort === 'price') {
            if (left.priceTao === null) return right.priceTao === null ? 0 : 1;
            if (right.priceTao === null) return -1;
            const byPrice = left.priceTao - right.priceTao;
            return byPrice === 0 ? left.netuid - right.netuid : byPrice * sign;
        }
        // SUBNET orders by netuid everywhere — same contract as the Subnets page.
        return (left.netuid - right.netuid) * sign;
    });
}
