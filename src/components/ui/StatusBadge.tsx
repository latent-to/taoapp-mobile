import React from 'react';
import { View, Text, StyleSheet, ViewStyle, TextStyle } from 'react-native';
import {
    useTheme,
    spacing,
    typography,
    textStyles,
    alpha,
    ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';

export type BadgeVariant = 'accent' | 'success' | 'error' | 'warning';

interface StatusBadgeProps {
    label: string;
    variant?: BadgeVariant;
    style?: ViewStyle;
    textStyle?: TextStyle;
}

export function StatusBadge({ label, variant = 'accent', style, textStyle }: StatusBadgeProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();

    const getVariantColor = () => {
        switch (variant) {
            case 'success':
                return colors.status.success;
            case 'error':
                return colors.status.error;
            case 'warning':
                return colors.status.warning;
            case 'accent':
            default:
                return colors.accent.primary;
        }
    };

    const variantColor = getVariantColor();

    return (
        <View
            style={[
                styles(colors, layout).badge,
                { backgroundColor: variantColor + alpha.tint },
                style,
            ]}
        >
            <Text style={[styles(colors, layout).badgeText, { color: variantColor }, textStyle]}>
                {label}
            </Text>
        </View>
    );
}

/** In a row's badge slot the row says the badge's words itself (`spokenBadgeWords`). */
StatusBadge.spokenLabel = ({ label }: Pick<StatusBadgeProps, 'label'>): string => label;

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The pill every badge in the app wears (`BadgePill`): its words a step in from its edge.
        badge: {
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.xxs,
            borderRadius: layout.radius.pill,
        },
        badgeText: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.xs,
        },
    })
);
