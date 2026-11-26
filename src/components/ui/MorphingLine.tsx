/**
 * A chart's line that turns into its next shape instead of jumping: a new range, a new
 * unit, a new candle all flow from the line on screen into the new one.
 *
 * The line is drawn from `morphVertices` (src/lib/chart-morph.ts) — the chart's own
 * monotone curve, re-sampled to a fixed vertex count so any two lines on one canvas
 * blend. One progress drives everything that moves with the line: the line, the
 * opening-value baseline under it and the live end dot, so they never part mid-flight.
 *
 * Given `split` and a baseline, the line reads against its opening value: above it in one
 * colour, below it in the other, each part over a fill of its colour that fades into the
 * baseline — the part of the window spent in gain and the part spent in loss, at a glance.
 *
 * It moves only when what it draws changes — a re-render for a scrub or a neighbour
 * redraws nothing. A change mid-flight continues from the frame on screen. The first
 * draw, a change of canvas width and reduced motion all land without animating.
 */
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import {
    DashPathEffect,
    Group,
    Line as SkiaLine,
    LinearGradient,
    Path,
    Skia,
    type SkPath,
    vec,
} from '@shopify/react-native-skia';
import {
    Easing,
    useDerivedValue,
    useReducedMotion,
    useSharedValue,
    withDelay,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { morphEnd, morphVertices, sameVertices, type CanvasPoint } from '@/src/lib/chart-morph';
import { alpha, chartBaseline, chartMorphMs } from '@/src/theme';
import { HOLD_ANNOUNCE_MS } from '@/src/hooks/useLongHold';

const MORPH = { duration: chartMorphMs, easing: Easing.out(Easing.cubic) } as const;

/** The held line's strength: the theme's loading-overlay level. */
export const DIMMED_OPACITY = parseInt(alpha.overlay, 16) / 255;

/**
 * A held line quietens only when the next range is slow to come: one that lands within
 * this (a kept copy read from disk, a quick answer) never flickers dim and back.
 */
const DIM_AFTER_MS = HOLD_ANNOUNCE_MS;
const DIM_FADE = { duration: chartMorphMs, easing: Easing.out(Easing.cubic) } as const;

/** What the chart's end marker is handed: the line's end, wherever the morph has it. */
export interface MorphingEnd {
    readonly x: SharedValue<number>;
    readonly y: SharedValue<number>;
}

interface ChartBoundsLike {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
}

/** The colours of a line read against its baseline: above it, and below it. */
export interface BaselineSplit {
    readonly above: string;
    readonly below: string;
}

function pathOf(vertices: readonly number[]): SkPath {
    const builder = Skia.PathBuilder.Make();
    builder.moveTo(vertices[0], vertices[1]);
    for (let at = 2; at < vertices.length; at += 2) builder.lineTo(vertices[at], vertices[at + 1]);
    return builder.build();
}

/** Runs on both threads: the derived values below call it on the UI thread every frame. */
function lerp(from: number, to: number, progress: number): number {
    'worklet';
    return from + (to - from) * progress;
}

export function MorphingLine({
    points,
    chartBounds,
    color,
    strokeWidth,
    baselineY = null,
    baselineColor,
    dimmed = false,
    endMarker,
    split,
}: {
    /** The chart's own points for the series, in canvas pixels (the render arg's points). */
    points: readonly CanvasPoint[];
    chartBounds: ChartBoundsLike;
    color: string;
    strokeWidth: number;
    /**
     * Canvas y of the window's opening value — the level the header's change is counted
     * from. Null hides the line (the header names no change).
     */
    baselineY?: number | null;
    /**
     * The opening line's colour — `colors.chart.baseline`, handed in: this draws inside
     * the Skia canvas, which React context (the theme) does not reach.
     */
    baselineColor: string;
    /** The previous range held while the next one loads: quiet, nothing to read on it. */
    dimmed?: boolean;
    /** The live end dot, placed on the line's end through the whole morph. */
    endMarker?: (end: MorphingEnd) => React.ReactNode;
    /**
     * Colour the line by its side of the baseline, each side over a fill fading into it.
     * Needs a baseline; held (dimmed), the whole picture stays, only quieter.
     */
    split?: BaselineSplit;
}) {
    const reducedMotion = useReducedMotion();
    const columns = Math.round(chartBounds.right - chartBounds.left);
    const vertices = useMemo(() => morphVertices(points, columns), [points, columns]);

    const progress = useSharedValue(1);
    const strength = useSharedValue(dimmed ? DIMMED_OPACITY : 1);
    useLayoutEffect(() => {
        strength.value = dimmed
            ? withDelay(DIM_AFTER_MS, withTiming(DIMMED_OPACITY, DIM_FADE))
            : withTiming(1, DIM_FADE);
    }, [dimmed, strength]);
    // The paths' start value, made once per line — not per render, and not at import
    // (Skia is not up yet when a web bundle imports the screens).
    const emptyPath = useMemo(() => Skia.Path.Make(), []);
    const fromPath = useSharedValue<SkPath>(emptyPath);
    const toPath = useSharedValue<SkPath>(emptyPath);
    const fromBaseline = useSharedValue(0);
    const toBaseline = useSharedValue(0);
    const fromEnd = useSharedValue({ x: 0, y: 0 });
    const toEnd = useSharedValue({ x: 0, y: 0 });
    const drawn = useRef<readonly number[] | null>(null);
    const drawnBaseline = useRef<number | null>(null);

    // Before paint: a new shape never shows a frame of itself before its morph starts.
    useLayoutEffect(() => {
        if (vertices === null) {
            drawn.current = null;
            return;
        }
        const sameLine = sameVertices(drawn.current, vertices);
        if (sameLine && drawnBaseline.current === baselineY) return;
        const target = pathOf(vertices);
        const end = morphEnd(vertices);
        const baseline = baselineY ?? toBaseline.value;
        const blends =
            !reducedMotion &&
            drawn.current !== null &&
            drawn.current.length === vertices.length &&
            !sameLine;
        if (blends) {
            // Continue from the frame on screen, wherever a morph in flight has it.
            const now = progress.value;
            fromPath.value =
                now >= 1
                    ? toPath.value
                    : (toPath.value.interpolate(fromPath.value, now) ?? toPath.value);
            fromBaseline.value = lerp(fromBaseline.value, toBaseline.value, now);
            fromEnd.value = {
                x: lerp(fromEnd.value.x, toEnd.value.x, now),
                y: lerp(fromEnd.value.y, toEnd.value.y, now),
            };
            // A baseline appearing has nowhere to come from: it starts where it lands.
            if (drawnBaseline.current === null) fromBaseline.value = baseline;
            toPath.value = target;
            toBaseline.value = baseline;
            toEnd.value = end;
            progress.value = 0;
            progress.value = withTiming(1, MORPH);
        } else {
            fromPath.value = target;
            toPath.value = target;
            fromBaseline.value = baseline;
            toBaseline.value = baseline;
            fromEnd.value = end;
            toEnd.value = end;
            progress.value = 1;
        }
        drawn.current = vertices;
        drawnBaseline.current = baselineY;
    });

    // Skia's `a.interpolate(b, w)` weighs `a` by w and `b` by 1 - w (SkPath.interpolate:
    // "contribution of this path"), so `to.interpolate(from, p)` is the old line at p = 0
    // and the new one at p = 1 — the order victory-native's useAnimatedPath uses too.
    const path = useDerivedValue(() => {
        const now = progress.value;
        if (now >= 1) return toPath.value;
        return toPath.value.interpolate(fromPath.value, now) ?? toPath.value;
    });
    const baselineAt = useDerivedValue(() =>
        lerp(fromBaseline.value, toBaseline.value, progress.value)
    );
    const { left, right } = chartBounds;
    const baselineFrom = useDerivedValue(() => vec(left, baselineAt.value), [left]);
    const baselineTo = useDerivedValue(() => vec(right, baselineAt.value), [right]);
    const endX = useDerivedValue(() => lerp(fromEnd.value.x, toEnd.value.x, progress.value));
    const endY = useDerivedValue(() => lerp(fromEnd.value.y, toEnd.value.y, progress.value));

    // The split, drawn as one fill and one stroke, each with a gradient that changes colour
    // at the baseline: no clipping, no second pass — the picture costs what a plain line
    // and its fill cost, every frame a live dot keeps the canvas redrawing.
    const { top, bottom } = chartBounds;
    // A line lying on its baseline from end to end (an unchanged balance, a range with no
    // trades) has no side to show: it is drawn whole, in its own colour, not half and half.
    const flatOnBaseline = useMemo(
        () =>
            baselineY !== null &&
            points.every(point => point.y == null || Math.abs(point.y - baselineY) < 0.5),
        [points, baselineY]
    );
    const splitOn = split !== undefined && baselineY !== null && !flatOnBaseline;
    // The area between the line and the baseline, built only for a split line, and only
    // when the line or the baseline moves (a morph), never at rest.
    const area = useDerivedValue(() => {
        const line = path.value;
        if (!splitOn || line.countPoints() === 0) return line;
        const first = line.getPoint(0);
        const last = line.getLastPt();
        const builder = Skia.PathBuilder.MakeFromPath(line);
        builder.lineTo(last.x, baselineAt.value);
        builder.lineTo(first.x, baselineAt.value);
        builder.close();
        return builder.build();
    }, [splitOn]);
    // Where the baseline falls down the canvas, 0 at the top and 1 at the bottom: the
    // gradients' hard stop.
    const cut = useDerivedValue(() => {
        const span = bottom - top;
        const at = span > 0 ? (baselineAt.value - top) / span : 0.5;
        const t = Math.min(1, Math.max(0, at));
        return [0, t, t, 1];
    }, [top, bottom]);
    // The stroke's stop sits half a stroke lower: a stretch running along the baseline reads
    // as level — the colour above it, as the dot and the header count level — never as a
    // ribbon split down its middle.
    const strokeCut = useDerivedValue(() => {
        const span = bottom - top;
        const at = span > 0 ? (baselineAt.value + strokeWidth / 2 - top) / span : 0.5;
        const t = Math.min(1, Math.max(0, at));
        return [0, t, t, 1];
    }, [top, bottom, strokeWidth]);
    const gradientStart = useMemo(() => vec(0, top), [top]);
    const gradientEnd = useMemo(() => vec(0, bottom), [bottom]);

    if (vertices === null) return null;
    // A split chart held while the next range loads stays the same picture, only quieter:
    // nothing it draws disappears and comes back, so the next range flows out of it.
    const splitShown = splitOn;
    return (
        <Group opacity={strength}>
            {baselineY !== null && (!dimmed || splitShown) ? (
                <SkiaLine
                    p1={baselineFrom}
                    p2={baselineTo}
                    color={baselineColor}
                    strokeWidth={chartBaseline.width}
                >
                    <DashPathEffect intervals={[...chartBaseline.dash]} />
                </SkiaLine>
            ) : null}
            {split && splitShown ? (
                <>
                    <Path path={area}>
                        <LinearGradient
                            start={gradientStart}
                            end={gradientEnd}
                            colors={[
                                split.above + alpha.strong,
                                split.above + alpha.none,
                                split.below + alpha.none,
                                split.below + alpha.strong,
                            ]}
                            positions={cut}
                        />
                    </Path>
                    <Path
                        path={path}
                        style="stroke"
                        strokeWidth={strokeWidth}
                        strokeJoin="round"
                        strokeCap="round"
                    >
                        <LinearGradient
                            start={gradientStart}
                            end={gradientEnd}
                            colors={[split.above, split.above, split.below, split.below]}
                            positions={strokeCut}
                        />
                    </Path>
                </>
            ) : (
                <Path
                    path={path}
                    style="stroke"
                    color={color}
                    strokeWidth={strokeWidth}
                    strokeJoin="round"
                    strokeCap="round"
                />
            )}
            {/* Held, the end dot quiets with the line rather than blinking out and back. */}
            {endMarker ? endMarker({ x: endX, y: endY }) : null}
        </Group>
    );
}
