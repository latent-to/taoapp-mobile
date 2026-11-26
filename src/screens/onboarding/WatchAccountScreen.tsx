import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardOffsetFrame } from '@/src/components/ui/KeyboardOffsetFrame';
import { Keyboard, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QRScanner } from '@/src/components/QRScanner';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { AccountAddressField } from '@/src/components/AccountAddressField';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { useWalletSetupCompletion } from '@/src/hooks/useWalletSetupCompletion';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
import { isSameAccount } from '@/src/lib/address-format';
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';
import {
    inputCentered,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { accountsOnPhone } from '@/src/lib/account-list';

type Props = { navigation: StackNavigationProp<WalletSetupParamList, 'WatchAccount'> };

export function WatchAccountScreen({ navigation }: Props) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const insets = useSafeAreaInsets();
    const s = styles(colors, layout);
    const wallet = useWallet();
    const completeSetup = useWalletSetupCompletion(navigation);
    const isFocused = useIsFocused();
    const [label, setLabel] = useState('');
    const [address, setAddress] = useState('');
    const [scan, setScan] = useState(false);
    const [pending, setPending] = useState(false);
    const [completed, setCompleted] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const mounted = useRef(true);
    const submitting = useRef(false);
    const valid = isValidSubstrateAddress(address.trim());

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    useFocusEffect(
        useCallback(() => {
            // The watched account's page, over the wallet.
            if (completed) {
                const kept = wallet.wallets.find(row => isSameAccount(row.address, address.trim()));
                completeSetup(kept?.id);
            }
        }, [completed, completeSetup, wallet.wallets, address])
    );

    const submit = async () => {
        if (
            !mounted.current ||
            !valid ||
            submitting.current ||
            completed ||
            !navigation.isFocused()
        )
            return;
        submitting.current = true;
        setPending(true);
        setError(null);
        try {
            await wallet.addViewOnlyWallet(address.trim(), label.trim() || undefined);
            if (mounted.current) setCompleted(true);
        } catch (cause) {
            submitting.current = false;
            if (mounted.current)
                setError(cause instanceof Error ? cause.message : 'Could not update account.');
        } finally {
            if (mounted.current) setPending(false);
        }
    };

    return (
        <KeyboardOffsetFrame
            style={[s.container, { paddingBottom: insets.bottom }]}
            avoidingStyle={s.container}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
            <ScrollView
                style={s.container}
                contentContainerStyle={s.content}
                keyboardShouldPersistTaps="handled"
            >
                <ScreenHeader
                    title={scan ? 'Scan QR code' : 'Watch-only account'}
                    onBack={() => (scan ? setScan(false) : navigation.getParent()?.goBack())}
                />
                {/* Apart from the title, so the column's gap starts under its first block. */}
                <View style={s.body}>
                    {scan ? (
                        isFocused && (
                            <QRScanner
                                colors={colors}
                                onScanned={value => {
                                    setAddress(value);
                                    setScan(false);
                                    setError(null);
                                }}
                                onCancel={() => setScan(false)}
                            />
                        )
                    ) : (
                        <>
                            <View style={s.field}>
                                <FieldLabel title="Account name" />
                                <AppTextInput
                                    style={s.input}
                                    testID="account-sheet-watch-label"
                                    value={label}
                                    onChangeText={setLabel}
                                    placeholder="Account name"
                                    placeholderTextColor={colors.text.tertiary}
                                    accessibilityLabel="Account name"
                                    editable={!pending && !completed}
                                />
                            </View>
                            <AccountAddressField
                                title="Wallet address"
                                placeholder="Enter wallet address"
                                value={address}
                                onChangeText={text => {
                                    setAddress(text);
                                    setError(null);
                                }}
                                wallets={accountsOnPhone(wallet.wallets, wallet.walletsDurable)}
                                onScan={() => {
                                    Keyboard.dismiss();
                                    setScan(true);
                                }}
                                busy={pending || completed}
                                testID="account-sheet-watch-address"
                            />
                            {error && (
                                <Text
                                    style={s.error}
                                    testID="account-sheet-error"
                                    accessibilityRole="alert"
                                >
                                    {error}
                                </Text>
                            )}
                        </>
                    )}
                </View>
            </ScrollView>
            {!scan && (
                <View style={s.footer}>
                    <AppButton
                        label={pending || completed ? 'Adding…' : 'Add account'}
                        variant="accent"
                        disabled={!valid || pending || completed}
                        onPress={() => void submit()}
                        testID="account-sheet-watch-submit"
                    />
                </View>
            )}
        </KeyboardOffsetFrame>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: { flex: 1 },
        content: { padding: layout.screenPadding },
        body: { gap: spacing.md },
        field: { gap: spacing.sm },
        input: {
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            paddingHorizontal: spacing.base,
            ...textStyles(colors).body,
            ...inputCentered(typography.fontSize.base),
            color: colors.text.primary,
        },
        footer: {
            paddingHorizontal: layout.screenPadding,
            paddingBottom: layout.screenPadding,
            paddingTop: spacing.base,
        },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
        },
    })
);
