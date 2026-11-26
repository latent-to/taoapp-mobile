/**
 * Import Multisig Setup (§7.7): a multisig taken from the setup a co-signer shared — the
 * encrypted string and its passphrase, opened in one step. Kept only when one of its
 * signatories is an account this wallet signs for. For a multisig already here only what the
 * setup brings that this phone lacks is taken (its operations' calls, its pure proxies); a
 * setup that brings nothing new says so in place of the button.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
    Keyboard,
    KeyboardAvoidingView,
    ScrollView,
    StyleSheet,
    Text,
    View,
    type ScrollViewInstance,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { QrTransferScanner } from '@/src/components/QrTransferScanner';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { EntryActions } from '@/src/components/ui/EntryActions';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { PasswordField } from '@/src/components/ui/PasswordField';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { MULTISIG_ALREADY_HERE, useKeepMultisig } from '@/src/hooks/useKeepMultisig';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { takesDefinitionInPlace } from '@/src/lib/account-definitions';
import { isSameAccount } from '@/src/lib/address-format';
import { proveFullControl, takeMultisigSetup } from '@/src/lib/definition-rows';
import { SIGNATORIES_NOT_SIGNED_HERE } from '@/src/lib/multisig-signatories';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import {
    decodeTaomsig,
    multisigSetupFromQrMessage,
    TAOMSIG_MIN_PASSPHRASE,
    TAOMSIG_PREFIX,
    taomsigAddress,
    TaomsigError,
    type TaomsigImport,
} from '@/src/lib/taomsig';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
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
import { accountsOnPhone } from '@/src/lib/account-list';

const IMPORT_REFUSALS: Record<Exclude<TaomsigImport['status'], 'ok'>, string> = {
    mismatch: 'Its signatories do not make the address it names. It was not added.',
    'other-network': 'This setup is for another network.',
    'other-multisig': 'This setup is for another multisig.',
};

export function MultisigImportScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'MultisigImport'>>();
    // Opened from a multisig's menu: a setup for it alone.
    const expected = useRoute<RouteProp<RootStackParamList, 'MultisigImport'>>().params?.address;
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { wallets, walletsDurable } = useWallet();
    const { capabilities } = useNetwork();
    const { isKept, keepNew, keepExtras } = useKeepMultisig();
    const [share, setShare] = useState('');
    const [passphrase, setPassphrase] = useState('');
    const [scanning, setScanning] = useState(false);
    // A setup just read off the camera: the page comes back at its end, the passphrase focused.
    // iOS reads autoFocus once, as the field reaches the window, so the flag holds until the
    // keyboard it opens is up; the page is taken to its end once laid out and again then.
    const [justScanned, setJustScanned] = useState(false);
    const scrollRef = useRef<ScrollViewInstance>(null);
    const toEnd = () => scrollRef.current?.scrollToEnd({ animated: true });
    useEffect(() => {
        if (!justScanned) return;
        const shown = Keyboard.addListener('keyboardDidShow', () => {
            toEnd();
            setJustScanned(false);
        });
        return () => shown.remove();
    }, [justScanned]);
    const [busy, setBusy] = useState(false);
    // The scanner is a state of this page: back (Android's, the edge swipe) closes it, not the page.
    useEffect(() => {
        if (!scanning) return;
        return navigation.addListener('beforeRemove', event => {
            event.preventDefault();
            setScanning(false);
        });
    }, [scanning, navigation]);
    const [error, setError] = useState<string | null>(null);
    // The setup is of a multisig here and brings nothing new: said in place of the button.
    const [nothingNew, setNothingNew] = useState(false);
    // Bumped by every edit of the setup or its passphrase: an import for older input is dropped.
    const input = useRef(0);

    const edited = () => {
        input.current += 1;
        setJustScanned(false);
        setError(null);
        setNothingNew(false);
    };

    const importSetup = async () => {
        setBusy(true);
        setError(null);
        const at = input.current;
        try {
            const genesis = captureNetworkCacheScope().genesisHash;
            const decoded = await decodeTaomsig(share, passphrase);
            if (at !== input.current) return;
            const setup = await takeMultisigSetup({
                opened: decoded,
                context: { genesisHash: genesis, ...(expected ? { expected } : {}) },
                wallets,
                proves: (target, held, options) =>
                    proveFullControl(getActiveSubtensorClient(), target, held, options),
                alreadyHere: isKept(decoded.address),
            });
            if (at !== input.current) return;
            if ('refused' in setup) {
                setError(setup.refused);
                return;
            }
            const { taken } = setup;
            if (taken.status !== 'ok') {
                setError(IMPORT_REFUSALS[taken.status]);
                return;
            }
            if (isKept(taken.address)) {
                if (!(await keepExtras(taken, genesis))) setNothingNew(true);
                return;
            }
            // A watched or proxy row of the address becomes the multisig in place, as Create
            // makes it: the address proves it. Any other account of that address stays.
            // Any account here, a pure of another network's too.
            const present = accountsOnPhone(wallets, walletsDurable).find(wallet =>
                isSameAccount(wallet.address, taken.address)
            );
            if (present && !takesDefinitionInPlace(present)) {
                setError('This address is already an account in your wallet.');
                return;
            }
            await keepNew({
                signatories: taken.signatories,
                threshold: taken.threshold,
                label: present?.label ?? taken.label ?? '',
                source: 'taomsig',
                share: { opened: taken, genesis },
            });
        } catch (cause) {
            if (at !== input.current) return;
            setError(
                cause instanceof TaomsigError || cause instanceof Error
                    ? cause.message
                    : 'Could not import the setup.'
            );
        } finally {
            setBusy(false);
        }
    };

    if (scanning) {
        // A page of its own, as every scanner in the app: what it reads in the title, the way
        // out on the right, and under the camera where the codes are shown.
        return (
            <ScreenWrapper backgroundColor={colors.background.primary}>
                {/* The way out on the right, as a sheet's: the same ✕ every sheet wears. */}
                <ScreenHeader
                    title="Scan multisig setup"
                    testID="MultisigScanTitle"
                    actions={
                        <HeaderIconButton
                            icon="close"
                            onPress={() => setScanning(false)}
                            label="Close"
                            testID="multisig-scan-close"
                        />
                    }
                />
                <View style={s.scan}>
                    <QrTransferScanner
                        subject="multisig-setup"
                        onComplete={message => {
                            setScanning(false);
                            edited();
                            const setup = multisigSetupFromQrMessage(message);
                            if (setup) {
                                setShare(setup);
                                setJustScanned(true);
                            } else setError('These QR codes are not a multisig setup.');
                        }}
                    />
                    <View style={s.hintRow}>
                        <Text style={[s.hint, s.flex]}>
                            Scan the QR codes in the TAOApp extension.
                        </Text>
                        <HelpHint topic="multisig-scan" />
                    </View>
                </View>
            </ScreenWrapper>
        );
    }

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Import Multisig Setup"
                testID="MultisigImportTitle"
                onBack={() => navigation.goBack()}
                help="multisig-share"
            />
            {!offers(capabilities, 'routedSigning') ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : (
                <KeyboardAvoidingView style={s.flex} behavior="padding">
                    <ScrollView
                        ref={scrollRef}
                        onContentSizeChange={() => justScanned && toEnd()}
                        contentContainerStyle={s.content}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}
                    >
                        <View style={s.section}>
                            <AppTextInput
                                style={s.shareField}
                                value={share}
                                onChangeText={text => {
                                    edited();
                                    setShare(text);
                                }}
                                // The scheme and version this build reads, from the codec itself.
                                placeholder={`Paste the ${TAOMSIG_PREFIX}... string shared by a co-signer.`}
                                placeholderTextColor={colors.text.tertiary}
                                accessibilityLabel="Multisig setup"
                                autoCapitalize="none"
                                autoCorrect={false}
                                multiline
                                editable={!busy}
                                testID="multisig-share"
                            />
                            <EntryActions
                                onScan={() => setScanning(true)}
                                onPaste={async () => {
                                    const pasted = (await Clipboard.getStringAsync()).trim();
                                    edited();
                                    setShare(pasted);
                                }}
                                disabled={busy}
                                scanTestID="multisig-scan"
                                pasteTestID="multisig-paste"
                            />
                            <PasswordField
                                // The page mounts again when the scanner closes: a setup it read
                                // hands the keyboard straight to the passphrase.
                                autoFocus={justScanned}
                                value={passphrase}
                                onChangeText={text => {
                                    edited();
                                    setPassphrase(text);
                                }}
                                placeholder="Share passphrase"
                                editable={!busy}
                                testID="multisig-passphrase"
                            />
                        </View>
                    </ScrollView>
                    <ScreenFooter testID="multisig-import-footer">
                        {error && (
                            <InlineNotice
                                tone="error"
                                text={error}
                                {...(error === SIGNATORIES_NOT_SIGNED_HERE
                                    ? { helpTopic: 'multisig-no-signer-here' as const }
                                    : {})}
                            />
                        )}
                        {nothingNew ? (
                            // In place of the button: there is nothing to import.
                            <InlineNotice
                                tone="info"
                                text={MULTISIG_ALREADY_HERE}
                                testID="multisig-import-kept"
                            />
                        ) : (
                            <AppButton
                                variant="accent"
                                label={busy ? 'Importing…' : 'Import multisig'}
                                // Not before the setup reads as a share and the passphrase is
                                // long enough to have sealed it.
                                disabled={
                                    busy ||
                                    taomsigAddress(share.trim()) === null ||
                                    passphrase.length < TAOMSIG_MIN_PASSPHRASE
                                }
                                onPress={() => void importSetup()}
                                testID="multisig-import"
                            />
                        )}
                    </ScreenFooter>
                </KeyboardAvoidingView>
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        flex: { flex: 1 },
        scan: { gap: spacing.md },
        hintRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        hint: { ...textStyles(colors).caption, color: colors.text.secondary },
        content: { gap: layout.sectionGap, paddingBottom: spacing.lg },
        section: { gap: spacing.sm },
        shareField: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.address,
            color: colors.text.primary,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            minHeight: componentSizes.touchTarget * 2,
            padding: spacing.base,
            textAlignVertical: 'top',
        },
    })
);
