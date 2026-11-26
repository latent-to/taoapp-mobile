/**
 * Which period a subnet chart opens on, and when an empty answer may move it.
 *
 * The page opens on a week of history. Whether a subnet HAS a week is known only once
 * the request answers, so the first empty SUCCESS (an error is not emptiness — it shows
 * as it always did) falls back to the day view: once per subnet, and never over a period
 * the user picked themselves.
 */
import type { SubnetChartRange } from '@/src/components/SubnetPriceChart';

export const DEFAULT_SUBNET_CHART_RANGE: SubnetChartRange = '1W';

/** Every period the chart offers, in the selector's order. */
export const SUBNET_CHART_RANGES: readonly SubnetChartRange[] = ['1D', '1W', '1M', '6M', 'ALL'];

export function subnetChartRangeFallback({
    range,
    empty,
    userPicked,
    attempted,
}: {
    /** The range the answered request was for. */
    range: SubnetChartRange;
    /** The request succeeded with no points at all. */
    empty: boolean;
    /** The user has touched the range selector on this subnet. */
    userPicked: boolean;
    /** A fallback already ran on this subnet. */
    attempted: boolean;
}): SubnetChartRange | null {
    if (!empty || userPicked || attempted) return null;
    if (range !== DEFAULT_SUBNET_CHART_RANGE) return null;
    return '1D';
}
