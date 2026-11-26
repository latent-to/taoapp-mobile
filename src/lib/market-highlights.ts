/**
 * The market band above a subnet table, as data: network totals and the
 * leaderboards, with the one formatting rule both screens state them in.
 *
 * Totals come from the whole market (a total must not shrink while someone
 * types a search), leaderboards from what the table shows; the currency toggle
 * is respected, and a dead price feed reads "—".
 */
import type { SubnetScreenerItem } from '@/src/types/api';
import { fiatPerTaoNumber } from '@/src/lib/currency-preference';
import type { FiatMeta } from '@/src/lib/fiat-currencies';
import { formatCompactNumber } from '@/src/lib/format-utils';

export interface MarketHighlightsData {
    marketCapTao: number;
    volumeTao: number;
    topTraded: SubnetScreenerItem[];
    topGainers: SubnetScreenerItem[];
    topLosers: SubnetScreenerItem[];
    topEmissions: SubnetScreenerItem[];
}

export function selectMarketHighlights(
    /** The whole market: the totals are about it, not about a filter. */
    subnets: readonly SubnetScreenerItem[],
    /** What the table below currently lists: the leaderboards follow it. */
    listed: readonly SubnetScreenerItem[]
): MarketHighlightsData {
    return {
        marketCapTao: subnets.reduce((sum, item) => sum + (item.market_cap_tao || 0), 0),
        volumeTao: subnets.reduce((sum, item) => sum + (item.total_volume_tao_1d || 0), 0),
        topTraded: [...listed]
            .sort(
                (a, b) =>
                    (b.total_volume_tao_1d || 0) - (a.total_volume_tao_1d || 0) ||
                    a.netuid - b.netuid
            )
            .slice(0, 3),
        topGainers: [...listed]
            .sort(
                (a, b) =>
                    (b.price_1d_pct_change || 0) - (a.price_1d_pct_change || 0) ||
                    a.netuid - b.netuid
            )
            .slice(0, 3),
        topLosers: listed
            .filter(
                item => Number.isFinite(item.price_1d_pct_change) && item.price_1d_pct_change < 0
            )
            .sort((a, b) => a.price_1d_pct_change - b.price_1d_pct_change || a.netuid - b.netuid)
            .slice(0, 3),
        topEmissions: listed
            .filter(item => Number.isFinite(item.emission_pct) && item.emission_pct >= 0)
            .sort((a, b) => b.emission_pct - a.emission_pct || a.netuid - b.netuid)
            .slice(0, 3),
    };
}

/** A headline total in the chosen currency, the other one beside it. */
export function formatNetworkMetric(
    taoAmount: number,
    taoUsdPrice: number,
    isUsdMode: boolean,
    fiat: FiatMeta,
    fxNumber: number | null
) {
    const taoValue = `${formatCompactNumber(taoAmount, false, 2)} τ`;
    const perTao = fiatPerTaoNumber(taoUsdPrice, fxNumber);
    const usdValue = perTao === null ? '—' : formatCompactNumber(taoAmount * perTao, fiat, 2);

    return isUsdMode
        ? { primary: usdValue, secondary: taoValue }
        : { primary: taoValue, secondary: usdValue };
}

/** A leaderboard volume: τ with its unit, or fiat — never a zero for an unknown price. */
export function formatTopTradedValue(
    taoAmount: number,
    taoUsdPrice: number,
    isUsdMode: boolean,
    fiat: FiatMeta,
    fxNumber: number | null
) {
    if (!isUsdMode) return `${formatCompactNumber(taoAmount, false, 1)} τ`;
    const perTao = fiatPerTaoNumber(taoUsdPrice, fxNumber);
    return perTao === null ? '—' : formatCompactNumber(taoAmount * perTao, fiat, 1);
}

/** Four fixed categories; a wrap moves a view only while it is outside the viewport. */
export const MARKET_RANKING_TITLES = [
    'Top Traded',
    'Top Gainers',
    'Top Losers',
    'Top Emissions',
] as const;

export function rankingIndex(position: number): number {
    'worklet';
    return (
        ((position % MARKET_RANKING_TITLES.length) + MARKET_RANKING_TITLES.length) %
        MARKET_RANKING_TITLES.length
    );
}

export function rankingSlot(category: number, position: number): number {
    'worklet';
    return rankingIndex(category - position + 1) - 1;
}

/** A deliberate drag or a short flick advances one category, never several. */
export function rankingSwipeStep(translation: number, velocity: number, stride: number): number {
    'worklet';
    if (stride <= 0) return 0;
    if (Math.abs(translation) >= stride / 4) return translation < 0 ? 1 : -1;
    if (Math.abs(velocity) >= 500) return velocity < 0 ? 1 : -1;
    return 0;
}
