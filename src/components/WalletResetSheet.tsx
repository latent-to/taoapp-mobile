import React, { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { isWalletResetConfirmed, WALLET_RESET_CONFIRMATION } from '@/src/lib/wallet-reset';
import {
    componentSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

interface WalletResetSheetProps {
    visible: boolean;
    busy: boolean;
    busyLabel: string;
    /**
     * The reset passed its commit barrier but the JS reload failed. The sheet
     * must stay blocking: the in-memory session is stale (its secure data is
     * already deleted) and only a restart finishes the reset.
     */
    restartRequired: boolean;
    onRetryRestart: () => void;
    error: string | null;
    onClose: () => void;
    onConfirm: () => void;
}

export function WalletResetSheet({
    visible,
    busy,
    busyLabel,
    restartRequired,
    onRetryRestart,
    error,
    onClose,
    onConfirm,
}: WalletResetSheetProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const [confirmation, setConfirmation] = useState('');
    const confirmed = isWalletResetConfirmed(confirmation);

    useEffect(() => {
        if (!visible) setConfirmation('');
    }, [visible]);

    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            title="Delete wallet data?"
            subtitle="Permanent reset"
            keyboardAvoiding
            dismissBlocked={busy || restartRequired}
            blockingOverlay={
                restartRequired ? (
                    <LoadingState
                        mode="overlay"
                        status="failed"
                        failedLabel="Wallet data is deleted. Close and reopen TAOApp to finish the reset, or restart it now."
                        retryLabel="Restart now"
                        onRetry={onRetryRestart}
                    />
                ) : busy ? (
                    <LoadingState mode="overlay" status="loading" loadingLabel={busyLabel} />
                ) : undefined
            }
            footer={
                <AppButton
                    variant="danger"
                    label="Delete all wallet data"
                    accessibilityLabel="Permanently delete all wallet data"
                    testID="wallet-reset-confirm"
                    disabled={!confirmed || busy || restartRequired}
                    style={s.confirmButton}
                    onPress={() => {
                        Keyboard.dismiss();
                        onConfirm();
                    }}
                />
            }
        >
            <View style={s.content}>
                <InlineNotice
                    tone="error"
                    text="This permanently erases wallet data from this device."
                    helpTopic="wallet-reset"
                    testID="wallet-reset-warning"
                />
                <Text style={s.backup}>
                    Back up every recovery phrase or secret key before continuing.
                </Text>
                <View style={s.field}>
                    <FieldLabel title="Type DELETE to confirm" />
                    <AppTextInput
                        value={confirmation}
                        onChangeText={setConfirmation}
                        editable={!busy}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        placeholder={WALLET_RESET_CONFIRMATION}
                        placeholderTextColor={colors.text.tertiary}
                        accessibilityLabel="Type DELETE to confirm wallet reset"
                        testID="wallet-reset-input"
                        style={s.input}
                    />
                </View>
                {error ? <InlineNotice tone="error" text={error} /> : null}
            </View>
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        content: {
            gap: spacing.base,
        },
        backup: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
        field: {
            gap: spacing.sm,
        },
        input: {
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
            paddingHorizontal: spacing.base,
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
        confirmButton: {
            width: '100%',
        },
    })
);
