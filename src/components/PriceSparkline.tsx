import React from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';
import { useTheme } from '@/src/theme';
import { getPriceChartYDomain } from '@/src/lib/chart-utils';

export interface SparklineDataPoint {
    timestamp: number;
    price: number;
}

interface PriceSparklineProps {
    /** Array of price data points */
    data: SparklineDataPoint[] | number[];
    /** Width of the sparkline */
    width?: number;
    /** Height of the sparkline */
    height?: number;
    /** Color for the line - defaults to determining by trend */
    color?: string;
    /** Stroke width */
    strokeWidth?: number;
    /** Whether to auto-color based on trend (green for up, red for down) */
    autoColor?: boolean;
}

/**
 * A lightweight sparkline component for displaying price trends
 * Can be used with either an array of SparklineDataPoint objects or simple number arrays
 */
export function PriceSparkline({
    data,
    width = 48,
    height = 20,
    color,
    strokeWidth = 1.5,
    autoColor = true,
}: PriceSparklineProps) {
    const { colors } = useTheme();
    if (!data || data.length < 2) return null;

    const prices: number[] =
        typeof data[0] === 'number'
            ? (data as number[])
            : (data as SparklineDataPoint[]).map(d => d.price);

    if (prices.length < 2) return null;

    const padding = 1;
    const chartWidth = width - padding * 2;
    const chartHeight = height - padding * 2;

    const yDomain = getPriceChartYDomain(prices);
    if (!yDomain) return null;
    const { domainLow, domainHigh } = yDomain;
    const yRange = domainHigh - domainLow || 1;

    // Determine the color based on trend if autoColor is enabled
    let lineColor = color;
    if (!lineColor && autoColor) {
        const firstPrice = prices[0];
        const lastPrice = prices[prices.length - 1];
        lineColor = lastPrice >= firstPrice ? colors.trend.up : colors.trend.down;
    }
    if (!lineColor) {
        lineColor = colors.accent.primary;
    }

    const points = prices
        .map((price, index) => {
            const x = padding + (index / (prices.length - 1)) * chartWidth;
            const y = height - padding - ((price - domainLow) / yRange) * chartHeight;
            return `${x},${y}`;
        })
        .join(' ');

    return (
        <View style={[styles.container, { width, height }]}>
            <Svg width={width} height={height}>
                <Polyline
                    points={points}
                    fill="none"
                    stroke={lineColor}
                    strokeWidth={strokeWidth}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </Svg>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        overflow: 'hidden',
    },
});
