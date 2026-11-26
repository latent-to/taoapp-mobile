/**
 * Unit tests for Chart Utilities
 *
 * Pure functions — no mocks needed.
 * Tests formatChartNumber, parseUTCTimestamp, roundTimestamp, getFilterCutoffTime.
 */

import {
    firstOfEachFigure,
    formatAxisFigure,
    niceAxisTicks,
    formatChartNumber,
    formatScrubbedMoment,
    parseUTCTimestamp,
    roundTimestamp,
    getFilterCutoffTime,
    getPriceChartYDomain,
    getBalanceChartYDomain,
    getPriceChartStats,
    getPriceRangePresentation,
    selectCurrentChartData,
    CHART_MIN_Y_RANGE_RATIO,
} from '../chart-utils';

describe('price chart presentation', () => {
    it('hides a snapshot that belongs to a different selected range', () => {
        const chart = [{ close: 1 }];
        expect(selectCurrentChartData(chart, '1W', '1W')).toBe(chart);
        expect(selectCurrentChartData(chart, '1W', '1M')).toEqual([]);
        expect(selectCurrentChartData(chart, null, '1W')).toEqual([]);
    });

    it('places observed low first and high second for a rising period', () => {
        const stats = getPriceChartStats([10, 8, 12], 0);
        expect(stats.direction).toBe('up');
        expect(getPriceRangePresentation(stats)).toEqual({
            kind: 'range',
            left: { label: 'Low', value: 8 },
            right: { label: 'High', value: 12 },
        });
    });

    it('reverses the observed high and low positions for a falling period', () => {
        const stats = getPriceChartStats([12, 14, 8], 0, {
            lows: [11, 13, 7],
            highs: [13, 15, 9],
        });
        expect(stats.direction).toBe('down');
        expect(stats.changePercent).toBeCloseTo(-33.333333, 5);
        expect(getPriceRangePresentation(stats)).toEqual({
            kind: 'range',
            left: { label: 'High', value: 15 },
            right: { label: 'Low', value: 7 },
        });
    });

    it('uses OHLC extremes rather than close-only extremes', () => {
        const stats = getPriceChartStats([10, 12], 0, {
            lows: [8, 11],
            highs: [11, 14],
        });
        expect(stats.observedLow).toBe(8);
        expect(stats.observedHigh).toBe(14);
    });

    it('renders one unchanged value when the whole period is flat', () => {
        const stats = getPriceChartStats([10, 10, 10], 0);
        expect(stats.direction).toBe('flat');
        expect(stats.changePercent).toBe(0);
        expect(getPriceRangePresentation(stats)).toEqual({ kind: 'unchanged', value: 10 });
    });

    it('keeps a real low/high range when start and end match but the period moved', () => {
        const stats = getPriceChartStats([10, 12, 8, 10], 0);
        expect(stats.direction).toBe('flat');
        expect(getPriceRangePresentation(stats)).toEqual({
            kind: 'range',
            left: { label: 'Low', value: 8 },
            right: { label: 'High', value: 12 },
        });
    });
});

// ─── getPriceChartYDomain ────────────────────────────────────

describe('balance chart scale', () => {
    it.each([
        [100, 100.03],
        [100, 100.05],
        [12271.02, 12271.020001],
        [1, 1.000000001],
        [0, 0.000000001],
    ])('fits the real move from %s to %s with five percent padding', (low, high) => {
        const domain = getBalanceChartYDomain([low, high])!;
        const span = high - low;
        expect((domain.domainHigh - domain.domainLow) / span).toBeCloseTo(1.1, 4);
        expect(domain.domainLow).toBeLessThanOrEqual(low);
        expect(domain.domainHigh).toBeGreaterThanOrEqual(high);
        const { ticks, step } = niceAxisTicks(domain.domainLow, domain.domainHigh);
        expect(ticks.length).toBeGreaterThan(0);
        expect(ticks.length).toBeLessThanOrEqual(3);
        expect(ticks.every(Number.isFinite)).toBe(true);
        expect(new Set(ticks).size).toBe(ticks.length);
        expect(new Set(ticks.map(tick => formatAxisFigure(tick, step))).size).toBe(ticks.length);
    });

    it('centers unchanged balances, including zero, and leaves empty data empty', () => {
        expect(getBalanceChartYDomain([])).toBeNull();
        expect(getBalanceChartYDomain([0, 0])).toEqual({ domainLow: -1, domainHigh: 1 });
        const flat = getBalanceChartYDomain([100, 100])!;
        expect((flat.domainLow + flat.domainHigh) / 2).toBe(100);
        expect(flat.domainHigh - flat.domainLow).toBeCloseTo(0.11);
    });

    it('bounds tick generation even at the precision limit of a large balance', () => {
        const low = 2 ** 20;
        const high = low + Number.EPSILON * low;
        const domain = getBalanceChartYDomain([low, high])!;
        expect(domain.domainLow).toBeLessThanOrEqual(low);
        expect(domain.domainHigh).toBeGreaterThanOrEqual(high);
        expect(domain.domainHigh - domain.domainLow).toBeLessThanOrEqual(2 * (high - low));
        const { ticks, step } = niceAxisTicks(domain.domainLow, domain.domainHigh);
        expect(ticks.length).toBeLessThanOrEqual(3);
        expect(
            ticks.every(
                tick =>
                    Number.isFinite(tick) && tick >= domain.domainLow && tick <= domain.domainHigh
            )
        ).toBe(true);
        expect(new Set(ticks.map(tick => formatAxisFigure(tick, step))).size).toBe(ticks.length);
    });
});

