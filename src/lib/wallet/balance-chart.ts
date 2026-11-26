import { seriesHasValue, type PortfolioHistoryPoint } from '@/src/lib/portfolio-change';
import { RAO_PER_TAO } from '@/src/lib/swap/amount';
import type { UsdRate } from '@/src/lib/swap/usd-mode';

interface WalletBalanceHistoryPoint extends PortfolioHistoryPoint {
    /** Scrubbing this point uses the exact live headline formatter, not historical rounding. */
    live?: true;
}

/**
 * Presentation only: these floats feed the chart and its period change, never an amount.
 * History already carries the chosen fiat in its `usd` leg; taoUsdRate includes that FX.
 * Saved/unpriced snapshots and histories without value keep their existing states.
 */
export function appendLiveBalancePoint(
    history: PortfolioHistoryPoint[] | null,
    input: {
        snapshotCurrent: boolean;
        totalRao: bigint | null;
        taoUsdRate: UsdRate | null;
        now: number;
    }
): WalletBalanceHistoryPoint[] | null {
    const { snapshotCurrent, totalRao, taoUsdRate, now } = input;
    if (
        history === null ||
        !seriesHasValue(history) ||
        !snapshotCurrent ||
        totalRao === null ||
        taoUsdRate === null
    ) {
        return history;
    }
    const tao = Number(totalRao) / Number(RAO_PER_TAO);
    const usd = Number(totalRao * taoUsdRate.n) / Number(RAO_PER_TAO * taoUsdRate.d);
    if (!Number.isFinite(tao) || !Number.isFinite(usd) || !Number.isFinite(now)) return history;
    // Keep timestamps strictly increasing, including a refresh in the same millisecond.
    const past = history.filter(point => point.timestamp < now);
    if (past.length === 0) return history;
    return [...past, { timestamp: now, tao, usd, live: true }];
}
