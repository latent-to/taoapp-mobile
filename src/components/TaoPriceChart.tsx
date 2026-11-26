import { useFiatCurrency } from '@/src/contexts/FiatCurrencyContext';
import { formatFiatParts } from '@/src/lib/fiat-currencies';
import { groupThousands } from '@/src/lib/group-thousands';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import {
    useTheme,
    spacing,
    textStyles,
    typography,
    ColorPalette,
    type ModeLayout,
    chartAxisFontSize,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { CartesianChart, useChartPressState } from 'victory-native';
import { useFont } from '@shopify/react-native-skia';
import { ChartDot } from '@/src/components/ui/ChartIndicator';
import { useAnimatedReaction, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { HistoricalPriceDataPoint } from '@/src/types';
import type { DateRangeOption } from './DateRangeSelector';
import { SecondaryButtonGroup } from '@/src/components/ui/SecondaryButton';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import * as Haptics from 'expo-haptics';
import { memoStyles } from '@/src/theme/styles-cache';
import { formatChartNumber, formatScrubbedMoment, stripNarrowSpaces } from '@/src/lib/chart-utils';
import { ChartAxisLabels, xAxisLabelSpace } from '@/src/components/ui/ChartAxisLabels';
import { useLongHold } from '@/src/hooks/useLongHold';
import { HeldFigure } from '@/src/components/ui/HeldFigure';
import { useRangeHold } from '@/src/hooks/useRangeHold';
import { MorphingLine } from '@/src/components/ui/MorphingLine';
import { FigureText } from '@/src/components/ui/FigureText';
import { AppButton } from '@/src/components/ui/AppButton';
import { useFontScale } from '@/src/hooks/useFontScale';

interface TaoPriceChartProps {
    data: HistoricalPriceDataPoint[];
    currentPrice?: number;
    /**
     * The change over the picked range: the live price against the range's first
     * point — the same level the dashed opening line marks. Not a 24-hour figure.
     */
    rangeChange?: number;
    rangePercentChange?: number;
    isLoading?: boolean;
    /**
     * The history for this range could not be read. The chart says so in its own place,
     * with the way to ask again — the sheet it sits in stays open.
     */
    onRetry?: () => void;
    selectedRange?: DateRangeOption;
    onRangeChange?: (range: DateRangeOption) => void;
    /** The history for the picked range is on its way (the price itself may be known). */
    historyLoading?: boolean;
    /**
     * Whose history this is — the network scope, not the range. A range on its way may
     * hold the last line drawn for the same owner, never one from another network.
     */
    holdIdentity?: string;
}

const CHART_HEIGHT = 200;

const DATE_RANGE_BUTTONS = [
    { label: '1D', value: '1D' },
    { label: '2W', value: '2W' },
    { label: '1M', value: '1M' },
    { label: '3M', value: '3M' },
    { label: '6M', value: '6M' },
];

/** A tick per frame is a buzz; this is far below a delay and far above a blur. */
const MIN_HAPTIC_INTERVAL_MS = 40;

export function TaoPriceChart({
    data,
    currentPrice,
    rangeChange,
    rangePercentChange,
    isLoading = false,
    onRetry,
    selectedRange = '2W',
    onRangeChange,
    historyLoading = false,
    holdIdentity,
}: TaoPriceChartProps) {
    const { colors } = useTheme();
    // The line read against its opening value: gain above it, loss below (MorphingLine).
    const baselineSplit = { above: colors.trend.up, below: colors.trend.down };
    const { fxNumber, meta: fiat } = useFiatCurrency();
    const layout = useModeLayout();
    const { state, isActive } = useChartPressState({ x: 0, y: { price: 0 } });

    const [scrubbedPrice, setScrubbedPrice] = useState<number | null>(null);
    const [scrubbedTimestamp, setScrubbedTimestamp] = useState<number | null>(null);

    /* The last line drawn, kept for its owner: while the next range loads it stays on
     * the canvas (quiet) and morphs into the new one when that lands (`rangeHold`). */
    const hold = useRangeHold({
        data,
        status: historyLoading ? 'loading' : 'ready',
        identity: holdIdentity ?? '',
        range: selectedRange,
    });
    const holding = hold.holding && currentPrice !== undefined && holdIdentity !== undefined;
    const shownData = holding ? hold.data : data;
    // The range of the line on screen: the held line keeps its own axis labels.
    const shownRange = holding ? hold.range : selectedRange;

    // The feed's dollars restated in the chosen currency at today's rate, once, at the
    // chart's edge — every figure below (axis, headline, change) then speaks it. Without
    // a rate there is no honest money series: the chart shows its empty state, never the
    // dollar figures wearing another currency's sign.
    const chartData = useMemo(
        () =>
            fxNumber === null
                ? []
                : shownData.map(point => ({
                      timestamp: new Date(point.timestamp).getTime(),
                      price: point.price * fxNumber,
                  })),
        [shownData, fxNumber]
    );
    // The line is drawn against its opening level only while the header names that change
    // (and while the held line waits for the next range); the finger's dot follows suit.
    const lineSplits = chartData.length > 1 && (rangePercentChange !== undefined || holding);

    /* The balance charts' axis furniture, verbatim: mono digits at caption size,
     * labels only — no frame, no grid. Fiat values keep the chart's own generated
     * ticks, exactly as the wallet chart does in fiat. */
    const fontScale = useFontScale();
    const axisFont = useFont(
        require('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf'),
        chartAxisFontSize(fontScale)
    );

    /* The line runs edge to edge, so time ticks sit in from the sides — a label
     * centred on the canvas boundary is sliced in half. */
    const timeTicks = useMemo<number[] | undefined>(() => {
        if (chartData.length < 2) return undefined;
        const first = chartData[0].timestamp;
        const span = chartData[chartData.length - 1].timestamp - first;
        return [first + span * 0.1, first + span * 0.5, first + span * 0.9];
    }, [chartData]);

    // Explicit tick values would otherwise become the x domain, so it is pinned here.
    const chartDomain = useMemo(
        () =>
            chartData.length > 1
                ? {
                      x: [chartData[0].timestamp, chartData[chartData.length - 1].timestamp] as [
                          number,
                          number,
                      ],
                  }
                : undefined,
        [chartData]
    );

    const formatXTick = (timestamp: number): string => {
        const date = new Date(timestamp);
        const label =
            shownRange === '1D'
                ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
        return stripNarrowSpaces(label);
    };

    /* "$224.60" → "$224.6": an axis label carries no trailing zeros of information. */
    const trimTrailingZeros = (formatted: string): string =>
        formatted.replace(/(\.\d*?)0+(?=[A-Z]?$)/, '$1').replace(/\.(?=[A-Z]?$)/, '');

    const formatYTick = (value: number): string =>
        value === 0
            ? formatFiatParts('0', fiat)
            : formatFiatParts(trimTrailingZeros(formatChartNumber(value)), fiat);

    const firstPrice = chartData.length > 0 ? chartData[0].price : 0;

    const updateScrubbedValues = useCallback((price: number, timestamp: number) => {
        setScrubbedPrice(price);
        setScrubbedTimestamp(timestamp);
    }, []);

    const lastScrubIndex = useSharedValue(-1);
    const lastHapticAt = useSharedValue(0);
    useAnimatedReaction(
        () => ({ pressed: state.isActive.value, timestamp: state.x.value.value }),
        ({ pressed, timestamp }) => {
            // Only a touch scrubs: a series rebuilt under a resting chart (range, refresh)
            // re-runs this reaction and must not click or commit a point.
            if (!pressed || chartData.length === 0) {
                lastScrubIndex.value = -1;
                return;
            }
            let closestIndex = 0;
            let minDistance = Math.abs(chartData[0].timestamp - timestamp);
            for (let i = 1; i < chartData.length; i++) {
                const distance = Math.abs(chartData[i].timestamp - timestamp);
                if (distance < minDistance) {
                    minDistance = distance;
                    closestIndex = i;
                }
            }
            // The interpolated values move every frame of a drag; the finger's dot snaps
            // per data point — one commit and at most one click per crossed point.
            if (closestIndex === lastScrubIndex.value) return;
            lastScrubIndex.value = closestIndex;
            scheduleOnRN(
                updateScrubbedValues,
                chartData[closestIndex].price,
                chartData[closestIndex].timestamp
            );
            const now = Date.now();
            if (now - lastHapticAt.value < MIN_HAPTIC_INTERVAL_MS) return;
            lastHapticAt.value = now;
            scheduleOnRN(Haptics.selectionAsync);
        },
        [chartData, updateScrubbedValues]
    );

    useEffect(() => {
        if (!isActive) {
            setScrubbedPrice(null);
            setScrubbedTimestamp(null);
        }
    }, [isActive]);

    const displayPrice =
        isActive && scrubbedPrice !== null
            ? scrubbedPrice
            : currentPrice === undefined || fxNumber === null
              ? undefined
              : currentPrice * fxNumber;
    const displayTimestamp = isActive && scrubbedTimestamp !== null ? scrubbedTimestamp : null;

    const getChangeValues = () => {
        if (isActive && scrubbedPrice !== null && firstPrice > 0) {
            const change = scrubbedPrice - firstPrice;
            const percent = (change / firstPrice) * 100;
            return { change, percent };
        }
        return {
            change:
                rangeChange === undefined || fxNumber === null ? undefined : rangeChange * fxNumber,
            percent: rangePercentChange,
        };
    };

    const { change: liveChange, percent: livePercent } = getChangeValues();
    // While the next range loads, the header keeps the change of the line still on screen;
    // only a slow range covers it with a skeleton.
    const longHold = useLongHold(holding);
    const shownChange = useRef<{ change?: number; percent?: number }>({});
    if (!holding) shownChange.current = { change: liveChange, percent: livePercent };
    const displayChange = holding ? shownChange.current.change : liveChange;
    const displayPercent = holding ? shownChange.current.percent : livePercent;
    const isPositive = (displayPercent ?? 0) >= 0;
    const changeColor = isPositive ? colors.trend.upText : colors.trend.downText;

    // What was actually built: without a rate there is no money series to state, however
    // much dollar history arrived.
    const showData = !isLoading && chartData.length > 0;
    // History is here but the chosen currency has no rate yet: said as that, not as a load
    // failure the history's own retry could fix.
    const rateMissing = shownData.length > 0 && fxNumber === null;
    // The price is live while a held range waits; only the range's own change is not.
    const showPrice = showData || holding;

    return (
        <View style={styles(colors, layout).container}>
            {/* Price Header — always rendered, never conditionally mounted */}
            <View style={styles(colors, layout).priceHeader}>
                <Text style={styles(colors, layout).priceLabel} numberOfLines={1}>
                    {displayTimestamp ? formatScrubbedMoment(displayTimestamp) : 'Current Price'}
                </Text>
                {isLoading && !holding ? (
                    <View style={styles(colors, layout).skeletonPriceRow}>
                        <SkeletonBox
                            width={160}
                            height={typography.fontSize.xxxl * 1.2}
                            borderRadius={6}
                        />
                        <SkeletonBox
                            width={64}
                            height={typography.fontSize.xs * 2.4}
                            borderRadius={4}
                        />
                    </View>
                ) : (
                    <View style={styles(colors, layout).priceRow}>
                        <FigureText
                            value={
                                showPrice && displayPrice !== undefined
                                    ? formatFiatParts(
                                          groupThousands(displayPrice.toFixed(fiat.minorUnits)),
                                          fiat
                                      )
                                    : '—'
                            }
                            fontSize={typography.fontSize.xxxl}
                            color={showPrice ? colors.text.primary : colors.text.tertiary}
                            fit
                        />
                        {longHold ? (
                            // The range's change, in its own badge's exact place and size.
                            <HeldFigure held>
                                <View style={styles(colors, layout).changeBadge}>
                                    <Text style={styles(colors, layout).changeText}>+0.00%</Text>
                                </View>
                            </HeldFigure>
                        ) : null}
                        {(showData || (holding && !longHold)) && displayPercent !== undefined && (
                            <View
                                style={[
                                    styles(colors, layout).changeBadge,
                                    {
                                        backgroundColor: isPositive
                                            ? 'rgba(16, 185, 129, 0.15)'
                                            : 'rgba(239, 68, 68, 0.15)',
                                    },
                                ]}
                            >
                                <Text
                                    style={[
                                        styles(colors, layout).changeText,
                                        { color: changeColor },
                                    ]}
                                >
                                    {isPositive ? '+' : ''}
                                    {displayPercent.toFixed(2)}%
                                </Text>
                            </View>
                        )}
                    </View>
                )}
                {/* Always occupies space — skeleton or real value or spacer */}
                {longHold ? (
                    // The line holds its place: the skeleton covers it, nothing moves.
                    <HeldFigure held style={styles(colors, layout).heldLine}>
                        <Text style={styles(colors, layout).changeValue}>
                            {`+${formatFiatParts((0).toFixed(fiat.minorUnits), fiat)}`}
                        </Text>
                    </HeldFigure>
                ) : isLoading && !holding ? (
                    <SkeletonBox
                        width={80}
                        height={typography.fontSize.xs}
                        style={{ marginTop: spacing.xs }}
                    />
                ) : (
                    <Text style={[styles(colors, layout).changeValue, { color: changeColor }]}>
                        {(showData || holding) && displayChange !== undefined
                            ? `${isPositive ? '+' : '-'}${formatFiatParts(
                                  groupThousands(Math.abs(displayChange).toFixed(fiat.minorUnits)),
                                  fiat
                              )}`
                            : ' '}
                    </Text>
                )}
            </View>

            {/* Chart area — fixed height, content swaps inside without resizing */}
            <View style={styles(colors, layout).chartContainer}>
                {isLoading && !holding ? (
                    <SkeletonBox width="100%" height={CHART_HEIGHT} borderRadius={6} />
                ) : !chartData.length ? (
                    <View style={styles(colors, layout).chartOverlay}>
                        <Text style={styles(colors, layout).emptyText}>
                            {rateMissing
                                ? `No ${fiat.name} exchange rate yet.`
                                : onRetry
                                  ? 'Couldn’t load this range.'
                                  : 'No price data available'}
                        </Text>
                        {onRetry && !rateMissing && (
                            <AppButton
                                variant="neutral"
                                label="Retry"
                                onPress={onRetry}
                                accessibilityLabel="Retry loading price history"
                            />
                        )}
                    </View>
                ) : (
                    <CartesianChart
                        data={chartData}
                        xKey="timestamp"
                        yKeys={['price']}
                        domain={chartDomain}
                        domainPadding={{ left: 0, right: 0, top: 20, bottom: 10 }}
                        // Room under the plot for the X figures the overlay draws.
                        padding={{ bottom: xAxisLabelSpace(axisFont) }}
                        // A held line is not read: no scrub on the range on its way out.
                        chartPressState={holding ? undefined : state}
                        // No font here on purpose: the library only computes the
                        // ticks, and ChartAxisLabels draws the figures OVER the line.
                        xAxis={{
                            lineColor: 'transparent',
                            ...(timeTicks
                                ? { tickValues: timeTicks, tickCount: timeTicks.length }
                                : { tickCount: 3 }),
                        }}
                        yAxis={[{ lineColor: 'transparent', labelPosition: 'inset', tickCount: 3 }]}
                        frame={{ lineWidth: 0 }}
                        // Layers: the line, then its figures, then the finger's dot —
                        // always on top. A held line keeps the figures it is drawn against.
                        renderOutside={({ chartBounds, xTicks, yTicks, xScale, yScale }) => (
                            <>
                                <ChartAxisLabels
                                    font={axisFont}
                                    color={colors.text.tertiary}
                                    backgroundColor={colors.background.elevated}
                                    radius={layout.radius.control}
                                    xTicks={xTicks}
                                    yTicks={yTicks}
                                    xScale={xScale}
                                    yScale={yScale}
                                    chartBounds={chartBounds}
                                    formatX={formatXTick}
                                    formatY={formatYTick}
                                />
                                {isActive && !holding && (
                                    // The finger's dot wears the colour of its side of the
                                    // opening line, as the line under it does.
                                    <ChartDot
                                        pressState={state}
                                        radius={6}
                                        split={
                                            lineSplits
                                                ? {
                                                      ...baselineSplit,
                                                      baselineY: yScale(firstPrice) ?? 0,
                                                  }
                                                : {
                                                      above: colors.accent.primary,
                                                      below: colors.accent.primary,
                                                      baselineY: 0,
                                                  }
                                        }
                                    />
                                )}
                            </>
                        )}
                    >
                        {({ points, chartBounds, yScale }) => (
                            <MorphingLine
                                baselineColor={colors.chart.baseline}
                                points={points.price}
                                chartBounds={chartBounds}
                                color={colors.accent.primary}
                                strokeWidth={1.5}
                                // The level the header's change is counted from — shown only
                                // while the header names that change, and kept with the held
                                // line while the next range loads, so the picture never
                                // drops it and draws it again.
                                baselineY={lineSplits ? (yScale(firstPrice) ?? null) : null}
                                dimmed={holding}
                                split={baselineSplit}
                            />
                        )}
                    </CartesianChart>
                )}
            </View>

            {/* Range selector — always rendered if provided; as on Wallet, 8pt under
                the canvas with no rule between */}
            {onRangeChange && (
                <SecondaryButtonGroup
                    buttons={DATE_RANGE_BUTTONS}
                    activeValue={selectedRange}
                    onValueChange={value => onRangeChange(value as DateRangeOption)}
                />
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            paddingBottom: spacing.sm,
        },
        priceHeader: {
            minHeight:
                typography.fontSize.xs + // priceLabel
                spacing.xs + // priceLabel marginBottom
                typography.fontSize.xxxl * 1.2 + // currentPrice line height
                spacing.xs + // changeValue marginTop
                typography.fontSize.xs, // changeValue
            marginBottom: spacing.md,
        },
        priceLabel: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
            marginBottom: spacing.xs,
        },
        priceRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        skeletonPriceRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        changeBadge: {
            paddingVertical: spacing.xs,
            paddingHorizontal: spacing.sm,
            borderRadius: layout.radius.control,
        },
        changeText: {
            fontSize: typography.fontSize.xs,
            fontFamily: typography.fontFamily.display,
        },
        changeValue: {
            fontSize: typography.fontSize.xs,
            fontFamily: typography.fontFamily.display,
            marginTop: spacing.xs,
        },
        // A held line's cover hugs the figure, not the header's width.
        heldLine: {
            alignSelf: 'flex-start',
        },
        chartContainer: {
            height: CHART_HEIGHT,
            marginBottom: spacing.sm,
        },
        chartOverlay: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            gap: spacing.md,
        },
        emptyText: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
        },
    })
);
