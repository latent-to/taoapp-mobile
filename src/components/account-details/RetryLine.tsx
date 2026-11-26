/**
 * A read that failed on the account's page, in words, with Retry on the right — never an empty
 * block that would pass for "none" (the loading rule). Retry is a touch target tall.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function RetryLine({
    words,
    onRetry,
    testID,
}: {
    words: string;
    onRetry: () => void;
    testID?: string;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    return (
        <View style={s.line}>
            <Text style={s.words}>{words}</Text>
            <TouchableOpacity
                style={s.retry}
                onPress={onRetry}
                accessibilityRole="button"
                accessibilityLabel={`Retry: ${words}`}
                testID={testID}
            >
                <Text style={s.retryText}>Retry</Text>
            </TouchableOpacity>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        line: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
        },
        words: { ...textStyles(colors).caption, color: colors.text.tertiary, flexShrink: 1 },
        retry: {
            minHeight: componentSizes.touchTarget,
            minWidth: componentSizes.touchTarget,
            alignItems: 'flex-end',
            justifyContent: 'center',
        },
        retryText: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
    })
);
