export type MarketFeedKey =
    | 'currentMetrics'
    | 'fearGreed'
    | 'priceHistory'
    | 'macro'
    | 'basketStats'
    | 'trendingDiscussions';

export type MarketFeedStatus = 'loading' | 'ready' | 'failed';

export interface MarketFeedInput {
    hasVisibleData: boolean;
    liveLoading: boolean;
    liveReadFailed: boolean;
}

export function resolveMarketFeedStatus(input: MarketFeedInput): MarketFeedStatus {
    if (input.hasVisibleData) return 'ready';
    if (input.liveLoading) return 'loading';
    if (input.liveReadFailed) return 'failed';
    return 'loading';
}

export type MarketPageStatus =
    { kind: 'loading' } | { kind: 'ready'; failedFeeds: MarketFeedKey[] };

/** The feeds read for the chart range the user picks rather than for the page itself. */
export const MARKET_RANGE_FEEDS: readonly MarketFeedKey[] = [
    'priceHistory',
    'macro',
    'basketStats',
];

/**
 * The page waits for every feed the first time it is shown on a network. After that, a
 * feed read for a newly picked chart range is a recalculation inside a page already on
 * screen: its chart loads in place, and the page — with the sheet the range was picked
 * in — stays where it is. Blocking on it would close that sheet on every range tap.
 */
export function resolveMarketPageStatus(
    feeds: Record<MarketFeedKey, MarketFeedStatus>,
    options: { shownOnce?: boolean } = {}
): MarketPageStatus {
    const entries = Object.entries(feeds) as Array<[MarketFeedKey, MarketFeedStatus]>;
    const blocks = ([key, status]: [MarketFeedKey, MarketFeedStatus]) =>
        status === 'loading' && !(options.shownOnce && MARKET_RANGE_FEEDS.includes(key));
    if (entries.some(blocks)) return { kind: 'loading' };
    return {
        kind: 'ready',
        failedFeeds: entries.filter(([, status]) => status === 'failed').map(([key]) => key),
    };
}
