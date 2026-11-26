import type { SubnetScreenerItem } from '@/src/types/api';
import {
    formatNetworkMetric,
    formatTopTradedValue,
    selectMarketHighlights,
    rankingIndex,
    rankingSlot,
    rankingSwipeStep,
} from '@/src/lib/market-highlights';
import { USD_META } from '@/src/lib/fiat-currencies';

const subnet = (fields: Partial<SubnetScreenerItem>) => fields as SubnetScreenerItem;

describe('selectMarketHighlights', () => {
    const market = [
        subnet({ netuid: 1, market_cap_tao: 100, total_volume_tao_1d: 10, price_1d_pct_change: 5 }),
        subnet({
            netuid: 2,
            market_cap_tao: 300,
            total_volume_tao_1d: 40,
            price_1d_pct_change: -2,
        }),
        subnet({ netuid: 3, market_cap_tao: 50, total_volume_tao_1d: 25, price_1d_pct_change: 12 }),
        subnet({ netuid: 4, market_cap_tao: 0, total_volume_tao_1d: 5, price_1d_pct_change: 1 }),
    ];

    it('totals the whole market even when the table lists a filtered subset', () => {
        // A total that shrinks while someone types a search is not a total.
        const data = selectMarketHighlights(market, [market[0]]);
        expect(data.marketCapTao).toBe(450);
        expect(data.volumeTao).toBe(80);
        expect(data.topTraded.map(item => item.netuid)).toEqual([1]);
    });

    it('ranks the three leaders of what is listed, without reordering the input', () => {
        const listed = [...market];
        const data = selectMarketHighlights(market, listed);
        expect(data.topTraded.map(item => item.netuid)).toEqual([2, 3, 1]);
        expect(data.topGainers.map(item => item.netuid)).toEqual([3, 1, 4]);
        expect(listed.map(item => item.netuid)).toEqual([1, 2, 3, 4]);
    });
});

describe('selectMarketHighlights ties', () => {
    it('ranks equal figures by netuid, whatever order the table lists them in', () => {
        const tied = [4, 1, 3, 2].map(netuid =>
            subnet({ netuid, total_volume_tao_1d: 10, price_1d_pct_change: 1 })
        );
        const forward = selectMarketHighlights(tied, tied);
        const reversed = selectMarketHighlights(tied, [...tied].reverse());
        expect(forward.topTraded.map(item => item.netuid)).toEqual([1, 2, 3]);
        expect(reversed.topTraded.map(item => item.netuid)).toEqual([1, 2, 3]);
        expect(reversed.topGainers.map(item => item.netuid)).toEqual([1, 2, 3]);
    });
});

describe('formatNetworkMetric', () => {
    it('leads with the chosen currency and keeps the other beside it', () => {
        expect(formatNetworkMetric(5_670_000, 236, false, USD_META, 1)).toEqual({
            primary: '5.67M τ',
            secondary: '$1.34B',
        });
        expect(formatNetworkMetric(5_670_000, 236, true, USD_META, 1)).toEqual({
            primary: '$1.34B',
            secondary: '5.67M τ',
        });
    });

    it('says "—" for dollars on a dead price feed, never "$0.00"', () => {
        expect(formatNetworkMetric(5_670_000, 0, true, USD_META, 1)).toEqual({
            primary: '—',
            secondary: '5.67M τ',
        });
    });
});

describe('formatTopTradedValue', () => {
    it('keeps the τ unit in TAO mode and dollars in USD mode', () => {
        expect(formatTopTradedValue(16_800, 236, false, USD_META, 1)).toBe('16.8K τ');
        expect(formatTopTradedValue(16_800, 236, true, USD_META, 1)).toBe('$4.0M');
    });

    it('says "—" in USD mode when the price is unknown', () => {
        expect(formatTopTradedValue(16_800, 0, true, USD_META, 1)).toBe('—');
    });
});

describe('additional market rankings', () => {
    it('selects only real declines, excludes invalid figures and breaks ties by netuid', () => {
        const listed = [
            subnet({ netuid: 8, price_1d_pct_change: -2 }),
            subnet({ netuid: 2, price_1d_pct_change: -2 }),
            subnet({ netuid: 3, price_1d_pct_change: -8 }),
            subnet({ netuid: 4, price_1d_pct_change: 0 }),
            subnet({ netuid: 5, price_1d_pct_change: 6 }),
            subnet({ netuid: 6, price_1d_pct_change: NaN }),
            subnet({ netuid: 7, price_1d_pct_change: -Infinity }),
            subnet({ netuid: 9 }),
        ];
        const original = [...listed];
        expect(selectMarketHighlights(listed, listed).topLosers.map(x => x.netuid)).toEqual([
            3, 2, 8,
        ]);
        expect(listed).toEqual(original);
        expect(selectMarketHighlights(listed, [listed[3], listed[4]]).topLosers).toEqual([]);
        expect(selectMarketHighlights(listed, [listed[0]]).topLosers).toEqual([listed[0]]);
    });
    it('ranks valid emission percentages without confusing zero and missing', () => {
        const listed = [
            subnet({ netuid: 8, emission_pct: 2 }),
            subnet({ netuid: 2, emission_pct: 2 }),
            subnet({ netuid: 3, emission_pct: 8 }),
            subnet({ netuid: 4, emission_pct: 0 }),
            subnet({ netuid: 5, emission_pct: NaN }),
            subnet({ netuid: 6, emission_pct: Infinity }),
            subnet({ netuid: 7, emission_pct: -1 }),
            subnet({ netuid: 9 }),
        ];
        expect(selectMarketHighlights(listed, listed).topEmissions.map(x => x.netuid)).toEqual([
            3, 2, 8,
        ]);
        expect(
            selectMarketHighlights(listed, listed.slice(3)).topEmissions.map(x => x.netuid)
        ).toEqual([4]);
        expect(selectMarketHighlights(listed, []).topEmissions).toEqual([]);
    });
});

describe('circular ranking positions', () => {
    it('cycles in both directions with the adjacent category visible', () => {
        for (let start = -16; start <= 16; start++) {
            const left = rankingIndex(start);
            const right = rankingIndex(start + 1);
            expect(rankingSlot(left, start)).toBe(0);
            expect(rankingSlot(right, start)).toBe(1);
            expect(rankingIndex(start + 4)).toBe(left);
        }
    });
    it('relocates a category only outside the visible two-column viewport', () => {
        for (let p = -8; p < 8; p += 0.01)
            for (let category = 0; category < 4; category++) {
                const a = rankingSlot(category, p),
                    b = rankingSlot(category, p + 0.02);
                if (Math.abs(a - b) > 1) {
                    expect(a < 0 || a >= 2).toBe(true);
                    expect(b < 0 || b >= 2).toBe(true);
                }
            }
    });
    it('settles short drags back, and long drags or flicks only one step away', () => {
        expect(rankingSwipeStep(10, 0, 180)).toBe(0);
        expect(rankingSwipeStep(-46, 0, 180)).toBe(1);
        expect(rankingSwipeStep(1000, 0, 180)).toBe(-1);
        expect(rankingSwipeStep(-10, -600, 180)).toBe(1);
        expect(rankingSwipeStep(10, 600, 180)).toBe(-1);
        expect(rankingSwipeStep(-100, -600, 0)).toBe(0);
    });
});
