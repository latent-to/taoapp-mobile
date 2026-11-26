import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import {
    ColorPalette,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';

export type DateRangeOption = '1D' | '2W' | '1M' | '2M' | '3M' | '6M';

interface DateRangeSelectorProps {
    selectedRange: DateRangeOption;
    onRangeChange: (range: DateRangeOption) => void;
}

const DATE_RANGES: DateRangeOption[] = ['1D', '2W', '1M', '2M', '3M', '6M'];

export function DateRangeSelector({ selectedRange, onRangeChange }: DateRangeSelectorProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    return (
        <View style={styles(colors, layout).container}>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles(colors, layout).scrollContent}
            >
                {DATE_RANGES.map(range => (
                    <TouchableOpacity
                        key={range}
                        style={[
                            styles(colors, layout).button,
                            selectedRange === range && styles(colors, layout).buttonSelected,
                        ]}
                        onPress={() => onRangeChange(range)}
                        activeOpacity={0.7}
                    >
                        <Text
                            style={[
                                styles(colors, layout).buttonText,
                                selectedRange === range &&
                                    styles(colors, layout).buttonTextSelected,
                            ]}
                        >
                            {range}
                        </Text>
                    </TouchableOpacity>
                ))}
            </ScrollView>
        </View>
    );
}

export function getDateRangeParams(range: DateRangeOption): {
    start: string;
    end: string;
} {
    const now = new Date();
    const end = now.toISOString();
    let start: Date;

    switch (range) {
        case '1D':
            start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
            break;
        case '2W':
            start = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
            break;
        case '1M':
            start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
            break;
        case '2M':
            start = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
            break;
        case '3M':
            start = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
            break;
        case '6M':
            start = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);
            break;
        default:
            start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    }

    // Floor to start of day in UTC (00:00:00 UTC)
    start.setUTCHours(0, 0, 0, 0);

    return {
        start: start.toISOString(),
        end,
    };
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            marginVertical: spacing.sm,
        },
        scrollContent: {
            gap: spacing.xs,
        },
        button: {
            paddingVertical: spacing.xs,
            paddingHorizontal: spacing.md,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.secondary,
            borderWidth: 1,
            borderColor: colors.background.tertiary,
        },
        buttonSelected: {
            backgroundColor: colors.accent.primary,
            borderColor: colors.accent.primary,
        },
        buttonText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            fontFamily: typography.fontFamily.display,
        },
        buttonTextSelected: {
            color: colors.background.primary,
        },
    })
);
