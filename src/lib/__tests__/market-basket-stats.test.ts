import { basketStatsReadFrom, mergeBasketStats } from '../market/basket-stats';
import type { BasketStatsPoint } from '@/src/types';

const point = (timestamp: string, nav: number): BasketStatsPoint => ({
    timestamp,
    total_nav_tao: nav,
    total_deposited_tao: 0,
    total_redeemed_tao: 0,
    total_root_tao: 0,
    num_funds: 191,
});

const RANGE_START = '2026-10-15T04:36:46.000Z';

describe('basketStatsReadFrom', () => {
    it('reads the whole range when the phone holds nothing', () => {
        expect(basketStatsReadFrom([], RANGE_START)).toBe(RANGE_START);
    });

    it('reads again from the newest held hour, which is still filling', () => {
        const held = [point('2026-10-28T03:00:00Z', 1), point('2026-10-29T04:00:00Z', 2)];
        expect(basketStatsReadFrom(held, RANGE_START)).toBe('2026-10-29T04:00:00Z');
    });

    it('reads the whole range when what is held ends before it starts', () => {
        expect(basketStatsReadFrom([point('2026-10-01T00:00:00Z', 1)], RANGE_START)).toBe(
            RANGE_START
        );
    });
});

describe('mergeBasketStats', () => {
    it('lays the fresh hours over the held ones, the fresh point winning', () => {
        const held = [point('2026-10-29T03:00:00Z', 10), point('2026-10-29T04:00:00Z', 11)];
        const fetched = [point('2026-10-29T05:00:00Z', 13), point('2026-10-29T04:00:00Z', 12)];
        expect(mergeBasketStats(held, fetched, RANGE_START)).toEqual([
            point('2026-10-29T03:00:00Z', 10),
            point('2026-10-29T04:00:00Z', 12),
            point('2026-10-29T05:00:00Z', 13),
        ]);
    });

    it('keeps the hour a range starts on', () => {
        const held = [point('2026-10-15T04:00:00Z', 1), point('2026-10-15T05:00:00Z', 2)];
        expect(mergeBasketStats(held, [], '2026-10-15T04:00:00.000Z')).toEqual(held);
    });

    it('drops what the range has moved past', () => {
        const held = [point('2026-10-15T04:00:00Z', 1), point('2026-10-15T05:00:00Z', 2)];
        expect(mergeBasketStats(held, [], RANGE_START)).toEqual([point('2026-10-15T05:00:00Z', 2)]);
    });
});
