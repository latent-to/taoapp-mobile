import React, { useCallback, useMemo, useState } from 'react';
import { formatScrubbedMoment } from '@/src/lib/chart-utils';
import { StyleSheet, Text, View } from 'react-native';
import { CartesianChart, useChartPressState } from 'victory-native';
import { Circle, useFont } from '@shopify/react-native-skia';
import { useAnimatedReaction } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import {
    borderRadius,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
    chartAxisFontSize,
    stackFontScale,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { ChartDataPoint, FearGreedIndex } from '@/src/types/api';
import { memoStyles } from '@/src/theme/styles-cache';
import { SentimentArc } from './SentimentArc';
import { ChartAxisLabels, xAxisLabelSpace } from '@/src/components/ui/ChartAxisLabels';
import { MorphingLine } from '@/src/components/ui/MorphingLine';
import { FigureText } from '@/src/components/ui/FigureText';
import { useFontScale } from '@/src/hooks/useFontScale';

interface FearGreedModalContentProps {
    current: FearGreedIndex | null;
    history: ChartDataPoint[];
    historyLoading: boolean;
}

const CHART_HEIGHT = 160;
const GAUGE_WIDTH = 220;
const GAUGE_STROKE = 14;

/**
 * Sentiment zones. Colours come from the theme’s own
 * polarity — fear wears the sell red, greed the buy green, neutral the warning amber —
 * so the gauge speaks the same green and red as every chart and button around it.
 */
const SPECTRUM = [
    { max: 25, label: 'Extreme Fear' },
    { max: 45, label: 'Fear' },
    { max: 55, label: 'Neutral' },
    { max: 75, label: 'Greed' },
    { max: 100, label: 'Extreme Greed' },
] as const;

/**
 * Text step of the zone's hue — for labels and thin marks. The extension's mapping:
 * only Extreme Fear is red and only Greed upward is green; the middle wears amber.
 */
export function spectrumColor(value: number, colors: ColorPalette): string {
    if (value <= 25) return colors.trend.downText;
    if (value <= 55) return colors.status.warning;
    return colors.trend.upText;
}

function RainbowGauge({ value }: { value: number }) {
    return <SentimentArc value={value} width={GAUGE_WIDTH} strokeWidth={GAUGE_STROKE} />;
}

function ComponentBar({ label, value }: { label: string; value: number | null }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const clamped = value === null ? 0 : Math.max(0, Math.min(100, value));
    const barColor = value === null ? colors.text.tertiary : spectrumColor(clamped, colors);
    const fullWidth = useFontScale() >= stackFontScale;

    return (
        <View style={[s.componentCell, fullWidth && s.componentCellFull]}>
            <View style={s.componentHeader}>
                <Text style={s.componentLabel} numberOfLines={1}>
                    {label}
                </Text>
                <Text style={[s.componentValue, { color: barColor }]}>
                    {value !== null ? value.toFixed(1) : '—'}
                </Text>
            </View>
            <View style={s.componentTrack}>
                <View
                    style={[s.componentFill, { width: `${clamped}%`, backgroundColor: barColor }]}
                />
            </View>
        </View>
    );
}

export function FearGreedModalContent({
    current,
    history,
    historyLoading,
}: FearGreedModalContentProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { state, isActive } = useChartPressState({ x: 0, y: { index: 0 } });
    const [scrubbedIndex, setScrubbedIndex] = useState<number | null>(null);
    const [scrubbedTimestamp, setScrubbedTimestamp] = useState<number | null>(null);

    const updateScrubbed = useCallback((index: number, timestamp: number) => {
        setScrubbedIndex(index);
        setScrubbedTimestamp(timestamp);
    }, []);

    const clearScrubbed = useCallback(() => {
        setScrubbedIndex(null);
        setScrubbedTimestamp(null);
    }, []);

    // Gate on the press state inside the reaction (the balance card's pattern):
    // no phantom update or haptic from the initial 0 values on mount, and the
    // scrubbed values clear as soon as the finger lifts.
    useAnimatedReaction(
        () => ({
            isActive: state.isActive.value,
            index: state.y.index.value.value,
            timestamp: state.x.value.value,
        }),
        (currentValues, previous) => {
            if (!currentValues.isActive) {
                if (previous?.isActive) {
                    scheduleOnRN(clearScrubbed);
                }
                return;
            }
            if (
                currentValues.index !== previous?.index ||
                currentValues.timestamp !== previous?.timestamp
            ) {
                scheduleOnRN(updateScrubbed, currentValues.index, currentValues.timestamp);
                scheduleOnRN(Haptics.selectionAsync);
            }
        },
        [state, updateScrubbed, clearScrubbed]
    );

    const chartData = useMemo(
        () =>
            history.map(point => ({
                timestamp: new Date(point.timestamp).getTime(),
                index: Number(point.fear_greed_index ?? 0),
            })),
        [history]
    );

    /* The balance charts' axis furniture, verbatim: mono digits at caption size,
     * labels only — no frame, no grid. useFont returns null until loaded and the
     * canvas simply draws bare that first frame. */
    const fontScale = useFontScale();
    const axisFont = useFont(
        require('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf'),
        chartAxisFontSize(fontScale)
    );

    /* Index rungs on the 1-2-5 ladder, pinned to the data the way the wallet chart
     * pins its coin ticks — every rung on-canvas, whole numbers only. */
    const indexTicks = useMemo<number[] | undefined>(() => {
        if (chartData.length < 2) return undefined;
        let min = Infinity;
        let max = -Infinity;
        for (const point of chartData) {
            if (point.index < min) min = point.index;
            if (point.index > max) max = point.index;
        }
        if (!Number.isFinite(min) || !Number.isFinite(max)) return undefined;
        const span = Math.max(1, Math.ceil(max) - Math.floor(min));
        const NICE = [1, 2, 5];
        let step = 1;
        for (let i = 0; ; i++) {
            step = NICE[i % 3] * 10 ** Math.floor(i / 3);
            if (step >= span / 2) break;
        }
        const low = Math.floor(min / step) * step;
        const high = Math.max(Math.ceil(max / step) * step, low + step);
        const ticks: number[] = [];
        for (let value = low; value <= high; value += step) ticks.push(value);
        return ticks;
    }, [chartData]);

    /* The line runs edge to edge, so time ticks sit in from the sides — a label
     * centred on the canvas boundary is sliced in half. */
    const timeTicks = useMemo<number[] | undefined>(() => {
        if (chartData.length < 2) return undefined;
        const first = chartData[0].timestamp;
        const span = chartData[chartData.length - 1].timestamp - first;
        return [first + span * 0.1, first + span * 0.5, first + span * 0.9];
    }, [chartData]);

    /* Explicit tick values would otherwise become the domain and squash the line,
     * so both spans are pinned to the data, with air under the bottom rung. */
    const chartDomain = useMemo(() => {
        if (chartData.length < 2 || !indexTicks) return undefined;
        return {
            x: [chartData[0].timestamp, chartData[chartData.length - 1].timestamp] as [
                number,
                number,
            ],
            y: [
                indexTicks[0] - (indexTicks[1] - indexTicks[0]) * 0.15,
                indexTicks[indexTicks.length - 1],
            ] as [number, number],
        };
    }, [chartData, indexTicks]);

    const formatDateTick = (timestamp: number): string =>
        new Date(timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' });

    const latest = history.length > 0 ? history[history.length - 1] : null;

    const displayValue =
        isActive && scrubbedIndex !== null ? scrubbedIndex : (current?.fear_greed_index ?? null);
    const displayColor =
        displayValue !== null ? spectrumColor(displayValue, colors) : colors.text.tertiary;
    const displaySentiment =
        isActive && scrubbedIndex !== null
            ? (SPECTRUM.find(zone => scrubbedIndex <= zone.max)?.label ?? 'Unknown')
            : (current?.sentiment ?? 'Unknown');

    // Prefer the newest history point, but fall back to the current snapshot so
    // the bars are meaningful while history is still loading or unavailable.
    const componentValue = (key: string): number | null => {
        const fromHistory = latest?.[key];
        if (typeof fromHistory === 'number') return fromHistory;
        const fromCurrent = current?.[key as keyof FearGreedIndex];
        return typeof fromCurrent === 'number' ? fromCurrent : null;
    };

    const components = [
        { label: 'Momentum', key: 'market_momentum' },
        { label: 'Volatility', key: 'volatility' },
        { label: 'Buying pressure', key: 'buying_pressure' },
        { label: 'Capital flow', key: 'capital_flow' },
        { label: 'Strength', key: 'market_strength' },
        { label: 'RSI', key: 'rsi' },
    ];

    return (
        <View style={s.container} testID="FearGreedModal">
            {/* Gauge hero — value and sentiment track the scrub position */}
            <View style={s.hero}>
                <RainbowGauge value={displayValue ?? 0} />
                <FigureText
                    value={displayValue !== null ? displayValue.toFixed(1) : '—'}
                    fontSize={typography.fontSize.xxxl}
                    style={s.heroValue}
                />
                <Text style={[s.heroSentiment, { color: displayColor }]}>{displaySentiment}</Text>
            </View>

            {/* History — full width, scrub with a finger to inspect a day */}
            <View style={s.chartHeader}>
                <Text style={s.chartLabel}>
                    {isActive && scrubbedTimestamp !== null
                        ? formatScrubbedMoment(scrubbedTimestamp, { withTime: false })
                        : 'Last 30 days'}
                </Text>
                {isActive && scrubbedIndex !== null && (
                    <Text
                        style={[s.chartScrubValue, { color: spectrumColor(scrubbedIndex, colors) }]}
                    >
                        {scrubbedIndex.toFixed(1)}
                    </Text>
                )}
            </View>
            <View style={s.chartContainer}>
                {historyLoading ? (
                    <SkeletonBox width={'100%'} height={CHART_HEIGHT} />
                ) : chartData.length > 1 ? (
                    <CartesianChart
                        data={chartData}
                        xKey="timestamp"
                        yKeys={['index']}
                        domain={chartDomain}
                        padding={{
                            top: 10,
                            bottom: 10 + xAxisLabelSpace(axisFont),
                            left: 0,
                            right: 0,
                        }}
                        chartPressState={state}
                        // No font here on purpose: the library only computes the
                        // ticks, and ChartAxisLabels draws the figures OVER the line.
                        xAxis={{
                            lineColor: 'transparent',
                            ...(timeTicks
                                ? { tickValues: timeTicks, tickCount: timeTicks.length }
                                : { tickCount: 3 }),
                        }}
                        yAxis={[
                            {
                                lineColor: 'transparent',
                                // Keeps the line edge to edge (see xAxisLabelSpace).
                                labelPosition: 'inset',
                                ...(indexTicks
                                    ? { tickValues: indexTicks, tickCount: indexTicks.length }
                                    : { tickCount: 3 }),
                            },
                        ]}
                        frame={{ lineWidth: 0 }}
                        // Layers: the line, then its figures, then the finger's dot —
                        // always on top.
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
                                    formatX={formatDateTick}
                                    formatY={value => String(Math.round(value))}
                                />
                                {isActive && (
                                    <Circle
                                        cx={state.x.position}
                                        cy={state.y.index.position}
                                        r={6}
                                        color={displayColor}
                                    />
                                )}
                            </>
                        )}
                    >
                        {({ points, chartBounds }) => (
                            // An index, not a price: no opening line, one curve for every chart.
                            <MorphingLine
                                baselineColor={colors.chart.baseline}
                                points={points.index}
                                chartBounds={chartBounds}
                                color={displayColor}
                                strokeWidth={2}
                            />
                        )}
                    </CartesianChart>
                ) : (
                    <View style={s.emptyChart}>
                        <Text style={s.emptyText}>No history available</Text>
                    </View>
                )}
            </View>

            {/* Components of the index, each on its own 0-100 scale */}
            <GroupTitle title="Components" />
            <View style={s.componentsGrid}>
                {components.map(component => (
                    <ComponentBar
                        key={component.key}
                        label={component.label}
                        value={componentValue(component.key)}
                    />
                ))}
            </View>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            gap: spacing.base,
            paddingBottom: spacing.base,
        },
        hero: {
            alignItems: 'center',
        },
        heroValue: {
            marginTop: -spacing.sm,
        },
        heroSentiment: {
            ...textStyles(colors).bodyLarge,
            color: colors.text.secondary,
        },
        chartHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            minHeight: typography.fontSize.md,
        },
        chartLabel: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
        },
        chartScrubValue: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
        },
        chartContainer: {
            height: CHART_HEIGHT,
        },
        emptyChart: {
            height: CHART_HEIGHT,
            alignItems: 'center',
            justifyContent: 'center',
        },
        emptyText: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
        },
        componentsGrid: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: spacing.md,
        },
        componentCellFull: { flexBasis: '100%' },
        componentCell: {
            flexBasis: '45%',
            flexGrow: 1,
            gap: spacing.sm,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            padding: spacing.md,
        },
        componentHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
        },
        componentLabel: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
            flexShrink: 1,
        },
        componentValue: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
        },
        componentTrack: {
            height: 4,
            borderRadius: borderRadius.full,
            backgroundColor: colors.border.light,
            overflow: 'hidden',
        },
        componentFill: {
            height: '100%',
            borderRadius: borderRadius.full,
        },
    })
);
