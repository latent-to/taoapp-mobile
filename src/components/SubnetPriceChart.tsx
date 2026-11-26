import { groupThousands } from '@/src/lib/group-thousands';
import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, View, TouchableOpacity } from 'react-native';
import { Circle, useFont } from '@shopify/react-native-skia';
import * as Haptics from 'expo-haptics';
import { CartesianChart, useChartPressState } from 'victory-native';
import {
    Easing,
    useAnimatedReaction,
    useDerivedValue,
    useSharedValue,
    withRepeat,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { HistoricalTaoUsdPrice } from '@/src/types/api';
import {
    amountFigures,
    chartAxisFontSize,
    ColorPalette,
    type ModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    getPriceChartStats,
    getPriceChartYDomain,
    formatScrubbedMoment,
    stripNarrowSpaces,
} from '@/src/lib/chart-utils';
import { LoadingSpinner } from '@/src/components/LoadingSpinner';
import { ChartAxisLabels, xAxisLabelSpace } from '@/src/components/ui/ChartAxisLabels';
import { ChartIndicator } from '@/src/components/ui/ChartIndicator';
import { HeldFigure } from '@/src/components/ui/HeldFigure';
import { useLongHold } from '@/src/hooks/useLongHold';
import { useAlphaPrices } from '@/src/contexts/AlphaPricesContext';
import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { fiatPerTaoNumber } from '@/src/lib/currency-preference';
import { currencySwitchLabel, formatFiatParts, type FiatMeta } from '@/src/lib/fiat-currencies';
import { MorphingLine } from '@/src/components/ui/MorphingLine';
import { SecondaryButtonGroup } from '@/src/components/ui/SecondaryButton';
import { RangeTrack } from '@/src/components/ui/RangeTrack';
import { memoStyles } from '@/src/theme/styles-cache';
import { AmountText } from '@/src/components/ui/AmountText';
import { FigureText } from '@/src/components/ui/FigureText';
import { useFontScale } from '@/src/hooks/useFontScale';

export type SubnetChartRange = '1D' | '1W' | '1M' | '6M' | 'ALL';

interface ChartDataPoint extends Record<string, unknown> {
    x: number;
    price: number;
    timestamp: number;
}

interface SubnetPriceChartProps {
    data: HistoricalTaoUsdPrice[];
    loading: boolean;
    /**
     * The chart on screen is the previous range's, held while the next one loads: its
     * line stays (quiet) to morph into the new one, and nothing on it is read as current.
     */
    holding?: boolean;
    netuid: number;
    currentPriceFallback: number;
    range: SubnetChartRange;
    onRangeChange: (range: SubnetChartRange) => void;
    isUsdMode: boolean;
    taoUsdPrice: number;
    /** Flips the display currency. Omit where the network has no USD price. */
    onToggleCurrency?: () => void;
}

const RANGE_BUTTONS: Array<{ label: string; value: string }> = [
    { label: '1D', value: '1D' },
    { label: '1W', value: '1W' },
    { label: '1M', value: '1M' },
    { label: '6M', value: '6M' },
    { label: 'ALL', value: 'ALL' },
];

function PulsingDot({
    x,
    y,
    color,
}: {
    x: SharedValue<number>;
    y: SharedValue<number>;
    color: string;
}) {
    const scale = useSharedValue(1);

    React.useEffect(() => {
        scale.value = withRepeat(
            withTiming(1.5, { duration: 1000, easing: Easing.inOut(Easing.ease) }),
            -1,
            true
        );
    }, [scale]);

    const animatedRadius = useDerivedValue(() => 4 * scale.value);
    const animatedOpacity = useDerivedValue(() => 1 - (scale.value - 1) / 0.5);

    return (
        <>
            <Circle cx={x} cy={y} r={animatedRadius} color={color} opacity={animatedOpacity} />
            <Circle cx={x} cy={y} r={4} color={color} />
        </>
    );
}

/**
 * Every price this header shows — headline, range scale and the chart's own axis —
 * goes through this one function, so the denominations cannot diverge and one block
 * never reads in two currencies at once. (The axis only sheds trailing zeros from
 * what this returns.)
 *
 * USD figures use TODAY's tao/usd rate, for historical points too — the backend keeps
 * no rate history, so "$ then" is unknowable here; the τ reading is the true record.
 */
export function formatChartPrice(
    value: number,
    isUsdMode: boolean,
    taoUsdPrice: number,
    fiat: FiatMeta,
    fxNumber: number | null
): string {
    const perTao = isUsdMode ? fiatPerTaoNumber(taoUsdPrice, fxNumber) : null;
    return perTao !== null
        ? formatFiatParts(groupThousands((value * perTao).toFixed(4)), fiat)
        : `${groupThousands(value.toFixed(6))} τ`;
}

/**
 * "0.032300 τ" → "0.0323 τ": an axis label carries no trailing zeros of information,
 * whatever suffix the denomination wears.
 */
const trimAxisZeros = (formatted: string): string =>
    formatted.replace(/(\.\d*?)0+(?=\D*$)/, '$1').replace(/\.(?=\D*$)/, '');

/** The same value in the other denomination — the second, quieter line. */
function formatCounterpartPrice(
    value: number,
    isUsdMode: boolean,
    taoUsdPrice: number,
    fiat: FiatMeta,
    fxNumber: number | null
): string | null {
    const perTao = fiatPerTaoNumber(taoUsdPrice, fxNumber);
    if (perTao === null) return null;
    // Suffix form, matching how the headline writes τ — one symbol convention per block.
    return isUsdMode
        ? `${groupThousands(value.toFixed(6))} τ`
        : formatFiatParts(groupThousands((value * perTao).toFixed(4)), fiat);
}

/** The narrowest scale, as a share of the price: a flat series still gets a height. */
const SUBNET_CHART_MIN_RANGE_RATIO = 0.001;

/** The longest stretch whose axis is labelled in hours: a day, and a margin for its edges. */
const HOURS_LABEL_SPAN_MS = 36 * 60 * 60 * 1000;

/** A tick per frame is a buzz; this is far below a delay and far above a blur. */
const MIN_HAPTIC_INTERVAL_MS = 40;

export function SubnetPriceChart({
    data,
    loading,
    holding = false,
    netuid,
    currentPriceFallback,
    range,
    onRangeChange,
    isUsdMode,
    taoUsdPrice,
    onToggleCurrency,
}: SubnetPriceChartProps) {
    const { colors } = useTheme();
    // The line read against its opening value: gain above it, loss below (MorphingLine).
    const baselineSplit = { above: colors.trend.up, below: colors.trend.down };
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { chainAlphaPrices } = useAlphaPrices();
    const { fxNumber, meta: fiat } = useFiatCurrency();
    const { state: pressState } = useChartPressState({ x: 0, y: { price: 0 } });
    const chartData = useMemo<ChartDataPoint[]>(
        () =>
            data.map(item => ({
                x: item.time_window_unix_ms,
                price: item.close,
                timestamp: item.time_window_unix_ms,
            })),
        [data]
    );
    const [selectedPoint, setSelectedPoint] = useState<ChartDataPoint | null>(null);

    /* The balance charts' axis furniture, verbatim: mono digits at caption size,
     * labels only — no frame, no grid (TaoPriceChart carries the same block). */
    const fontScale = useFontScale();
    const axisFont = useFont(
        require('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf'),
        chartAxisFontSize(fontScale)
    );

    /* The line runs edge to edge, so time ticks sit in from the sides — a label
     * centred on the canvas boundary is sliced in half. */
    const timeTicks = useMemo<number[] | undefined>(() => {
        if (chartData.length < 2) return undefined;
        const first = chartData[0].x;
        const span = chartData[chartData.length - 1].x - first;
        return [first + span * 0.1, first + span * 0.5, first + span * 0.9];
    }, [chartData]);

    // Labels follow the line on screen, not the period picked: a line held while the next
    // period loads keeps the labels it is drawn against. A day of points reads in hours.
    const showsHours =
        chartData.length > 1 &&
        chartData[chartData.length - 1].x - chartData[0].x <= HOURS_LABEL_SPAN_MS;
    const formatXTick = (timestamp: number): string => {
        const date = new Date(timestamp);
        const label = showsHours
            ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
        return stripNarrowSpaces(label);
    };

    // The axis reads through the headline's own formatter — see formatChartPrice.
    const formatYTick = (value: number): string =>
        trimAxisZeros(formatChartPrice(value, isUsdMode, taoUsdPrice, fiat, fxNumber));

    const lastScrubIndex = useSharedValue(-1);
    const lastHapticAt = useSharedValue(0);
    useAnimatedReaction(
        () => ({ isActive: pressState.isActive.value, xValue: pressState.x.value.value }),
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

    const priceStats = useMemo(
        () =>
            getPriceChartStats(
                chartData.map(point => point.price),
                currentPriceFallback,
                {
                    lows: data.map(item => item.low),
                    highs: data.map(item => item.high),
                }
            ),
        [chartData, currentPriceFallback, data]
    );

    const domain = useMemo(
        // The scale fits the period, as price charts do everywhere: the line fills the
        // height however small the move, and the header's change tells its size. The floor
        // only keeps a flat series drawable; the headroom is half the usual, so the line,
        // not air, fills the space under the header.
        () =>
            getPriceChartYDomain(
                chartData.map(point => point.price),
                { minRangeRatio: SUBNET_CHART_MIN_RANGE_RATIO, paddingRatio: 0.05 }
            ),
        [chartData]
    );
    // Nothing on a held chart is read: no scrub figures from the range on its way out.
    const shownPoint = holding ? null : selectedPoint;
    const longHold = useLongHold(holding);
    // The price now is the pool's chain price (the same on every range, so a held range never
    // shows its own last candle as "now"); until the chain first answers, the last candle.
    // Its latest read stays until the next lands — trade freshness is no gate for a figure
    // on show, and dropping it there would make the header jump to a candle mid-range.
    const chainPriceRao = chainAlphaPrices?.[String(netuid)];
    const currentPrice = chainPriceRao ? Number(chainPriceRao) / 1e9 : priceStats.currentPrice;
    const pointPrice = shownPoint?.price ?? currentPrice;
    const selectedChange =
        priceStats.firstPrice === 0
            ? 0
            : ((pointPrice - priceStats.firstPrice) / priceStats.firstPrice) * 100;
    const selectedDirection =
        pointPrice > priceStats.firstPrice
            ? 'up'
            : pointPrice < priceStats.firstPrice
              ? 'down'
              : 'flat';
    const directionColor =
        selectedDirection === 'up'
            ? colors.trend.upText
            : selectedDirection === 'down'
              ? colors.trend.downText
              : colors.text.tertiary;
    const lineColor =
        priceStats.direction === 'up'
            ? colors.trend.up
            : priceStats.direction === 'down'
              ? colors.trend.down
              : colors.text.tertiary;

    /* What actually renders, not what the toggle is set to: with a dead tao/usd feed
     * every formatter falls back to τ, and the toggle must say so rather than promise
     * a fiat it is not showing. */
    const usdShown = isUsdMode && fiatPerTaoNumber(taoUsdPrice, fxNumber) !== null;
    const headlinePrice =
        chartData.length === 0
            ? '—'
            : formatChartPrice(pointPrice, isUsdMode, taoUsdPrice, fiat, fxNumber);

    return (
        <View style={s.container}>
            <TouchableOpacity
                style={[s.priceDisplay, s.priceDisplayLite]}
                onPress={onToggleCurrency}
                disabled={!onToggleCurrency}
                activeOpacity={0.7}
                accessibilityRole={onToggleCurrency ? 'button' : undefined}
                accessibilityLabel={
                    onToggleCurrency
                        ? // The label replaces the child text for screen readers, so the
                          // price itself must ride along or it is unreadable by ear.
                          `Price ${headlinePrice}. ${currencySwitchLabel(usdShown, fiat)}`
                        : undefined
                }
            >
                <View style={s.priceHeaderRow}>
                    <FigureText
                        value={headlinePrice}
                        fontSize={typography.fontSize.xxxl}
                        style={s.priceText}
                        fit
                    />
                    {chartData.length > 0 && (
                        // The next range's change: the old one stays in place, and only a
                        // slow range covers it with a skeleton of its exact size.
                        <HeldFigure held={longHold}>
                            <Text style={[s.priceChange, { color: directionColor }]}>
                                {selectedDirection === 'up' ? '+' : ''}
                                {selectedChange.toFixed(2)}%
                            </Text>
                        </HeldFigure>
                    )}
                </View>
                {chartData.length > 0 &&
                    formatCounterpartPrice(pointPrice, isUsdMode, taoUsdPrice, fiat, fxNumber) !==
                        null && (
                        <AmountText style={s.counterpartPrice}>
                            {formatCounterpartPrice(
                                pointPrice,
                                isUsdMode,
                                taoUsdPrice,
                                fiat,
                                fxNumber
                            )}
                        </AmountText>
                    )}
                {/* One slot, two tenants: scrubbing shows the moment under the finger,
                        rest shows the period's Low/High. Same face, same offset, same height —
                        the swap moves nothing else. */}
                {chartData.length > 0 && (
                    <View style={s.priceRangeRow}>
                        {shownPoint ? (
                            <Text style={s.selectedTimestamp}>
                                {formatScrubbedMoment(shownPoint.timestamp)}
                            </Text>
                        ) : (
                            // The period's Low/High belong to the range on its way in.
                            <HeldFigure held={holding}>
                                <RangeTrack
                                    low={priceStats.observedLow}
                                    high={priceStats.observedHigh}
                                    formatValue={value =>
                                        formatChartPrice(
                                            value,
                                            isUsdMode,
                                            taoUsdPrice,
                                            fiat,
                                            fxNumber
                                        )
                                    }
                                />
                            </HeldFigure>
                        )}
                    </View>
                )}
            </TouchableOpacity>

            <View style={s.chartContainer}>
                {loading ? (
                    <View style={s.centeredState}>
                        <LoadingSpinner size={24} />
                    </View>
                ) : chartData.length > 0 && domain ? (
                    <>
                        <CartesianChart
                            // A held chart is not read: no scrub on the range on its way out.
                            chartPressState={holding ? undefined : pressState}
                            yKeys={['price']}
                            data={chartData}
                            xKey="x"
                            // Room under the plot for the X figures the overlay draws.
                            padding={{ bottom: xAxisLabelSpace(axisFont) }}
                            domain={{
                                // Explicit time ticks would otherwise become the x
                                // domain, so it is pinned (as in TaoPriceChart).
                                ...(chartData.length > 1 && {
                                    x: [chartData[0].x, chartData[chartData.length - 1].x] as [
                                        number,
                                        number,
                                    ],
                                }),
                                y: [domain.domainLow, domain.domainHigh],
                            }}
                            // No font here on purpose: the library only computes the
                            // ticks, and ChartAxisLabels draws the figures OVER the line.
                            xAxis={{
                                lineColor: 'transparent',
                                // One candle has no span to label: generated ticks around
                                // it would sit half off the canvas.
                                ...(timeTicks
                                    ? { tickValues: timeTicks, tickCount: timeTicks.length }
                                    : { tickCount: 0 }),
                            }}
                            yAxis={[
                                { lineColor: 'transparent', labelPosition: 'inset', tickCount: 3 },
                            ]}
                            frame={{ lineWidth: 0 }}
                            // Layers: the line, then its figures, then the finger's line —
                            // always on top. A held chart keeps the figures of the line it holds.
                            renderOutside={({ chartBounds, xTicks, yTicks, xScale, yScale }) => (
                                <>
                                    <ChartAxisLabels
                                        font={axisFont}
                                        color={colors.text.tertiary}
                                        backgroundColor={colors.background.primary}
                                        radius={layout.radius.control}
                                        xTicks={xTicks}
                                        yTicks={yTicks}
                                        xScale={xScale}
                                        yScale={yScale}
                                        chartBounds={chartBounds}
                                        formatX={formatXTick}
                                        formatY={formatYTick}
                                    />
                                    <ChartIndicator
                                        pressState={pressState}
                                        chartBounds={chartBounds}
                                        lineColor={colors.text.tertiary}
                                        dotColor={lineColor}
                                        split={
                                            chartData.length > 1 && !holding
                                                ? {
                                                      ...baselineSplit,
                                                      baselineY: yScale(priceStats.firstPrice) ?? 0,
                                                  }
                                                : undefined
                                        }
                                    />
                                </>
                            )}
                        >
                            {({ points, chartBounds, yScale }) => (
                                <MorphingLine
                                    baselineColor={colors.chart.baseline}
                                    points={points.price}
                                    chartBounds={chartBounds}
                                    color={lineColor}
                                    strokeWidth={2}
                                    // The level the header's change is counted from.
                                    baselineY={
                                        chartData.length > 1
                                            ? (yScale(priceStats.firstPrice) ?? null)
                                            : null
                                    }
                                    dimmed={holding}
                                    split={baselineSplit}
                                    endMarker={
                                        shownPoint === null
                                            ? end => (
                                                  <PulsingDot
                                                      x={end.x}
                                                      y={end.y}
                                                      color={lineColor}
                                                  />
                                              )
                                            : undefined
                                    }
                                />
                            )}
                        </CartesianChart>
                    </>
                ) : (
                    <View style={s.centeredState}>
                        <Text style={s.noDataText}>No data available</Text>
                    </View>
                )}
            </View>

            <SecondaryButtonGroup
                buttons={RANGE_BUTTONS}
                activeValue={range}
                onValueChange={value => onRangeChange(value as SubnetChartRange)}
            />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // No air of its own below the range buttons: the page's section gap is the step
        // to what follows, as after every other section.
        container: {},
        priceDisplay: {
            paddingTop: spacing.md,
            paddingBottom: spacing.sm,
            gap: spacing.xs,
        },
        priceDisplayLite: {},
        priceHeaderRow: {
            flexDirection: 'row',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: spacing.md,
        },
        priceText: {
            flexShrink: 1,
        },
        priceChange: {
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.base,
        },
        selectedTimestamp: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        counterpartPrice: {
            ...amountFigures,
            fontSize: typography.fontSize.sm,
            color: colors.text.secondary,
        },
        priceRangeRow: {
            // A block, not a row: the track fills the header's width and its own labels
            // hold the two edges.
            marginTop: spacing.sm,
        },
        // The canvas starts right under the header's own bottom step.
        chartContainer: {
            // The range buttons sit as far under the canvas as on Wallet: 8pt.
            paddingBottom: spacing.sm,

            // The time axis row lives inside this height; the canvas keeps its 160.
            height: 168,
            position: 'relative',
        },
        centeredState: {
            // The chart's height exactly, so loading and data never jump.
            height: 168,
            justifyContent: 'center',
            alignItems: 'center',
        },
        noDataText: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
        },
    })
);
