jest.mock('@/src/lib/tao-api-service', () => ({
    fetchColdkeyTransactionsPage: jest.fn(),
    fetchColdkeyTransfersPage: jest.fn(),
    fetchLatestValidatorApy: jest.fn(),
    fetchSubnetHolders: jest.fn(),
    fetchSubnetTransactions: jest.fn(),
    fetchSocialDigests: jest.fn(),
    fetchSocialPosts: jest.fn(),
}));

import * as api from '@/src/lib/tao-api-service';
import {
    appendDistinct,
    dropMorePage,
    failMorePage,
    morePagesOf,
    nextPageOf,
    NO_MORE_PAGES,
    refreshesOnReturn,
    settleMorePage,
    startMorePage,
    type HistoryPage,
    type MoreAsk,
    type MorePages,
    fetchSubnetDigests,
    fetchSubnetPosts,
    fetchSubnetSwaps,
    fetchSubnetTopHolders,
    fetchWalletTradesPage,
    fetchWalletTransfersPage,
    refreshSubnetLists,
    refreshWalletHistory,
    walletTradesFeed,
    walletTransfersFeed,
    SUBNET_HOLDERS_SHOWN,
    subnetDigestsFeed,
    subnetHoldersFeed,
    subnetPostsFeed,
    subnetSwapsFeed,
    tradeRowKey,
    transferRowKey,
    WALLET_HISTORY_PAGE_SIZE,
} from '../history-feeds';
import type { SubnetHolders, SubnetTransaction, UserTransfer } from '@/src/types/api';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import { validatorApyFeed } from '@/src/lib/validator-feeds';

const transfer = (block: number, amount = 1): UserTransfer => ({
    timestamp: '2026-09-26T00:00:00Z',
    block,
    extrinsic_idx: 1,
    transfer_from: '5From',
    transfer_to: '5To',
    amount,
});

