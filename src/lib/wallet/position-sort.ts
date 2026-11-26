import type { HoldingSubnet } from '@/src/lib/holdings-valuation';
import { positionLabel, type PositionLabelSource } from '@/src/lib/position-label';

export type WalletPositionSort =
    'value' | 'value-asc' | 'netuid' | 'netuid-desc' | 'name' | 'name-desc';
export const DEFAULT_WALLET_POSITION_SORT: WalletPositionSort = 'value';
export const WALLET_POSITION_SORT_OPTIONS: readonly { value: WalletPositionSort; label: string }[] =
    [
        { value: 'value', label: 'Value in TAO · Highest first' },
        { value: 'value-asc', label: 'Value in TAO · Lowest first' },
        { value: 'netuid', label: 'Subnet ID · Lowest first' },
        { value: 'netuid-desc', label: 'Subnet ID · Highest first' },
        { value: 'name', label: 'Name · A–Z' },
        { value: 'name-desc', label: 'Name · Z–A' },
    ];

export function decodeWalletPositionSort(value: unknown): WalletPositionSort {
    return (
        WALLET_POSITION_SORT_OPTIONS.find(option => option.value === value)?.value ??
        DEFAULT_WALLET_POSITION_SORT
    );
}

const nameOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Only subnet positions: free TAO and claimable baskets never enter this order. */
export function sortWalletPositions(
    holdings: readonly HoldingSubnet[],
    presentation: ReadonlyMap<number, PositionLabelSource>,
    order: WalletPositionSort
): HoldingSubnet[] {
    const byName = order === 'name' || order === 'name-desc';
    // Resolve each name once, not once per comparison. Keep the shared valuation untouched.
    return holdings
        .map(holding => ({
            holding,
            name: byName
                ? positionLabel(holding.netuid, presentation.get(holding.netuid)).name
                : '',
        }))
        .sort((a, b) => {
            if (order === 'value' || order === 'value-asc') {
                const av = a.holding.taoValueRao;
                const bv = b.holding.taoValueRao;
                if (av === null && bv !== null) return 1;
                if (bv === null && av !== null) return -1;
                if (av !== null && bv !== null && av !== bv) {
                    const compared = av > bv ? -1 : 1;
                    return order === 'value-asc' ? -compared : compared;
                }
            }
            if (byName) {
                const compared = nameOrder.compare(a.name, b.name);
                if (compared !== 0) return order === 'name-desc' ? -compared : compared;
            }
            // Unknown prices and equal values/names keep a stable ID tie-break in both directions.
            return order === 'netuid-desc'
                ? b.holding.netuid - a.holding.netuid
                : a.holding.netuid - b.holding.netuid;
        })
        .map(entry => entry.holding);
}
