/**
 * Create Multisig (§7.6): a multisig made here from its signatories and threshold. Any account
 * may be a signatory, as the chain allows; it is kept only when one of them is an account this
 * wallet signs for, and the address shown is the one its definition derives. Nothing is signed:
 * a multisig exists on chain as soon as its address does.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    KeyboardAvoidingView,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type ScrollViewInstance,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { AccountAddressField } from '@/src/components/AccountAddressField';
import { accountChoices } from '@/src/lib/account-choices';
import { QRScanPage } from '@/src/components/QRScanner';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { useKeepAboveKeyboard } from '@/src/hooks/useKeepAboveKeyboard';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AddressCard } from '@/src/components/ui/AddressCard';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { NumberStepper } from '@/src/components/ui/NumberStepper';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { MULTISIG_ALREADY_HERE, useKeepMultisig } from '@/src/hooks/useKeepMultisig';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { useMultisigKeptHere } from '@/src/hooks/useMultisigKeptHere';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { accountLabelOf } from '@/src/lib/account-label';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { isSameAccount, truncateAddress } from '@/src/lib/address-format';
import {
    MAX_SIGNATORIES,
    NO_SIGNER_HERE,
    PROXIES_UNREAD,
    SIGNATORIES_NOT_SIGNED_HERE,
    withPickedSignatories,
} from '@/src/lib/multisig-signatories';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
import { deriveMultisigAddress } from '@/src/lib/wallet-recovery';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import {
    componentSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

export function MultisigCreateScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'MultisigCreate'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'MultisigCreate'>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { wallets: rows } = useWallet();
    const { capabilities } = useNetwork();
    const proxyMarks = useProxyMarks();
    const { isKept, keepNew } = useKeepMultisig();
    const wallets = sortAccountsByLabel(rows);
    const labelOf = accountLabelOf(wallets);
    const [signatories, setSignatories] = useState<string[]>([]);
    const [entry, setEntry] = useState('');
    const [threshold, setThreshold] = useState(2);
    const [label, setLabel] = useState('');
    const scrollRef = useRef<ScrollViewInstance>(null);
    const keepAbove = useKeepAboveKeyboard(scrollRef);
    const [scanning, setScanning] = useState(false);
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
    // What is wrong with the signatory being added: said under its field, gone with an edit.
    const [entryError, setEntryError] = useState<string | null>(null);

    // The picker's accounts come back once: taken, then cleared, so a re-render adds none twice.
    const picked = route.params?.picked;
    useEffect(() => {
        if (!picked || picked.length === 0) return;
        setSignatories(current => withPickedSignatories(current, picked, MAX_SIGNATORIES));
        setEntryError(null);
        navigation.setParams({ picked: undefined });
    }, [picked, navigation]);

    const add = (address: string) => {
        const trimmed = address.trim();
        if (!isValidSubstrateAddress(trimmed)) {
            setEntryError('Enter a valid TAO account address.');
            return;
        }
        if (signatories.some(existing => isSameAccount(existing, trimmed))) {
            setEntryError('That signatory is already listed.');
            return;
        }
        if (signatories.length >= MAX_SIGNATORIES) {
            setEntryError(`A multisig takes at most ${MAX_SIGNATORIES} signatories.`);
            return;
        }
        setEntryError(null);
        setEntry('');
        setSignatories(current => [...current, trimmed]);
    };
    const shownThreshold = Math.min(Math.max(1, threshold), Math.max(1, signatories.length));
    const derived = useMemo(() => {
        if (signatories.length < 2) return null;
        try {
            return deriveMultisigAddress(signatories, shownThreshold);
        } catch {
            return null;
        }
    }, [signatories, shownThreshold]);
    const alreadyKept = derived !== null && isKept(derived);
    // Who signs it here, by the rule a restore keeps a multisig by.
    const { verdict, checkAgain } = useMultisigKeptHere({
        address: derived,
        signatories,
        threshold: shownThreshold,
        enabled: !alreadyKept && offers(capabilities, 'routedSigning'),
    });
    const signsHere = verdict === 'by-itself' || verdict === 'kept';
    const checking = verdict === 'checking';

    const create = async () => {
        if (!derived) return;
        setBusy(true);
        setError(null);
        try {
            await keepNew({ signatories, threshold: shownThreshold, label, source: 'local' });
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not add the multisig.');
        } finally {
            setBusy(false);
        }
    };

    if (scanning) {
        return <QRScanPage colors={colors} onScanned={add} onClose={() => setScanning(false)} />;
    }

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Create Multisig"
                testID="MultisigCreateTitle"
                onBack={() => navigation.goBack()}
            />
            {!offers(capabilities, 'routedSigning') ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : (
                <KeyboardAvoidingView style={s.flex} behavior="padding">
                    <ScrollView
                        ref={scrollRef}
                        onLayout={event =>
                            keepAbove.onScrollLayout(event.nativeEvent.layout.height)
                        }
                        contentContainerStyle={s.content}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}
                    >
                        <View style={s.section}>
                            <FieldLabel title="Signatories" />
                            {signatories.map(signatory => {
                                const own = wallets.find(wallet =>
                                    isSameAccount(wallet.address, signatory)
                                );
                                return (
                                    <AccountListRow
                                        key={signatory}
                                        flush="both"
                                        address={signatory}
                                        label={labelOf(signatory)}
                                        // A signatory of the user's own wears its badge — a
                                        // watched one or a dev account among them must say so.
                                        badge={
                                            own ? (
                                                <AccountBadge
                                                    wallet={own}
                                                    proxyMark={proxyMarks(own)}
                                                />
                                            ) : undefined
                                        }
                                        // An outside signatory's label is its address already.
                                        caption={own ? truncateAddress(signatory) : null}
                                        trailing={
                                            <TouchableOpacity
                                                style={s.rowAction}
                                                onPress={() =>
                                                    setSignatories(current =>
                                                        current.filter(
                                                            existing => existing !== signatory
                                                        )
                                                    )
                                                }
                                                disabled={busy}
                                                accessibilityRole="button"
                                                accessibilityLabel={`Remove ${labelOf(signatory)}`}
                                                testID={`multisig-remove-${signatory}`}
                                            >
                                                <Icon
                                                    name="close"
                                                    role="control"
                                                    color={colors.text.tertiary}
                                                />
                                            </TouchableOpacity>
                                        }
                                    />
                                );
                            })}
                            <AccountAddressField
                                title="Add a signatory"
                                placeholder="Enter wallet address"
                                value={entry}
                                onChangeText={text => {
                                    setEntry(text);
                                    setEntryError(null);
                                }}
                                mode="entry"
                                onAdd={add}
                                addLabel="Add signatory"
                                onSubmitEditing={() => add(entry)}
                                error={entryError}
                                wallets={wallets}
                                // The wallet's accounts are picked on a page of their own, several
                                // at once; the ones already listed are not offered there, and with
                                // none left there is no button for it.
                                onPickAccounts={
                                    accountChoices('signatories', wallets, signatories).length > 0
                                        ? () =>
                                              navigation.navigate('PickAccounts', {
                                                  purpose: 'signatories',
                                                  title: 'Add signatories',
                                                  exclude: signatories,
                                              })
                                        : undefined
                                }
                                onScan={() => setScanning(true)}
                                busy={busy}
                                testID="multisig-signatory"
                            />
                            {verdict === 'kept' && (
                                <View style={s.through} testID="multisig-signs-through-proxy">
                                    <Text style={s.throughText}>
                                        This phone signs for it through a proxy
                                    </Text>
                                    <HelpHint topic="multisig-signatory-through-proxy" />
                                </View>
                            )}
                        </View>
                        {signatories.length >= 2 && (
                            <View style={s.section}>
                                <FieldLabel title="Approvals needed" help="multisig-threshold" />
                                <NumberStepper
                                    value={shownThreshold}
                                    min={1}
                                    max={signatories.length}
                                    onChange={setThreshold}
                                    label="Approvals needed"
                                    suffix={`of ${signatories.length}`}
                                    disabled={busy}
                                    testID="multisig-threshold"
                                />
                                {shownThreshold === 1 && (
                                    <InlineNotice
                                        tone="warning"
                                        text="Any one signatory can move its funds alone."
                                    />
                                )}
                            </View>
                        )}
                        {derived && <AddressCard address={derived} label="MULTISIG ADDRESS" />}
                        {derived && !alreadyKept && (
                            <View ref={keepAbove.lastRef} onLayout={keepAbove.onLastLayout}>
                                <AppTextInput
                                    style={s.textField}
                                    value={label}
                                    onChangeText={setLabel}
                                    placeholder="Name (optional)"
                                    placeholderTextColor={colors.text.tertiary}
                                    accessibilityLabel="Name for the multisig"
                                    editable={!busy}
                                    testID="multisig-label"
                                    {...keepAbove.fieldProps}
                                />
                            </View>
                        )}
                    </ScrollView>
                    <ScreenFooter testID="multisig-create-footer">
                        {verdict === 'unread' && (
                            <InlineNotice
                                tone="error"
                                text={PROXIES_UNREAD}
                                testID="multisig-route-unread"
                            />
                        )}
                        {signatories.length >= 2 &&
                            (verdict === 'refused' || verdict === 'no-signer') && (
                                <InlineNotice
                                    tone="warning"
                                    text={
                                        verdict === 'refused'
                                            ? SIGNATORIES_NOT_SIGNED_HERE
                                            : NO_SIGNER_HERE
                                    }
                                    helpTopic="multisig-no-signer-here"
                                    testID={`multisig-${verdict}`}
                                />
                            )}
                        {error && <InlineNotice tone="error" text={error} />}
                        {alreadyKept ? (
                            // In place of the button: there is nothing to add.
                            <InlineNotice
                                tone="info"
                                text={MULTISIG_ALREADY_HERE}
                                testID="multisig-create-kept"
                            />
                        ) : (
                            <AppButton
                                variant="accent"
                                label={
                                    busy
                                        ? 'Adding…'
                                        : checking
                                          ? 'Checking…'
                                          : verdict === 'unread'
                                            ? 'Check again'
                                            : 'Add multisig'
                                }
                                disabled={busy || !derived || (!signsHere && verdict !== 'unread')}
                                onPress={() =>
                                    verdict === 'unread' ? checkAgain() : void create()
                                }
                                testID="multisig-create"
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
        content: { gap: layout.sectionGap, paddingBottom: spacing.lg },
        section: { gap: spacing.sm },
        through: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        throughText: { ...textStyles(colors).caption, color: colors.text.secondary },
        rowAction: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        textField: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            minHeight: componentSizes.touchTarget,
            paddingHorizontal: spacing.base,
        },
    })
);
