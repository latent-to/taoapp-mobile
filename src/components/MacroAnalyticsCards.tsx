import React, { useRef } from 'react';
import { groupThousands } from '@/src/lib/group-thousands';
import { Divider } from '@/src/components/ui/Divider';
import { View, Text, StyleSheet } from 'react-native';
import {
    alpha,
    amountFigures,
    chartMorphMs,
    ColorPalette,
    type ModeLayout,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { MacroAnalyticsDataPoint } from '@/src/types';
import type { DateRangeOption } from './DateRangeSelector';
import Svg, { Rect } from 'react-native-svg';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { SecondaryButtonGroup } from './ui/SecondaryButton';
import { AmountText } from '@/src/components/ui/AmountText';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { HeldFigure } from '@/src/components/ui/HeldFigure';
import { DIMMED_OPACITY } from '@/src/components/ui/MorphingLine';
import { MiniSparkline, Unavailable } from '@/src/components/MetricRow';
import { useLongHold } from '@/src/hooks/useLongHold';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { memoStyles } from '@/src/theme/styles-cache';

interface MacroAnalyticsCardsProps {
    data: readonly MacroAnalyticsDataPoint[];
    isLoading?: boolean;
    /** This range's analytics could not be read: said in place, with Retry. */
    onRetry?: () => void;
    /**
     * `data` is the last range shown, held while the next one loads (`rangeHold`): the rows
     * stay, their figures covered and their lines quiet, so the sheet keeps its height.
     */
    holding?: boolean;
    /**
     * The range picked failed over the one shown: the rows keep their place with "—", and the
     * failure is said over them, with Retry — the sheet keeps its height.
     */
    failedRange?: string;
    selectedRange?: DateRangeOption;
    onRangeChange?: (range: DateRangeOption) => void;
}

const DATE_RANGE_BUTTONS = [
    { label: '2W', value: '2W' },
    { label: '3M', value: '3M' },
    { label: '6M', value: '6M' },
];

/** How wide and tall a row's drawing stands: a line or bars, the same place either way. */
const DRAWING = { width: 80, height: 32 } as const;

/**
 * The volume's bars. A new range does not jump in: the bars on screen fade out as the next
 * ones fade in, in the time a chart's line takes to morph — and at once with Reduce Motion.
 */
function BarChart({ data, color }: { data: readonly number[]; color: string }) {
    // The first bars of a sheet land without a fade: only a change of range is animated.
    const drawn = useRef(false);
    const first = !drawn.current;
    drawn.current = true;
    if (data.length < 2) return null;

    const padding = 2;
    const barGap = 1;
    const min = Math.min(...data);
    const max = Math.max(...data);
    const range = max - min || 1;
    const barWidth = (DRAWING.width - padding * 2 - barGap * (data.length - 1)) / data.length;

    return (
        <View style={barStyles.frame}>
            <Animated.View
                key={data.join(',')}
                style={StyleSheet.absoluteFill}
                entering={first ? undefined : FadeIn.duration(chartMorphMs)}
                exiting={FadeOut.duration(chartMorphMs)}
            >
                <Svg width={DRAWING.width} height={DRAWING.height}>
                    {data.map((value, index) => {
                        const barHeight = ((value - min) / range) * (DRAWING.height - padding * 2);
                        return (
                            <Rect
                                key={index}
                                x={padding + index * (barWidth + barGap)}
                                y={DRAWING.height - padding - barHeight}
                                width={barWidth}
                                height={Math.max(barHeight, 1)}
                                fill={color}
                                opacity={0.8}
                            />
                        );
                    })}
                </Svg>
            </Animated.View>
        </View>
    );
}

const barStyles = StyleSheet.create({ frame: DRAWING });

interface MetricRowProps {
    title: string;
    value: string;
    trend?: number;
    trendData?: number[];
    barData?: number[];
    /** What the figure means, where its name does not say it: the (?) beside the name. */
    help?: HelpTopicId;
    isLast?: boolean;
    /** Its figure belongs to the range on its way out: covered, the line quiet. */
    held?: boolean;
}

function MetricRow({
    title,
    value,
    trend,
    trendData,
    barData,
    help,
    isLast = false,
    held = false,
}: MetricRowProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();

    // Two steps of one hue: the seed for strokes, its ink for the percent text.
    const trendColor =
        trend === undefined
            ? colors.accent.primary
            : trend >= 0
              ? colors.trend.up
              : colors.trend.down;
    const trendTextColor =
        trend === undefined
            ? colors.accent.primary
            : trend >= 0
              ? colors.trend.upText
              : colors.trend.downText;

    return (
        <>
            {/* A figure to read, not a control: its meaning sits behind the (?), not the row. */}
            <View style={styles(colors, layout).metricRow}>
                <View style={styles(colors, layout).metricLeft}>
                    <View style={styles(colors, layout).metricTitleRow}>
                        <Text style={styles(colors, layout).metricTitle}>{title}</Text>
                        {help && <HelpHint topic={help} />}
                    </View>
                    {/* Held, the figure and its change are covered in exactly their size. */}
                    <HeldFigure held={held} style={styles(colors, layout).heldValue}>
                        <View style={styles(colors, layout).metricValueRow}>
                            <AmountText style={styles(colors, layout).metricValue}>
                                {value}
                            </AmountText>
                            {trend !== undefined && (
                                <View
                                    style={[
                                        styles(colors, layout).trendBadge,
                                        {
                                            backgroundColor:
                                                trend >= 0
                                                    ? colors.trend.up + alpha.tint
                                                    : colors.trend.down + alpha.tint,
                                        },
                                    ]}
                                >
                                    <Text
                                        style={[
                                            styles(colors, layout).trendText,
                                            { color: trendTextColor },
                                        ]}
                                    >
                                        {trend >= 0 ? '+' : ''}
                                        {trend.toFixed(2)}%
                                    </Text>
                                </View>
                            )}
                        </View>
                    </HeldFigure>
                </View>

                <View style={styles(colors, layout).metricRight}>
                    {trendData && trendData.length > 0 && (
                        <MiniSparkline
                            data={trendData}
                            color={trendColor}
                            width={DRAWING.width}
                            height={DRAWING.height}
                            dimmed={held}
                        />
                    )}
                    {barData && barData.length > 0 && (
                        // Held, the bars go quiet as a held line does.
                        <View style={held && styles(colors, layout).quiet}>
                            <BarChart data={barData} color={trendColor} />
                        </View>
                    )}
                </View>
            </View>

            {!isLast && <Divider />}
        </>
    );
}

/** The rows, in order: their names stand from the first frame, whatever the figures are doing. */
const METRICS: readonly { readonly title: string; readonly help?: HelpTopicId }[] = [
    // Dimensionless index (converges to 1 without trading) — not a dollar amount.
    { title: 'Sum of alpha prices', help: 'macro-sum-alpha-prices' },
    { title: 'Total trading volume' },
    { title: 'TAO in subnets', help: 'macro-tao-in-subnets' },
    { title: 'Root TAO' },
    { title: 'TAO on Root' },
    { title: 'Reserves / injected', help: 'macro-reserves-injected' },
];

/** What a covered figure is measured on while the first range loads: about a figure's width. */
const FIGURE_PLACEHOLDER = '000.00';

export function MacroAnalyticsCards({
    data,
    isLoading = false,
    onRetry,
    selectedRange = '2W',
    onRangeChange,
    holding = false,
    failedRange,
}: MacroAnalyticsCardsProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // A quick range (a cache restore) lands before anything is covered.
    const longHold = useLongHold(holding);

    // One layout in every state — loading, held, failed, read — so the sheet never changes
    // height: the six rows, their figures covered, "—", or read.
    const loadingFirst = isLoading && !holding && data.length === 0;
    const failed = !isLoading && !holding && (failedRange !== undefined || data.length === 0);
    const figures = data.length > 0 && !failed ? macroFigures(data) : null;
    const rows = METRICS.map((metric, at) => ({
        ...metric,
        ...(figures?.[at] ?? { value: loadingFirst ? FIGURE_PLACEHOLDER : '—' }),
    }));
    const failure = failed
        ? onRetry
            ? `Couldn’t load ${failedRange ?? selectedRange}`
            : 'No analytics data available'
        : null;

    return (
        <View style={s.container}>
            {onRangeChange && (
                <View style={s.rangeSelector}>
                    <SecondaryButtonGroup
                        buttons={DATE_RANGE_BUTTONS}
                        activeValue={selectedRange}
                        onValueChange={value => onRangeChange(value as DateRangeOption)}
                    />
                </View>
            )}

            <View>
                <View
                    style={[s.metricsList, failure !== null && s.quiet]}
                    accessibilityElementsHidden={failure !== null}
                    importantForAccessibility={failure !== null ? 'no-hide-descendants' : 'auto'}
                >
                    {rows.map((metric, index) => (
                        <MetricRow
                            key={metric.title}
                            {...metric}
                            held={loadingFirst || longHold}
                            isLast={index === rows.length - 1}
                        />
                    ))}
                </View>
                {failure !== null && (
                    <View style={s.failedOver}>
                        {onRetry ? (
                            <Unavailable
                                state={{
                                    label: failure,
                                    onRetry,
                                    retryLabel: 'Retry',
                                }}
                            />
                        ) : (
                            <Text style={s.emptyText}>{failure}</Text>
                        )}
                    </View>
                )}
            </View>
        </View>
    );
}

/** The figures of a read range, row by row in `METRICS`' order. */
function macroFigures(
    data: readonly MacroAnalyticsDataPoint[]
): Omit<MetricRowProps, 'title' | 'help' | 'isLast' | 'held'>[] {
    const sorted = [...data].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const first = sorted[0];
    const latest = sorted[sorted.length - 1];
    const series = (key: keyof MacroAnalyticsDataPoint) => sorted.map(d => d[key] as number);
    const trend = (key: keyof MacroAnalyticsDataPoint) => {
        if (sorted.length < 2) return undefined;
        const firstValue = first[key] as number;
        const lastValue = latest[key] as number;
        if (firstValue === undefined || firstValue === 0) return undefined;
        return ((lastValue - firstValue) / firstValue) * 100;
    };
    return [
        {
            value: latest.sum_price.toFixed(2),
            trend: trend('sum_price'),
            trendData: series('sum_price'),
        },
        {
            // Sum over the selected range; the latest interval bucket alone is partial.
            value: `${groupThousands(
                sorted.reduce((sum, point) => sum + point.total_trading_volume_tao, 0).toFixed(0)
            )} τ`,
            barData: series('total_trading_volume_tao'),
        },
        {
            value: `${latest.sum_tao_in_pct.toFixed(2)}%`,
            trend: trend('sum_tao_in_pct'),
            trendData: series('sum_tao_in_pct'),
        },
        { value: `${groupThousands(latest.root_tao.toFixed(0))} τ` },
        {
            value: `${latest.root_tao_pct.toFixed(2)}%`,
            trend: trend('root_tao_pct'),
            trendData: series('root_tao_pct'),
        },
        {
            value: `${latest.pct_relative.toFixed(2)}%`,
            trend: trend('pct_relative'),
            trendData: series('pct_relative'),
        },
    ];
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            paddingBottom: spacing.sm,
        },
        // As on Wallet: the range buttons stand 8pt from what they switch, with no rule.
        rangeSelector: {
            marginBottom: spacing.sm,
        },
        metricsList: {
            gap: 0,
        },
        metricRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: spacing.md,
        },
        metricLeft: {
            flex: 1,
            gap: spacing.xs,
        },
        metricTitleRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        // The figure's name in sentence case: six rows of capitals would shout.
        metricTitle: textStyles(colors).caption,
        metricValueRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        metricValue: {
            fontSize: typography.fontSize.lg,
            color: colors.text.primary,
            ...amountFigures,
        },
        trendBadge: {
            paddingVertical: 2,
            paddingHorizontal: spacing.xs,
            borderRadius: layout.radius.control,
        },
        trendText: {
            fontSize: typography.fontSize.xs,
            fontFamily: typography.fontFamily.display,
        },
        metricRight: {
            alignItems: 'flex-end',
        },
        // The cover hugs the figure, not the row's width.
        heldValue: { alignSelf: 'flex-start' },
        // A held line, and the rows of a range that failed under the failure said over them.
        quiet: { opacity: DIMMED_OPACITY },
        failedOver: {
            ...StyleSheet.absoluteFill,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
        },
        emptyText: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
        },
    })
);
