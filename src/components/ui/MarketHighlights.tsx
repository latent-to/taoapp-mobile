import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FiatMeta } from '@/src/lib/fiat-currencies';
import {
    AccessibilityInfo,
    AppState,
    Pressable,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import Animated, {
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { SUBNET_LOGO_DIMENSIONS, SubnetLogo } from '@/src/components/SubnetLogo';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { useLiveAccessibility } from '@/src/hooks/useLiveAccessibility';
import { formatPercentChange } from '@/src/lib/format-utils';
import {
    formatNetworkMetric,
    formatTopTradedValue,
    selectMarketHighlights,
    MARKET_RANKING_TITLES,
    rankingIndex,
    rankingSlot,
    rankingSwipeStep,
} from '@/src/lib/market-highlights';
import {
    amountFigures,
    componentSizes,
    borderRadius,
    type ColorPalette,
    spacing,
    stackFontScale,
    textStyles,
    typography,
    useTheme,
    figureFitProps,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { AmountText } from '@/src/components/ui/AmountText';
import type { SubnetScreenerItem } from '@/src/types/api';
import { Icon, type IconName } from '@/src/components/icons';
import { useFontScale } from '@/src/hooks/useFontScale';

export const MarketHighlights = React.memo(function MarketHighlights({
    subnets,
    listed,
    isUsdMode,
    taoUsdPrice,
    fiat,
    fxNumber,
    onOpen,
    loading = false,
}: {
    /** The whole market — the totals are about it. */
    subnets: readonly SubnetScreenerItem[];
    /** What the table currently lists — the leaderboards follow it. */
    listed: readonly SubnetScreenerItem[];
    isUsdMode: boolean;
    taoUsdPrice: number;
    fiat: FiatMeta;
    fxNumber: number | null;
    onOpen: (item: SubnetScreenerItem) => void;
    /** Draws the band's own skeleton, geometry for geometry. */
    loading?: boolean;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const data = useMemo(() => selectMarketHighlights(subnets, listed), [subnets, listed]);
    const container = s.container;
    // At large system text the two metrics and the two leaderboards each take the full width.
    const stacked = useFontScale() >= stackFontScale;

    if (loading) {
        return <MarketHighlightsSkeleton container={container} stacked={stacked} />;
    }

    const hasMarket = subnets.length > 0;
    const hasListed = listed.length > 0;
    if (!hasMarket && !hasListed) return null;

    const marketCap = formatNetworkMetric(
        data.marketCapTao,
        taoUsdPrice,
        isUsdMode,
        fiat,
        fxNumber
    );
    const volume = formatNetworkMetric(data.volumeTao, taoUsdPrice, isUsdMode, fiat, fxNumber);

    return (
        <View style={container}>
            {hasMarket && (
                <View style={[s.metricsBar, stacked && s.stacked]}>
                    <MarketMetric
                        stacked={stacked}
                        icon="market-cap"
                        label="Market Cap"
                        primary={marketCap.primary}
                        secondary={marketCap.secondary}
                    />
                    <MarketMetric
                        stacked={stacked}
                        icon="volume"
                        label="24h Volume"
                        primary={volume.primary}
                        secondary={volume.secondary}
                    />
                </View>
            )}
            {hasListed && (
                <RankingCarousel
                    data={data}
                    isUsdMode={isUsdMode}
                    taoUsdPrice={taoUsdPrice}
                    fiat={fiat}
                    fxNumber={fxNumber}
                    onOpen={onOpen}
                />
            )}
        </View>
    );
});

/**
 * Line for line the band's own geometry: every placeholder sits in a box as tall as the
 * text it stands for — font size × line height × the system font scale — and the logo
 * placeholder is the logo's size, so data arriving moves nothing.
 */
function MarketHighlightsSkeleton({
    container,
    stacked,
}: {
    container: StyleProp<ViewStyle>;
    stacked: boolean;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const fontScale = useFontScale();
    const [width, setWidth] = useState(0);
    const { count, headerHeight, rowHeight } = rankingGeometry(width, fontScale);
    const line = (fontSize: number) => ({
        height: fontSize * typography.lineHeight.normal * fontScale,
        justifyContent: 'center' as const,
    });
    const labelLine = line(typography.fontSize.xs);
    const overlineLine = line(typography.fontSize.sm);
    const bar = (width: number) => (
        <SkeletonBox width={width} height={typography.fontSize.xs} borderRadius={borderRadius.sm} />
    );
    return (
        <View style={container}>
            <View style={[s.metricsBar, stacked && s.stacked]}>
                {[0, 1].map(key => (
                    <View key={key} style={[s.metricBlock, stacked && s.stackedBlock]}>
                        <View style={[s.metricLabelRow, overlineLine]}>{bar(72)}</View>
                        <View style={labelLine}>{bar(96)}</View>
                    </View>
                ))}
            </View>
            <View style={s.carousel} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
                <View style={s.rankingHeader}>
                    <View style={s.rankingArrow} />
                    <View style={[s.rankingSkeletonTitles, { height: headerHeight }]}>
                        {Array.from({ length: count }, (_, column) => (
                            <View key={column} style={s.rankingSkeletonTitle}>
                                {bar(80)}
                            </View>
                        ))}
                    </View>
                    <View style={s.rankingArrow} />
                </View>
                <View style={s.topSection}>
                    {Array.from({ length: count }, (_, column) => (
                        <View key={column} style={s.column}>
                            {[0, 1, 2].map(row => (
                                <View key={row} style={[s.item, { height: rowHeight }]}>
                                    <SkeletonBox
                                        width={SUBNET_LOGO_DIMENSIONS.sm.width}
                                        height={SUBNET_LOGO_DIMENSIONS.sm.height}
                                        borderRadius={borderRadius.full}
                                    />
                                    <View style={[s.itemContent, labelLine]}>
                                        {bar(56)}
                                        {bar(36)}
                                    </View>
                                </View>
                            ))}
                        </View>
                    ))}
                </View>
            </View>
        </View>
    );
}

function MarketMetric({
    stacked,
    icon,
    label,
    primary,
    secondary,
}: {
    stacked: boolean;
    icon: IconName;
    label: string;
    primary: string;
    secondary: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={[s.metricBlock, stacked && s.stackedBlock]}>
            <View style={s.metricLabelRow}>
                <Icon name={icon} role="inline" color={colors.accent.primary} />
                <Text style={s.metricLabel}>{label}</Text>
            </View>
            <View style={s.metricValues}>
                <AmountText style={s.metricPrimary}>{primary}</AmountText>
                <AmountText style={s.metricSecondary} {...figureFitProps}>
                    {secondary}
                </AmountText>
            </View>
        </View>
    );
}

type RankingCarouselProps = {
    data: ReturnType<typeof selectMarketHighlights>;
    isUsdMode: boolean;
    taoUsdPrice: number;
    fiat: FiatMeta;
    fxNumber: number | null;
    onOpen: (item: SubnetScreenerItem) => void;
};

const RANKING_TRANSITION_MS = 220;

/** The placeholder and live strip reserve exactly the same space. */
function rankingGeometry(width: number, fontScale: number) {
    // Two readable headings plus the arrow targets. Rows retain the full block width.
    const count = fontScale >= stackFontScale || width < componentSizes.touchTarget * 8 ? 1 : 2;
    const columnWidth = Math.max(0, (width - spacing.lg * (count - 1)) / count);
    const titleWidth = Math.max(
        0,
        (width - componentSizes.touchTarget * 2 - spacing.lg * (count - 1)) / count
    );
    const stride = columnWidth + spacing.lg;
    const headerHeight = Math.max(
        componentSizes.touchTarget,
        typography.fontSize.sm * typography.lineHeight.normal * fontScale * 2
    );
    const rowHeight =
        Math.max(
            SUBNET_LOGO_DIMENSIONS.sm.height,
            typography.fontSize.xs * typography.lineHeight.normal * fontScale
        ) +
        spacing.xs * 2;
    return { count, columnWidth, titleWidth, stride, headerHeight, rowHeight };
}

/** Kept separate from market totals: dragging cannot rerender or recalculate the market. */
function RankingCarousel({
    data,
    isUsdMode,
    taoUsdPrice,
    fiat,
    fxNumber,
    onOpen,
}: RankingCarouselProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const fontScale = useFontScale();
    const [width, setWidth] = useState(0);
    const [selected, setSelected] = useState(0);
    const [moving, setMoving] = useState(false);
    // Until the system answers: still, and no reader — the carousel's own defaults.
    const live = useLiveAccessibility();
    const reduceMotion = live.reduceMotion !== false;
    const screenReader = live.screenReader === true;
    const alive = useRef(true);
    const progress = useSharedValue(0);
    const settled = useSharedValue(0);
    const busy = useSharedValue(false);
    const accepted = useSharedValue(false);
    const ended = useSharedValue(false);
    const generation = useSharedValue(0);
    const gestureGeneration = useSharedValue(0);
    const { count, columnWidth, titleWidth, stride, headerHeight, rowHeight } = rankingGeometry(
        width,
        fontScale
    );
    const groups = [data.topTraded, data.topGainers, data.topLosers, data.topEmissions];

    const finish = useCallback(
        (index: number, epoch: number) => {
            if (!alive.current || epoch !== generation.value) return;
            setSelected(index);
            setMoving(false);
            if (screenReader) {
                const titles = Array.from(
                    { length: count },
                    (_, offset) => MARKET_RANKING_TITLES[rankingIndex(index + offset)]
                );
                AccessibilityInfo.announceForAccessibility(titles.join(', '));
            }
        },
        [count, screenReader, generation]
    );
    const start = useCallback(
        (epoch: number) => {
            if (alive.current && epoch === generation.value) setMoving(true);
        },
        [generation]
    );

    const settle = (target: number) => {
        'worklet';
        const epoch = generation.value;
        progress.value = withTiming(
            target,
            { duration: reduceMotion ? 0 : RANKING_TRANSITION_MS },
            finished => {
                if (!finished || epoch !== generation.value) return;
                const index = rankingIndex(target);
                settled.value = index;
                progress.value = index;
                busy.value = false;
                scheduleOnRN(finish, index, epoch);
            }
        );
    };

    const reset = useCallback(() => {
        generation.value += 1;
        accepted.value = false;
        cancelAnimation(progress);
        progress.value = settled.value;
        busy.value = false;
        if (alive.current) {
            setSelected(settled.value);
            setMoving(false);
        }
    }, [accepted, busy, generation, progress, settled]);

    useEffect(() => {
        alive.current = true;
        // Leaving the front (or coming back) drops a transition half way.
        const app = AppState.addEventListener('change', reset);
        return () => {
            alive.current = false;
            reset();
            app.remove();
        };
    }, [reset]);

    // A change of either setting mid-transition drops it too — a change, not the first answer.
    const knownSettings = useRef<string | null>(null);
    useEffect(() => {
        const settings = `${live.reduceMotion}|${live.screenReader}`;
        if (live.reduceMotion === null || live.screenReader === null) return;
        if (knownSettings.current !== null && knownSettings.current !== settings) reset();
        knownSettings.current = settings;
    }, [live.reduceMotion, live.screenReader, reset]);

    useEffect(() => {
        // A rotation/font change invalidates the old drag distance, not the selected category.
        generation.value += 1;
        accepted.value = false;
        cancelAnimation(progress);
        progress.value = settled.value;
        busy.value = false;
        setSelected(settled.value);
        setMoving(false);
    }, [width, fontScale, accepted, busy, generation, progress, settled]);

    const move = (direction: number) => {
        scheduleOnUI(() => {
            'worklet';
            if (busy.value || width <= 0) return;
            busy.value = true;
            scheduleOnRN(start, generation.value);
            settle(settled.value + direction);
        });
    };
    const pan = Gesture.Pan()
        .enabled(width > 0 && !screenReader)
        .activeOffsetX([-spacing.md, spacing.md])
        .failOffsetY([-spacing.sm, spacing.sm])
        .onStart(() => {
            accepted.value = !busy.value;
            ended.value = false;
            gestureGeneration.value = generation.value;
            if (!accepted.value) return;
            busy.value = true;
            scheduleOnRN(start, generation.value);
        })
        .onUpdate(event => {
            if (!accepted.value || gestureGeneration.value !== generation.value) return;
            progress.value = settled.value - Math.max(-1, Math.min(1, event.translationX / stride));
        })
        .onEnd((event, success) => {
            ended.value = true;
            if (!accepted.value || gestureGeneration.value !== generation.value) return;
            settle(
                settled.value +
                    (success ? rankingSwipeStep(event.translationX, event.velocityX, stride) : 0)
            );
        })
        .onFinalize(() => {
            if (accepted.value && !ended.value && gestureGeneration.value === generation.value)
                settle(settled.value);
            accepted.value = false;
        });

    const valueForItem = (category: number, item: SubnetScreenerItem) =>
        category === 0
            ? formatTopTradedValue(
                  item.total_volume_tao_1d || 0,
                  taoUsdPrice,
                  isUsdMode,
                  fiat,
                  fxNumber
              )
            : category === 3
              ? `${item.emission_pct.toFixed(2)}%`
              : formatPercentChange(item.price_1d_pct_change || 0);

    return (
        <GestureDetector gesture={pan}>
            <View
                style={s.carousel}
                testID="market-rankings"
                onLayout={event => setWidth(event.nativeEvent.layout.width)}
            >
                <View style={s.rankingHeader}>
                    <Pressable
                        testID="rankings-previous"
                        style={s.rankingArrow}
                        accessibilityRole="button"
                        accessibilityLabel="Previous rankings"
                        accessibilityState={{ disabled: moving }}
                        disabled={moving}
                        onPress={() => move(-1)}
                    >
                        <Icon name="back" role="control" color={colors.text.secondary} />
                    </Pressable>
                    <View style={[s.rankingTitles, { height: headerHeight }]}>
                        {MARKET_RANKING_TITLES.map((title, category) => (
                            <RankingSlot
                                key={title}
                                category={category}
                                progress={progress}
                                width={titleWidth}
                                stride={titleWidth + spacing.lg}
                                height={headerHeight}
                                visible={rankingIndex(category - selected) < count}
                                title
                            >
                                <Text
                                    style={s.rankingTitle}
                                    accessibilityRole="header"
                                    numberOfLines={2}
                                >
                                    {title}
                                </Text>
                            </RankingSlot>
                        ))}
                    </View>
                    <Pressable
                        testID="rankings-next"
                        style={s.rankingArrow}
                        accessibilityRole="button"
                        accessibilityLabel="Next rankings"
                        accessibilityState={{ disabled: moving }}
                        disabled={moving}
                        onPress={() => move(1)}
                    >
                        <Icon name="open" role="control" color={colors.text.secondary} />
                    </Pressable>
                </View>
                <View style={[s.rankingBody, { height: rowHeight * 3 }]}>
                    {groups.map((items, category) => (
                        <RankingSlot
                            key={MARKET_RANKING_TITLES[category]}
                            category={category}
                            progress={progress}
                            width={columnWidth}
                            stride={stride}
                            height={rowHeight * 3}
                            visible={!moving && rankingIndex(category - selected) < count}
                        >
                            {items.length === 0 ? (
                                <Text style={s.rankingEmpty}>
                                    {category === 2 ? 'No declines in 24h' : 'No data available'}
                                </Text>
                            ) : (
                                items.map(item => {
                                    const name = item.subnet_name || `SN${item.netuid}`;
                                    const value = valueForItem(category, item);
                                    const color =
                                        category === 1 || category === 2
                                            ? item.price_1d_pct_change >= 0
                                                ? colors.status.success
                                                : colors.status.error
                                            : colors.text.secondary;
                                    return (
                                        <TouchableOpacity
                                            key={item.netuid}
                                            style={[s.item, { height: rowHeight }]}
                                            accessibilityRole="button"
                                            accessibilityLabel={`${name}, ${value}`}
                                            accessibilityHint="Opens the subnet page"
                                            onPress={() => {
                                                if (!busy.value) onOpen(item);
                                            }}
                                        >
                                            <SubnetLogo netuid={item.netuid} size="sm" />
                                            <View style={s.itemContent}>
                                                <Text style={s.itemName} numberOfLines={1}>
                                                    {name}
                                                </Text>
                                                <AmountText
                                                    style={[s.itemValue, { color }]}
                                                    {...figureFitProps}
                                                >
                                                    {value}
                                                </AmountText>
                                            </View>
                                        </TouchableOpacity>
                                    );
                                })
                            )}
                        </RankingSlot>
                    ))}
                </View>
            </View>
        </GestureDetector>
    );
}

function RankingSlot({
    category,
    progress,
    width,
    stride,
    height,
    visible,
    title = false,
    children,
}: {
    category: number;
    progress: SharedValue<number>;
    width: number;
    stride: number;
    height: number;
    visible: boolean;
    title?: boolean;
    children: React.ReactNode;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const position = useAnimatedStyle(() => ({
        transform: [{ translateX: rankingSlot(category, progress.value) * stride }],
    }));
    return (
        <Animated.View
            style={[s.rankingSlot, title && s.rankingTitleSlot, { width, height }, position]}
            pointerEvents={visible && !title ? 'auto' : 'none'}
            accessibilityElementsHidden={!visible}
            importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
        >
            {children}
        </Animated.View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // No top padding: the Subnets band over it is the whole gap under the title.
        container: {
            marginBottom: spacing.sm,
            gap: spacing.md,
        },
        metricsBar: {
            flexDirection: 'row',
            alignItems: 'center',
            // The same gutter as the TOP TRADED / TOP GAINERS columns below, so the
            // second metric's left edge lines up with TOP GAINERS to the pixel.
            gap: spacing.lg,
            paddingVertical: spacing.xs,
        },
        carousel: { gap: spacing.sm },
        rankingHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            borderBottomWidth: 1,
            borderBottomColor: colors.separator.line,
        },
        rankingArrow: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        rankingSkeletonTitles: { flex: 1, flexDirection: 'row', gap: spacing.lg },
        rankingSkeletonTitle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
        rankingTitles: { flex: 1, overflow: 'hidden' },
        rankingTitle: { ...textStyles(colors).overline, textAlign: 'center' },
        rankingBody: { overflow: 'hidden' },
        rankingSlot: { position: 'absolute', top: 0, left: 0 },
        rankingTitleSlot: { justifyContent: 'center' },
        rankingEmpty: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
            paddingVertical: spacing.xs,
        },
        topSection: {
            flexDirection: 'row',
            gap: spacing.lg,
        },
        metricBlock: {
            flex: 1,
            alignItems: 'center',
        },
        metricLabelRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            marginBottom: spacing.xs,
        },
        metricLabel: {
            ...textStyles(colors).overline,
        },
        metricValues: {
            flexDirection: 'row',
            alignItems: 'baseline',
            gap: spacing.xs,
        },
        /* The sums wear exactly what the leaderboard values wear — the amount face at
         * label size — so the whole block reads as one table. */
        metricPrimary: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.primary,
        },
        metricSecondary: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.secondary,
            flexShrink: 1,
        },
        column: {
            flex: 1,
        },
        stacked: {
            flexDirection: 'column',
            alignItems: 'stretch',
            gap: spacing.md,
        },
        // Sized by content: a flex basis of zero collapses in a column of unknown height.
        stackedBlock: {
            flex: 0,
        },
        // Compact by the owner's call: half the touch-target pitch. The row is still
        // a button; density won over the 44pt guideline here, deliberately.
        item: {
            paddingVertical: spacing.xs,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        itemContent: {
            flex: 1,
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: spacing.sm,
        },
        itemName: {
            ...textStyles(colors).label,
            color: colors.text.primary,
            flexShrink: 1,
        },
        itemValue: {
            ...textStyles(colors).label,
            ...amountFigures,
            textAlign: 'right',
        },
    })
);
