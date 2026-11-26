/**
 * The one line between two rows of a list: a row of fine round dots, quieter than a rule
 * and lighter on the eye down a long list.
 *
 * The page or sheet frame owns both edges; this line adds no inset. Drawn
 * between rows only: a list ends at its last row, not at a line under it.
 *
 * The dots wear `separator.dots`, a step above the content line: a dot covers a fraction
 * of the pixels a rule does, and in the canon's own step it would all but disappear.
 */
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import { spacing, useTheme } from '@/src/theme';

/** Each dot's diameter, and the distance from one dot to the next. */
const DOT = 1.5;
const PITCH = 8;

/** How tall the line stands between two rows. */
export const DIVIDER_HEIGHT = DOT;

/**
 * Which ends of the list this piece of line closes. A list drawn in one piece closes
 * both. A table split into a pinned pane and a scrolling one is still one list: each
 * pane draws its part of every line. The line adds no inset at either end — the frame
 * owns the list's outer edges — so the dots run on across the seam unbroken.
 */
export type DividerEnds = 'both' | 'start' | 'end';

/**
 * A column line's end that meets no row line — the grid's first row's top, its last row's
 * bottom. It stops where the cells' content does instead of running to the edge.
 */
export type ColumnDividerInset = 'top' | 'bottom';

export function Divider({
    ends = 'both',
    vertical = false,
    inset,
}: {
    ends?: DividerEnds;
    /** Between two columns of a grid: the same dots, standing the column's full height. */
    vertical?: boolean;
    /** A vertical line's free end, held in from the edge. */
    inset?: ColumnDividerInset;
}) {
    const { colors } = useTheme();
    // The dots run to a measured width: a percentage drawn once kept the old width after the
    // window changed (seen on an unfolding foldable), so the line is redrawn when it does.
    const [width, setWidth] = useState<number | null>(null);
    if (vertical) return <ColumnDivider inset={inset} />;
    return (
        <View
            onLayout={event => setWidth(event.nativeEvent.layout.width)}
            style={[
                styles.line,
                ends === 'start' && styles.openEnd,
                ends === 'end' && styles.openStart,
            ]}
            accessible={false}
            importantForAccessibility="no"
        >
            {/* A zero-length dash with a round cap is a round dot. */}
            <Svg width={width ?? '100%'} height={DOT}>
                <Line
                    x1={DOT / 2}
                    y1={DOT / 2}
                    x2={width ?? '100%'}
                    y2={DOT / 2}
                    stroke={colors.separator.dots}
                    strokeWidth={DOT}
                    strokeLinecap="round"
                    strokeDasharray={[0, PITCH]}
                />
            </Svg>
        </View>
    );
}

/**
 * The dots down a grid's seam. The column takes the row's height from the cells beside it and
 * measures it, and the line is drawn to that number: a line sized in percent inside an overlay
 * resolves against no height and stops short.
 */
function ColumnDivider({ inset }: { inset?: ColumnDividerInset }) {
    const { colors } = useTheme();
    const [height, setHeight] = useState(0);
    // The cells' own vertical padding: the free end lines up with their content.
    const top = inset === 'top' ? spacing.md : 0;
    const bottom = inset === 'bottom' ? spacing.md : 0;
    return (
        <View
            style={styles.column}
            onLayout={event => setHeight(event.nativeEvent.layout.height)}
            accessible={false}
            importantForAccessibility="no"
        >
            {height > 0 && (
                <Svg width={DOT} height={height} style={StyleSheet.absoluteFill}>
                    <Line
                        x1={DOT / 2}
                        y1={top + DOT / 2}
                        x2={DOT / 2}
                        y2={height - bottom - DOT / 2}
                        stroke={colors.separator.dots}
                        strokeWidth={DOT}
                        strokeLinecap="round"
                        strokeDasharray={[0, PITCH]}
                    />
                </Svg>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    line: {
        height: DOT,
        marginHorizontal: 0,
    },
    column: {
        width: DOT,
        alignSelf: 'stretch',
    },
    openEnd: { marginRight: 0 },
    openStart: { marginLeft: 0 },
});
