/**
 * Import Proxy (§7.6), as the extension's: a pair — the real account and the delegate that acts
 * for it — typed, picked, or brought from Find accounts to act for. The search reads the routes
 * the chain shows on a finalized block and keeps those that pass through that delegate — the
 * real account's own proxy or one further down; only with one is the real account kept, as a
 * delegated row. A watched row of the
 * same account is turned into one. A multisig or a pure proxy kept here is refused: it comes
 * back through its own door. Which route signs is read again at every signature.
 */
import { accountLabelOf, accountNameOf } from '@/src/lib/account-label';
import { accountChoices, actAsStanding } from '@/src/lib/account-choices';
import { pairRoutes, routeSearchSentence } from '@/src/lib/account-operation';
import React, { useEffect, useRef, useState } from 'react';
import { AccountAddressField } from '@/src/components/AccountAddressField';
import { AccountChoiceField } from '@/src/components/AccountChoiceField';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { useAddAccountEnding } from '@/src/hooks/useAddAccountEnding';
import { useToast } from '@/src/contexts/ToastContext';
import { QRScanPage } from '@/src/components/QRScanner';
import { usePickedAccount } from '@/src/hooks/usePickedAccount';
import { RouteLine } from '@/src/components/proxy/RouteLine';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import { useWallet } from '@/src/hooks/useWallet';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { isSameAccount, truncateAddress } from '@/src/lib/address-format';
import { definitionRefusal } from '@/src/lib/account-definitions';
import { loadScopedRecoveryPackage } from '@/src/lib/wallet-recovery-store';
import { accountSs58, type PublicKeyHex } from '@/src/lib/proxy-relations';
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import { proveRoutes } from '@/src/lib/routed-signing';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { signsInWallet } from '@/src/lib/multisig-signatories';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
import { attachSignerToWatched, getWallets } from '@/src/lib/wallet-store';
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
import { accountsOnPhone } from '@/src/lib/account-list';

const SAME_AS_REAL = 'Delegate and real account cannot be the same.';
const NO_PAIR = 'None of your accounts reaches it through this delegate.';
const ALREADY_HERE =
    'This account is already on this phone: its routes are offered when you sign for it.';

/** Why an account cannot be acted for from here, one line per refusal. */
const ACT_AS_REFUSALS: Partial<
    Record<Exclude<Awaited<ReturnType<typeof proveRoutes>>, { proven: true }>['refusal'], string>
> = {
    'own-key': 'This account is already one of yours.',
    'deprecated-only': 'Its proxies here are of a retired type that allows nothing.',
    'search-truncated': routeSearchSentence('search-truncated')!,
    'filters-unavailable': routeSearchSentence('filters-unavailable')!,
    'table-spec-mismatch': routeSearchSentence('table-spec-mismatch')!,
};

