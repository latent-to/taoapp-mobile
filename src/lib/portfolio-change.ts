import type { HistoricalStakeInfo } from '@/src/types/api';
import { parseUTCTimestamp } from '@/src/lib/chart-utils';

export interface HistoricalPortfolioChange {
    deltaUsd: number;
    deltaTao: number;
    percentUsd: number;
    percentTao: number;
}

/**
 * History is collected at the top of each hour, so the newest point is still
 * being filled in and would make totals jump. Every reader drops it, so the
 * same wallet reads the same on every screen.
 */
export const INCOMPLETE_POINT_WINDOW_MS = 60 * 60 * 1000;

/** Ranges offered for the balance history; each mode exposes a subset. */
export type BalanceHistoryRange = '24H' | '1W' | '1M' | '3M';

export const BALANCE_HISTORY_RANGE_MS: Record<BalanceHistoryRange, number> = {
    '24H': 24 * 60 * 60 * 1000,
    '1W': 7 * 24 * 60 * 60 * 1000,
    '1M': 30 * 24 * 60 * 60 * 1000,
    '3M': 90 * 24 * 60 * 60 * 1000,
};

/** One portfolio total per timestamp: the API returns a row per position. */
export interface PortfolioHistoryPoint {
    timestamp: number;
    tao: number;
    usd: number;
}

/**
 * Collapses the per-position history into a chronological series of portfolio
 * totals — the shape both the 24h delta and the balance sparkline need.
 */
export function aggregatePortfolioHistory(
    history: HistoricalStakeInfo[],
    now: number = Date.now()
): PortfolioHistoryPoint[] {
    const completeBefore = now - INCOMPLETE_POINT_WINDOW_MS;
    const totalsByTimestamp = new Map<number, { tao: number; usd: number }>();
    for (const item of history) {
        const timestamp = parseUTCTimestamp(item.timestamp);
        if (
            !Number.isFinite(timestamp) ||
            !Number.isFinite(item.value_usd) ||
            !Number.isFinite(item.value_tao) ||
            timestamp > completeBefore
        )
            continue;
        const current = totalsByTimestamp.get(timestamp) ?? { tao: 0, usd: 0 };
        totalsByTimestamp.set(timestamp, {
            tao: current.tao + item.value_tao,
            usd: current.usd + item.value_usd,
        });
    }
    return [...totalsByTimestamp.entries()]
        .sort(([a], [b]) => a - b)
        .map(([timestamp, totals]) => ({ timestamp, tao: totals.tao, usd: totals.usd }));
}

/** First-to-last change over an already aggregated series. */
export function calculatePortfolioChangeFromPoints(
    points: PortfolioHistoryPoint[]
): HistoricalPortfolioChange | null {
    if (points.length < 2) return null;
    const first = points[0];
    const last = points[points.length - 1];
    if (first.usd <= 0 || first.tao <= 0) return null;
    const deltaUsd = last.usd - first.usd;
    const deltaTao = last.tao - first.tao;
    return {
        deltaUsd,
        deltaTao,
        percentUsd: (deltaUsd / first.usd) * 100,
        percentTao: (deltaTao / first.tao) * 100,
    };
}

export function calculateHistoricalPortfolioChange(
    history: HistoricalStakeInfo[]
): HistoricalPortfolioChange | null {
    return calculatePortfolioChangeFromPoints(aggregatePortfolioHistory(history));
}

/**
 * Whether a history has ever held value. A wallet the backend snapshots at zero for
 * days produces rows, but a chart of nothing-ever is still a chart of nothing — the
 * empty state answers to this, not to whether the response had rows.
 */
export function seriesHasValue(points: PortfolioHistoryPoint[]): boolean {
    return points.some(point => point.tao > 0 || point.usd > 0);
}

/**
 * The window a freshly loaded chart opens on: the week when the history actually
 * reaches past a day — a fresh wallet whose points all fit inside 24H would show
 * the same line under either label, and then the liveliest window is the honest one.
 */
export function defaultBalanceChartRange(
    points: PortfolioHistoryPoint[],
    now: number = Date.now()
): BalanceHistoryRange {
    const dayCutoff = now - BALANCE_HISTORY_RANGE_MS['24H'];
    return points.some(point => point.timestamp < dayCutoff) ? '1W' : '24H';
}

/** Keeps the tail of an aggregated series that falls inside `range`. */
export function filterSeriesByRange(
    points: PortfolioHistoryPoint[],
    range: BalanceHistoryRange,
    now: number = Date.now()
): PortfolioHistoryPoint[] {
    const cutoff = now - BALANCE_HISTORY_RANGE_MS[range];
    return points.filter(point => point.timestamp >= cutoff);
}

/**
 * Whether a freshly aggregated series says exactly what the one on screen already says.
 * The wallet refreshes its history on every focus; most arrive identical — hourly points
 * rarely change between two tab visits — and an identical answer must not touch state,
 * or every focus rebuilds the sparkline for nothing.
 */
export function samePortfolioHistory(
    a: readonly PortfolioHistoryPoint[],
    b: readonly PortfolioHistoryPoint[]
): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (a[i].timestamp !== b[i].timestamp || a[i].tao !== b[i].tao || a[i].usd !== b[i].usd) {
            return false;
        }
    }
    return true;
}
