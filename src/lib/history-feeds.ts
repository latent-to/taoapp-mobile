/**
 * The history lists the app keeps: a wallet's trades and transfers (on disk, one copy per
 * account on each network — bounded by the accounts on the device), and a subnet's holders,
 * swaps, Discord digests and posts on X (in memory, for the subnets most recently opened).
 *
 * A wallet list keeps its first page together with the moment its window was closed at
 * (`windowEnd`): the pages after it are asked for with that same moment, so they continue
 * the list that is shown instead of a newer one that has shifted under it.
 *
 * The amounts here are the backend's display figures; nothing is signed or sized from them.
 */
import { createCachedFeed, type CachedFeed } from '@/src/lib/cached-feed';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import {
    fetchColdkeyTransactionsPage,
    fetchColdkeyTransfersPage,
    fetchSocialDigests,
    fetchSocialPosts,
    fetchSocialSummary,
    fetchLatestValidatorApy,
    fetchSubnetHolders,
    fetchSubnetTransactions,
} from '@/src/lib/tao-api-service';
import { validatorApyFeed } from '@/src/lib/validator-feeds';
import {
    X_POSTS_SHOWN,
    isSocialDigest,
    isXPost,
    parseSocialDigests,
    parseSocialSummary,
    parseXPosts,
    utcDay,
    type SocialDigest,
    type XPost,
} from '@/src/lib/subnet-social';
import type { SubnetHolders, SubnetTransaction, UserTransfer } from '@/src/types/api';

export const WALLET_HISTORY_PAGE_SIZE = 20;
export const SUBNET_SWAPS_SHOWN = 100;
export const SUBNET_HOLDERS_SHOWN = 50;

/** One page of a wallet's history, and the window it belongs to. */
export interface HistoryPage<T> {
    readonly items: readonly T[];
    readonly nextPage: number | null;
    readonly windowEnd: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);
const isString = (value: unknown): value is string => typeof value === 'string';

const isListOf =
    <T>(isItem: (value: unknown) => value is T) =>
    (value: unknown): value is readonly T[] =>
        Array.isArray(value) && value.every(isItem);

const isHistoryPageOf =
    <T>(isItem: (value: unknown) => value is T) =>
    (value: unknown): value is HistoryPage<T> =>
        isRecord(value) &&
        isListOf(isItem)(value.items) &&
        (value.nextPage === null || isFiniteNumber(value.nextPage)) &&
        isString(value.windowEnd);

function isSubnetTransaction(value: unknown): value is SubnetTransaction {
    return (
        isRecord(value) &&
        isString(value.timestamp) &&
        isFiniteNumber(value.netuid) &&
        isFiniteNumber(value.price) &&
        isString(value.event_id) &&
        isString(value.coldkey) &&
        isString(value.hotkey) &&
        isFiniteNumber(value.amount_in) &&
        isFiniteNumber(value.amount_out) &&
        isString(value.extrinsics)
    );
}

function isUserTransfer(value: unknown): value is UserTransfer {
    return (
        isRecord(value) &&
        isString(value.timestamp) &&
        isFiniteNumber(value.block) &&
        isFiniteNumber(value.extrinsic_idx) &&
        isString(value.transfer_from) &&
        isString(value.transfer_to) &&
        isFiniteNumber(value.amount)
    );
}

function isSubnetHolder(value: unknown): value is SubnetHolders {
    return (
        isRecord(value) &&
        isString(value.coldkey) &&
        isString(value.identity) &&
        [
            value.total_alpha_stake,
            value.pct,
            value.total_tao_stake,
            value.total_usd_stake,
            value.realized_pnl_tao,
            value.unrealized_pnl_tao,
            value.net_volume_tao_1h,
            value.net_volume_tao_24h,
            value.net_volume_tao_7d,
            value.net_volume_tao_1m,
            value.net_volume_tao_3m,
        ].every(isFiniteNumber)
    );
}

