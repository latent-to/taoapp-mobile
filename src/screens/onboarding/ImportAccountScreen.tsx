import React, { useEffect, useRef, useState } from 'react';
import { KeyboardOffsetFrame } from '@/src/components/ui/KeyboardOffsetFrame';
import { accountFormStyles } from '@/src/components/ui/account-form-styles';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import * as Clipboard from 'expo-clipboard';
import type { StackNavigationProp } from '@react-navigation/stack';
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';
import { ChoiceField } from '@/src/components/ui/ChoiceField';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { AddressCard } from '@/src/components/ui/AddressCard';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { normalizeAccountSecret } from '@/src/lib/account-secret';
import { deriveAddressFromSecret } from '@/src/lib/in-app-wallet';
import { suggestAccountName } from '@/src/lib/account-name';
import { describeImportSecret } from '@/src/lib/import-account';
import { useScreenshotProtection } from '@/src/lib/screenshot-protection';
import { DEFAULT_WALLET_CRYPTO_TYPE, type WalletCryptoType } from '@/src/types/wallet';
import {
    ColorPalette,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

type Props = { navigation: StackNavigationProp<WalletSetupParamList, 'ImportIntro'> };

const CRYPTO_TYPES = [
    { value: 'sr25519' as WalletCryptoType, label: 'sr25519' },
    { value: 'ed25519' as WalletCryptoType, label: 'ed25519' },
];

/**
 * Importing an existing account, in one screen.
 *
 * A grid of word boxes is the kindest way to type twelve words by hand, but most people arrive with the
 * secret already in the clipboard — and a secret is not always words. One field takes whatever
 * they have, and the key type stays visible alongside the import fields.
 */
export function ImportAccountScreen({ navigation }: Props) {
    const { colors } = useTheme();
    // The typed-in phrase is the same asset the reveal screen guards.
    useScreenshotProtection();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { labelsOnDevice, importInAppWallet } = useWallet();

    const [label, setLabel] = useState(() => suggestAccountName(labelsOnDevice));
    const [secret, setSecret] = useState('');
    const [cryptoType, setCryptoType] = useState<WalletCryptoType>(DEFAULT_WALLET_CRYPTO_TYPE);
    const [address, setAddress] = useState<string | null>(null);
    const [deriving, setDeriving] = useState(false);
    const [importing, setImporting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const description = describeImportSecret(secret, cryptoType);
    const previewRequest = useRef(0);

    // The address is the only honest confirmation that the secret was entered correctly, so it
    // is derived as the user types rather than after they commit.
    useEffect(() => {
        const request = ++previewRequest.current;
        setAddress(null);
        if (!description.usable) {
            setDeriving(false);
            return;
        }
        setDeriving(true);
        void deriveAddressFromSecret(normalizeAccountSecret(secret), cryptoType)
            .then(result => {
                if (previewRequest.current === request) setAddress(result.address);
            })
            .catch(() => {
                if (previewRequest.current === request) setAddress(null);
            })
            .finally(() => {
                if (previewRequest.current === request) setDeriving(false);
            });
    }, [cryptoType, description.usable, secret]);

    const pasteSecret = async () => {
        try {
            const text = await Clipboard.getStringAsync();
            if (text) setSecret(normalizeAccountSecret(text));
        } catch {
            // Clipboard access denied; typing still works.
        }
    };

    const runImport = async () => {
        if (!description.usable || importing || !address) return;
        setImporting(true);
        setError(null);
        try {
            await importInAppWallet(normalizeAccountSecret(secret), label.trim(), cryptoType);
            navigation.navigate('WalletSuccess', {
                flow: 'import',
            });
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Failed to import the account.');
        } finally {
            setImporting(false);
        }
    };

    return (
        <KeyboardOffsetFrame style={s.container}>
            <ScrollView
                style={s.flex}
                contentContainerStyle={s.content}
                keyboardShouldPersistTaps="handled"
            >
                <ScreenHeader
                    title="Import existing"
                    onBack={() => navigation.getParent()?.goBack()}
                />
                {/* Apart from the title, so the column's gap starts under its first block. */}
                <View style={s.body}>
                    <View style={s.field}>
                        <FieldLabel title="Account name" />
                        <AppTextInput
                            style={s.input}
                            testID="import-account-name"
                            value={label}
                            onChangeText={setLabel}
                            placeholder="Account name"
                            placeholderTextColor={colors.text.tertiary}
                            autoCapitalize="words"
                            accessibilityLabel="Account name"
                        />
                    </View>

                    <View style={s.field}>
                        <FieldLabel
                            title="Seed phrase or secret key"
                            trailing={
                                <TouchableOpacity
                                    onPress={() => void pasteSecret()}
                                    accessibilityRole="button"
                                    accessibilityLabel="Paste from clipboard"
                                >
                                    <Text style={s.link}>Paste</Text>
                                </TouchableOpacity>
                            }
                        />
                        <AppTextInput
                            style={s.secretInput}
                            testID="import-secret"
                            value={secret}
                            onChangeText={setSecret}
                            placeholder="12 to 24 words, or a 0x… secret key"
                            placeholderTextColor={colors.text.tertiary}
                            multiline
                            autoCapitalize="none"
                            secret
                            accessibilityLabel="Seed phrase or secret key"
                        />
                    </View>

                    <Text style={description.tone === 'error' ? s.error : s.note}>
                        {description.message}
                    </Text>

                    {(deriving || address) && <AddressCard address={address} loading={deriving} />}

                    <ChoiceField
                        label="Key type"
                        help="key-type"
                        options={CRYPTO_TYPES}
                        value={cryptoType}
                        onChange={setCryptoType}
                        disabled={importing}
                    />

                    {error && (
                        <Text style={s.error} accessibilityRole="alert">
                            {error}
                        </Text>
                    )}
                </View>
            </ScrollView>

            <ScreenFooter framed>
                <TouchableOpacity
                    style={[s.primaryButton, (!address || importing) && s.disabled]}
                    testID="import-account-submit"
                    disabled={!address || importing}
                    onPress={() => void runImport()}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !address || importing, busy: importing }}
                >
                    {importing ? (
                        <View style={s.busyRow}>
                            <ActivityIndicator size="small" color={colors.text.tertiary} />
                            <Text style={[s.primaryButtonText, s.disabledText]}>Importing…</Text>
                        </View>
                    ) : (
                        <Text style={[s.primaryButtonText, !address && s.disabledText]}>
                            Import account
                        </Text>
                    )}
                </TouchableOpacity>
            </ScreenFooter>
        </KeyboardOffsetFrame>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        ...accountFormStyles(colors, layout),
        container: { flex: 1 },
        content: { padding: layout.screenPadding },
        body: { gap: spacing.md },
        link: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        secretInput: {
            minHeight: componentSizes.textArea.phrase,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.base,
            ...textStyles(colors).address,
            fontSize: typography.fontSize.base,
            textAlignVertical: 'top',
        },
        note: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
    })
);
