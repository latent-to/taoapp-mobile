/**
 * A chart's axis figures, drawn OVER the data.
 *
 * victory-native paints its axes first and the data above them, so a line that
 * climbs through a figure runs straight over it. Every chart in the app therefore
 * passes the library no axis font: the library still computes and normalizes the
 * ticks (they arrive in `renderOutside`'s argument), and this component draws the
 * labels there — `renderOutside` is the canvas's top layer, above the data.
 *
 * The layout is victory-native's own, kept verbatim (offsets, centring, fit
 * rules), for the one arrangement the app uses: Y figures inset at the left
 * edge of the plot, X figures under it.
 */
import React from 'react';
import { RoundedRect, Text, type SkFont } from '@shopify/react-native-skia';
import { firstOfEachFigure } from '@/src/lib/chart-utils';
import { alpha, spacing } from '@/src/theme';

/** What the overlay needs of a d3 scale: place a value, know the domain. */
interface AxisScale {
    (value: number): number | undefined;
    domain(): number[];
}

interface ChartBoundsLike {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

// victory-native's XAxis/YAxis defaults.
const X_LABEL_OFFSET = 2;
const Y_LABEL_OFFSET = 4;

/**
 * The part of the room under the plot the library no longer keeps once it has no
 * font. It reserves `fontHeight + yLabelOffset * 2` whenever the Y axis has ticks
 * (transformInputData), and keeps the `yLabelOffset * 2` even without a font — so
 * only the font's height is missing. A chart passes this as its bottom padding (0
 * while the font loads, as before), or the X figures land outside the canvas.
 *
 * The Y axis config must keep `labelPosition: 'inset'`: the library's default,
 * 'outset', moves the plot's left edge in by the label offset even with no labels.
 */
export const xAxisLabelSpace = (font: SkFont | null): number => (font ? font.getSize() : 0);

export function ChartAxisLabels({
    font,
    color,
    backgroundColor,
    radius,
    xTicks,
    yTicks,
    xScale,
    yScale,
    chartBounds,
    formatX,
    formatY,
}: {
    /** null while the font loads: the first frames draw no labels, as always. */
    font: SkFont | null;
    color: string;
    /** The host surface and its control radius, resolved outside the Skia canvas. */
    backgroundColor: string;
    radius: number;
    xTicks: number[];
    yTicks: number[];
    xScale: AxisScale;
    yScale: AxisScale;
    chartBounds: ChartBoundsLike;
    formatX: (value: number) => string;
    formatY: (value: number) => string;
}) {
    if (!font) return null;
    const fontSize = font.getSize();
    const widthOf = (text: string) =>
        font.getGlyphWidths(font.getGlyphIDs(text)).reduce((sum, value) => sum + value, 0);

    const [, yDomainEnd = 0] = yScale.domain();
    const yFloor = yScale(yDomainEnd);
    const placedY = yTicks.flatMap(tick => {
        const placed = yScale(tick);
        if (placed === undefined) return [];
        const labelY = placed + fontSize / 3;
        if (!(labelY > fontSize && (yFloor === undefined || labelY < yFloor))) return [];
        return [{ tick, labelY, text: formatY(tick) }];
    });
    const metrics = font.getMetrics();
    const visibleY = firstOfEachFigure(placedY, label => label.text);
    // A quiet, translucent surface softens crossing ink without hiding the host
    // ground. Backings precede all text so nearby ticks never overpaint a figure.
    const yBackings = visibleY.map(label => {
        const width = widthOf(label.text);
        if (width <= 0) return null;
        return (
            <RoundedRect
                key={`background-y-${label.tick}`}
                x={chartBounds.left + Y_LABEL_OFFSET - spacing.xs}
                y={label.labelY + metrics.ascent - spacing.xs}
                width={width + spacing.xs * 2}
                height={metrics.descent - metrics.ascent + spacing.xs * 2}
                r={radius}
                color={backgroundColor}
                opacity={parseInt(alpha.overlay, 16) / 255}
            />
        );
    });
    const yLabels = visibleY.map(label => (
        <Text
            key={`y-${label.tick}`}
            color={color}
            text={label.text}
            font={font}
            x={chartBounds.left + Y_LABEL_OFFSET}
            y={label.labelY}
        />
    ));

    const xLabels = xTicks.map(tick => {
        const placed = xScale(tick);
        if (placed === undefined) return null;
        const text = formatX(tick);
        const labelWidth = widthOf(text);
        const labelX = placed - labelWidth / 2;
        const fits =
            placed >= chartBounds.left &&
            placed <= chartBounds.right &&
            labelX + labelWidth < chartBounds.right;
        if (!fits) return null;
        return (
            <Text
                key={`x-${tick}`}
                color={color}
                text={text}
                font={font}
                x={labelX}
                y={chartBounds.bottom + X_LABEL_OFFSET + fontSize}
            />
        );
    });

    return (
        <>
            {yBackings}
            {yLabels}
            {xLabels}
        </>
    );
}
