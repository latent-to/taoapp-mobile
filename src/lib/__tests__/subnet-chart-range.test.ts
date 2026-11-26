import { DEFAULT_SUBNET_CHART_RANGE, subnetChartRangeFallback } from '@/src/lib/subnet-chart-range';

describe('subnet chart default range', () => {
    it('is one week', () => {
        expect(DEFAULT_SUBNET_CHART_RANGE).toBe('1W');
    });
});

describe('subnet chart range fallback', () => {
    const base = { range: '1W', empty: true, userPicked: false, attempted: false } as const;

    it('falls back to the day view when the default week answers empty', () => {
        expect(subnetChartRangeFallback({ ...base })).toBe('1D');
    });

    it('never moves a period with data', () => {
        expect(subnetChartRangeFallback({ ...base, empty: false })).toBeNull();
    });

    it('never moves a period the user picked', () => {
        expect(subnetChartRangeFallback({ ...base, userPicked: true })).toBeNull();
    });

    it('runs once: an attempted fallback never repeats', () => {
        expect(subnetChartRangeFallback({ ...base, attempted: true })).toBeNull();
    });

    it('moves only the default period, not one reached some other way', () => {
        expect(subnetChartRangeFallback({ ...base, range: '1M' })).toBeNull();
        expect(subnetChartRangeFallback({ ...base, range: '6M' })).toBeNull();
        expect(subnetChartRangeFallback({ ...base, range: 'ALL' })).toBeNull();
        expect(subnetChartRangeFallback({ ...base, range: '1D' })).toBeNull();
    });
});

/*
 * How the page feeds this decision — the week it opens on, a success only, no empty answer
 * kept, armed afresh per subnet and network, the user's picks, loading and holding — is
 * driven through the page itself in subnet-detail-stale-answers.test.ts; the header's chain
 * price in subnet-price-chart.test.ts.
 */
