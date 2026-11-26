import {
    resolveMarketFeedStatus,
    resolveMarketPageStatus,
    type MarketFeedInput,
    type MarketFeedKey,
    type MarketFeedStatus,
} from '../market/page-status';

const feedInput = (overrides: Partial<MarketFeedInput> = {}): MarketFeedInput => ({
    hasVisibleData: false,
    liveLoading: true,
    liveReadFailed: false,
    ...overrides,
});

const feedMap = (
    overrides: Partial<Record<MarketFeedKey, MarketFeedStatus>> = {}
): Record<MarketFeedKey, MarketFeedStatus> => ({
    currentMetrics: 'ready',
    fearGreed: 'ready',
    priceHistory: 'ready',
    macro: 'ready',
    basketStats: 'ready',
    trendingDiscussions: 'ready',
    ...overrides,
});

describe('resolveMarketFeedStatus', () => {
    it('stays ready when cache/live data is visible, even if refresh fails', () => {
        expect(
            resolveMarketFeedStatus(feedInput({ hasVisibleData: true, liveLoading: true }))
        ).toBe('ready');
        expect(
            resolveMarketFeedStatus(feedInput({ hasVisibleData: true, liveReadFailed: true }))
        ).toBe('ready');
    });

    it('fails only after a settled live failure with no visible data', () => {
        expect(
            resolveMarketFeedStatus(
                feedInput({
                    hasVisibleData: false,
                    liveLoading: false,
                    liveReadFailed: true,
                })
            )
        ).toBe('failed');
    });

    it('blocks while unresolved or in retry transitions', () => {
        expect(resolveMarketFeedStatus(feedInput())).toBe('loading');
        expect(
            resolveMarketFeedStatus(
                feedInput({
                    hasVisibleData: false,
                    liveLoading: true,
                    liveReadFailed: false,
                })
            )
        ).toBe('loading');
    });
});

describe('resolveMarketPageStatus', () => {
    it('is loading while any initial feed is unresolved', () => {
        expect(resolveMarketPageStatus(feedMap({ currentMetrics: 'loading' }))).toEqual({
            kind: 'loading',
        });
        expect(resolveMarketPageStatus(feedMap({ macro: 'loading' }))).toEqual({
            kind: 'loading',
        });
    });

    it('is ready with no failed feeds when all settle successfully', () => {
        expect(resolveMarketPageStatus(feedMap())).toEqual({ kind: 'ready', failedFeeds: [] });
    });

    it('is ready once all feeds settle, even when one feed failed', () => {
        expect(
            resolveMarketPageStatus(
                feedMap({
                    currentMetrics: 'ready',
                    fearGreed: 'ready',
                    priceHistory: 'failed',
                    macro: 'ready',
                    trendingDiscussions: 'ready',
                })
            )
        ).toEqual({ kind: 'ready', failedFeeds: ['priceHistory'] });
    });

    it('models slow-feed settle and retry transitions', () => {
        const beforeSettle = resolveMarketPageStatus(
            feedMap({
                currentMetrics: 'ready',
                fearGreed: 'ready',
                priceHistory: 'loading',
                macro: 'failed',
                trendingDiscussions: 'ready',
            })
        );
        const afterSettleFailure = resolveMarketPageStatus(
            feedMap({
                currentMetrics: 'ready',
                fearGreed: 'ready',
                priceHistory: 'failed',
                macro: 'failed',
                trendingDiscussions: 'ready',
            })
        );
        const afterRetrySuccess = resolveMarketPageStatus(
            feedMap({
                currentMetrics: 'ready',
                fearGreed: 'ready',
                priceHistory: 'ready',
                macro: 'ready',
                trendingDiscussions: 'ready',
            })
        );

        expect(beforeSettle).toEqual({ kind: 'loading' });
        expect(afterSettleFailure).toEqual({
            kind: 'ready',
            failedFeeds: ['priceHistory', 'macro'],
        });
        expect(afterRetrySuccess).toEqual({ kind: 'ready', failedFeeds: [] });
    });

    it('treats owner or range switch invalidation as loading until new settle', () => {
        expect(
            resolveMarketFeedStatus(
                feedInput({
                    hasVisibleData: false,
                    liveLoading: true,
                    liveReadFailed: false,
                })
            )
        ).toBe('loading');
    });
});

describe('resolveMarketPageStatus once the page has been shown', () => {
    it('waits on a newly picked range inside the page, not over it', () => {
        const rangeLoading = feedMap({
            priceHistory: 'loading',
            macro: 'loading',
            basketStats: 'loading',
        });
        expect(resolveMarketPageStatus(rangeLoading)).toEqual({ kind: 'loading' });
        expect(resolveMarketPageStatus(rangeLoading, { shownOnce: true })).toEqual({
            kind: 'ready',
            failedFeeds: [],
        });
    });

    it('still waits on the feeds the page itself shows', () => {
        expect(
            resolveMarketPageStatus(feedMap({ currentMetrics: 'loading' }), { shownOnce: true })
        ).toEqual({ kind: 'loading' });
        expect(
            resolveMarketPageStatus(feedMap({ fearGreed: 'loading' }), { shownOnce: true })
        ).toEqual({ kind: 'loading' });
    });

    it('still names a range feed that failed', () => {
        expect(
            resolveMarketPageStatus(feedMap({ priceHistory: 'failed' }), { shownOnce: true })
        ).toEqual({ kind: 'ready', failedFeeds: ['priceHistory'] });
    });
});
