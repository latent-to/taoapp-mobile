/**
 * Chart touch indicator component for Victory Native charts
 * Renders a vertical line and dot at the touched position on the chart
 */
import { useDerivedValue } from 'react-native-reanimated';
import { Line as SkiaLine, Circle } from '@shopify/react-native-skia';

interface ChartIndicatorProps {
    /** Chart press state from useChartPressState */
    pressState: any;
    /** Chart bounds with top and bottom coordinates */
    chartBounds: { top: number; bottom: number };
    /** Color for the vertical indicator line */
    lineColor: string;
    /** Color for the indicator dot */
    dotColor: string;
    /**
     * A chart split at its baseline: the dot takes the colour of the side it is on, as the
     * line under it does. `baselineY` is the baseline's canvas y.
     */
    split?: { above: string; below: string; baselineY: number };
}

/**
 * Renders a vertical line and circle indicator for chart touch interactions
 * Used with Victory Native's CartesianChart renderOutside prop
 */
/**
 * The finger's dot alone, in the colour of its side of a split chart's baseline — for a
 * chart that marks the touch with a dot and no line.
 */
export function ChartDot({
    pressState,
    radius,
    split,
}: {
    pressState: any;
    radius: number;
    split: { above: string; below: string; baselineY: number };
}) {
    const { above, below, baselineY } = split;
    const color = useDerivedValue(
        () => (pressState.y.price.position.value <= baselineY ? above : below),
        [above, below, baselineY]
    );
    return (
        <Circle
            cx={pressState.x.position}
            cy={pressState.y.price.position}
            r={radius}
            color={color}
        />
    );
}

export function ChartIndicator({
    pressState,
    chartBounds,
    lineColor,
    dotColor,
    split,
}: ChartIndicatorProps) {
    const lineP1 = useDerivedValue(
        () => ({
            x: pressState.x.position.value,
            y: chartBounds.top,
        }),
        [chartBounds.top]
    );

    const lineP2 = useDerivedValue(
        () => ({
            x: pressState.x.position.value,
            y: chartBounds.bottom,
        }),
        [chartBounds.bottom]
    );

    // Use derived values for opacity to avoid reading .value during render
    const lineOpacity = useDerivedValue(() => {
        return pressState.isActive.value ? 0.5 : 0;
    });

    const circleOpacity = useDerivedValue(() => {
        return pressState.isActive.value ? 1 : 0;
    });

    const above = split?.above;
    const below = split?.below;
    const baselineY = split?.baselineY;
    const circleColor = useDerivedValue(() => {
        if (above === undefined || below === undefined || baselineY === undefined) return dotColor;
        return pressState.y.price.position.value <= baselineY ? above : below;
    }, [above, below, baselineY, dotColor]);

    return (
        <>
            <SkiaLine
                p1={lineP1}
                p2={lineP2}
                color={lineColor}
                strokeWidth={1}
                opacity={lineOpacity}
            />
            <Circle
                cx={pressState.x.position}
                cy={pressState.y.price.position}
                r={4}
                color={circleColor}
                opacity={circleOpacity}
            />
        </>
    );
}
