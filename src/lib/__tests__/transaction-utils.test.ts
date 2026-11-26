/**
 * Unit tests for Transaction Utilities
 *
 * Pure functions — no mocks needed.
 * Tests formatAmount, formatTimestamp, getDateRangeParams.
 */

import { formatAmount, formatTimestamp, getDateRangeParams } from '../transaction-utils';

// ─── formatAmount ────────────────────────────────────────────

describe('formatAmount', () => {
    it('formats millions with M suffix', () => {
        expect(formatAmount(1500000)).toBe('1.50M');
    });

    it('formats exactly 1_000_000 with M suffix', () => {
        expect(formatAmount(1000000)).toBe('1.00M');
    });

    it('formats thousands with K suffix', () => {
        expect(formatAmount(1500)).toBe('1.50K');
    });

    it('formats exactly 1000 with K suffix', () => {
        expect(formatAmount(1000)).toBe('1.00K');
    });

    it('formats small values with 5 decimal places', () => {
        expect(formatAmount(0.12345)).toBe('0.12345');
    });

    it('formats zero', () => {
        expect(formatAmount(0)).toBe('0.00000');
    });

    it('formats negative millions', () => {
        expect(formatAmount(-1500000)).toBe('-1.50M');
    });

    it('formats negative thousands', () => {
        expect(formatAmount(-1500)).toBe('-1.50K');
    });

    it('formats negative small values', () => {
        expect(formatAmount(-0.5)).toBe('-0.50000');
    });

    it('formats 999 as small value (no suffix)', () => {
        expect(formatAmount(999)).toBe('999.00000');
    });

    it('formats 999999 with K suffix', () => {
        expect(formatAmount(999999)).toBe('1000.00K');
    });

    it('formats very large numbers', () => {
        expect(formatAmount(5000000000)).toBe('5,000.00M');
    });
});

// ─── formatTimestamp ─────────────────────────────────────────

describe('formatTimestamp', () => {
    // Helper: produce an ISO timestamp that is `deltaMs` in the past
    function agoISO(deltaMs: number): string {
        return new Date(Date.now() - deltaMs).toISOString();
    }

    it('returns "Just now" for < 1 minute ago', () => {
        expect(formatTimestamp(agoISO(10_000))).toBe('Just now'); // 10s
    });

    it('reads a time whose zone is stated as an offset', () => {
        const offset = agoISO(5 * 60_000).replace('Z', '+00:00');
        expect(formatTimestamp(offset)).toBe('5m ago');
    });

    it('returns minutes ago', () => {
        const result = formatTimestamp(agoISO(5 * 60_000)); // 5 minutes
        expect(result).toBe('5m ago');
    });

    it('returns hours ago', () => {
        const result = formatTimestamp(agoISO(3 * 3600_000)); // 3 hours
        expect(result).toBe('3h ago');
    });

    it('returns days ago for < 7 days', () => {
        const result = formatTimestamp(agoISO(3 * 86400_000)); // 3 days
        expect(result).toBe('3d ago');
    });

    it('returns formatted date for >= 7 days', () => {
        const result = formatTimestamp('2023-01-15T12:00:00Z');
        // Should be a short date like "Jan 15"
        expect(result).toMatch(/Jan\s+15/);
    });

    it('handles timestamp without Z suffix', () => {
        // Should still parse correctly (appends Z internally)
        const result = formatTimestamp(agoISO(30_000).replace('Z', ''));
        expect(result).toBe('Just now');
    });

    it('returns "1m ago" at exactly 1 minute', () => {
        expect(formatTimestamp(agoISO(60_000))).toBe('1m ago');
    });

    it('returns "1h ago" at exactly 1 hour', () => {
        expect(formatTimestamp(agoISO(3600_000))).toBe('1h ago');
    });

    it('returns "1d ago" at exactly 1 day', () => {
        expect(formatTimestamp(agoISO(86400_000))).toBe('1d ago');
    });
});

// ─── getDateRangeParams ──────────────────────────────────────

describe('getDateRangeParams', () => {
    const MS_PER_DAY = 86400_000;

    it('returns undefined for "ALL"', () => {
        expect(getDateRangeParams('ALL')).toBeUndefined();
    });

    it('returns start/end ISO strings for "2D"', () => {
        const before = Date.now();
        const result = getDateRangeParams('2D');
        const after = Date.now();

        expect(result).toBeDefined();
        const start = new Date(result!.start).getTime();
        const end = new Date(result!.end).getTime();

        // End should be approximately now
        expect(end).toBeGreaterThanOrEqual(before);
        expect(end).toBeLessThanOrEqual(after);

        // Start is 2 calendar days before end: across a clock change the
        // span in milliseconds is an hour longer or shorter, so assert days
        const days = (end - start) / MS_PER_DAY;
        expect(Math.round(days)).toBe(2);
        expect(Math.abs(days - 2)).toBeLessThanOrEqual(0.05);
    });

    it('returns correct range for "1W"', () => {
        const result = getDateRangeParams('1W')!;
        const days =
            (new Date(result.end).getTime() - new Date(result.start).getTime()) / MS_PER_DAY;
        expect(Math.round(days)).toBe(7);
        expect(Math.abs(days - 7)).toBeLessThanOrEqual(0.05);
    });

    it('returns correct range for "2W"', () => {
        const result = getDateRangeParams('2W')!;
        const days =
            (new Date(result.end).getTime() - new Date(result.start).getTime()) / MS_PER_DAY;
        expect(Math.round(days)).toBe(14);
        expect(Math.abs(days - 14)).toBeLessThanOrEqual(0.05);
    });

    it('returns correct range for "1M"', () => {
        const result = getDateRangeParams('1M')!;
        const diff = new Date(result.end).getTime() - new Date(result.start).getTime();
        // ~28-31 days
        expect(diff).toBeGreaterThanOrEqual(27 * MS_PER_DAY);
        expect(diff).toBeLessThanOrEqual(32 * MS_PER_DAY);
    });

    it('returns correct range for "3M"', () => {
        const result = getDateRangeParams('3M')!;
        const diff = new Date(result.end).getTime() - new Date(result.start).getTime();
        // ~88-93 days
        expect(diff).toBeGreaterThanOrEqual(87 * MS_PER_DAY);
        expect(diff).toBeLessThanOrEqual(93 * MS_PER_DAY);
    });

    it('start and end are valid ISO strings', () => {
        const result = getDateRangeParams('1W')!;
        expect(new Date(result.start).toISOString()).toBe(result.start);
        expect(new Date(result.end).toISOString()).toBe(result.end);
    });

    it('"1W" start is earlier than "2D" start', () => {
        const range2D = getDateRangeParams('2D')!;
        const range1W = getDateRangeParams('1W')!;
        expect(new Date(range1W.start).getTime()).toBeLessThan(new Date(range2D.start).getTime());
    });

    it('"3M" start is earlier than "1M" start', () => {
        const range1M = getDateRangeParams('1M')!;
        const range3M = getDateRangeParams('3M')!;
        expect(new Date(range3M.start).getTime()).toBeLessThan(new Date(range1M.start).getTime());
    });
});