describe('niceAxisTicks', () => {
    it('steps in fractions of a coin when a balance barely moved', () => {
        const { ticks, step } = niceAxisTicks(12271.02, 12271.11);
        expect(step).toBe(0.05);
        expect(ticks).toEqual([12271.05, 12271.1]);
    });

    it('keeps a wide scale on round rungs', () => {
        const { ticks, step } = niceAxisTicks(3_550_000, 3_820_000);
        expect(step).toBe(100_000);
        expect(ticks).toEqual([3_600_000, 3_700_000, 3_800_000]);
    });

    it('never puts more than the asked rungs inside the scale', () => {
        for (const [low, high] of [
            [0.0512, 0.0517],
            [1, 9],
            [99.5, 100.5],
        ]) {
            const { ticks } = niceAxisTicks(low, high);
            expect(ticks.length).toBeGreaterThan(0);
            expect(ticks.length).toBeLessThanOrEqual(3);
            for (const tick of ticks) {
                expect(tick).toBeGreaterThanOrEqual(low);
                expect(tick).toBeLessThanOrEqual(high);
            }
        }
    });

    it('draws no rungs on an empty scale', () => {
        expect(niceAxisTicks(5, 5).ticks).toEqual([]);
    });
});

describe('formatAxisFigure', () => {
    it('compacts while two decimals tell the rungs apart', () => {
        expect(formatAxisFigure(3_750_000, 50_000)).toBe('3.75M');
        expect(formatAxisFigure(12_000, 1_000)).toBe('12K');
    });

    it('writes the figure out when compacting would merge the rungs', () => {
        expect(formatAxisFigure(12271.05, 0.05)).toBe('12,271.05');
        expect(formatAxisFigure(3_704_500, 500)).toBe('3,704,500');
    });

    it('gives small figures the decimals of their step', () => {
        expect(formatAxisFigure(0.0515, 0.0005)).toBe('0.0515');
        expect(formatAxisFigure(0, 1)).toBe('0');
    });
});

describe('firstOfEachFigure', () => {
    it('draws a figure once, at its first tick, however many ticks round to it', () => {
        const figure = (tick: number) => `${tick.toFixed(6)} τ`;
        const ticks = [0.0004002, 0.0004004, 0.0004006, 0.000401];
        expect(firstOfEachFigure(ticks, figure)).toEqual([0.0004002, 0.0004006]);
    });

    it('keeps every tick whose figures differ', () => {
        expect(firstOfEachFigure([1, 2, 3], String)).toEqual([1, 2, 3]);
    });
});

describe('getPriceChartYDomain', () => {
    it('returns null for empty array', () => {
        expect(getPriceChartYDomain([])).toBeNull();
    });

    it('expands domain when natural range is below min span (subnet-style prices)', () => {
        const prices = [0.015246, 0.015307];
        const d = getPriceChartYDomain(prices);
        expect(d).not.toBeNull();
        const { domainLow, domainHigh } = d!;
        const mid = (0.015246 + 0.015307) / 2;
        const minRange = Math.abs(mid) * CHART_MIN_Y_RANGE_RATIO;
        expect(domainHigh - domainLow).toBeGreaterThanOrEqual(minRange * 1.1 - 1e-12);
        expect(domainLow).toBeLessThanOrEqual(0.015246);
        expect(domainHigh).toBeGreaterThanOrEqual(0.015307);
    });

    it('uses natural range when it exceeds min span', () => {
        const prices = [90, 110];
        const d = getPriceChartYDomain(prices);
        expect(d).not.toBeNull();
        const span = 20;
        const pad = span * 0.1;
        expect(d!.domainLow).toBeCloseTo(100 - span / 2 - pad, 10);
        expect(d!.domainHigh).toBeCloseTo(100 + span / 2 + pad, 10);
    });

    it('respects custom minRangeRatio', () => {
        const prices = [100, 100.01];
        const loose = getPriceChartYDomain(prices, { minRangeRatio: 0.2 });
        const tight = getPriceChartYDomain(prices, { minRangeRatio: 0.01 });
        expect(loose!.domainHigh - loose!.domainLow).toBeGreaterThan(
            tight!.domainHigh - tight!.domainLow
        );
    });
});

