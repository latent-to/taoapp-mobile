/**
 * A multisig's setup, given to the other signatories (§7.7): encrypted as `taomsig:v1` with a
 * passphrase and shown as text to copy and send. Configuration only:
 * its signatories, threshold, name, network and the pure proxies it created. The passphrase is
 * never kept; it goes to the others by another channel than the share.
 */
import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { PasswordField } from '@/src/components/ui/PasswordField';
import { RawBytes } from '@/src/components/ui/RawBytes';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { isSameAccount } from '@/src/lib/address-format';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import {
    encodeTaomsig,
    shareConfigOf,
    TAOMSIG_MIN_PASSPHRASE,
    TaomsigError,
} from '@/src/lib/taomsig';
import { loadScopedRecoveryPackage } from '@/src/lib/wallet-recovery-store';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { spacing, textStyles, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export function MultisigShareScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const route = useRoute<RouteProp<RootStackParamList, 'MultisigShare'>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const insets = useSafeAreaInsets();
    const { capabilities } = useNetwork();
    const { activeWallet, wallets } = useWallet();
    const available = offers(capabilities, 'routedSigning');
    const address = route.params?.address ?? activeWallet?.address;
    const account = wallets.find(wallet => address && isSameAccount(wallet.address, address));
    const signer = account ? signerDescriptorOf(account) : null;
    const [passphrase, setPassphrase] = useState('');
    const [share, setShare] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const { showToast } = useToast();
    const [error, setError] = useState<string | null>(null);

    const create = async () => {
        if (!account || signer?.kind !== 'multisig') return;
        setBusy(true);
        setError(null);
        try {
            const scope = captureNetworkCacheScope();
            const genesis = scope.genesisHash;
            // The pure proxies this multisig created, kept on this phone for this network.
            const metas = Object.values(
                (await loadScopedRecoveryPackage(scope)).networks[genesis.toLowerCase()]
                    ?.pureMetas ?? {}
            ).filter(entry => isSameAccount(entry.spawner, account.address));
            setShare(
                await encodeTaomsig({
                    address: account.address,
                    passphrase,
                    config: shareConfigOf({
                        signatories: signer.signatories,
                        threshold: signer.threshold,
                        genesisHash: genesis,
                        label: account.label,
                        linkedPures: metas.map(entry => {
                            const named = wallets.find(wallet =>
                                isSameAccount(wallet.address, entry.address)
                            )?.label;
                            return {
                                address: entry.address,
                                ...(named ? { label: named } : {}),
                                meta: {
                                    spawner: entry.spawner,
                                    proxyType: entry.proxyType,
                                    index: entry.index,
                                    height: entry.height,
                                    extIndex: entry.extIndex,
                                },
                            };
                        }),
                    }),
                })
            );
            setPassphrase('');
        } catch (cause) {
            setError(cause instanceof TaomsigError ? cause.message : 'Could not make the share.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Share setup"
                subtitle={account?.label}
                testID="MultisigShareTitle"
                onBack={() => navigation.goBack()}
                help="multisig-share"
            />
            {!available ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : signer?.kind !== 'multisig' ? (
                <Text style={s.empty}>Choose a multisig first.</Text>
            ) : (
                <ScrollView
                    contentContainerStyle={[
                        s.content,
                        { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
                    ]}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    {share === null ? (
                        <View style={s.section}>
                            <PasswordField
                                value={passphrase}
                                onChangeText={setPassphrase}
                                placeholder="Share passphrase"
                                testID="multisig-share-passphrase"
                            />
                            {passphrase.length > 0 &&
                                passphrase.length < TAOMSIG_MIN_PASSPHRASE && (
                                    <Text
                                        style={s.hint}
                                    >{`At least ${TAOMSIG_MIN_PASSPHRASE} characters.`}</Text>
                                )}
                            {error && <InlineNotice tone="error" text={error} />}
                            <AppButton
                                variant="accent"
                                label={busy ? 'Encrypting…' : 'Make share'}
                                disabled={busy || passphrase.length < TAOMSIG_MIN_PASSPHRASE}
                                onPress={() => void create()}
                                testID="multisig-share-make"
                            />
                        </View>
                    ) : (
                        <View style={s.section}>
                            <RawBytes hex={share} testID="multisig-share-text" />
                            <AppButton
                                variant="accent"
                                label="Copy share"
                                icon="copy"
                                onPress={async () => {
                                    await Clipboard.setStringAsync(share);
                                    showToast('Share copied', { type: 'success' });
                                }}
                                testID="multisig-share-copy"
                            />
                            <InlineNotice
                                tone="warning"
                                text="Send the passphrase by another channel."
                            />
                        </View>
                    )}
                </ScrollView>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        content: { gap: layout.sectionGap },
        section: { gap: spacing.sm },
        empty: textStyles(colors).caption,
        hint: { ...textStyles(colors).caption, color: colors.text.secondary },
    })
);
