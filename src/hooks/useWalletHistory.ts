/**
 * A wallet's history lists — trades and transfers — as one kind of list: the first page
 * kept on disk per account and network (opened at once, refreshed quietly), and the pages
 * after it added live by "Load more" inside the first page's window. While more than the
 * first page is shown, a return to the screen leaves the list alone; a pull starts it over
 * from the newest rows — once the newest rows have arrived: a pull that fails leaves the
 * list as it was.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { awaitsFirstData, type CachedFeed } from '@/src/lib/cached-feed';
import {
    appendDistinct,
    dropMorePage,
    failMorePage,
    fetchFirstPage,
    fetchWalletTradesPage,
    fetchWalletTransfersPage,
    tradeRowKey,
    transferRowKey,
    walletTradesFeed,
    walletTransfersFeed,
    morePagesOf,
    nextPageOf,
    NO_MORE_PAGES,
    refreshesOnReturn,
    settleMorePage,
    startMorePage,
    type HistoryPage,
    type MorePages,
    type WalletPageFetch,
} from '@/src/lib/history-feeds';
import { isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import type { SubnetTransaction, UserTransfer } from '@/src/types/api';
import { useCachedFeed } from './useCachedFeed';

export interface WalletHistory<T> {
    items: readonly T[];
    /** Nothing to show yet, and the first page is on its way. */
    firstLoading: boolean;
    moreLoading: boolean;
    error: string | null;
    /** The failed first page is being asked for again over the rows still shown. */
    retrying: boolean;
    nextPage: number | null;
    loadMore: () => Promise<void>;
    /** Tries again whatever failed: the first page, or the page after the last shown. */
    retry: () => Promise<void>;
    /** Starts the list over from the newest rows; a failed start leaves it as it was. */
    restart: () => Promise<void>;
}

function useCachedHistory<T>({
    feed,
    owner,
    fetchPage,
    rowKey,
    errorText,
}: {
    feed: CachedFeed<HistoryPage<T>>;
    /** The account; null switches the list off. */
    owner: string | null;
    fetchPage: WalletPageFetch<T>;
    rowKey: (row: T) => string;
    errorText: string;
}): WalletHistory<T> {
    const [more, setMore] = useState<MorePages<T>>(NO_MORE_PAGES);
    // Read when the list comes back into view, against the first page shown then.
    const moreRef = useRef(more);
    moreRef.current = more;
    const first = useCachedFeed(feed, owner, account => fetchFirstPage(fetchPage, account), {
        autoRefresh: (kept, list) => refreshesOnReturn(moreRef.current, list, kept),
    });
    const firstPage = first.data;
    const { key: list, scope } = first;
    // Pages belong to the list and first page they continue: another one starts over.
    const extra = morePagesOf(more, list, firstPage);

    const items = useMemo(
        () => (firstPage ? appendDistinct(firstPage.items, extra.items, rowKey) : []),
        [firstPage, extra.items, rowKey]
    );
    const nextPage = nextPageOf(firstPage, extra);
    // The first page shown is being replaced by a newer one — a stale copy refreshing, as
    // after a cold start: older rows asked for now would continue a window about to go, and
    // vanish with it. "Load more" waits, reading as loading, and pages the new window.
    const firstRefreshing = firstPage !== null && first.loading;
    // A failed older page of that window goes with it: no failure, and no Retry that could
    // only wait, stands while it is replaced — the control reads as loading instead.
    const moreFailed = extra.failed && !firstRefreshing;

    const loadMore = useCallback(async () => {
        // The first page shown is this owner's: a key, and so a page, follows its owner.
        if (owner === null || list === null || firstPage === null) return;
        if (nextPage === null || extra.loading || firstRefreshing) return;
        const ask = { list, first: firstPage, page: nextPage };
        setMore(startMorePage(extra, ask));
        try {
            const page = await fetchPage(owner, ask.page, firstPage.windowEnd);
            // A page whose network went away on its way is not this list's: dropped.
            const live = isNetworkCacheScopeActive(scope);
            setMore(current =>
                live ? settleMorePage(current, ask, page, rowKey) : dropMorePage(current, ask)
            );
        } catch {
            const live = isNetworkCacheScopeActive(scope);
            setMore(current => (live ? failMorePage(current, ask) : dropMorePage(current, ask)));
        }
    }, [owner, list, scope, fetchPage, firstPage, nextPage, extra, firstRefreshing, rowKey]);

    // The older pages are not cleared up front: a new first page has a new window, and
    // pages of the old one stop showing under it (morePagesOf). A pull that fails leaves
    // the first page, and so the pages below it, as they were.
    const { refresh: restart } = first;

    return {
        items,
        firstLoading: awaitsFirstData(first),
        moreLoading: extra.loading || firstRefreshing,
        error: first.failed || moreFailed ? errorText : null,
        retrying: first.failed && first.loading,
        nextPage,
        loadMore,
        retry: first.failed ? restart : loadMore,
        restart,
    };
}

export function useWalletTrades(
    address: string,
    enabled: boolean
): WalletHistory<SubnetTransaction> {
    return useCachedHistory({
        feed: walletTradesFeed,
        owner: enabled && address !== '' ? address : null,
        fetchPage: fetchWalletTradesPage,
        rowKey: tradeRowKey,
        errorText: 'Could not load trades.',
    });
}

export function useWalletTransfers(address: string, enabled: boolean): WalletHistory<UserTransfer> {
    return useCachedHistory({
        feed: walletTransfersFeed,
        owner: enabled && address !== '' ? address : null,
        fetchPage: fetchWalletTransfersPage,
        rowKey: transferRowKey,
        errorText: 'Could not load transfers.',
    });
}
