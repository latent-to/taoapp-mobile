/**
 * WalletEmptyState — shared "no account yet" state for the Lite Wallet tab and
 * the Pro Portfolio tab. One CTA that opens the account sheet's add view.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

export function WalletEmptyState({ onAddAccount }: { onAddAccount: () => void }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <View style={s.container}>
            <Icon name="wallet" role="mark" color={colors.accent.primary} />
            <Text style={s.title}>Your wallet starts here</Text>
            <Text style={s.secondary}>Create, import, connect or watch an account.</Text>
            <TouchableOpacity
                style={s.primaryButton}
                onPress={onAddAccount}
                accessibilityRole="button"
                accessibilityLabel="Add account"
            >
                <Text style={s.primaryButtonText}>Add account</Text>
            </TouchableOpacity>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // No gutter of its own: both call sites render this inside ScreenWrapper, which owns it.
        container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.base },
        // Centred as lines, not only as a box: at large text both wrap.
        title: { ...textStyles(colors).h2, textAlign: 'center' },
        secondary: { ...textStyles(colors).caption, textAlign: 'center' },
        primaryButton: {
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            backgroundColor: colors.accent.primary,
            paddingHorizontal: spacing.xl,
            alignItems: 'center',
            justifyContent: 'center',
        },
        primaryButtonText: {
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.base,
            color: colors.background.primary,
        },
    })
);
