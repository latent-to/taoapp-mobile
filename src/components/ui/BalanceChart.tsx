/**
 * The balance line, in both modes.
 *
 * Both screens mount this one chart, so a series has one shape and one way of following a
 * finger. Lite mounts it only while its card is open, which is why the canvas underneath is
 * affordable there at all.
 *
 * What a finger does to it is the point of the component, and it is deliberately careful:
 *
 * - The point under the thumb is found by halving a sorted series, not by walking it. A
 *   scan would run the whole array on every frame of every drag.
 * - React hears about a new point, never about a new frame. The reaction fires each frame
 *   the finger moves; only a change of point crosses back.
 * - The tick follows the same rule and a floor besides. One per frame is not a series of
 *   taps, it is a buzz.
 */
import React, { useCallback, useRef, useState } from 'react';
import { CartesianChart, useChartPressState } from 'victory-native';
import type { SkFont } from '@shopify/react-native-skia';
import { useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { ChartAxisLabels, xAxisLabelSpace } from '@/src/components/ui/ChartAxisLabels';
import { ChartIndicator } from '@/src/components/ui/ChartIndicator';
import { MorphingLine, type MorphingEnd } from '@/src/components/ui/MorphingLine';
import { useTheme } from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';

/** Extends the record shape victory-native requires of its rows. */
export interface BalanceChartPoint extends Record<string, unknown> {
    /** What the x axis is plotted against — a timestamp, sorted ascending. */
    x: number;
    price: number;
    timestamp: number;
}

interface BalanceChartProps {
    data: BalanceChartPoint[];
    /** Colours the line and the dot. */
    isPositive: boolean;
    domain?: { x?: [number, number]; y?: [number, number] };
    /**
     * Axis labels, when the host wants them: a Skia font plus the two formatters. Null
     * keeps the canvas bare. The chart itself never decides label text — the host knows
     * the display currency and the time window; this component only draws.
     */
    axis?: {
        font: SkFont | null;
        formatXLabel: (timestamp: number) => string;
        formatYLabel: (value: number) => string;
        /**
         * Exact Y tick positions, when the host wants labels on particular values —
         * round rungs inside its fitted scale. Without a domain prop these also become
         * the Y domain, so the ticks are always on-canvas. Omitted: 3 generated ticks.
         */
        yTickValues?: number[];
        /**
         * Exact X tick positions. The line runs edge to edge, so ticks must sit in
         * from the sides or their centred labels get sliced at the canvas boundary.
         * A host passing these must pin the x domain too, or the ticks become it.
         */
        xTickValues?: number[];
    } | null;
    /** The point under the finger, or null the moment it lifts. */
    onScrub: (point: BalanceChartPoint | null) => void;
    /**
     * Drawn at the end of the line while nothing is being scrubbed — on the line's end
     * through every morph.
     */
    endMarker?: (end: MorphingEnd, color: string) => React.ReactNode;
    /**
     * The window's opening value — the level the header's change is counted from —
     * drawn as a dashed line under the data. Null when the header names no change.
     */
    baseline?: number | null;
}

/** A tick per frame is a buzz; this is far below a delay and far above a blur. */
const MIN_HAPTIC_INTERVAL_MS = 40;

// Memoised: a finger scrubbing the line re-renders the screen around it, not the chart.
export const BalanceChart = React.memo(function BalanceChart({
    data,
    isPositive,
    domain,
    axis = null,
    onScrub,
    endMarker,
    baseline = null,
}: BalanceChartProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    // The line read against its opening value: gain above it, loss below (MorphingLine).
    const baselineSplit = { above: colors.trend.up, below: colors.trend.down };
    const { state: pressState } = useChartPressState({ x: 0, y: { price: 0 } });
    // The stroke seeds, as the split line's own colours: the dot at its end never differs.
    const lineColor = isPositive ? colors.trend.up : colors.trend.down;

    const lastIndex = useSharedValue(-1);
    const lastHapticAt = useSharedValue(0);
    // State, not a ref: the chart is memoised, so only a render it asked for can hide or
    // restore the end marker. Setting the same value bails, so this renders at a scrub's
    // start and end, never per point.
    const [scrubbing, setScrubbing] = useState(false);

    // Held in a ref so the reaction, rebuilt only when the series changes, never calls a
    // handler from a render that has already gone.
    const onScrubRef = useRef(onScrub);
    onScrubRef.current = onScrub;
    const report = useCallback(
        (index: number) => {
            setScrubbing(index >= 0);
            onScrubRef.current(index >= 0 ? (data[index] ?? null) : null);
        },
        [data]
    );

    useAnimatedReaction(
        () => ({
            isActive: pressState.isActive.value,
            xValue: pressState.x.value.value,
        }),
        ({ isActive, xValue }) => {
            if (!isActive || data.length === 0) {
                if (lastIndex.value === -1) return;
                lastIndex.value = -1;
                scheduleOnRN(report, -1);
                return;
            }

            // Halving a sorted series: the same answer as a scan, without touching every
            // point on every frame of the drag.
            let low = 0;
            let high = data.length - 1;
            while (high - low > 1) {
                const middle = (low + high) >> 1;
                if (data[middle].x <= xValue) low = middle;
                else high = middle;
            }
            const index =
                Math.abs(data[low].x - xValue) <= Math.abs(data[high].x - xValue) ? low : high;

            if (index === lastIndex.value) return;
            lastIndex.value = index;
            scheduleOnRN(report, index);

            const now = Date.now();
            if (now - lastHapticAt.value < MIN_HAPTIC_INTERVAL_MS) return;
            lastHapticAt.value = now;
            scheduleOnRN(Haptics.selectionAsync);
        },
        [data, report]
    );

    return (
        <CartesianChart
            chartPressState={pressState}
            yKeys={['price']}
            data={data}
            xKey="x"
            domain={domain}
            /** Breathing room, not overshoot insurance: the curve below never leaves
             * its data, so this only keeps the stroke off the canvas edge. */
            padding={{
                top: 10,
                bottom: 10 + xAxisLabelSpace(axis?.font ?? null),
                left: 0,
                right: 0,
            }}
            /* Labels only — no frame, no grid. The values themselves are the quiet
             * furniture; boxes around them are noise. No font here on purpose: the
             * library only computes the ticks, and ChartAxisLabels draws the figures
             * OVER the line, inset so it runs the full container width. */
            xAxis={
                axis?.font
                    ? {
                          lineColor: 'transparent',
                          ...(axis.xTickValues?.length
                              ? {
                                    tickValues: axis.xTickValues,
                                    // Matching count, or the chart downsamples the list.
                                    tickCount: axis.xTickValues.length,
                                }
                              : { tickCount: 3 }),
                      }
                    : { lineColor: 'transparent', tickCount: 0 }
            }
            yAxis={[
                axis?.font
                    ? {
                          lineColor: 'transparent',
                          labelPosition: 'inset',
                          ...(axis.yTickValues?.length
                              ? {
                                    tickValues: axis.yTickValues,
                                    // Matching count, or the chart downsamples the list.
                                    tickCount: axis.yTickValues.length,
                                }
                              : { tickCount: 3 }),
                      }
                    : { lineColor: 'transparent', tickCount: 0 },
            ]}
            frame={{ lineWidth: 0 }}
            // Layers: the line, then its figures, then the finger's line — always on top.
            renderOutside={({ chartBounds, xTicks, yTicks, xScale, yScale }) => (
                <>
                    {axis ? (
                        <ChartAxisLabels
                            font={axis.font}
                            color={colors.text.tertiary}
                            backgroundColor={colors.background.primary}
                            radius={layout.radius.control}
                            xTicks={xTicks}
                            yTicks={yTicks}
                            xScale={xScale}
                            yScale={yScale}
                            chartBounds={chartBounds}
                            formatX={axis.formatXLabel}
                            formatY={axis.formatYLabel}
                        />
                    ) : null}
                    <ChartIndicator
                        pressState={pressState}
                        chartBounds={chartBounds}
                        lineColor={colors.text.tertiary}
                        dotColor={lineColor}
                        split={
                            baseline !== null
                                ? { ...baselineSplit, baselineY: yScale(baseline) ?? 0 }
                                : undefined
                        }
                    />
                </>
            )}
        >
            {({ points, chartBounds, yScale }) => (
                /* monotone, not natural (MorphingLine draws CHART_CURVE's monotoneX): a
                 * natural spline overshoots the peaks it joins, and on sparse 24H data the
                 * overshoot beats the canvas padding and is sliced flat at the edge. A
                 * monotone curve stays inside its readings — smooth, and never taller than
                 * the truth. */
                <MorphingLine
                    baselineColor={colors.chart.baseline}
                    points={points.price}
                    chartBounds={chartBounds}
                    color={lineColor}
                    strokeWidth={2}
                    baselineY={baseline !== null ? (yScale(baseline) ?? null) : null}
                    split={baselineSplit}
                    endMarker={
                        !scrubbing && endMarker ? end => endMarker(end, lineColor) : undefined
                    }
                />
            )}
        </CartesianChart>
    );
});