export const walletTradesFeed = createCachedFeed<HistoryPage<SubnetTransaction>>({
    name: 'wallet-trades',
    schema: 1,
    persistence: 'disk',
    isData: isHistoryPageOf(isSubnetTransaction),
});

export const walletTransfersFeed = createCachedFeed<HistoryPage<UserTransfer>>({
    name: 'wallet-transfers',
    schema: 1,
    persistence: 'disk',
    isData: isHistoryPageOf(isUserTransfer),
});

export const subnetSwapsFeed = createCachedFeed<readonly SubnetTransaction[]>({
    name: 'subnet-swaps',
    schema: 1,
    persistence: 'memory',
    isData: isListOf(isSubnetTransaction),
});

export const subnetHoldersFeed = createCachedFeed<readonly SubnetHolders[]>({
    name: 'subnet-holders',
    schema: 1,
    persistence: 'memory',
    isData: isListOf(isSubnetHolder),
});

/** Digests change once a day and posts a few times: a look within minutes reads the kept copy. */
const SOCIAL_STALE_AFTER_MS = 10 * 60_000;

export const subnetDigestsFeed = createCachedFeed<readonly SocialDigest[]>({
    name: 'subnet-social-digests',
    schema: 1,
    persistence: 'memory',
    isData: isListOf(isSocialDigest),
    staleAfterMs: SOCIAL_STALE_AFTER_MS,
});

export const subnetPostsFeed = createCachedFeed<readonly XPost[]>({
    name: 'subnet-social-posts',
    schema: 1,
    persistence: 'memory',
    isData: isListOf(isXPost),
    staleAfterMs: SOCIAL_STALE_AFTER_MS,
});

/** A page of `account`'s wallet list, inside the window closed at `windowEnd`. */
export type WalletPageFetch<T> = (
    account: string,
    page: number,
    windowEnd: string
) => Promise<HistoryPage<T>>;

/** A wallet list's first page: its newest rows, in a window closed now. */
export const fetchFirstPage = <T>(fetchPage: WalletPageFetch<T>, account: string) =>
    fetchPage(account, 1, new Date().toISOString());

/** A page of a wallet's trades, inside the window closed at `windowEnd`. */
export async function fetchWalletTradesPage(
    coldkey: string,
    page: number,
    windowEnd: string
): Promise<HistoryPage<SubnetTransaction>> {
    const response = await fetchColdkeyTransactionsPage({
        coldkey,
        end: windowEnd,
        page,
        page_size: WALLET_HISTORY_PAGE_SIZE,
    });
    return { items: response.data ?? [], nextPage: response.next_page ?? null, windowEnd };
}

/** A page of a wallet's transfers, inside the window closed at `windowEnd`. */
export async function fetchWalletTransfersPage(
    coldkey: string,
    page: number,
    windowEnd: string
): Promise<HistoryPage<UserTransfer>> {
    const response = await fetchColdkeyTransfersPage({
        coldkey,
        end: windowEnd,
        page,
        page_size: WALLET_HISTORY_PAGE_SIZE,
    });
    return { items: response.data ?? [], nextPage: response.next_page ?? null, windowEnd };
}

export const fetchSubnetSwaps = (netuid: number) =>
    fetchSubnetTransactions({ netuid, page_size: SUBNET_SWAPS_SHOWN, page: 1 });

/** Only the holders the tab shows are kept: the backend sends every holder there is. */
export const fetchSubnetTopHolders = async (netuid: number) =>
    (await fetchSubnetHolders({ netuid })).slice(0, SUBNET_HOLDERS_SHOWN);

/** A subnet's digests — only its own: a misrouted answer never lands on another subnet's page. */
export const fetchSubnetDigests = async (netuid: number) =>
    parseSocialDigests(await fetchSocialDigests(netuid), utcDay()).filter(
        digest => digest.netuid === netuid
    );

export const fetchSubnetPosts = async (netuid: number) =>
    parseXPosts(await fetchSocialPosts(netuid, X_POSTS_SHOWN));

/** Every subnet's latest discussion: what Metrics' Discussion is drawn from. */
export const fetchDiscussionSummary = async () =>
    parseSocialSummary(await fetchSocialSummary(), utcDay());