describe('wallet and subnet history feeds', () => {
    afterEach(() => jest.clearAllMocks());

    it('asks for every page of a wallet list inside the window its first page closed', async () => {
        (api.fetchColdkeyTransactionsPage as jest.Mock).mockResolvedValue({
            data: [],
            next_page: 3,
        });
        (api.fetchColdkeyTransfersPage as jest.Mock).mockResolvedValue({
            data: [],
            next_page: null,
        });
        const trades = await fetchWalletTradesPage('5Alice', 2, 'window-a');
        const transfers = await fetchWalletTransfersPage('5Alice', 2, 'window-a');
        const expected = {
            coldkey: '5Alice',
            end: 'window-a',
            page: 2,
            page_size: WALLET_HISTORY_PAGE_SIZE,
        };
        expect(api.fetchColdkeyTransactionsPage).toHaveBeenCalledWith(expected);
        expect(api.fetchColdkeyTransfersPage).toHaveBeenCalledWith(expected);
        expect(trades).toEqual({ items: [], nextPage: 3, windowEnd: 'window-a' });
        expect(transfers.nextPage).toBeNull();
    });

    it('keeps only the holders the tab shows', async () => {
        const holders = Array.from({ length: 120 }, (_, index) => ({
            coldkey: `5Holder${index}`,
        })) as unknown as SubnetHolders[];
        (api.fetchSubnetHolders as jest.Mock).mockResolvedValue(holders);
        const kept = await fetchSubnetTopHolders(7);
        expect(kept).toHaveLength(SUBNET_HOLDERS_SHOWN);
        expect(kept[0]).toBe(holders[0]);
    });

    it('adds a later page without the rows it repeats where two pages meet', () => {
        const first = [transfer(3), transfer(2)];
        const later = [transfer(2), transfer(1)];
        expect(appendDistinct(first, later, transferRowKey).map(row => row.block)).toEqual([
            3, 2, 1,
        ]);
        // Two transfers in one extrinsic that differ in amount are two rows.
        expect(appendDistinct([transfer(5, 1)], [transfer(5, 2)], transferRowKey)).toHaveLength(2);
    });

    it('keeps two stakes of one batch on different subnets as two rows', () => {
        const stake = (netuid: number, price: number): SubnetTransaction => ({
            timestamp: '2026-09-26T00:00:00Z',
            netuid,
            price,
            event_id: 'StakeAdded',
            coldkey: '5Cold',
            hotkey: '5Hot',
            amount_in: 1,
            amount_out: 1,
            extrinsics: '100-2',
        });
        expect(appendDistinct([stake(1, 0.5)], [stake(2, 0.5)], tradeRowKey)).toHaveLength(2);
        expect(appendDistinct([stake(1, 0.5)], [stake(1, 0.7)], tradeRowKey)).toHaveLength(2);
        // The very row again, where two pages meet: once.
        expect(appendDistinct([stake(1, 0.5)], [stake(1, 0.5)], tradeRowKey)).toHaveLength(1);
    });

    it("refreshes a subnet's kept lists on a pull, and leaves ones never opened alone", async () => {
        (api.fetchSubnetHolders as jest.Mock).mockResolvedValue([]);
        (api.fetchSubnetTransactions as jest.Mock).mockResolvedValue([]);
        // Nothing kept for this subnet yet: a pull asks for nothing.
        await refreshSubnetLists(41);
        expect(api.fetchSubnetHolders).not.toHaveBeenCalled();
        expect(api.fetchSubnetTransactions).not.toHaveBeenCalled();

        // The holders tab was opened once; its tab is closed now.
        const scope = captureNetworkCacheScope();
        await subnetHoldersFeed.sync({
            key: subnetHoldersFeed.keyFor(scope, 41),
            scope,
            fetch: () => fetchSubnetTopHolders(41),
        });
        expect(api.fetchSubnetHolders).toHaveBeenCalledTimes(1);

        // A pull right after fetches the kept holders again, fresh or not; swaps stay unasked.
        await refreshSubnetLists(41);
        expect(api.fetchSubnetHolders).toHaveBeenCalledTimes(2);
        expect(api.fetchSubnetTransactions).not.toHaveBeenCalled();
    });

    it("fetches the subnet's validators again on a pull only once the tab has read them", async () => {
        (api.fetchLatestValidatorApy as jest.Mock).mockResolvedValue([]);
        await refreshSubnetLists(43);
        expect(api.fetchLatestValidatorApy).not.toHaveBeenCalled();

        const scope = captureNetworkCacheScope();
        await validatorApyFeed.sync({
            key: validatorApyFeed.keyFor(scope, 43),
            scope,
            fetch: () => api.fetchLatestValidatorApy(43),
        });
        expect(api.fetchLatestValidatorApy).toHaveBeenCalledTimes(1);

        await refreshSubnetLists(43);
        expect(api.fetchLatestValidatorApy).toHaveBeenCalledTimes(2);
        expect(api.fetchLatestValidatorApy).toHaveBeenLastCalledWith(43);
        // Another subnet's pull leaves this one's validators alone.
        await refreshSubnetLists(44);
        expect(api.fetchLatestValidatorApy).toHaveBeenCalledTimes(2);
    });

    it('retries on a pull a subnet list whose last try failed', async () => {
        (api.fetchSubnetTransactions as jest.Mock).mockRejectedValueOnce(new Error('offline'));
        const scope = captureNetworkCacheScope();
        const key = subnetSwapsFeed.keyFor(scope, 42);
        await subnetSwapsFeed.sync({ key, scope, fetch: () => fetchSubnetSwaps(42) });
        expect(subnetSwapsFeed.read(key)).toMatchObject({ data: null, failed: true });

        (api.fetchSubnetTransactions as jest.Mock).mockResolvedValue([]);
        await refreshSubnetLists(42);
        expect(api.fetchSubnetTransactions).toHaveBeenCalledTimes(2);
        expect(subnetSwapsFeed.read(key)).toMatchObject({ data: [], failed: false });
    });

    it('asks for as many posts on X as the tab shows, and reads them through the parser', async () => {
        (api.fetchSocialPosts as jest.Mock).mockResolvedValue([
            {
                post_id: '1',
                username: 'oro',
                display_name: 'ORO',
                text: 'hi',
                created_at: '2026-09-29T04:44:44Z',
                url: 'https://evil.com/1',
                profile_image_url: '',
            },
        ]);
        const posts = await fetchSubnetPosts(15);
        expect(api.fetchSocialPosts).toHaveBeenCalledWith(15, 5);
        expect(posts).toHaveLength(1);
        expect(posts[0].url).toBe('');

        (api.fetchSocialDigests as jest.Mock).mockResolvedValue({ detail: 'down' });
        await expect(fetchSubnetDigests(15)).rejects.toThrow();
    });

    it("refreshes a subnet's kept social lists on a pull, the failed one included", async () => {
        const scope = captureNetworkCacheScope();
        const digestsKey = subnetDigestsFeed.keyFor(scope, 43);
        const postsKey = subnetPostsFeed.keyFor(scope, 43);
        (api.fetchSocialDigests as jest.Mock).mockResolvedValue([]);
        (api.fetchSocialPosts as jest.Mock).mockRejectedValueOnce(new Error('offline'));
        await subnetDigestsFeed.sync({
            key: digestsKey,
            scope,
            fetch: () => fetchSubnetDigests(43),
        });
        await subnetPostsFeed.sync({ key: postsKey, scope, fetch: () => fetchSubnetPosts(43) });
        expect(subnetPostsFeed.read(postsKey)).toMatchObject({ data: null, failed: true });

        (api.fetchSocialPosts as jest.Mock).mockResolvedValue([]);
        await refreshSubnetLists(43);
        expect(api.fetchSocialDigests).toHaveBeenCalledTimes(2);
        expect(api.fetchSocialPosts).toHaveBeenCalledTimes(2);
        expect(subnetPostsFeed.read(postsKey)).toMatchObject({ data: [], failed: false });
    });

    it('keeps the digests shown when a pull fails, and says so', async () => {
        const scope = captureNetworkCacheScope();
        const key = subnetDigestsFeed.keyFor(scope, 44);
        const quiet = {
            netuid: 44,
            day: new Date().toISOString().slice(0, 10),
            status: 'quiet',
            headline: '',
            points: [],
            total_messages: 0,
            unique_authors: 0,
        };
        (api.fetchSocialDigests as jest.Mock).mockResolvedValueOnce([quiet]);
        await subnetDigestsFeed.sync({ key, scope, fetch: () => fetchSubnetDigests(44) });

        (api.fetchSocialDigests as jest.Mock).mockRejectedValueOnce(new Error('offline'));
        await refreshSubnetLists(44);
        expect(subnetDigestsFeed.read(key)).toMatchObject({ data: [quiet], failed: true });
    });

    it("reads an account's kept lists again after its transaction, and leaves them stale", async () => {
        const scope = captureNetworkCacheScope();
        const tradesKey = walletTradesFeed.keyFor(scope, '5Tx');
        (api.fetchColdkeyTransactionsPage as jest.Mock).mockResolvedValue({
            data: [],
            next_page: null,
        });
        // Nothing kept for this account yet: nothing is asked for.
        await refreshWalletHistory('5Tx');
        expect(api.fetchColdkeyTransactionsPage).not.toHaveBeenCalled();

        // Its trades were opened; its transfers never were.
        await walletTradesFeed.sync({
            key: tradesKey,
            scope,
            fetch: () => fetchWalletTradesPage('5Tx', 1, 'window-old'),
        });
        await refreshWalletHistory('5Tx');
        expect(api.fetchColdkeyTransactionsPage).toHaveBeenCalledTimes(2);
        expect(api.fetchColdkeyTransactionsPage).toHaveBeenLastCalledWith(
            expect.objectContaining({ coldkey: '5Tx', page: 1 })
        );
        // A new window: pages added under the old first page stop showing under it.
        expect(walletTradesFeed.read(tradesKey).data?.windowEnd).not.toBe('window-old');
        // Stale at once: the indexer may not have the transaction yet.
        expect(walletTradesFeed.read(tradesKey).observedAt).toBeNull();
        expect(api.fetchColdkeyTransfersPage).not.toHaveBeenCalled();
        expect(walletTransfersFeed.holds(walletTransfersFeed.keyFor(scope, '5Tx'))).toBe(false);
    });

    describe('"Load more"', () => {
        const list = 'finney:api:feed:wallet-transfers:v1:5Alice';
        const otherList = 'finney:api:feed:wallet-transfers:v1:5Bob';
        const none = NO_MORE_PAGES as MorePages<UserTransfer>;
        const firstPage: HistoryPage<UserTransfer> = {
            items: [transfer(9), transfer(8)],
            nextPage: 2,
            windowEnd: 'window-a',
        };
        const otherFirstPage: HistoryPage<UserTransfer> = { ...firstPage, windowEnd: 'window-b' };
        const olderPage = { items: [transfer(7)], nextPage: 3, windowEnd: 'window-a' };
        const ask = (
            page: number,
            over: Partial<MoreAsk<UserTransfer>> = {}
        ): MoreAsk<UserTransfer> => ({ list, first: firstPage, page, ...over });
        const added = () =>
            settleMorePage(startMorePage(none, ask(2)), ask(2), olderPage, transferRowKey);

        it('keeps the control while the first older page is on its way', () => {
            const extra = morePagesOf(none, list, firstPage);
            const loading = startMorePage(extra, ask(nextPageOf(firstPage, extra)!));
            const shown = morePagesOf(loading, list, firstPage);
            // The control stands on the page asked for, reading as loading — not gone.
            expect(nextPageOf(firstPage, shown)).toBe(2);
            expect(shown.loading).toBe(true);
        });

        it('adds the page, then asks the failed one again on Retry', () => {
            const failed = failMorePage(startMorePage(none, ask(2)), ask(2));
            expect(failed).toMatchObject({ failed: true, loading: false, nextPage: 2 });
            const settled = settleMorePage(
                startMorePage(failed, ask(2)),
                ask(2),
                { items: [transfer(8), transfer(7)], nextPage: 3, windowEnd: 'window-a' },
                transferRowKey
            );
            expect(settled.items.map(row => row.block)).toEqual([8, 7]);
            expect(nextPageOf(firstPage, settled)).toBe(3);
        });

        it('lands only the answer it waits on: not a late list, window or settled twin', () => {
            const loading = startMorePage(none, ask(2));
            const late = (asked: MoreAsk<UserTransfer>) =>
                settleMorePage(loading, asked, olderPage, transferRowKey);
            expect(settleMorePage(none, ask(2), olderPage, transferRowKey)).toBe(none);
            expect(late(ask(2, { first: otherFirstPage }))).toBe(loading);
            // A newer first page, even one closed at the very same moment, is another.
            expect(late(ask(2, { first: { ...firstPage } }))).toBe(loading);
            expect(late(ask(2, { list: otherList }))).toBe(loading);
            // Two taps asked for page 2 twice: the first answer settles it; the twin's
            // failure — or its answer — changes nothing.
            const settled = added();
            expect(failMorePage(settled, ask(2))).toBe(settled);
            expect(settleMorePage(settled, ask(2), olderPage, transferRowKey)).toBe(settled);
            expect(dropMorePage(settled, ask(2))).toBe(settled);
        });

        it('drops a page whose network went away, keeping the rows and the control', () => {
            const dropped = dropMorePage(startMorePage(added(), ask(3)), ask(3));
            expect(dropped).toMatchObject({ loading: false, failed: false, nextPage: 3 });
            expect(dropped.items.map(row => row.block)).toEqual([7]);
            // Late for another list: left alone.
            const other = startMorePage(added(), ask(3));
            expect(dropMorePage(other, ask(3, { list: otherList }))).toBe(other);
        });

        it('shows added pages only under the list and first page they continue', () => {
            const pages = added();
            expect(morePagesOf(pages, list, firstPage)).toBe(pages);
            expect(morePagesOf(pages, list, otherFirstPage)).toBe(NO_MORE_PAGES);
            expect(morePagesOf(pages, list, { ...firstPage })).toBe(NO_MORE_PAGES);
            // Another account's or network's list, even on a first page of the same window.
            expect(morePagesOf(pages, otherList, firstPage)).toBe(NO_MORE_PAGES);
            expect(morePagesOf(pages, null, firstPage)).toBe(NO_MORE_PAGES);
        });

        it('refreshes on return unless older rows are shown or on their way under that very first page', () => {
            const pages = added();
            expect(refreshesOnReturn(pages, list, firstPage)).toBe(false);
            // Another account's or network's first page is refreshed as usual.
            expect(refreshesOnReturn(pages, list, otherFirstPage)).toBe(true);
            expect(refreshesOnReturn(pages, otherList, firstPage)).toBe(true);
            // The first older page on its way: left alone, or it would be dropped.
            const loading = startMorePage(none, ask(2));
            expect(refreshesOnReturn(loading, list, firstPage)).toBe(false);
            // Nothing added or on its way — a failed page, or none asked for — refreshes.
            expect(refreshesOnReturn(failMorePage(loading, ask(2)), list, firstPage)).toBe(true);
            expect(refreshesOnReturn(NO_MORE_PAGES, list, firstPage)).toBe(true);
        });
    });
});