// ─── formatChartNumber ───────────────────────────────────────

describe('formatChartNumber', () => {
    it('returns "-" for 0', () => {
        expect(formatChartNumber(0)).toBe('-');
    });

    it('returns "-" for NaN', () => {
        expect(formatChartNumber(NaN)).toBe('-');
    });

    it('formats thousands with K suffix', () => {
        expect(formatChartNumber(1234)).toBe('1.23K');
    });

    it('formats millions with M suffix', () => {
        expect(formatChartNumber(1500000)).toBe('1.50M');
    });

    it('formats billions with B suffix', () => {
        expect(formatChartNumber(2000000000)).toBe('2.00B');
    });

    it('formats trillions with T suffix', () => {
        expect(formatChartNumber(41_578_910_000_000)).toBe('41.58T');
    });

    it('formats small values without suffix', () => {
        expect(formatChartNumber(42.567)).toBe('42.57');
    });

    it('formats 999 without suffix', () => {
        expect(formatChartNumber(999)).toBe('999.00');
    });

    it('formats exactly 1000 with K suffix', () => {
        expect(formatChartNumber(1000)).toBe('1.00K');
    });

    it('formats exactly 1_000_000 with M suffix', () => {
        expect(formatChartNumber(1000000)).toBe('1.00M');
    });

    it('formats exactly 1_000_000_000 with B suffix', () => {
        expect(formatChartNumber(1000000000)).toBe('1.00B');
    });

    it('handles negative values in thousands', () => {
        expect(formatChartNumber(-1234)).toBe('-1.23K');
    });

    it('handles negative values in millions', () => {
        expect(formatChartNumber(-5500000)).toBe('-5.50M');
    });

    it('handles negative values in billions', () => {
        expect(formatChartNumber(-3000000000)).toBe('-3.00B');
    });

    it('handles negative small values', () => {
        expect(formatChartNumber(-42.5)).toBe('-42.50');
    });

    it('respects custom decimal places', () => {
        expect(formatChartNumber(1234, 3)).toBe('1.234K');
    });

    it('respects 0 decimal places', () => {
        expect(formatChartNumber(1500000, 0)).toBe('2M');
    });

    it('handles very large numbers in billions', () => {
        expect(formatChartNumber(999_000_000_000)).toBe('999.00B');
    });
});

// ─── parseUTCTimestamp ───────────────────────────────────────

describe('parseUTCTimestamp', () => {
    it('parses a timestamp with Z suffix', () => {
        const result = parseUTCTimestamp('2024-01-15T12:00:00Z');
        expect(result).toBe(new Date('2024-01-15T12:00:00Z').getTime());
    });

    it('parses a timestamp without Z suffix (treats as UTC)', () => {
        const result = parseUTCTimestamp('2024-01-15T12:00:00');
        expect(result).toBe(new Date('2024-01-15T12:00:00Z').getTime());
    });

    it('keeps a zone stated as an offset (the backend sends `+00:00`)', () => {
        const result = parseUTCTimestamp('2026-10-13T12:34:56.789000+00:00');
        expect(result).toBe(Date.UTC(2026, 9, 13, 12, 34, 56, 789));
    });

    it('reads a non-UTC offset as that offset', () => {
        const result = parseUTCTimestamp('2026-10-13T12:00:00-05:00');
        expect(result).toBe(Date.UTC(2026, 9, 13, 17, 0, 0));
    });

    it('both forms produce the same result', () => {
        const withZ = parseUTCTimestamp('2024-06-01T08:30:00Z');
        const withoutZ = parseUTCTimestamp('2024-06-01T08:30:00');
        expect(withZ).toBe(withoutZ);
    });

    it('returns a number (milliseconds)', () => {
        const result = parseUTCTimestamp('2024-01-01T00:00:00Z');
        expect(typeof result).toBe('number');
        expect(result).toBeGreaterThan(0);
    });

    it('returns NaN for invalid timestamp', () => {
        const result = parseUTCTimestamp('not-a-date');
        expect(Number.isNaN(result)).toBe(true);
    });

    it('handles ISO timestamp with milliseconds', () => {
        const result = parseUTCTimestamp('2024-01-15T12:00:00.123Z');
        expect(result).toBe(new Date('2024-01-15T12:00:00.123Z').getTime());
    });
});

// ─── roundTimestamp ──────────────────────────────────────────