/**
 * A pull on a subnet's page: its holders, validators, swaps, digests and posts are fetched anew — each
 * list asked for before (shown, loading or failed), whether its tab is open or not. A list
 * never opened is not asked for: it loads fresh when its tab opens. Resolves once all have
 * settled.
 */
export async function refreshSubnetLists(netuid: number): Promise<void> {
    const scope = captureNetworkCacheScope();
    const refreshKept = <T>(feed: CachedFeed<T>, fetch: () => Promise<T>) => {
        const key = feed.keyFor(scope, netuid);
        return feed.holds(key) ? feed.sync({ key, scope, fetch, force: true }) : Promise.resolve();
    };
    await Promise.all([
        refreshKept(subnetHoldersFeed, () => fetchSubnetTopHolders(netuid)),
        refreshKept(validatorApyFeed, () => fetchLatestValidatorApy(netuid)),
        refreshKept(subnetSwapsFeed, () => fetchSubnetSwaps(netuid)),
        refreshKept(subnetDigestsFeed, () => fetchSubnetDigests(netuid)),
        refreshKept(subnetPostsFeed, () => fetchSubnetPosts(netuid)),
    ]);
}

/**
 * The account's own transaction has run — or was refused, or its outcome is unknown: its
 * trades and transfers are read again from the newest rows, each list asked for before in
 * this run. A list shown paged beyond its first page starts over, so the new row is on top.
 * The indexer may not have the transaction yet, so the copy read now is left stale: the
 * next look at the list reads it once more, however soon that is.
 */
export async function refreshWalletHistory(account: string): Promise<void> {
    const scope = captureNetworkCacheScope();
    const refreshKept = async <T>(
        feed: CachedFeed<HistoryPage<T>>,
        fetchPage: WalletPageFetch<T>
    ) => {
        const key = feed.keyFor(scope, account);
        if (!feed.holds(key)) return;
        await feed.sync({
            key,
            scope,
            fetch: () => fetchFirstPage(fetchPage, account),
            force: true,
        });
        feed.expire(key);
    };
    await Promise.all([
        refreshKept(walletTradesFeed, fetchWalletTradesPage),
        refreshKept(walletTransfersFeed, fetchWalletTransfersPage),
    ]);
}

/**
 * The same row can arrive twice where two pages meet (rows sharing a timestamp have no
 * fixed order on the server); the backend sends no id, so a row is known by all it says.
 * `event_id` names the kind of event, not the event: two stakes in one batch differ only
 * by their subnet. The field list must name every field of the row — the type check fails
 * when the row gains one the list leaves out.
 */
const rowKeyOfAll =
    <Row>() =>
    <const Fields extends readonly (keyof Row)[]>(
        fields: Fields & ([Exclude<keyof Row, Fields[number]>] extends [never] ? unknown : never)
    ) =>
    (row: Row): string =>
        fields.map(field => String(row[field])).join('|');

export const tradeRowKey = rowKeyOfAll<SubnetTransaction>()([
    'extrinsics',
    'event_id',
    'netuid',
    'coldkey',
    'hotkey',
    'amount_in',
    'amount_out',
    'price',
    'timestamp',
]);

export const transferRowKey = rowKeyOfAll<UserTransfer>()([
    'block',
    'extrinsic_idx',
    'transfer_from',
    'transfer_to',
    'amount',
    'timestamp',
]);

/**
 * The pages a wallet list has added after its first by "Load more", and what they continue:
 * the list (`list`, its feed key — network, backend, account) and that very first page
 * (`first`, the copy the feed holds — a newer one, even one fetched the same millisecond,
 * is another); both null before any were asked for. While a page is on its way, `nextPage`
 * is the page asked for: the control stays, reading as loading, and a failed page is asked
 * for again by Retry.
 */
export interface MorePages<T> {
    readonly list: string | null;
    readonly first: HistoryPage<T> | null;
    readonly items: readonly T[];
    readonly nextPage: number | null;
    readonly loading: boolean;
    readonly failed: boolean;
}

