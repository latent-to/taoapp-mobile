import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ArcSpinner } from '@/src/components/ui/ArcSpinner';
import { ColorPalette, spacing, textStyles, useTheme } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface LoadingSpinnerProps {
    message?: string;
    direction?: 'horizontal' | 'vertical';
    size?: number;
    textSize?: number;
    color?: string;
}

export function LoadingSpinner({
    message,
    direction = 'horizontal',
    size = 16,
    textSize = 14,
    color,
}: LoadingSpinnerProps) {
    const { colors } = useTheme();
    if (!color) color = colors.accent.primary;

    return (
        <View
            style={[
                styles(colors).container,
                direction === 'vertical' && styles(colors).containerVertical,
            ]}
        >
            <ArcSpinner size={size} color={color} />
            {message && (
                <Text style={[styles(colors).text, { fontSize: textSize }]}>{message}</Text>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        container: {
            flexDirection: 'row',
            alignItems: 'center',
            textAlign: 'center',
            gap: spacing.sm,
        },
        containerVertical: {
            flexDirection: 'column',
        },
        spinner: {
            marginRight: spacing.xs,
        },
        text: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
    })
);
