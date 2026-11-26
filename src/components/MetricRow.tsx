import React, { useMemo, useState } from 'react';
import { Divider } from '@/src/components/ui/Divider';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import {
    amountFigures,
    ColorPalette,
    componentSizes,
    figureFitProps,
    spacing,
    textStyles,
    typography,
    useTheme,
} from '@/src/theme';
import { Canvas } from '@shopify/react-native-skia';
import { LoadingSpinner } from './LoadingSpinner';
import { SentimentArc } from './community/SentimentArc';
import { AmountText } from '@/src/components/ui/AmountText';
import { memoStyles } from '@/src/theme/styles-cache';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { Icon } from '@/src/components/icons';
import { HeldFigure } from '@/src/components/ui/HeldFigure';
import { MorphingLine } from '@/src/components/ui/MorphingLine';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { useLongHold } from '@/src/hooks/useLongHold';

interface MetricRowProps {
    title: string;
    subtitle?: string;
    value?: string;
    trendData?: number[];
    trendColor?: string;
    barometerValue?: number;
    onPress?: () => void;
    disabled?: boolean;
    isLoading?: boolean;
    isLast?: boolean;
    isExternal?: boolean;
    unavailableState?: {
        label?: string;
        retryLabel?: string;
        onRetry: () => void;
    };
    testID?: string;
}

/**
 * A trend in a line, small: the app's chart line (`MorphingLine`), so a new range flows from
 * the line on screen into the next as every chart's does, and a held one goes quiet.
 */
export function MiniSparkline({
    data,
    color,
    width = 64,
    height = 24,
    dimmed = false,
}: {
    data: readonly number[];
    color: string;
    width?: number;
    height?: number;
    /** The previous range held while the next one loads: quiet, as a held chart's line. */
    dimmed?: boolean;
}) {
    const { colors } = useTheme();
    const padding = 2;
    const points = useMemo(() => {
        if (data.length < 2) return [];
        const min = Math.min(...data);
        const max = Math.max(...data);
        const range = max - min || 1;
        return data.map((value, index) => ({
            x: padding + (index / (data.length - 1)) * (width - padding * 2),
            y: height - padding - ((value - min) / range) * (height - padding * 2),
        }));
    }, [data, width, height]);
    if (points.length < 2) return null;
    return (
        <Canvas style={{ width, height }}>
            <MorphingLine
                points={points}
                chartBounds={{
                    left: padding,
                    right: width - padding,
                    top: padding,
                    bottom: height - padding,
                }}
                color={color}
                strokeWidth={1.5}
                baselineColor={colors.chart.baseline}
                dimmed={dimmed}
            />
        </Canvas>
    );
}

export function MetricRow({
    title,
    subtitle,
    value,
    trendData,
    trendColor,
    barometerValue,
    onPress,
    disabled = false,
    isLoading = false,
    isLast = false,
    isExternal = false,
    unavailableState,
    testID,
}: MetricRowProps) {
    const { colors } = useTheme();
    if (!trendColor) trendColor = colors.accent.primary;
    const unavailable = !isLoading && unavailableState !== undefined;
    const actionable = !unavailable && !isLoading && !disabled && onPress !== undefined;
    const rowContent = (
        <>
            <View style={styles(colors).leftSection}>
                <Text style={styles(colors).title}>{title}</Text>
                {subtitle && <Text style={styles(colors).subtitle}>{subtitle}</Text>}
            </View>

            <View style={styles(colors).rightSection}>
                {isLoading ? (
                    <LoadingSpinner size={16} />
                ) : unavailable ? (
                    <Unavailable state={unavailableState!} />
                ) : (
                    <>
                        {value && <AmountText style={styles(colors).value}>{value}</AmountText>}
                        {trendData && trendData.length > 0 && (
                            <MiniSparkline data={trendData} color={trendColor} />
                        )}
                        {barometerValue !== undefined && (
                            <SentimentArc value={barometerValue} width={48} strokeWidth={4} />
                        )}
                    </>
                )}
                {/* The chevron promises a tap, so it is drawn only where one opens something.
                 * Its place is kept either way: the value holds its column with the rows
                 * around it instead of stepping right when the row goes still. */}
                {!isLoading && !unavailable && (
                    <Icon
                        name={isExternal ? 'external' : 'open'}
                        role="control"
                        color={isExternal ? colors.accent.primary : colors.text.tertiary}
                        style={!actionable && styles(colors).chevronSlot}
                    />
                )}
            </View>
        </>
    );
    return (
        <>
            {!actionable ? (
                <View style={styles(colors).container} testID={testID}>
                    {rowContent}
                </View>
            ) : (
                <TouchableOpacity
                    style={styles(colors).container}
                    onPress={onPress}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    disabled={disabled}
                    accessibilityState={{ disabled }}
                    testID={testID}
                >
                    {rowContent}
                </TouchableOpacity>
            )}
            {!isLast && <Divider />}
        </>
    );
}