export const NO_MORE_PAGES: MorePages<never> = Object.freeze({
    list: null,
    first: null,
    items: [],
    nextPage: null,
    loading: false,
    failed: false,
});

/** Whether `more` continues this very first page of this list. */
const continues = <T>(more: MorePages<T>, list: string, first: HistoryPage<T>) =>
    more.list === list && more.first === first;

/** The pages that continue `first` of `list`; none when they belong to another first page. */
export function morePagesOf<T>(
    more: MorePages<T>,
    list: string | null,
    first: HistoryPage<T> | null
): MorePages<T> {
    return list !== null && first !== null && continues(more, list, first) ? more : NO_MORE_PAGES;
}

/** The page "Load more" asks for next, or null at the end of the list. */
export function nextPageOf<T>(first: HistoryPage<T> | null, extra: MorePages<T>): number | null {
    return extra.first !== null ? extra.nextPage : (first?.nextPage ?? null);
}

/**
 * One "Load more" request: the list and first page it continues, and the page it asks
 * for — inside that first page's window.
 */
export interface MoreAsk<T> {
    readonly list: string;
    readonly first: HistoryPage<T>;
    readonly page: number;
}

/** A page after `first`'s asked for: the rows shown stay, the control reads as loading. */
export function startMorePage<T>(extra: MorePages<T>, ask: MoreAsk<T>): MorePages<T> {
    return {
        list: ask.list,
        first: ask.first,
        items: extra.items,
        nextPage: ask.page,
        loading: true,
        failed: false,
    };
}

/**
 * Whether `current` is waiting on this very request. Only its answer lands: one late for
 * another list or window, or for a page already settled — a second tap's twin — is dropped.
 */
const awaits = <T>(current: MorePages<T>, ask: MoreAsk<T>) =>
    continues(current, ask.list, ask.first) && current.loading && current.nextPage === ask.page;

/** The page arrived: added below the rows it does not repeat. */
export function settleMorePage<T>(
    current: MorePages<T>,
    ask: MoreAsk<T>,
    page: HistoryPage<T>,
    rowKey: (row: T) => string
): MorePages<T> {
    if (!awaits(current, ask)) return current;
    return {
        list: ask.list,
        first: ask.first,
        items: appendDistinct(current.items, page.items, rowKey),
        nextPage: page.nextPage,
        loading: false,
        failed: false,
    };
}

/** The page failed: the rows stay, and the same page is asked for again by Retry. */
export function failMorePage<T>(current: MorePages<T>, ask: MoreAsk<T>): MorePages<T> {
    if (!awaits(current, ask)) return current;
    return { ...current, loading: false, failed: true };
}

/**
 * The page's network went away while it was on its way: whatever it brought is not this
 * list's, so it is dropped. The rows shown stay, and the same page can be asked for again.
 */
export function dropMorePage<T>(current: MorePages<T>, ask: MoreAsk<T>): MorePages<T> {
    if (!awaits(current, ask)) return current;
    return { ...current, loading: false };
}

/**
 * Whether a return to the list refreshes its kept first page when stale. Not while older
 * rows are shown below that very page, or on their way to it — a refresh would pull the
 * list out from under the person, or drop the page they asked for; a pull starts it over.
 * Any other first page — another account, another network, a newer page — or one with
 * nothing added or asked for under it (a failed page included) refreshes as usual.
 */
export function refreshesOnReturn<T>(
    more: MorePages<T>,
    list: string,
    kept: HistoryPage<T>
): boolean {
    return !(continues(more, list, kept) && (more.items.length > 0 || more.loading));
}

/** `earlier` then the rows of `later` it does not already hold. */
export function appendDistinct<T>(
    earlier: readonly T[],
    later: readonly T[],
    keyOf: (row: T) => string
): T[] {
    const seen = new Set(earlier.map(keyOf));
    return [...earlier, ...later.filter(row => !seen.has(keyOf(row)))];
}
