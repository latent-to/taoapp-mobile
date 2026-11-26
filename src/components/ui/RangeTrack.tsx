/**
 * The range's two ends, named plainly under the chart.
 *
 * The chart above already shows where the price sits inside its range — the line is the
 * range. A dot on a track would restate it and read as a slider begging to be dragged;
 * only the exact Low and High numbers earn the row.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface RangeTrackProps {
    low: number;
    high: number;
    /** Formats in the display currency — the same formatter the leading price uses. */
    formatValue: (value: number) => string;
}

export function RangeTrack({ low, high, formatValue }: RangeTrackProps) {
    const { colors } = useTheme();
    const s = styles(colors);

    // NaN slips past the equality check below (NaN === NaN is false). A range that
    // isn't two finite numbers isn't a range; draw nothing rather than format garbage.
    if (!Number.isFinite(low) || !Number.isFinite(high)) return null;

    if (high === low) {
        return <Text style={[s.label, s.unchanged]}>Unchanged {formatValue(low)}</Text>;
    }

    return (
        <View style={s.labels}>
            <Text style={s.label}>Low {formatValue(low)}</Text>
            <Text style={s.label}>High {formatValue(high)}</Text>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // High wraps under Low when the two do not fit on one line.
        labels: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            columnGap: spacing.md,
        },
        /* The same face the scrub timestamp wears: the two swap through one slot on the
         * subnet page, and identical type is what keeps the swap invisible. */
        label: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        unchanged: {
            textAlign: 'center',
        },
    })
);
