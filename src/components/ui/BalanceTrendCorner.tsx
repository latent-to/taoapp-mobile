/**
 * The corner of a shut balance card: the line in miniature, and under it what it did.
 *
 * Both modes render this one component. The stack is deliberate: three things abreast leave
 * the chart squeezed between the figure and its percent with nowhere to go.
 */
import React, { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
    Easing,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withRepeat,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import { useFocusEffect } from '@react-navigation/native';
import { Canvas, Circle, Path } from '@shopify/react-native-skia';
import { EmptyHistoryWave } from '@/src/components/ui/EmptyHistoryWave';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * How wide the miniature is drawn, and the width its wrapper reserves — one number, because
 * the two disagreeing is how a chart ends up stretched or clipped inside its own box. The
 * same width the mini charts on Market are drawn at.
 */
export const MINI_SPARKLINE_WIDTH = 64;
const MINI_SPARKLINE_HEIGHT = 24;

interface BalanceTrendCornerProps {
    /** Sorted ascending. Fewer than two readings draws nothing. */
    prices: number[];
    isPositive: boolean;
    /**
     * Null when the change over the window cannot be stated — a wallet funded
     * mid-window divides by a zero start. The sparkline still draws; a made-up
     * "+0.0%" beside a visibly moving line would be a lie.
     */
    changePercent: number | null;
    /** "1W", "24H" — the window the percent is measured over. */
    rangeLabel: string;
    /**
     * Pauses the arrival pulse — pass false while the host's chart is open, so coming
     * back to the tab does not pulse a corner that is hidden or about to be replaced.
     */
    hintActive?: boolean;
    /**
     * The wallet's history is loaded, the backend serves history, and it has never
     * held value — no rows, or rows of nothing but zeros: the corner then draws the
     * quiet wave where the line will one day be, instead of a solemn chart of nothing.
     * Never true for a mere empty window over a history that has held value.
     */
    emptyHistory?: boolean;
}

/**
 * The same law the big chart draws with: a monotone cubic through the readings. Straight
 * segments would give the miniature hard corners beside the flowing opened chart, and a
 * Catmull or natural spline overshoots peaks. Fritsch–Carlson tangents keep the curve smooth
 * and never taller than the data.
 */
function monotonePath(xs: number[], ys: number[]): string {
    const n = xs.length;
    const dx = xs[1] - xs[0];
    const slopes = [] as number[];
    for (let i = 0; i < n - 1; i += 1) slopes.push((ys[i + 1] - ys[i]) / dx);
    const tangents = [slopes[0]];
    for (let i = 1; i < n - 1; i += 1) {
        tangents.push(slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2);
    }
    tangents.push(slopes[n - 2]);
    // Clamp so no segment can swing past its endpoints.
    for (let i = 0; i < n - 1; i += 1) {
        if (slopes[i] === 0) {
            tangents[i] = 0;
            tangents[i + 1] = 0;
        } else {
            tangents[i] =
                Math.sign(slopes[i]) * Math.min(Math.abs(tangents[i]), 3 * Math.abs(slopes[i]));
            tangents[i + 1] =
                Math.sign(slopes[i]) * Math.min(Math.abs(tangents[i + 1]), 3 * Math.abs(slopes[i]));
        }
    }
    let path = `M ${xs[0]} ${ys[0]}`;
    for (let i = 0; i < n - 1; i += 1) {
        const third = dx / 3;
        path +=
            ` C ${xs[i] + third} ${ys[i] + tangents[i] * third},` +
            ` ${xs[i + 1] - third} ${ys[i + 1] - tangents[i + 1] * third},` +
            ` ${xs[i + 1]} ${ys[i + 1]}`;
    }
    return path;
}

function MiniSparkline({ prices, color }: { prices: number[]; color: string }) {
    if (prices.length < 2) return null;

    const padding = 2;
    const width = MINI_SPARKLINE_WIDTH;
    const height = MINI_SPARKLINE_HEIGHT;
    const chartHeight = height - padding * 2;
    const startX = padding;
    const endX = width - padding;

    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const range = max - min || 1;

    const toY = (price: number) => height - padding - ((price - min) / range) * chartHeight;
    const xs = prices.map((_, index) => startX + (index / (prices.length - 1)) * (endX - startX));
    const ys = prices.map(toY);
    const path = monotonePath(xs, ys);

    return (
        <Canvas style={{ width, height }}>
            <Path path={path} color={color} style="stroke" strokeWidth={1.5} />
            <Circle cx={endX} cy={toY(prices[prices.length - 1])} r={2} color={color} />
        </Canvas>
    );
}

export function BalanceTrendCorner({
    prices,
    isPositive,
    changePercent,
    rangeLabel,
    hintActive = true,
    emptyHistory = false,
}: BalanceTrendCornerProps) {
    const { colors } = useTheme();
    const s = styles(colors);

    /**
     * A few beats on arrival, then silence — the one hint that this corner answers to a
     * tap. It lives here, in the shared component, so both wallets pulse the same way at
     * the same moments (a tab focused, an account just switched). Deliberately finite — an
     * animation that repeats forever is this screen's largest idle cost — and
     * transform-only, so the canvas underneath is never redrawn.
     */
    const reducedMotion = useReducedMotion();
    const hintScale = useSharedValue(1);
    useFocusEffect(
        useCallback(() => {
            if (reducedMotion || !hintActive) return;
            hintScale.value = withRepeat(
                withSequence(
                    withTiming(1.08, { duration: 340, easing: Easing.out(Easing.ease) }),
                    withTiming(1, { duration: 340, easing: Easing.in(Easing.ease) })
                ),
                3,
                false
            );
        }, [reducedMotion, hintActive, hintScale])
    );
    const hintStyle = useAnimatedStyle(() => ({
        transform: [{ scale: hintScale.value }],
    }));

    // The wave outranks the data: a history of nothing but zeros would otherwise draw
    // a solemn flat line of nothing. The pulse stays with it, because the tap still
    // answers — it opens the big chart, wearing the same wave writ large. No percent
    // and no window label: there is nothing to measure yet.
    if (emptyHistory) {
        return (
            <Animated.View style={[s.corner, hintStyle]}>
                <EmptyHistoryWave
                    width={MINI_SPARKLINE_WIDTH}
                    height={MINI_SPARKLINE_HEIGHT}
                    strokeWidth={1.5}
                />
            </Animated.View>
        );
    }
    if (prices.length < 2) return null;
    const lineColor = isPositive ? colors.trend.up : colors.trend.down;
    const textColor = isPositive ? colors.trend.upText : colors.trend.downText;

    return (
        <Animated.View style={[s.corner, hintStyle]}>
            <MiniSparkline prices={prices} color={lineColor} />
            {changePercent !== null && (
                <Text style={[s.trend, { color: textColor }]}>
                    {isPositive ? '+' : ''}
                    {changePercent.toFixed(1)}% · {rangeLabel}
                </Text>
            )}
        </Animated.View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        corner: {
            alignItems: 'flex-end',
            gap: spacing.xs,
        },
        trend: {
            ...textStyles(colors).caption,
        },
    })
);
