import type { FiatMeta } from '@/src/lib/fiat-currencies';
import {
    formatCompactNumber,
    formatPercentChange,
    NO_FIGURE,
    TAO_SYMBOL,
} from '@/src/lib/format-utils';
import type { TaoMetrics } from '@/src/types';

export interface TaoMarketFigures {
    marketCap: string;
    fullyDiluted: string;
    volume24h: string;
    /** The day's change in volume, signed; null when the feed has none. */
    volumeChange: { text: string; up: boolean } | null;
    circulating: string;
    /** "of 21M · 55.56%"; null when the supply cannot be read. */
    supplyCaption: string | null;
    /** The share of the cap out, in basis points, rounded down; null with no supply. */
    supplyBps: number | null;
}

const isFigure = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * The figures about TAO as the price sheet shows them. The current-metrics feed is checked for
 * its price alone, so each figure stands only when its own number is a real one, and a
 * currency without a rate shows no money figure rather than a dollar one.
 */
export function taoMarketFigures(
    metrics: TaoMetrics,
    fxNumber: number | null,
    fiat: FiatMeta
): TaoMarketFigures {
    // Market totals arrive in USD; the chosen currency is that times its rate.
    const rate = fxNumber !== null && Number.isFinite(fxNumber) && fxNumber > 0 ? fxNumber : null;
    const money = (usd: unknown): string =>
        isFigure(usd) && rate !== null ? formatCompactNumber(usd * rate, fiat) : NO_FIGURE;

    const change: unknown = metrics.volume_change_24h;
    const volumeChange =
        typeof change === 'number' && Number.isFinite(change)
            ? { text: formatPercentChange(change), up: change >= 0 }
            : null;

    const circulating: unknown = metrics.circulating_supply;
    const cap: unknown = metrics.max_supply;
    const hasSupply = isFigure(circulating) && isFigure(cap) && cap > 0 && circulating <= cap;
    // A share of the cap rounds down, as the Halvings bar does: it never reads more than is out.
    const supplyBps = hasSupply ? Math.floor((circulating / cap) * 10_000) : null;

    return {
        marketCap: money(metrics.market_cap),
        fullyDiluted: money(metrics.fdv),
        volume24h: money(metrics.volume_24h),
        volumeChange,
        circulating: hasSupply ? `${formatCompactNumber(circulating)} ${TAO_SYMBOL}` : NO_FIGURE,
        supplyCaption:
            hasSupply && supplyBps !== null
                ? `of ${formatCompactNumber(cap, false, 0)} · ${(supplyBps / 100).toFixed(2)}%`
                : null,
        supplyBps,
    };
}
