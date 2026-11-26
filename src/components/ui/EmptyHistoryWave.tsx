/**
 * The empty state of a balance chart: a quiet, deterministic wave where the line will
 * one day be. Decoration, never data — drawn on its own canvas, well clear of the real
 * chart, so it can never lend fake dollars to an axis or a scrubbing finger.
 *
 * Static on purpose: an endless shimmer on an idle screen is the most expensive way to
 * say "nothing here". The stroke is INK, not a background step: a 2pt line has no area
 * to read tone from, so a neighbouring surface colour simply vanishes into the page.
 * Muted ink at overlay strength lands around 2:1 on both themes — plainly a line,
 * plainly quieter than any text. The container speaks for the picture, or VoiceOver
 * would get silence where sighted users get a promise.
 */
import React, { useState } from 'react';
import { View } from 'react-native';
import { Canvas, Path } from '@shopify/react-native-skia';
import { alpha, useTheme } from '@/src/theme';

interface EmptyHistoryWaveProps {
    /** Fixed width — the corner's miniature. Omitted, the wave fills its host. */
    width?: number;
    height: number;
    strokeWidth?: number;
}

/** A few unhurried periods, sized to the drawing: the miniature gets fewer than the canvas. */
function wavePath(width: number, height: number): string {
    const cycles = width >= 200 ? 2.5 : 1.5;
    const amplitude = height * 0.32;
    const midY = height / 2;
    const steps = 48;
    let path = '';
    for (let i = 0; i <= steps; i += 1) {
        const x = (i / steps) * width;
        const y = midY + amplitude * Math.sin((i / steps) * cycles * 2 * Math.PI);
        path += `${i === 0 ? 'M' : ' L'} ${x} ${y}`;
    }
    return path;
}

export function EmptyHistoryWave({ width, height, strokeWidth = 2 }: EmptyHistoryWaveProps) {
    const { colors } = useTheme();
    const [measuredWidth, setMeasuredWidth] = useState(0);
    const resolvedWidth = width ?? measuredWidth;

    return (
        <View
            style={width !== undefined ? { width, height } : { alignSelf: 'stretch', height }}
            onLayout={
                width !== undefined
                    ? undefined
                    : event => setMeasuredWidth(event.nativeEvent.layout.width)
            }
            accessible
            accessibilityLabel="No balance history yet"
        >
            {resolvedWidth > 0 && (
                <Canvas style={{ width: resolvedWidth, height }} pointerEvents="none">
                    <Path
                        path={wavePath(resolvedWidth, height)}
                        color={colors.text.tertiary + alpha.overlay}
                        style="stroke"
                        strokeWidth={strokeWidth}
                        strokeCap="round"
                    />
                </Canvas>
            )}
        </View>
    );
}
