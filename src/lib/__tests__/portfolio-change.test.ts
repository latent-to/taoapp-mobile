import {
    aggregatePortfolioHistory,
    calculateHistoricalPortfolioChange,
    defaultBalanceChartRange,
    filterSeriesByRange,
    samePortfolioHistory,
    seriesHasValue,
    type PortfolioHistoryPoint,
} from '@/src/lib/portfolio-change';

/** Fixed "now" so the incomplete-point filter is deterministic. */
const NOW = Date.parse('2026-08-20T18:00:00Z');
const hoursAgo = (hours: number) =>
    new Date(NOW - hours * 60 * 60 * 1000).toISOString().replace('.000Z', 'Z');

describe('calculateHistoricalPortfolioChange', () => {
    it('aggregates subnet values by timestamp before calculating change', () => {
        const result = calculateHistoricalPortfolioChange([
            { timestamp: '2026-08-13T12:00:00Z', netuid: 1, stake: 1, value_tao: 1, value_usd: 40 },
            { timestamp: '2026-08-13T12:00:00Z', netuid: 2, stake: 1, value_tao: 1, value_usd: 60 },
            { timestamp: '2026-08-14T12:00:00Z', netuid: 1, stake: 1, value_tao: 1, value_usd: 55 },
            { timestamp: '2026-08-14T12:00:00Z', netuid: 2, stake: 1, value_tao: 1, value_usd: 65 },
        ]);
        expect(result).toEqual({
            deltaUsd: 20,
            deltaTao: 0,
            percentUsd: 20,
            percentTao: 0,
        });
    });

    it('returns null without two usable snapshots', () => {
        expect(calculateHistoricalPortfolioChange([])).toBeNull();
    });
});

describe('aggregatePortfolioHistory', () => {
    it('sums positions sharing a timestamp and orders them chronologically', () => {
        const points = aggregatePortfolioHistory(
            [
                { timestamp: hoursAgo(2), netuid: 1, value_tao: 2, value_usd: 20 } as any,
                { timestamp: hoursAgo(4), netuid: 1, value_tao: 1, value_usd: 10 } as any,
                { timestamp: hoursAgo(4), netuid: 2, value_tao: 3, value_usd: 30 } as any,
            ],
            NOW
        );
        expect(points.map(point => [point.tao, point.usd])).toEqual([
            [4, 40],
            [2, 20],
        ]);
        expect(points[0].timestamp).toBeLessThan(points[1].timestamp);
    });

    it('drops the still-incomplete point from the last hour', () => {
        const points = aggregatePortfolioHistory(
            [
                { timestamp: hoursAgo(3), netuid: 1, value_tao: 5, value_usd: 50 } as any,
                // Collection happens at the top of the hour: this row is partial.
                { timestamp: hoursAgo(0.25), netuid: 1, value_tao: 1, value_usd: 10 } as any,
            ],
            NOW
        );
        expect(points).toHaveLength(1);
        expect(points[0].tao).toBe(5);
    });

    it('skips rows with unusable numbers', () => {
        const points = aggregatePortfolioHistory(
            [
                { timestamp: 'nonsense', netuid: 1, value_tao: 1, value_usd: 10 } as any,
                { timestamp: hoursAgo(5), netuid: 1, value_tao: Number.NaN, value_usd: 10 } as any,
                { timestamp: hoursAgo(4), netuid: 1, value_tao: 5, value_usd: 50 } as any,
            ],
            NOW
        );
        expect(points).toEqual([{ timestamp: expect.any(Number), tao: 5, usd: 50 }]);
    });

    it('returns an empty series for empty history', () => {
        expect(aggregatePortfolioHistory([], NOW)).toEqual([]);
    });
});

describe('filterSeriesByRange', () => {
    const point = (hours: number): PortfolioHistoryPoint => ({
        timestamp: NOW - hours * 60 * 60 * 1000,
        tao: hours,
        usd: hours * 10,
    });
    const series = [point(30 * 24), point(10 * 24), point(3 * 24), point(12), point(2)];

    it('keeps only the last day for 24H', () => {
        expect(filterSeriesByRange(series, '24H', NOW).map(p => p.tao)).toEqual([12, 2]);
    });

    it('keeps the last week for 1W', () => {
        expect(filterSeriesByRange(series, '1W', NOW).map(p => p.tao)).toEqual([72, 12, 2]);
    });

    it('keeps the last month for 1M', () => {
        expect(filterSeriesByRange(series, '1M', NOW)).toHaveLength(5);
    });
});

describe('defaultBalanceChartRange', () => {
    const point = (hours: number): PortfolioHistoryPoint => ({
        timestamp: NOW - hours * 60 * 60 * 1000,
        tao: hours,
        usd: hours * 10,
    });

    it('opens on the week once the history reaches past a day', () => {
        expect(defaultBalanceChartRange([point(3 * 24), point(12), point(2)], NOW)).toBe('1W');
    });

    it('stays on 24H while every point fits inside the day', () => {
        expect(defaultBalanceChartRange([point(20), point(12), point(2)], NOW)).toBe('24H');
    });

    it('stays on 24H for an empty history', () => {
        expect(defaultBalanceChartRange([], NOW)).toBe('24H');
    });

    it('treats a point exactly on the day boundary as inside it', () => {
        expect(defaultBalanceChartRange([point(24), point(2)], NOW)).toBe('24H');
    });
});

describe('seriesHasValue', () => {
    const point = (tao: number, usd: number): PortfolioHistoryPoint => ({
        timestamp: NOW,
        tao,
        usd,
    });

    it('sees value in any point that ever held it', () => {
        expect(seriesHasValue([point(0, 0), point(0.1, 0)])).toBe(true);
        expect(seriesHasValue([point(0, 0), point(0, 4)])).toBe(true);
    });

    it('calls a history of nothing but zeros empty', () => {
        expect(seriesHasValue([point(0, 0), point(0, 0)])).toBe(false);
    });

    it('calls no rows empty', () => {
        expect(seriesHasValue([])).toBe(false);
    });
});

describe('samePortfolioHistory', () => {
    const point = (timestamp: number, tao: number, usd: number): PortfolioHistoryPoint => ({
        timestamp,
        tao,
        usd,
    });

    it('calls two series the same only point for point', () => {
        const drawn = [point(1, 2, 3), point(2, 2.5, 3.5)];
        expect(samePortfolioHistory(drawn, [point(1, 2, 3), point(2, 2.5, 3.5)])).toBe(true);
        expect(samePortfolioHistory(drawn, [point(1, 2, 3)])).toBe(false);
        expect(samePortfolioHistory(drawn, [point(1, 2, 3), point(2, 2.5, 3.6)])).toBe(false);
        expect(samePortfolioHistory(drawn, [point(1, 2, 3), point(3, 2.5, 3.5)])).toBe(false);
        expect(samePortfolioHistory([], [])).toBe(true);
    });
});
