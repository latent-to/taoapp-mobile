import React from 'react';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useTheme } from '@/src/theme';

interface SentimentArcProps {
    /** 0–100 index value; the marker dot rides the arc here. */
    value: number;
    /** Overall width in points; the semicircle spans it. */
    width: number;
    strokeWidth: number;
}

/**
 * The extension's sentiment gauge, which is the brand canon: one smooth red→amber→green
 * sweep — no zone bands, so there are no band widths to argue over — with a marker dot
 * riding the arc at the value. The gradient stops are the theme's own polar strokes, so
 * the gauge speaks the same green and red as every chart and button around it.
 */
export function SentimentArc({ value, width, strokeWidth }: SentimentArcProps) {
    const { colors } = useTheme();

    const clamped = Math.max(0, Math.min(100, value));
    const cx = width / 2;
    const radius = (width - strokeWidth) / 2;
    const cy = radius + strokeWidth / 2;
    const dotRadius = strokeWidth * 0.85;
    const height = cy + dotRadius;

    const angle = ((180 - (clamped / 100) * 180) * Math.PI) / 180;
    const dotX = cx + radius * Math.cos(angle);
    const dotY = cy - radius * Math.sin(angle);

    const arcPath = `M ${strokeWidth / 2} ${cy} A ${radius} ${radius} 0 0 1 ${width - strokeWidth / 2} ${cy}`;

    return (
        <Svg width={width} height={height}>
            <Defs>
                <LinearGradient id="sentimentSweep" x1="0" y1="0" x2="1" y2="0">
                    <Stop offset="0" stopColor={colors.trend.down} />
                    <Stop offset="0.2" stopColor={colors.trend.down} />
                    <Stop offset="0.5" stopColor={colors.status.warningStroke} />
                    <Stop offset="0.8" stopColor={colors.trend.up} />
                    <Stop offset="1" stopColor={colors.trend.up} />
                </LinearGradient>
            </Defs>
            <Path
                d={arcPath}
                fill="none"
                stroke="url(#sentimentSweep)"
                strokeWidth={strokeWidth}
                strokeLinecap="round"
            />
            {/* The marker is ink on a polar fill — the same role the Buy label plays —
                ringed with the theme accent so it reads as the interface's own hand. */}
            <Circle
                cx={dotX}
                cy={dotY}
                r={dotRadius}
                fill={colors.action.label}
                stroke={colors.accent.primary}
                strokeWidth={Math.max(1.5, strokeWidth * 0.18)}
            />
        </Svg>
    );
}
