import type { BasketStatsPoint } from '@/src/types';

/**
 * The baskets' series is hourly, and an hour already read never changes but the newest, which
 * is still filling. So a phone that holds a range's series reads again only from its newest
 * hour: a refresh costs a point or two, not the whole range. The newest hour is read again,
 * not skipped, because its point is rewritten until the hour is over.
 */
export function basketStatsReadFrom(held: readonly BasketStatsPoint[], rangeStart: string): string {
    const newest = held.length > 0 ? held[held.length - 1].timestamp : null;
    return newest !== null && Date.parse(newest) > Date.parse(rangeStart) ? newest : rangeStart;
}

/**
 * The held series with what was just read laid over it: one point an hour, the fresh one
 * winning, oldest first, nothing before the range's start.
 */
export function mergeBasketStats(
    held: readonly BasketStatsPoint[],
    fetched: readonly BasketStatsPoint[],
    rangeStart: string
): BasketStatsPoint[] {
    const from = Date.parse(rangeStart);
    const byHour = new Map<number, BasketStatsPoint>();
    for (const point of [...held, ...fetched]) byHour.set(Date.parse(point.timestamp), point);
    return [...byHour.entries()]
        .filter(([at]) => at >= from)
        .sort(([a], [b]) => a - b)
        .map(([, point]) => point);
}