export function ActAsAccountScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'ActAsAccount'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'ActAsAccount'>>();
    const fromAddAccount = route.params?.from === 'add-account';
    const finish = useAddAccountEnding(fromAddAccount);
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const insets = useSafeAreaInsets();
    const { capabilities, generation } = useNetwork();
    const wallet = useWallet();
    const { showToast } = useToast();
    const [delegate, setDelegate] = useState(route.params?.delegate ?? '');
    const [address, setAddress] = useState(route.params?.address ?? '');
    const [label, setLabel] = useState('');
    const [scanning, setScanning] = useState(false);
    // The field the account picker was opened for.
    const pickingFor = useRef<'delegate' | 'real'>('real');
    const [proof, setProof] = useState<readonly ResolvedRoute[] | null>(null);
    // A proof is for the network it was read on.
    useEffect(() => setProof(null), [generation]);
    const generationRef = useRef(generation);
    generationRef.current = generation;
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const entered = address.trim();
    const valid = entered !== '' && isValidSubstrateAddress(entered);
    const standing = valid
        ? actAsStanding(entered, accountsOnPhone(wallet.wallets, wallet.walletsDurable))
        : null;
    // One this phone already signs for is searched like any other; there is nothing to add.
    const alreadyHere = standing === 'own' || standing === 'delegated';
    const delegateEntered = delegate.trim();
    // The delegate is one of this phone's own signers, picked: never an address typed in.
    const delegateRow =
        wallet.wallets.find(
            row => isSameAccount(row.address, delegateEntered) && signsInWallet(row)
        ) ?? null;
    const delegateValid = delegateRow !== null;
    const sameAsReal = valid && delegateValid && isSameAccount(entered, delegateEntered);
    // What the delegate may do for the real account: the proven routes through that pair.
    const pairs = proof ? pairRoutes(proof, delegateEntered) : [];
    /** A new real account or delegate: what was found is for the old pair. */
    const changePair = (field: 'delegate' | 'real', text: string) => {
        if (field === 'delegate') setDelegate(text);
        else setAddress(text);
        setProof(null);
        setError(null);
    };
    // The name typed for the account being added stands in until it is a row here.
    const nameOf = accountNameOf(wallet.wallets);
    const labelOf = (key: PublicKeyHex) =>
        nameOf(key) ??
        (isSameAccount(accountSs58(key), entered) && label.trim()
            ? label.trim()
            : accountLabelOf(wallet.wallets)(key));

    const check = async () => {
        setError(null);
        setProof(null);
        setBusy(true);
        const startedOn = generation;
        try {
            const kept = definitionRefusal(
                await loadScopedRecoveryPackage(captureNetworkCacheScope()),
                entered
            );
            if (kept) {
                setError(kept);
                return;
            }
            const found = await proveRoutes(getActiveSubtensorClient(), {
                target: entered,
                wallets: wallet.wallets,
            });
            // Read on a network since switched away from: not shown on this one.
            if (generationRef.current !== startedOn) return;
            if (found.proven && pairRoutes(found.routes, delegateEntered).length > 0) {
                setProof(found.routes);
            } else if (found.proven && found.truncated) {
                setError(routeSearchSentence('search-truncated'));
            } else if (found.proven || found.refusal === 'no-route') {
                setError(NO_PAIR);
            } else if (!(found.refusal === 'own-key' && alreadyHere)) {
                // An account of this phone's own is said so beside its field already.
                setError(ACT_AS_REFUSALS[found.refusal] ?? 'Could not read the chain. Try again.');
            }
        } catch (cause) {
            console.warn('[ActAsAccount] could not read routes:', cause);
            setError('Could not read the chain. Try again.');
        } finally {
            setBusy(false);
        }
    };

    const add = async () => {
        if (!proof) return;
        setBusy(true);
        setError(null);
        try {
            // Read again: a share or a restore may have kept it meanwhile.
            // Kept where the network keeps it: a node kept until you leave holds it for itself.
            const scope = captureNetworkCacheScope();
            const refusal = definitionRefusal(await loadScopedRecoveryPackage(scope), entered);
            if (refusal) throw new Error(refusal);
            if (standing === 'new') {
                await wallet.addViewOnlyWallet(entered, label.trim() || undefined, { scope });
            }
            const row = accountsOnPhone(wallet.wallets, wallet.walletsDurable).find(candidate =>
                isSameAccount(candidate.address, entered)
            );
            const attached = await attachSignerToWatched(
                row?.address ?? entered,
                { v: 1, kind: 'delegated' },
                { scope }
            );
            await wallet.reloadWallets();
            // Refused only when the row is something else already (a key, a multisig): say so,
            // read from the store itself — another flow may have made it delegated meanwhile.
            const kept = (await getWallets()).find(candidate =>
                isSameAccount(candidate.address, entered)
            );
            if (!attached && !(kept && signerDescriptorOf(kept)?.kind === 'delegated')) {
                throw new Error('This account is already on this phone.');
            }
            showToast(`Added ${kept?.label ?? truncateAddress(entered, 'short')}`, {
                type: 'success',
            });
            finish(kept?.id);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not add the account.');
        } finally {
            setBusy(false);
        }
    };

    // Back while the camera is up closes the camera, not the page and the pair with it.
    useEffect(() => {
        if (!scanning) return;
        return navigation.addListener('beforeRemove', event => {
            // Only a way back (the edge, the back button) closes the camera instead.
            if (!['GO_BACK', 'POP'].includes(event.data.action.type)) return;
            event.preventDefault();
            setScanning(false);
        });
    }, [scanning, navigation]);
    // An account picked on the account picker comes in as a typed one does, once, into the
    // field the picker was opened for.
    usePickedAccount(route.params?.picked, navigation, address =>
        changePair(pickingFor.current, address)
    );

    if (scanning) {
        return (
            <QRScanPage
                colors={colors}
                onScanned={scanned => changePair('real', scanned.trim())}
                onClose={() => setScanning(false)}
            />
        );
    }

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Import Proxy"
                testID="ActAsAccountTitle"
                onBack={() => navigation.goBack()}
                help="act-as-account"
            />
            {!offers(capabilities, 'routedSigning') ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : (
                <ScrollView
                    contentContainerStyle={[
                        s.content,
                        { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.lg },
                    ]}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    <View style={s.section}>
                        <AccountAddressField
                            title="Real account"
                            placeholder="Enter wallet address"
                            value={address}
                            onChangeText={text => changePair('real', text)}
                            wallets={wallet.wallets}
                            // With no other account to pick, no button for it.
                            onPickAccounts={
                                accountChoices(
                                    'real',
                                    wallet.wallets,
                                    delegateValid ? [delegateEntered] : []
                                ).length > 0
                                    ? () => {
                                          pickingFor.current = 'real';
                                          navigation.navigate('PickAccounts', {
                                              purpose: 'real',
                                              title: 'Real account',
                                              exclude: delegateValid ? [delegateEntered] : [],
                                          });
                                      }
                                    : undefined
                            }
                            onScan={() => setScanning(true)}
                            busy={busy}
                            testID="act-as-address"
                        />
                        {alreadyHere && (
                            <InlineNotice tone="info" text={ALREADY_HERE} testID="act-as-here" />
                        )}
                        {standing === 'new' && (
                            <AppTextInput
                                style={s.textField}
                                value={label}
                                onChangeText={setLabel}
                                placeholder="Name (optional)"
                                placeholderTextColor={colors.text.tertiary}
                                accessibilityLabel="Name for the account"
                                editable={!busy}
                                testID="act-as-label"
                            />
                        )}
                    </View>
                    {/* Only one of this phone's accounts that can sign acts here: chosen, never typed.
                        No `signing`: nothing is signed on this screen, and a Ledger's state is
                        drawn only where it signs (AGENTS.md). */}
                    <AccountChoiceField
                        title="Delegate"
                        account={delegateRow}
                        placeholder="Choose one of your accounts"
                        onPress={() => {
                            pickingFor.current = 'delegate';
                            navigation.navigate('PickAccounts', {
                                purpose: 'signer',
                                title: 'Delegate',
                                exclude: valid ? [entered] : [],
                            });
                        }}
                        error={sameAsReal ? SAME_AS_REAL : null}
                        disabled={busy}
                        testID="act-as-delegate"
                    />
                    {pairs.map((pair, at) => (
                        <RouteLine
                            key={`${pair.hops[0].kind === 'proxy' ? pair.hops[0].proxyType : ''}:${at}`}
                            hops={pair.hops}
                            accounts={pair.accounts}
                            labelOf={labelOf}
                            testID={at === 0 ? 'act-as-route' : `act-as-route-${at}`}
                        />
                    ))}
                    {error && <InlineNotice tone="error" text={error} testID="act-as-error" />}
                    {proof && !alreadyHere ? (
                        <AppButton
                            variant="accent"
                            label={
                                busy
                                    ? 'Adding…'
                                    : standing === 'watched'
                                      ? 'Use this account'
                                      : 'Add account'
                            }
                            disabled={busy}
                            onPress={() => void add()}
                            testID="act-as-add"
                        />
                    ) : (
                        <AppButton
                            variant="accent"
                            label={busy ? 'Searching…' : 'Search on chain'}
                            disabled={busy || !valid || !delegateValid || sameAsReal}
                            onPress={() => void check()}
                            testID="act-as-check"
                        />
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
