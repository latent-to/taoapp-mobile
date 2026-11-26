import { groupThousands } from '@/src/lib/group-thousands';
/**
 * Shared chart utilities for time-series data visualization
 * Used by the wallet balance card, PositionSheet, and other chart components
 */

/**
 * Minimum vertical span of a price chart as a fraction of mid-price.
 * Keeps tiny % moves from using the full chart height (misleading volatility).
 */
export const CHART_MIN_Y_RANGE_RATIO = 0.05;

export type TimeRange = '1D' | '1W' | '1M' | '3M';

/**
 * The one curve a time series is drawn with. `monotoneX` keeps time monotone: `natural`
 * splines both axes, and uneven sampling then hooks the line backwards through time at
 * sharp elbows — a chart that cannot exist.
 */
export const CHART_CURVE = 'monotoneX' as const;

/**
 * iOS writes a narrow no-break space before AM/PM and inside some dates. JetBrains
 * Mono — the face the Skia axis ticks are drawn in — has no glyph for it and draws
 * tofu; a plain space is the same width there. The one sanitiser for every chart
 * label, tick or scrub.
 */
export const stripNarrowSpaces = (label: string): string => label.replace(/[\u202F\u00A0]/g, ' ');

/**
 * The moment under a scrubbing finger, worded the same on every chart that has one.
 *
 * The year appears exactly when it is not
 * this year: "Dec 30, 2024 17:42" against "Sep 9 17:42" — a scrub that stays in the
 * current year carries no five-character reminder of what year it is.
 *
 * `withTime: false` is for daily series (Fear & Greed), where a clock time would be
 * an invention. Locale is the device's own (`[]`): RN's `toLocale*` resolves it
 * natively. Numbers do not follow it — they have one style everywhere (group-thousands).
 */
