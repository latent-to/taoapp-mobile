/**
 * A subnet's latest swaps: the first page of its trades, kept per subnet for this run (see
 * history-feeds), so a return to the tab or the subnet shows them at once and refreshes
 * them quietly when stale. A pull on the page refreshes them at their source
 * (refreshSubnetLists).
 */
import React from 'react';
import { Divider } from '@/src/components/ui/Divider';
import { PaginatedListShell } from './PaginatedListShell';
import { TradeRow } from './TradeRow';
import { useCachedFeed } from '@/src/hooks/useCachedFeed';
import { awaitsFirstData } from '@/src/lib/cached-feed';
import { fetchSubnetSwaps, subnetSwapsFeed } from '@/src/lib/history-feeds';
import type { SubnetTransaction } from '@/src/types/api';

export function TransactionList({
    netuid,
    tokenSymbolFor,
}: {
    netuid: number;
    tokenSymbolFor?: (netuid: number) => string | undefined;
}) {
    const swaps = useCachedFeed(subnetSwapsFeed, netuid, fetchSubnetSwaps);
    const items: readonly SubnetTransaction[] = swaps.data ?? [];

    const { refresh } = swaps;

    return (
        <PaginatedListShell
            loading={awaitsFirstData(swaps)}
            error={swaps.failed ? 'Could not load swaps.' : null}
            onRetry={() => void refresh()}
            retrying={swaps.failed && swaps.loading}
            itemCount={items.length}
            emptyIcon="swap"
            emptyText="No trades yet."
            footerLabel="Showing recent transactions."
            footerUrl={`https://tao.app/subnets/${netuid}?active_tab=transactions`}
        >
            {items.map((item, index) => (
                <React.Fragment key={`${item.event_id}-${index}`}>
                    <TradeRow item={item} tokenSymbolFor={tokenSymbolFor} />
                    {index < items.length - 1 && <Divider />}
                </React.Fragment>
            ))}
        </PaginatedListShell>
    );
}
