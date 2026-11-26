import React from 'react';
import { truncateAddress } from '@/src/lib/address-format';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useWallet } from '@/src/hooks';
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';
import { useWalletSetupCompletion } from '@/src/hooks/useWalletSetupCompletion';
import {
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

type Props = {
    navigation: StackNavigationProp<WalletSetupParamList, 'WalletSuccess'>;
    route: RouteProp<WalletSetupParamList, 'WalletSuccess'>;
};

/**
 * The end of a create or import flow. App Lock is not offered here any more:
 * the PIN gate stands at the HEAD of these flows — an in-app key cannot have
 * been created without it — so this screen only confirms and hands over.
 */
export function WalletSuccessScreen({ navigation, route }: Props) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { flow } = route.params;
    const { activeWallet } = useWallet();
    const s = styles(colors, layout);
    const isCreate = flow === 'create';

    // The new account is the active one already: Done opens its page, over the wallet.
    const handleDone = useWalletSetupCompletion(navigation, { openWallet: true });

    return (
        <View style={s.container}>
            {/* The bare mark, no art around it (2026-10-28). */}
            <View style={s.iconContainer}>
                <Icon name="success" role="mark" color={colors.status.success} />
            </View>

            <Text style={s.title}>{isCreate ? 'Account created' : 'Account imported'}</Text>
            <Text style={s.subtitle}>{isCreate ? 'It is ready to use.' : 'Welcome back.'}</Text>

            {activeWallet?.address ? (
                <View style={s.addressBox}>
                    {activeWallet.label ? (
                        <Text style={s.walletLabel}>{activeWallet.label}</Text>
                    ) : null}
                    <Text style={s.addressLabel}>
                        {isCreate ? 'Your address' : 'Restored address'}
                    </Text>
                    <Text style={s.addressText}>{truncateAddress(activeWallet.address)}</Text>
                </View>
            ) : null}

            <TouchableOpacity
                accessibilityRole="button"
                style={s.primaryButton}
                onPress={() => handleDone(activeWallet?.id)}
                testID="wallet-success-done"
                activeOpacity={0.8}
            >
                <Text style={s.primaryButtonText}>Done</Text>
            </TouchableOpacity>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            flex: 1,
            // The screen gutter every framed screen has; this one draws its own frame.
            paddingHorizontal: layout.screenPadding,
            paddingVertical: spacing.xxxl,
            justifyContent: 'center',
            alignItems: 'center',
            gap: spacing.md,
        },
        iconContainer: {
            marginBottom: spacing.md,
        },
        title: {
            ...textStyles(colors).h1,
            color: colors.status.success,
            fontSize: typography.fontSize.xxl,
            textAlign: 'center',
        },
        subtitle: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        addressBox: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.control,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.base,
            width: '100%',
            gap: spacing.xs,
        },
        walletLabel: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
        },
        addressLabel: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        addressText: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            fontFamily: typography.fontFamily.medium,
        },
        primaryButton: {
            backgroundColor: colors.accent.primary,
            borderRadius: layout.radius.control,
            minHeight: componentSizes.touchTarget + spacing.sm,
            width: '100%',
            justifyContent: 'center',
            alignItems: 'center',
            marginTop: spacing.sm,
        },
        primaryButtonText: {
            ...textStyles(colors).body,
            color: colors.background.primary,
            fontFamily: typography.fontFamily.semiBold,
        },
    })
);
