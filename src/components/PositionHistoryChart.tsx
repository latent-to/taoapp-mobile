import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { CartesianChart, useChartPressState } from 'victory-native';
import { useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import {
    alpha,
    useTheme,
    spacing,
    textStyles,
    typography,
    ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { HistoricalStakeInfo } from '@/src/types/api';
import {
    parseUTCTimestamp,
    getFilterCutoffTime,
    roundTimestamp,
    type TimeRange,
    formatScrubbedMoment,
} from '@/src/lib/chart-utils';
import { SecondaryButtonGroup } from './ui/SecondaryButton';
import { ChartIndicator } from './ui/ChartIndicator';
import { MorphingLine } from './ui/MorphingLine';
import { InlineSegmented } from './ui/InlineSegmented';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { historyUnavailable } from '@/src/backendless/wording';
import { memoStyles } from '@/src/theme/styles-cache';
import { positionChartHeadline } from '@/src/lib/position-sheet-values';
import type { FiatMeta } from '@/src/lib/fiat-currencies';
import { FigureText } from '@/src/components/ui/FigureText';
import { offers } from '@/src/backendless/features';

type DisplayMode = 'stake' | 'tao' | 'usd';

interface ChartDataPoint extends Record<string, unknown> {
    x: number;
    price: number;
    timestamp: number;
}

interface PositionHistoryChartProps {
    historicalData: HistoricalStakeInfo[];
    /** The live figures, already stated from rao (position-sheet-values); null when unknown. */
    currentStakeText: string;
    currentTaoText: string | null;
    currentUsdText: string | null;
    fiat: FiatMeta;
    /** USD→currency multiplier for the backend's dollar series; null with no rate. */
    fxNumber: number | null;
    /** False while the USD price is loading or dead: the header says so instead of $0.00. */
    usdAvailable?: boolean;
    valuationAvailable?: boolean;
    /** What the stake is counted in — the subnet's own glyph, or τ for Root. */
    stakeUnit?: string;
    /** Root's stake is TAO itself, so its chart offers only TAO and the fiat. */
    isRoot?: boolean;
}

/**
 * A position's history: the value header with the stake/TAO/USD toggle, the change
 * badge, the pressable line chart and the 1W/1M/3M range group. Shared by the Pro
 * position sheet and the Lite asset sheet, so both draw the very same chart.
 */
/** What each chart mode is called aloud; the visible labels are abbreviations. */
const displayModeLabels = (fiat: FiatMeta): Record<DisplayMode, string> => ({
    stake: 'Show stake amount',
    tao: 'Show TAO value',
    usd: `Show ${fiat.code.toUpperCase()} value`,
});

/** A tick per frame is a buzz; this is far below a delay and far above a blur. */
const MIN_HAPTIC_INTERVAL_MS = 40;

export function PositionHistoryChart({
    historicalData,
    currentStakeText,
    currentTaoText,
    currentUsdText,
    fiat,
    fxNumber,
    usdAvailable = true,
    valuationAvailable = true,
    stakeUnit = 'α',
    isRoot = false,
}: PositionHistoryChartProps) {
    const { colors } = useTheme();
    // The line read against its opening value: gain above it, loss below (MorphingLine).
    const baselineSplit = { above: colors.trend.up, below: colors.trend.down };
    const layout = useModeLayout();
    const { capabilities, profile } = useNetwork();
    // The picked range wins; until the user picks, the data decides: a position with
    // history deeper than a day opens on the week, a fresh one on the only day it has.
    const [pickedRange, setPickedRange] = useState<TimeRange | null>(null);
    const defaultRange = useMemo<TimeRange>(() => {
        const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
        return historicalData.some(item => parseUTCTimestamp(item.timestamp) < dayAgo)
            ? '1W'
            : '1D';
    }, [historicalData]);
    const timeRange = pickedRange ?? defaultRange;
    const [displayMode, setDisplayMode] = useState<DisplayMode>('stake');
    // No network dollar price, or no exchange rate for the chosen currency — either way
    // the fiat series cannot be built honestly, and the mode falls back to τ. Root has no
    // stake mode at all: it opens on τ.
    const fiatOffered = offers(capabilities, 'usd') && fxNumber !== null;
    const effectiveDisplayMode =
        (displayMode === 'usd' && !fiatOffered) || (displayMode === 'stake' && isRoot)
            ? 'tao'
            : displayMode;
    const [selectedPoint, setSelectedPoint] = useState<ChartDataPoint | null>(null);

    const { state: pressState } = useChartPressState({ x: 0, y: { price: 0 } });

    const chartData = useMemo<ChartDataPoint[]>(() => {
        if (historicalData.length === 0) return [];

        const cutoffTime = getFilterCutoffTime(timeRange);
        const byTimestamp = new Map<number, number>();
        const excludeRecentDataCutoff = Date.now() - 60 * 60 * 1000;

        historicalData.forEach(item => {
            const itemTime = parseUTCTimestamp(item.timestamp);

            if (itemTime > excludeRecentDataCutoff) return;

            if (itemTime >= cutoffTime) {
                let value: number;
                switch (effectiveDisplayMode) {
                    case 'stake':
                        value = item.stake || 0;
                        break;
                    case 'usd':
                        // The backend's dollar series restated at today's rate — the same
                        // honest approximation the subnet chart makes. The mode above is
                        // gated on the rate, so it is present here.
                        value = (item.value_usd || 0) * (fxNumber as number);
                        break;
                    case 'tao':
                    default:
                        value = item.value_tao || 0;
                        break;
                }
                const roundedTime = roundTimestamp(itemTime, 5);
                const current = byTimestamp.get(roundedTime) || 0;
                byTimestamp.set(roundedTime, current + value);
            }
        });

        return Array.from(byTimestamp.entries())
            .map(([timestamp, value]) => ({
                x: timestamp,
                price: value,
                timestamp: timestamp,
            }))
            .sort((a, b) => a.x - b.x);
    }, [historicalData, effectiveDisplayMode, timeRange, fxNumber]);

    const lastScrubIndex = useSharedValue(-1);
    const lastHapticAt = useSharedValue(0);
    useAnimatedReaction(
        () => ({
            isActive: pressState.isActive.value,
            xValue: pressState.x.value.value,
        }),
        ({ isActive, xValue }) => {
            if (!isActive || chartData.length === 0) {
                // Always reset: a re-committed null is free, a missed reset sticks.
                lastScrubIndex.value = -1;
                scheduleOnRN(setSelectedPoint, null);
                return;
            }

            let closestIndex = 0;
            let minDistance = Math.abs(chartData[0].x - xValue);
            for (let i = 1; i < chartData.length; i++) {
                const distance = Math.abs(chartData[i].x - xValue);
                if (distance < minDistance) {
                    minDistance = distance;
                    closestIndex = i;
                }
            }

            // One commit and at most one click per crossed point, never per drag frame.
            if (closestIndex === lastScrubIndex.value) return;
            lastScrubIndex.value = closestIndex;
            scheduleOnRN(setSelectedPoint, chartData[closestIndex]);
            const now = Date.now();
            if (now - lastHapticAt.value < MIN_HAPTIC_INTERVAL_MS) return;
            lastHapticAt.value = now;
            scheduleOnRN(Haptics.selectionAsync);
        },
        [chartData]
    );

    const priceStats = useMemo(() => {
        if (chartData.length === 0) {
            return { firstPrice: 0, changePercent: 0, isPositive: true };
        }

        const firstPoint = chartData[0];
        const lastPoint = chartData[chartData.length - 1];
        const priceChange = lastPoint.price - firstPoint.price;
        const priceChangePercent =
            firstPoint.price !== 0 ? (priceChange / firstPoint.price) * 100 : 0;

        return {
            firstPrice: firstPoint.price,
            changePercent: priceChangePercent,
            isPositive: priceChange >= 0,
        };
    }, [chartData]);

    const yDomain = useMemo<[number, number] | undefined>(() => {
        if (chartData.length === 0) return undefined;

        const prices = chartData.map(d => d.price);
        const minPrice = Math.min(...prices);
        const maxPrice = Math.max(...prices);
        const range = maxPrice - minPrice;
        const padding = range * 0.1;

        return [minPrice - padding, maxPrice + padding];
    }, [chartData]);

    const xDomain = useMemo<[number, number] | undefined>(() => {
        if (chartData.length === 0) return undefined;

        const timestamps = chartData.map(d => d.x);
        const minTime = Math.min(...timestamps);
        const maxTime = Math.max(...timestamps);
        return [minTime, maxTime];
    }, [chartData]);

    const trendColor = priceStats.isPositive ? colors.status.success : colors.status.error;

    const headline = positionChartHeadline({
        hasData: chartData.length > 0,
        scrubbedValue: selectedPoint ? selectedPoint.price : null,
        mode: effectiveDisplayMode,
        usdAvailable,
        valuationAvailable,
        stakeText: currentStakeText,
        taoText: currentTaoText,
        usdText: currentUsdText,
        stakeUnit,
        fiat,
    });

    return (
        <View style={styles(colors, layout).chartSection}>
            {/* Price and currency toggle row */}
            <View style={styles(colors, layout).chartHeader}>
                <FigureText value={headline} fontSize={typography.fontSize.xxl} />
                <InlineSegmented<DisplayMode>
                    options={(
                        [
                            ...(isRoot ? [] : ['stake']),
                            'tao',
                            ...(fiatOffered ? ['usd'] : []),
                        ] as DisplayMode[]
                    ).map(mode => ({
                        value: mode,
                        label:
                            mode === 'stake'
                                ? 'Stake'
                                : mode === 'tao'
                                  ? 'TAO'
                                  : fiat.code.toUpperCase(),
                        accessibilityLabel: displayModeLabels(fiat)[mode],
                    }))}
                    value={effectiveDisplayMode}
                    onChange={setDisplayMode}
                    role="button"
                />
            </View>

            {/* Change percentage and timestamp row - fixed height */}
            <View style={styles(colors, layout).changeRow}>
                {chartData.length > 0 && (
                    <View
                        style={[
                            styles(colors, layout).changeBadge,
                            selectedPoint
                                ? selectedPoint.price >= priceStats.firstPrice
                                    ? styles(colors, layout).changeBadgePositive
                                    : styles(colors, layout).changeBadgeNegative
                                : priceStats.isPositive
                                  ? styles(colors, layout).changeBadgePositive
                                  : styles(colors, layout).changeBadgeNegative,
                        ]}
                    >
                        <Text
                            style={[
                                styles(colors, layout).changeText,
                                selectedPoint
                                    ? selectedPoint.price >= priceStats.firstPrice
                                        ? styles(colors, layout).changeTextPositive
                                        : styles(colors, layout).changeTextNegative
                                    : priceStats.isPositive
                                      ? styles(colors, layout).changeTextPositive
                                      : styles(colors, layout).changeTextNegative,
                            ]}
                        >
                            {selectedPoint
                                ? `${selectedPoint.price >= priceStats.firstPrice ? '+' : ''}${(priceStats.firstPrice !== 0 ? ((selectedPoint.price - priceStats.firstPrice) / priceStats.firstPrice) * 100 : 0).toFixed(2)}%`
                                : `${priceStats.isPositive ? '+' : ''}${priceStats.changePercent.toFixed(2)}%`}
                        </Text>
                    </View>
                )}
                <Text style={styles(colors, layout).timestampText}>
                    {selectedPoint ? formatScrubbedMoment(selectedPoint.timestamp) : ' '}
                </Text>
            </View>

            {/* Chart */}
            <View style={styles(colors, layout).chartContainer}>
                {chartData.length > 0 ? (
                    <CartesianChart
                        chartPressState={pressState}
                        yKeys={['price']}
                        data={chartData}
                        xKey="x"
                        domain={yDomain && xDomain ? { y: yDomain, x: xDomain } : undefined}
                        axisOptions={{
                            lineColor: { grid: 'transparent', frame: 'transparent' },
                            labelColor: colors.text.tertiary,
                            tickCount: 0,
                        }}
                        frame={{ lineWidth: 0 }}
                        renderOutside={({ chartBounds, yScale }) => (
                            <ChartIndicator
                                pressState={pressState}
                                chartBounds={chartBounds}
                                lineColor={colors.text.tertiary}
                                dotColor={trendColor}
                                split={
                                    chartData.length > 1
                                        ? {
                                              ...baselineSplit,
                                              baselineY: yScale(priceStats.firstPrice) ?? 0,
                                          }
                                        : undefined
                                }
                            />
                        )}
                    >
                        {({ points, chartBounds, yScale }) => (
                            // monotoneX (MorphingLine draws CHART_CURVE), like the balance
                            // chart: `natural` splines both axes, and uneven sampling then
                            // hooks the line backwards through time at sharp elbows.
                            <MorphingLine
                                baselineColor={colors.chart.baseline}
                                points={points.price}
                                chartBounds={chartBounds}
                                color={trendColor}
                                strokeWidth={2}
                                // The level the change badge is counted from.
                                baselineY={
                                    chartData.length > 1
                                        ? (yScale(priceStats.firstPrice) ?? null)
                                        : null
                                }
                                split={baselineSplit}
                            />
                        )}
                    </CartesianChart>
                ) : (
                    <View style={styles(colors, layout).noDataContainer}>
                        <Text style={styles(colors, layout).noDataText}>
                            {offers(capabilities, 'walletHistory')
                                ? 'No historical data available'
                                : historyUnavailable(profile.id)}
                        </Text>
                    </View>
                )}
            </View>

            {/* Time range selector */}
            <SecondaryButtonGroup
                buttons={[
                    { label: '1D', value: '1D' },
                    { label: '1W', value: '1W' },
                    { label: '1M', value: '1M' },
                    { label: '3M', value: '3M' },
                ]}
                activeValue={timeRange}
                onValueChange={value => setPickedRange(value as TimeRange)}
            />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        chartSection: {
            marginBottom: spacing.md,
        },
        // The toggle wraps under the figure when the two do not fit on one line.
        chartHeader: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            columnGap: spacing.sm,
            rowGap: spacing.xs,
            marginBottom: spacing.xs,
        },
        changeRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: 24,
            marginBottom: spacing.xs,
        },
        changeBadge: {
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.xs,
            borderRadius: layout.radius.control,
        },
        changeBadgePositive: {
            backgroundColor: colors.status.success + alpha.tint,
        },
        changeBadgeNegative: {
            backgroundColor: colors.status.error + alpha.tint,
        },
        changeText: {
            ...textStyles(colors).label,
        },
        changeTextPositive: {
            color: colors.status.success,
        },
        changeTextNegative: {
            color: colors.status.error,
        },
        timestampText: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        chartContainer: {
            height: 160,
            marginTop: spacing.md,
            // The range buttons sit as far under the canvas as on Wallet: 8pt.
            marginBottom: spacing.sm,
        },
        noDataContainer: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
        },
        noDataText: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
    })
);