export function formatScrubbedMoment(
    timestamp: number,
    { withTime = true }: { withTime?: boolean } = {}
): string {
    const at = new Date(timestamp);
    const day = at.toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        year: at.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    });
    const time = withTime
        ? ` ${at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        : '';
    return stripNarrowSpaces(`${day}${time}`);
}

export interface PriceChartYDomain {
    domainLow: number;
    domainHigh: number;
}

export type PriceDirection = 'up' | 'down' | 'flat';

export interface PriceChartStats {
    firstPrice: number;
    currentPrice: number;
    observedLow: number;
    observedHigh: number;
    changePercent: number;
    direction: PriceDirection;
}

export function selectCurrentChartData<T>(
    data: T[],
    loadedRange: string | null,
    activeRange: string
): T[] {
    return loadedRange === activeRange ? data : [];
}

export type PriceRangePresentation =
    | { kind: 'unchanged'; value: number }
    | {
          kind: 'range';
          left: { label: 'Low' | 'High'; value: number };
          right: { label: 'Low' | 'High'; value: number };
      };

export function getPriceChartStats(
    prices: number[],
    fallbackPrice: number,
    observedRange?: { lows: number[]; highs: number[] }
): PriceChartStats {
    const values = prices.length > 0 ? prices : [fallbackPrice];
    const observedLows = observedRange?.lows.length ? observedRange.lows : values;
    const observedHighs = observedRange?.highs.length ? observedRange.highs : values;
    const firstPrice = values[0];
    const currentPrice = values[values.length - 1];
    const priceChange = currentPrice - firstPrice;
    return {
        firstPrice,
        currentPrice,
        observedLow: Math.min(...observedLows),
        observedHigh: Math.max(...observedHighs),
        changePercent: firstPrice === 0 ? 0 : (priceChange / firstPrice) * 100,
        direction: priceChange > 0 ? 'up' : priceChange < 0 ? 'down' : 'flat',
    };
}

export function getPriceRangePresentation(stats: PriceChartStats): PriceRangePresentation {
    if (stats.observedLow === stats.observedHigh) {
        return { kind: 'unchanged', value: stats.observedLow };
    }
    return stats.direction === 'down'
        ? {
              kind: 'range',
              left: { label: 'High', value: stats.observedHigh },
              right: { label: 'Low', value: stats.observedLow },
          }
        : {
              kind: 'range',
              left: { label: 'Low', value: stats.observedLow },
              right: { label: 'High', value: stats.observedHigh },
          };
}

/**
 * Y-axis domain for price series: at least CHART_MIN_Y_RANGE_RATIO × |mid| tall,
 * centered on the data mid, with padding. Matches SubnetDetailPage chart behavior.
 */
/**
 * Round ticks inside a fitted scale: a 1-2-5 step, as small as the span asks — a fraction of a
 * coin when a balance only moved by one — so at most `maxTicks` rungs fall between `low` and
 * `high`. The step comes back too: the labels take their precision from it.
 */
export function niceAxisTicks(
    low: number,
    high: number,
    maxTicks = 3
): { ticks: number[]; step: number } {
    const span = high - low;
    if (!Number.isFinite(span) || span <= 0) return { ticks: [], step: 0 };
    const LADDER = [1, 2, 5];
    let exponent = Math.floor(Math.log10(span / maxTicks)) - 1;
    let step = 0;
    for (let i = 0; i < 60; i++) {
        step = LADDER[i % 3] * 10 ** (exponent + Math.floor(i / 3));
        const count = Math.floor(high / step) - Math.ceil(low / step) + 1;
        if (count <= maxTicks) break;
    }
    // Integer multiples, rebuilt from their index: summing a fractional step drifts.
    const first = Math.ceil(low / step);
    const last = Math.floor(high / step);
    const decimals = Math.max(0, -Math.floor(Math.log10(step)));
    const ticks: number[] = [];
    // On a tiny span around a large balance the index can exceed safe integers:
    // incrementing it may stop advancing. Bound the loop and keep only distinct rungs.
    for (let i = 0; i < Math.min(maxTicks, last - first + 1); i++) {
        const tick = Number(((first + i) * step).toFixed(Math.min(100, decimals)));
        if (Number.isFinite(tick) && tick >= low && tick <= high && !ticks.includes(tick)) {
            ticks.push(tick);
        }
    }
    return { ticks, step };
}

/**
 * An axis figure as precise as its rung needs: compacted (12.3K, 3.75M) while two decimals
 * still tell the rungs apart, written out in full (12,271.05) when they would not.
 */
export function formatAxisFigure(value: number, step: number): string {
    if (value === 0) return '0';
    const absValue = Math.abs(value);
    const prefix = value < 0 ? '-' : '';
    const units: Array<[number, string]> = [
        [1e12, 'T'],
        [1e9, 'B'],
        [1e6, 'M'],
        [1e3, 'K'],
    ];
    const decimalsFor = (unitStep: number) =>
        unitStep > 0 ? Math.max(0, -Math.floor(Math.log10(unitStep) + 1e-9)) : 0;
    for (const [unit, suffix] of units) {
        if (absValue < unit) continue;
        const decimals = decimalsFor(step / unit);
        if (decimals <= 2) {
            const figure = (absValue / unit).toFixed(decimals);
            return prefix + figure + suffix;
        }
        break;
    }
    return prefix + groupThousands(absValue.toFixed(decimalsFor(step)));
}

/**
 * An axis's figures, each drawn once: a narrow scale can put two ticks inside the figures'
 * last digit, and the same figure twice down an axis reads as a broken scale. The first
 * tick (in the order given) keeps it.
 */
export function firstOfEachFigure<T>(items: readonly T[], figureOf: (item: T) => string): T[] {
    const seen = new Set<string>();
    return items.filter(item => {
        const figure = figureOf(item);
        if (seen.has(figure)) return false;
        seen.add(figure);
        return true;
    });
}

export function getPriceChartYDomain(
    prices: number[],
    options?: { minRangeRatio?: number; paddingRatio?: number }
): PriceChartYDomain | null {
    if (prices.length === 0) return null;

    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const mid = (min + max) / 2;
    const naturalRange = max - min;
    const ratio = options?.minRangeRatio ?? CHART_MIN_Y_RANGE_RATIO;
    const minRange = Math.abs(mid) * ratio;
    const span = Math.max(naturalRange, minRange);
    const padRatio = options?.paddingRatio ?? 0.1;
    const padding = span * padRatio;

    const domainLow = mid - span / 2 - padding;
    const domainHigh = mid + span / 2 + padding;

    return { domainLow, domainHigh };
}

/** The scale of a balance that never moved, as a share of it: a flat line still gets a height. */
const BALANCE_CHART_FLAT_RANGE_RATIO = 0.001;
/** Headroom above and below the line, as a share of its span. */
const BALANCE_CHART_PADDING_RATIO = 0.05;

/** Only an unchanged balance needs a scale floor; every real move fills the height. */
export function getBalanceChartYDomain(prices: number[]): PriceChartYDomain | null {
    const fitted = getPriceChartYDomain(prices, {
        minRangeRatio: prices.every(price => price === prices[0])
            ? BALANCE_CHART_FLAT_RANGE_RATIO
            : 0,
        paddingRatio: BALANCE_CHART_PADDING_RATIO,
    });
    if (!fitted || !Number.isFinite(fitted.domainLow) || !Number.isFinite(fitted.domainHigh)) {
        return null;
    }
    // Midpoint arithmetic can lose a representable endpoint on a one-ULP move.
    const domainLow = Math.min(fitted.domainLow, ...prices);
    const domainHigh = Math.max(fitted.domainHigh, ...prices);
    // Preserve the centered, one-unit fallback for an exactly zero balance.
    return domainHigh <= domainLow
        ? { domainLow: domainLow - 1, domainHigh: domainHigh + 1 }
        : { domainLow, domainHigh };
}

/** The zone a timestamp already states: `Z`, or an offset such as `+00:00`. */
const STATED_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Parse UTC timestamp string to local time milliseconds. The backend sends both a bare
 * time, which is UTC, and one with its zone (`…Z`, `…+00:00`); a zone is never stated twice,
 * since `…+00:00Z` is no date at all.
 * @param timestamp - ISO 8601 timestamp string, with or without its zone
 * @returns Unix timestamp in milliseconds
 */
export function parseUTCTimestamp(timestamp: string): number {
    return new Date(STATED_ZONE.test(timestamp) ? timestamp : `${timestamp}Z`).getTime();
}

/**
 * Get the cutoff timestamp for filtering chart data by time range
 * @param range - Time range option ('2D', '1W', '2W')
 * @returns Unix timestamp in milliseconds representing the cutoff point
 */
export function getFilterCutoffTime(range: TimeRange): number {
    const now = Date.now();
    switch (range) {
        case '1D':
            return now - 24 * 60 * 60 * 1000;
        case '1W':
            return now - 7 * 24 * 60 * 60 * 1000;
        case '1M':
            return now - 30 * 24 * 60 * 60 * 1000;
        case '3M':
            return now - 90 * 24 * 60 * 60 * 1000;
    }
}

/**
 * Format a number with K/M/B/T suffixes for chart display
 * @param value - Numeric value to format
 * @param decimals - Number of decimal places (default: 2)
 * @returns Formatted string like "1.23B", "4.56M", "789K", or "123.45"
 */
export function formatChartNumber(value: number, decimals = 2): string {
    if (value === 0 || !value) return '-';

    const absValue = Math.abs(value);
    const prefix = value < 0 ? '-' : '';

    let scaledValue: number, suffix: string;
    if (absValue >= 1e12) {
        scaledValue = absValue / 1e12;
        suffix = 'T';
    } else if (absValue >= 1e9) {
        scaledValue = absValue / 1e9;
        suffix = 'B';
    } else if (absValue >= 1e6) {
        scaledValue = absValue / 1e6;
        suffix = 'M';
    } else if (absValue >= 1e3) {
        scaledValue = absValue / 1e3;
        suffix = 'K';
    } else {
        scaledValue = absValue;
        suffix = '';
    }

    return prefix + groupThousands(scaledValue.toFixed(decimals)) + suffix;
}

/**
 * Round a timestamp to the nearest interval (for grouping chart data)
 * @param itemTime - Unix timestamp in milliseconds
 * @param minutes - Interval in minutes to round to
 * @returns Rounded timestamp in milliseconds
 */
export function roundTimestamp(itemTime: number, minutes: number): number {
    const millisecondsPerMinute = 60 * 1000;
    const interval = minutes * millisecondsPerMinute;
    return Math.floor(itemTime / interval) * interval;
}