/** A feed that could not be read: said in place, with Retry. A row and a tile say it alike. */
export function Unavailable({ state }: { state: NonNullable<MetricRowProps['unavailableState']> }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    return (
        <>
            <Text style={styles(colors).unavailableText}>{state.label ?? 'Unavailable'}</Text>
            <TouchableOpacity
                style={[styles(colors).retryButton, { borderRadius: layout.radius.control }]}
                onPress={state.onRetry}
                accessibilityRole="button"
                accessibilityLabel={state.retryLabel ?? 'Retry'}
            >
                <Text style={styles(colors).retryText}>{state.retryLabel ?? 'Retry'}</Text>
            </TouchableOpacity>
        </>
    );
}

/** How tall a tile's trend stands: the line and the gauge share it, so the grid's tiles line up. */
const TILE_TREND_HEIGHT = 32;
/** A caption's line in a tile, under the figure. */
const TILE_CAPTION_LINE = Math.round(typography.fontSize.xs * typography.lineHeight.normal);
/**
 * A gauge's tile has no caption: the gauge stands in the caption's place and the trend's, and
 * its width is the most that height holds.
 */
const TILE_GAUGE_HEIGHT = TILE_CAPTION_LINE + spacing.xs + TILE_TREND_HEIGHT;
const TILE_GAUGE_STROKE = 6;
const TILE_GAUGE_WIDTH = 88;

interface MetricTileProps {
    title: string;
    /** Under the figure: what it is, or the word that reads it. */
    caption?: string;
    value?: string;
    trendData?: number[];
    trendColor?: string;
    barometerValue?: number;
    onPress?: () => void;
    /**
     * Nothing to show yet: the cell keeps the shape it will have — a skeleton where its figure,
     * caption and drawing will stand — never a spinner, so nothing moves when they land.
     */
    isLoading?: boolean;
    /**
     * Its figures are the last range's, held while the next one loads (`rangeHold`): the
     * drawing stays, quiet, and the figure is covered once the wait is felt.
     */
    holding?: boolean;
    unavailableState?: MetricRowProps['unavailableState'];
    /**
     * What a screen reader says after the figure where only the drawing shows it — the word a
     * gauge's colour stands for.
     */
    readAloud?: string;
    testID?: string;
}

/** What a cell's covered figure is measured on while it loads: about a figure's width. */
const FIGURE_PLACEHOLDER = '000.00';

/**
 * A figure as one cell of a grid: its name and the chevron on top, the figure, a caption,
 * then its trend across the cell. The row's states and its one rule for the chevron, so a
 * grid of these reads as the list it replaces.
 */
