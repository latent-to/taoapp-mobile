/**
 * The opened balance chart, whole: canvas, states, end marker, range selector.
 *
 * One component, so the opened chart is the same object on both wallets. The hosts keep
 * what is genuinely theirs: which ranges their data serves, and how the block enters.
 */
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { formatFiatParts } from '@/src/lib/fiat-currencies';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Circle, useFont } from '@shopify/react-native-skia';
import {
    Easing,
    useDerivedValue,
    useReducedMotion,
    useSharedValue,
    withRepeat,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { BalanceChart, type BalanceChartPoint } from '@/src/components/ui/BalanceChart';
import { EmptyHistoryWave } from '@/src/components/ui/EmptyHistoryWave';
import { SecondaryButtonGroup } from '@/src/components/ui/SecondaryButton';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import {
    defaultBalanceChartRange,
    type BalanceHistoryRange,
    type PortfolioHistoryPoint,
} from '@/src/lib/portfolio-change';
import {
    formatAxisFigure,
    getBalanceChartYDomain,
    niceAxisTicks,
    stripNarrowSpaces,
} from '@/src/lib/chart-utils';
import {
    borderRadius,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    chartAxisFontSize,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';

/**
 * The live end of the line — the one place the chart says "now". `animate` false (a
 * collapsed host, reduce-motion) keeps the plain dot and starts no repeat: an endless
 * animation redraws the canvas every frame for as long as it runs.
 */
function PulsingDot({
    x,
    y,
    color,
    animate,
}: {
    x: SharedValue<number>;
    y: SharedValue<number>;
    color: string;
    animate: boolean;
}) {
    const reducedMotion = useReducedMotion();
    const pulsing = animate && !reducedMotion;
    const scale = useSharedValue(1);

    useEffect(() => {
        if (!pulsing) {
            scale.value = 1;
            return;
        }
        scale.value = withRepeat(
            withTiming(1.5, { duration: 1000, easing: Easing.inOut(Easing.ease) }),
            -1,
            true
        );
        return () => {
            scale.value = 1;
        };
    }, [scale, pulsing]);

    const animatedRadius = useDerivedValue(() => 4 * scale.value);
    const animatedOpacity = useDerivedValue(() => 1 - (scale.value - 1) / 0.5);

    return (
        <>
            {pulsing && (
                <Circle cx={x} cy={y} r={animatedRadius} color={color} opacity={animatedOpacity} />
            )}
            <Circle cx={x} cy={y} r={4} color={color} />
        </>
    );
}

/**
 * The one set of windows the opened balance chart offers, on both wallets. The backend
 * serves hourly points and caps a request at 120 days, so these four are exactly what
 * one 90-day load answers; ALL waits for an aggregated endpoint.
 */
const RANGE_BUTTONS: Array<{ label: BalanceHistoryRange; value: BalanceHistoryRange }> = [
    { label: '24H', value: '24H' },
    { label: '1W', value: '1W' },
    { label: '1M', value: '1M' },
    { label: '3M', value: '3M' },
];

/** Where both wallets start while the history is still on its way. */
const DEFAULT_BALANCE_CHART_RANGE: BalanceHistoryRange = '24H';

/**
 * The chart's window, owned once for both wallets. The history loads after mount,
 * so the opening window is settled when the series lands: the week when the data
 * reaches past a day, else 24H (`defaultBalanceChartRange`). Derived during render —
 * the same `picked ?? default` PositionHistoryChart draws with — so the very first
 * frame with data already wears the right window; a default written from an effect
 * would paint a day of chart and percent before jumping. It keeps following the
 * series — a wallet switch re-settles it — until the user picks a window themselves;
 * from then on their choice is never overridden.
 */
export function useBalanceChartRange(
    series: PortfolioHistoryPoint[] | null
): [BalanceHistoryRange, (range: BalanceHistoryRange) => void] {
    const [pickedRange, setPickedRange] = useState<BalanceHistoryRange | null>(null);
    const settledDefault = useMemo(
        () => (series ? defaultBalanceChartRange(series) : DEFAULT_BALANCE_CHART_RANGE),
        [series]
    );
    return [pickedRange ?? settledDefault, setPickedRange];
}

interface ExpandedBalanceChartProps {
    data: BalanceChartPoint[];
    loading: boolean;
    /** Shown in place of the canvas; loading wins over it. */
    error?: string | null;
    isPositive: boolean;
    /** What the values are denominated in — decides how the Y labels read. */
    isUsd: boolean;
    domain?: { x?: [number, number]; y?: [number, number] };
    onScrub: (point: BalanceChartPoint | null) => void;
    activeRange: BalanceHistoryRange;
    onRangeChange: (value: BalanceHistoryRange) => void;
    /**
     * The wallet's history is loaded, the backend serves history, and it has never
     * held value — no rows, or rows of nothing but zeros. The canvas then draws the
     * quiet wave — the same one the shut corner wears — instead of a zero line with
     * an earnest axis around it. A mere empty window over a history that has held
     * value stays false, and keeps the honest "No data available".
     */
    emptyHistory?: boolean;
    /**
     * False while the host keeps this mounted but hidden (Pro's collapsed card):
     * stops the end-marker pulse, whose infinite repeat would otherwise redraw an
     * invisible canvas every frame for the life of the screen.
     */
    pulseActive?: boolean;
    /**
     * The header names the window's change (its first value is above zero): draw the
     * dashed opening line it is counted from. False hides it with the change.
     */
    showBaseline?: boolean;
}

// Memoised: a finger scrubbing the line re-renders the screen around it, not the chart.
export const ExpandedBalanceChart = React.memo(function ExpandedBalanceChart({
    data,
    loading,
    error,
    isPositive,
    isUsd,
    domain,
    onScrub,
    activeRange,
    onRangeChange,
    emptyHistory = false,
    pulseActive = true,
    showBaseline = false,
}: ExpandedBalanceChartProps) {
    const { colors } = useTheme();
    const { meta: fiat } = useFiatCurrency();
    const s = styles(colors);
    /* The digits face at caption size — labels are furniture, set in mono like every
     * figure in the app. useFont loads once and returns null until then; the canvas
     * simply draws bare that first frame. */
    const fontScale = useFontScale();
    const axisFont = useFont(
        require('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf'),
        chartAxisFontSize(fontScale)
    );

    const formatXLabel = (timestamp: number): string => {
        const date = new Date(timestamp);
        const label =
            activeRange === '24H'
                ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : activeRange === '1W'
                  ? date.toLocaleDateString([], { weekday: 'short' })
                  : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
        return stripNarrowSpaces(label);
    };
    /* The scale fits the period, as on the subnet chart: the line fills the height however
     * small the move, and the header's change tells its size. Its rungs are round figures
     * inside that scale — a fraction of a coin when that is all the balance moved — and
     * their labels as precise as the rung between them. */
    const fittedY = useMemo(() => {
        const fitted = getBalanceChartYDomain(data.map(point => point.price));
        if (!fitted) return null;
        const { domainLow: low, domainHigh: high } = fitted;
        return { domain: [low, high] as [number, number], ...niceAxisTicks(low, high) };
    }, [data]);

    /* The line runs edge to edge, so time ticks sit in from the sides — a label
     * centred on the canvas boundary is sliced in half. */
    const timeTicks = useMemo<number[] | undefined>(() => {
        // A lone snapshot has no span: three coincident ticks would pin the x
        // domain to a zero width and the scale would divide by it.
        if (data.length < 2) return undefined;
        const first = data[0].x;
        const span = data[data.length - 1].x - first;
        return [first + span * 0.1, first + span * 0.5, first + span * 0.9];
    }, [data]);

    const chartDomain = useMemo(() => {
        // Explicit tick values would otherwise become the domain and truncate or
        // squash the line, so both spans are pinned to the data here.
        const x: [number, number] | undefined =
            domain?.x ?? (data.length > 1 ? [data[0].x, data[data.length - 1].x] : undefined);
        const y: [number, number] | undefined = domain?.y ?? fittedY?.domain;
        if (!x && !y) return undefined;
        return { ...(x ? { x } : {}), ...(y ? { y } : {}) };
    }, [fittedY, domain, data]);

    /* "$14.00K" → "$14K": an axis label carries no cents worth of information. */
    const trimTrailingZeros = (formatted: string): string =>
        formatted.replace(/(\.\d*?)0+(?=[A-Z]?$)/, '$1').replace(/\.(?=[A-Z]?$)/, '');

    // Both branches guard zero themselves: formatChartNumber renders 0 as '-'.
    // The series arrives already in the chosen currency; the axis only wears its sign.
    const yStep = fittedY?.step ?? 0;
    const formatYLabel = (value: number): string => {
        const figure = trimTrailingZeros(formatAxisFigure(value, yStep));
        return isUsd ? formatFiatParts(figure, fiat) : `${figure} τ`;
    };

    return (
        <>
            <View style={s.chartContainer}>
                {loading ? (
                    <View style={s.skeleton}>
                        <SkeletonBox width="100%" height={90} borderRadius={borderRadius.sm} />
                        <View style={s.skeletonAxis}>
                            <SkeletonBox width={32} height={10} borderRadius={borderRadius.sm} />
                            <SkeletonBox width={32} height={10} borderRadius={borderRadius.sm} />
                            <SkeletonBox width={32} height={10} borderRadius={borderRadius.sm} />
                        </View>
                    </View>
                ) : error ? (
                    <View style={s.center}>
                        <Text style={s.errorText}>{error}</Text>
                    </View>
                ) : emptyHistory ? (
                    // Outranks the data on purpose: a history of zeros has rows, and
                    // they would otherwise chart nothing with a straight face.
                    <View style={s.center}>
                        <EmptyHistoryWave height={100} />
                    </View>
                ) : data.length > 0 ? (
                    <BalanceChart
                        data={data}
                        isPositive={isPositive}
                        domain={chartDomain}
                        axis={{
                            font: axisFont,
                            formatXLabel,
                            formatYLabel,
                            yTickValues: fittedY?.ticks,
                            xTickValues: timeTicks,
                        }}
                        onScrub={onScrub}
                        baseline={showBaseline && data.length > 1 ? data[0].price : null}
                        endMarker={(end, color) => (
                            <PulsingDot x={end.x} y={end.y} color={color} animate={pulseActive} />
                        )}
                    />
                ) : (
                    <View style={s.center}>
                        <Text style={s.noDataText}>No data available</Text>
                    </View>
                )}
            </View>

            <SecondaryButtonGroup
                buttons={RANGE_BUTTONS}
                activeValue={activeRange}
                onValueChange={value => onRangeChange(value as BalanceHistoryRange)}
            />
        </>
    );
});

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        chartContainer: {
            height: 140,
            marginVertical: spacing.xs,
        },
        skeleton: {
            flex: 1,
            justifyContent: 'space-between',
            paddingVertical: spacing.xs,
        },
        skeletonAxis: {
            flexDirection: 'row',
            justifyContent: 'space-between',
        },
        center: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            gap: spacing.xs,
        },
        errorText: {
            ...textStyles(colors).caption,
            color: colors.status.error,
            textAlign: 'center',
        },
        noDataText: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
    })
);
