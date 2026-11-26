import { appendLiveBalancePoint } from '@/src/lib/wallet/balance-chart';
import {
    BALANCE_HISTORY_RANGE_MS,
    calculatePortfolioChangeFromPoints,
    filterSeriesByRange,
    type BalanceHistoryRange,
    type PortfolioHistoryPoint,
} from '@/src/lib/portfolio-change';
import { usdPerTao } from '@/src/lib/swap/usd-mode';

const now = Date.parse('2026-10-11T18:30:00Z');
const hour = 60 * 60 * 1000;
const history: PortfolioHistoryPoint[] = [
    { timestamp: now - 2 * hour, tao: 100, usd: 20_000 },
    { timestamp: now - hour, tao: 99, usd: 19_800 },
];
const live = {
    snapshotCurrent: true,
    totalRao: 100_040_099_999n,
    taoUsdRate: usdPerTao(250, { n: 4n, d: 5n }),
    now,
};

describe('live balance chart endpoint', () => {
    it.each(Object.keys(BALANCE_HISTORY_RANGE_MS) as BalanceHistoryRange[])(
        '%s measures the first historical point to now, including a change of direction',
        range => {
            const first = { ...history[0], timestamp: now - BALANCE_HISTORY_RANGE_MS[range] };
            const source = [
                { ...first, timestamp: first.timestamp - hour, tao: 200 },
                first,
                history[1],
            ];
            const filtered = filterSeriesByRange(source, range, now);
            const points = appendLiveBalancePoint(filtered, live)!;
            expect(points).toHaveLength(filtered.length + 1);
            expect(points[0]).toBe(first);
            expect(points.at(-1)).toEqual({
                timestamp: now,
                tao: 100.040099999,
                usd: 20008.0199998,
                live: true,
            });
            expect(calculatePortfolioChangeFromPoints(filtered)!.deltaTao).toBeLessThan(0);
            const change = calculatePortfolioChangeFromPoints(points)!;
            expect(change.deltaTao).toBeCloseTo(0.040099999, 9);
            expect(change.deltaUsd).toBeCloseTo(8.0199998, 7);
            expect(change.percentTao).toBeCloseTo(0.040099999, 9);
            expect(change.percentUsd).toBeCloseTo(change.percentTao, 9);
            expect(source).toHaveLength(3);
        }
    );

    it.each([{ snapshotCurrent: false }, { totalRao: null }, { taoUsdRate: null }])(
        'keeps history unchanged when the live balance is ineligible: %s',
        unavailable => {
            expect(appendLiveBalancePoint(history, { ...live, ...unavailable })).toBe(history);
        }
    );

    it('preserves loading, empty windows, and histories of zero', () => {
        expect(appendLiveBalancePoint(null, live)).toBeNull();
        const empty: PortfolioHistoryPoint[] = [];
        expect(appendLiveBalancePoint(empty, live)).toBe(empty);
        const zeros = history.map(point => ({ ...point, tao: 0, usd: 0 }));
        expect(appendLiveBalancePoint(zeros, live)).toBe(zeros);
    });

    it('can end a valued history at a fully withdrawn zero balance', () => {
        const points = appendLiveBalancePoint(history, { ...live, totalRao: 0n })!;
        expect(points.at(-1)).toEqual({ timestamp: now, tao: 0, usd: 0, live: true });
        expect(calculatePortfolioChangeFromPoints(points)!.percentTao).toBe(-100);
    });

    it('replaces a repeated endpoint without duplicate or future timestamps', () => {
        const first = appendLiveBalancePoint(history, live)!;
        const refreshed = appendLiveBalancePoint(
            [...first, { ...history[0], timestamp: now + hour }],
            { ...live, totalRao: 90_000_000_000n }
        )!;
        expect(refreshed).toHaveLength(history.length + 1);
        expect(refreshed.at(-1)!.tao).toBe(90);
        expect(refreshed.map(point => point.timestamp)).toEqual([
            history[0].timestamp,
            history[1].timestamp,
            now,
        ]);
    });

    // How the Wallet headline states the live end, a past point and a point with no rate is
    // drawn on the page itself: wallet-screen-gates.test.ts ("the Wallet page’s balance").
});