export function MetricTile({
    title,
    caption,
    value,
    trendData,
    trendColor,
    barometerValue,
    onPress,
    isLoading = false,
    holding = false,
    unavailableState,
    readAloud,
    testID,
}: MetricTileProps) {
    const { colors } = useTheme();
    const [trendWidth, setTrendWidth] = useState(0);
    const s = styles(colors);
    // A quick range (a cache restore) lands before anything is covered.
    const longHold = useLongHold(holding);
    const unavailable = !isLoading && unavailableState !== undefined;
    const settled = !isLoading && !unavailable;
    const actionable = settled && onPress !== undefined;
    // Read as one: its name, the figure, what the figure is and what the drawing says. Loading or
    // failed, it is read part by part, so its Retry stays a control of its own.
    const label = settled
        ? [title, value, caption, readAloud].filter(part => part !== undefined).join(', ')
        : undefined;
    const content = (
        <>
            <View style={s.tileHead}>
                <Text style={s.subtitle} numberOfLines={1}>
                    {title}
                </Text>
                {!unavailable && (
                    // Loading, the chevron's place is kept: the name does not shift when it lands.
                    <Icon
                        name="open"
                        role="control"
                        color={colors.text.tertiary}
                        style={!actionable && s.chevronSlot}
                    />
                )}
            </View>
            {unavailable ? (
                <View style={s.tileState}>
                    <Unavailable state={unavailableState!} />
                </View>
            ) : isLoading ? (
                // The shape it will have: a figure, a caption's line, the drawing's height (a
                // gauge's cell is the same height: its gauge stands where these two do).
                <>
                    <HeldFigure held style={s.heldFigure}>
                        <AmountText style={s.tileValue} {...figureFitProps}>
                            {value ?? FIGURE_PLACEHOLDER}
                        </AmountText>
                    </HeldFigure>
                    <HeldFigure held style={s.heldFigure}>
                        <Text style={s.tileCaption} numberOfLines={1}>
                            {caption ?? FIGURE_PLACEHOLDER}
                        </Text>
                    </HeldFigure>
                    <View style={s.tileTrend}>
                        <SkeletonBox width="100%" height={TILE_TREND_HEIGHT} />
                    </View>
                </>
            ) : (
                <>
                    {value && (
                        <HeldFigure held={longHold} style={s.heldFigure}>
                            <AmountText style={s.tileValue} {...figureFitProps}>
                                {value}
                            </AmountText>
                        </HeldFigure>
                    )}
                    {caption && (
                        <Text style={s.tileCaption} numberOfLines={1}>
                            {caption}
                        </Text>
                    )}
                    <View
                        style={[s.tileTrend, barometerValue !== undefined && s.tileGauge]}
                        onLayout={event => setTrendWidth(event.nativeEvent.layout.width)}
                    >
                        {trendData && trendWidth > 0 && (
                            <MiniSparkline
                                data={trendData}
                                color={trendColor ?? colors.accent.primary}
                                width={trendWidth}
                                height={TILE_TREND_HEIGHT}
                                dimmed={holding}
                            />
                        )}
                        {barometerValue !== undefined && (
                            <SentimentArc
                                value={barometerValue}
                                width={TILE_GAUGE_WIDTH}
                                strokeWidth={TILE_GAUGE_STROKE}
                            />
                        )}
                    </View>
                </>
            )}
        </>
    );
    return actionable ? (
        <TouchableOpacity
            style={s.tile}
            onPress={onPress}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={label}
            testID={testID}
        >
            {content}
        </TouchableOpacity>
    ) : (
        <View style={s.tile} accessible={settled} accessibilityLabel={label} testID={testID}>
            {content}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        chevronSlot: {
            opacity: 0,
        },
        // A text list's row: its content on the title's line, where the dots between
        // rows begin and end.
        container: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: spacing.md,
        },
        leftSection: {
            flex: 1,
            gap: 2,
        },
        // The name every list row leads with (Settings, Wallet, Validators), over a
        // caption — so Metrics reads at the size of every other list in the app.
        title: textStyles(colors).rowTitle,
        subtitle: textStyles(colors).caption,
        rightSection: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        // The figure at the row title's size, as the wallet shows an amount.
        value: {
            ...textStyles(colors).rowTitle,
            ...amountFigures,
        },
        unavailableText: textStyles(colors).caption,
        retryButton: {
            minHeight: componentSizes.touchTarget,
            minWidth: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.md,
            backgroundColor: colors.background.tertiary,
        },
        retryText: {
            ...textStyles(colors).caption,
            color: colors.accent.primary,
        },
        // A grid cell stands on the content edges like a row: no ground, the dots between.
        tile: {
            flex: 1,
            minWidth: 0,
            paddingVertical: spacing.md,
            gap: spacing.xs,
        },
        tileHead: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.xs,
        },
        // The figure at a section header's size: a cell leads with its figure, not its name.
        tileValue: {
            ...amountFigures,
            fontSize: typography.fontSize.lg,
            color: colors.text.primary,
        },
        tileCaption: textStyles(colors).label,
        tileTrend: {
            height: TILE_TREND_HEIGHT,
            justifyContent: 'flex-end',
            marginTop: spacing.xs,
        },
        // A gauge is a mark, not a line across the cell: it stands in the cell's middle.
        tileGauge: {
            height: TILE_GAUGE_HEIGHT,
            alignItems: 'center',
        },
        // A covered figure's skeleton hugs it, not the cell's width.
        heldFigure: { alignSelf: 'flex-start' },
        // Failed, a cell says so where its figure stands.
        tileState: {
            flex: 1,
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: spacing.sm,
        },
    })
);