describe('roundTimestamp', () => {
    // Reference: 2024-01-15T12:07:30Z = 1705320450000
    const baseTime = new Date('2024-01-15T12:07:30Z').getTime();

    it('rounds to 5-minute intervals', () => {
        const rounded = roundTimestamp(baseTime, 5);
        const expected = new Date('2024-01-15T12:05:00Z').getTime();
        expect(rounded).toBe(expected);
    });

    it('rounds to 15-minute intervals', () => {
        const rounded = roundTimestamp(baseTime, 15);
        const expected = new Date('2024-01-15T12:00:00Z').getTime();
        expect(rounded).toBe(expected);
    });

    it('rounds to 60-minute intervals', () => {
        const rounded = roundTimestamp(baseTime, 60);
        const expected = new Date('2024-01-15T12:00:00Z').getTime();
        expect(rounded).toBe(expected);
    });

    it('rounds down (floors), not to nearest', () => {
        // 12:59 should round to 12:00 for 60-min intervals
        const lateTime = new Date('2024-01-15T12:59:59Z').getTime();
        const rounded = roundTimestamp(lateTime, 60);
        const expected = new Date('2024-01-15T12:00:00Z').getTime();
        expect(rounded).toBe(expected);
    });

    it('returns exact time when already on boundary', () => {
        const onBoundary = new Date('2024-01-15T12:00:00Z').getTime();
        expect(roundTimestamp(onBoundary, 5)).toBe(onBoundary);
        expect(roundTimestamp(onBoundary, 15)).toBe(onBoundary);
        expect(roundTimestamp(onBoundary, 60)).toBe(onBoundary);
    });

    it('rounds to 1-minute intervals', () => {
        const rounded = roundTimestamp(baseTime, 1);
        const expected = new Date('2024-01-15T12:07:00Z').getTime();
        expect(rounded).toBe(expected);
    });
});

// ─── getFilterCutoffTime ─────────────────────────────────────

describe('getFilterCutoffTime', () => {
    const MS_PER_DAY = 24 * 60 * 60 * 1000;

    it('returns approximately 7 days ago for "1W"', () => {
        const before = Date.now();
        const cutoff = getFilterCutoffTime('1W');
        const after = Date.now();

        expect(cutoff).toBeGreaterThanOrEqual(before - 7 * MS_PER_DAY);
        expect(cutoff).toBeLessThanOrEqual(after - 7 * MS_PER_DAY);
    });

    it('returns approximately 30 days ago for "1M"', () => {
        const before = Date.now();
        const cutoff = getFilterCutoffTime('1M');
        const after = Date.now();

        expect(cutoff).toBeGreaterThanOrEqual(before - 30 * MS_PER_DAY);
        expect(cutoff).toBeLessThanOrEqual(after - 30 * MS_PER_DAY);
    });

    it('returns approximately 90 days ago for "3M"', () => {
        const before = Date.now();
        const cutoff = getFilterCutoffTime('3M');
        const after = Date.now();

        expect(cutoff).toBeGreaterThanOrEqual(before - 90 * MS_PER_DAY);
        expect(cutoff).toBeLessThanOrEqual(after - 90 * MS_PER_DAY);
    });

    it('"1M" cutoff is earlier than "1W" cutoff', () => {
        const cutoff1W = getFilterCutoffTime('1W');
        const cutoff1M = getFilterCutoffTime('1M');
        expect(cutoff1M).toBeLessThan(cutoff1W);
    });

    it('"3M" cutoff is earlier than "1M" cutoff', () => {
        const cutoff1M = getFilterCutoffTime('1M');
        const cutoff3M = getFilterCutoffTime('3M');
        expect(cutoff3M).toBeLessThan(cutoff1M);
    });

    it('returns a number in milliseconds', () => {
        const cutoff = getFilterCutoffTime('1W');
        expect(typeof cutoff).toBe('number');
        expect(cutoff).toBeGreaterThan(0);
    });
});

describe('formatScrubbedMoment', () => {
    it('says the year only when it is not this year', () => {
        expect(formatScrubbedMoment(Date.now())).not.toContain(String(new Date().getFullYear()));
        expect(formatScrubbedMoment(new Date(2020, 8, 9).getTime())).toContain('2020');
    });

    it('omits the clock for daily series', () => {
        const stamp = new Date(2020, 11, 30, 17, 42).getTime();
        const label = formatScrubbedMoment(stamp, { withTime: false });
        expect(label).toContain('2020');
        expect(label).not.toMatch(/\d{1,2}:\d{2}/);
    });

    it('never carries the narrow spaces the mono face cannot draw', () => {
        const label = formatScrubbedMoment(Date.now());
        expect(label).not.toMatch(/[\u202F\u00A0]/);
    });
});
