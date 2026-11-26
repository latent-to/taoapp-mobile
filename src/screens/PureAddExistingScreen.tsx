/**
 * Adding a pure proxy made elsewhere: its address, its controllers read on the
 * finalized block — one full-control proxy held here is required — and its creation point,
 * typed, pasted as another wallet's export, or read from its creation block. Kept only once the
 * point derives the address (`creationVerdict`), as a pure proxy this phone made would be; a
 * watched or proxy row of the address becomes it in place.
 */
import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { v4 as uuidv4 } from 'uuid';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { AccountAddressField } from '@/src/components/AccountAddressField';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { SegmentedControl } from '@/src/components/ui/SegmentedControl';
import { ToggleRow } from '@/src/components/ui/ToggleRow';
import { QRScanPage } from '@/src/components/QRScanner';
import { usePickedAccount } from '@/src/hooks/usePickedAccount';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { CREATION_BLOCK_NOT_HELD } from '@/src/backendless/wording';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useAddAccountEnding } from '@/src/hooks/useAddAccountEnding';
import {
    ANOTHER_DEFINITION_KEPT,
    DefinitionRefusedError,
    keepPureProxyAccount,
} from '@/src/lib/account-definitions';
import { accountLabelOf } from '@/src/lib/account-label';
import { accountsOnPhone, sortAccountsByLabel } from '@/src/lib/account-list';
import { suggestAccountName } from '@/src/lib/account-name';
import { relationNote } from '@/src/lib/account-operation';
import { isSameAccount, truncateAddress } from '@/src/lib/address-format';
import { controlProven, proveFullControl } from '@/src/lib/definition-rows';
import type { StoredWallet } from '@/src/types/wallet';
import {
    captureNetworkCacheScope,
    WRITE_REFUSALS,
    writeRefusalOf,
    isNetworkCacheScopeVerified,
} from '@/src/lib/network-cache-scope';
import {
    creationFieldsFrom,
    creationFieldsOf,
    creationVerdict,
    EMPTY_CREATION_FIELDS,
    findPureCreation,
    readBlockNumber,
    readCreationPointPaste,
    readExtrinsicId,
    type CreationFields,
} from '@/src/lib/pure-creation-point';
import {
    accountSs58,
    publicKeyOf,
    readProxies,
    type ProxyRelation,
} from '@/src/lib/proxy-relations';
import { accountChoices, upgradesToPure } from '@/src/lib/account-choices';
import {
    getActiveSubtensorClient,
    getHistoricalSubtensorClient,
} from '@/src/lib/subtensor-client-owner';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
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

/** The pure's proxies on the last finalized block. */
async function readControllers(address: string): Promise<readonly ProxyRelation[]> {
    const client = getActiveSubtensorClient();
    const reader = await client.pinnedStateReader(await client.getFinalizedBlockHash());
    const lists = await readProxies(reader, [address]);
    return lists.get(publicKeyOf(address))?.relations ?? [];
}

const routeProven = (target: string, wallets: readonly StoredWallet[]) =>
    proveFullControl(getActiveSubtensorClient(), target, wallets);

const LOOKUP_ERRORS = {
    'no-block': (height: number) => `There is no block ${height} yet.`,
    'not-created': (height: number) =>
        `No pure proxy was created for this address in block ${height}.`,
    'not-held': () => CREATION_BLOCK_NOT_HELD,
    'not-read': () => 'Could not read the block. Try again.',
} as const;

export function PureAddExistingScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'PureAddExisting'>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'PureAddExisting'>>();
    const fromAddAccount = params?.from === 'add-account';
    const finish = useAddAccountEnding(fromAddAccount);
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { capabilities, generation } = useNetwork();
    const wallet = useWallet();
    const { showToast } = useToast();
    const wallets = sortAccountsByLabel(wallet.wallets);
    const labelOf = accountLabelOf(wallets);

    const [address, setAddressValue] = useState(params?.address ?? '');
    const [scanning, setScanning] = useState(false);
    const [label, setLabel] = useState('');
    const [controllers, setControllers] = useState<readonly ProxyRelation[] | null>(null);
    const [controlled, setControlled] = useState(false);
    const [tab, setTab] = useState<'point' | 'block'>('point');
    const [fields, setFieldsValue] = useState<CreationFields>(EMPTY_CREATION_FIELDS);
    const [blockText, setBlockText] = useState('');
    const [extrinsicText, setExtrinsicText] = useState('');
    const [byExtrinsic, setByExtrinsic] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // What was read is for the network it was read on.
    const generationNow = useRef(generation);
    generationNow.current = generation;
    useEffect(() => {
        setControllers(null);
        setControlled(false);
    }, [generation]);

    const entered = address.trim();
    const valid = entered !== '' && isValidSubstrateAddress(entered);
    const row = valid
        ? accountsOnPhone(wallets, wallet.walletsDurable).find(candidate =>
              isSameAccount(candidate.address, entered)
          )
        : undefined;
    // A key or a multisig here is already what it is; a watched, proxy or pure row is upgraded.
    const refusedRow =
        row && !upgradesToPure(row) ? 'This account is already on this phone.' : null;

    const setAddress = (text: string) => {
        setAddressValue(text);
        setControllers(null);
        setControlled(false);
        setError(null);
    };
    const setFields = (patch: Partial<CreationFields>) => {
        setFieldsValue(current => ({ ...current, ...patch }));
        setError(null);
    };

    const check = async () => {
        setBusy(true);
        setError(null);
        const startedOn = generation;
        try {
            const read = await readControllers(entered);
            const proven = await controlProven({
                relations: read,
                wallets,
                target: entered,
                proves: routeProven,
            });
            if (generationNow.current === startedOn) {
                setControllers(read);
                setControlled(proven);
            }
        } catch (cause) {
            console.warn('[PureAddExisting] could not read its proxies:', cause);
            setError('Could not read the chain. Try again.');
        } finally {
            setBusy(false);
        }
    };

    const paste = async () => {
        const read = readCreationPointPaste(await Clipboard.getStringAsync(), entered);
        if (read.status === 'read') {
            setFieldsValue(creationFieldsOf(read.raw));
            setError(null);
        } else {
            setError(
                read.status === 'other-address'
                    ? `This creation point is for ${truncateAddress(read.address)}.`
                    : 'Could not read a creation point from the clipboard.'
            );
        }
    };

    const find = async () => {
        const at = byExtrinsic
            ? readExtrinsicId(extrinsicText)
            : (() => {
                  const height = readBlockNumber(blockText);
                  return height === null ? null : { height };
              })();
        if (!at) return;
        setBusy(true);
        setError(null);
        const startedOn = generation;
        try {
            // A creation long past may be pruned from an ordinary node: its archive is asked.
            const client = getHistoricalSubtensorClient() ?? getActiveSubtensorClient();
            const found = await findPureCreation(
                {
                    blockHash: height => client.getBlockHashAt(height),
                    blockEvents: hash => client.getBlockEvents(hash),
                },
                { address: entered, ...at }
            );
            // Read on one network, it never fills the form on another.
            if (generationNow.current !== startedOn) return;
            if (found.status === 'found') {
                setFieldsValue(creationFieldsFrom(found.point));
                setTab('point');
            } else {
                setError(LOOKUP_ERRORS[found.status](at.height));
            }
        } catch (cause) {
            console.warn('[PureAddExisting] could not read the block:', cause);
            if (generationNow.current === startedOn) setError(LOOKUP_ERRORS['not-read']());
        } finally {
            setBusy(false);
        }
    };

    const add = async () => {
        setBusy(true);
        setError(null);
        try {
            const scope = captureNetworkCacheScope();
            // Its genesis confirmed, on a node of one's own too: what it reads names the chain.
            const unconfirmed =
                writeRefusalOf(scope, 'adds') ??
                (isNetworkCacheScopeVerified(scope) ? null : 'network-unconfirmed');
            if (unconfirmed) throw new Error(`${WRITE_REFUSALS[unconfirmed]} Try again.`);
            const client = getActiveSubtensorClient();
            const [table, now] = await Promise.all([
                client.getProxyFilterTable(),
                // Its controllers read again: one given up a moment ago is not trusted from before.
                readControllers(entered),
            ]);
            const proven = await controlProven({
                relations: now,
                wallets,
                target: entered,
                proves: routeProven,
            });
            const left = writeRefusalOf(scope, 'changes');
            if (left) throw new Error(WRITE_REFUSALS[left]);
            setControllers(now);
            setControlled(proven);
            if (!proven) return;
            const verdict = creationVerdict(
                entered,
                fields,
                scope.genesisHash,
                name => table.types.find(type => type.name === name)?.index ?? null
            );
            switch (verdict.status) {
                case 'incomplete':
                    throw new Error('Fill in every field of the creation point.');
                case 'not-any':
                    throw new Error('Only a full-control pure proxy is added as an account.');
                case 'unchecked':
                    throw new Error('Its proxy types could not be read. Try again.');
                case 'mismatch':
                    throw new Error(
                        `These fields make ${truncateAddress(verdict.derived)}, not this account.`
                    );
            }
            const name = row?.label ?? (label.trim() || suggestAccountName(wallet.labelsOnDevice));
            const kept = await keepPureProxyAccount({
                id: row?.id ?? uuidv4(),
                label: name,
                createdAt: row?.createdAt ?? new Date().toISOString(),
                genesis: scope.genesisHash,
                meta: verdict.meta,
                proxyTypeIndex: table.types.find(type => type.name === verdict.meta.proxyType)!
                    .index,
                scope,
            });
            await wallet.reloadWallets();
            showToast(`Added ${name}`, { type: 'success' });
            // The row the store kept: one it already held under another network is that one.
            finish(kept.id);
        } catch (cause) {
            setError(
                cause instanceof DefinitionRefusedError
                    ? cause.reason === ANOTHER_DEFINITION_KEPT
                        ? 'Another creation point is already kept for it.'
                        : 'This account is already on this phone.'
                    : cause instanceof Error
                      ? cause.message
                      : 'Could not add the account.'
            );
        } finally {
            setBusy(false);
        }
    };

    // An account picked on the account picker comes in as a typed one does, once.
    usePickedAccount(params?.picked, navigation, setAddress);

    if (scanning) {
        return (
            <QRScanPage
                colors={colors}
                onScanned={scanned => setAddress(scanned.trim())}
                onClose={() => setScanning(false)}
            />
        );
    }

    const field = (
        title: string,
        value: string,
        onChangeText: (text: string) => void,
        testID: string,
        numeric = true
    ) => (
        <View style={s.field}>
            <FieldLabel title={title} />
            <AppTextInput
                style={s.textField}
                value={value}
                onChangeText={onChangeText}
                accessibilityLabel={title}
                keyboardType={numeric ? 'number-pad' : 'default'}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
                testID={testID}
            />
        </View>
    );

    const lookupReady = byExtrinsic
        ? readExtrinsicId(extrinsicText) !== null
        : readBlockNumber(blockText) !== null;

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Add pure proxy"
                testID="PureAddExistingTitle"
                onBack={() => navigation.goBack()}
                help="pure-add-existing"
            />
            {!offers(capabilities, 'routedSigning') ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : (
                <KeyboardAvoidingView style={s.flex} behavior="padding">
                    <ScrollView
                        contentContainerStyle={[s.content, { paddingBottom: spacing.lg }]}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}
                    >
                        <View style={s.section}>
                            <AccountAddressField
                                title="Pure proxy"
                                placeholder="Enter wallet address"
                                value={address}
                                onChangeText={setAddress}
                                error={refusedRow}
                                wallets={wallets}
                                // With no account here it would upgrade, no button for it.
                                onPickAccounts={
                                    accountChoices('pure', wallets).length > 0
                                        ? () =>
                                              navigation.navigate('PickAccounts', {
                                                  purpose: 'pure',
                                                  title: 'Pure proxy',
                                              })
                                        : undefined
                                }
                                onScan={() => setScanning(true)}
                                busy={busy}
                                testID="pure-add-address"
                            />
                            {valid && !row && (
                                <AppTextInput
                                    style={s.textField}
                                    value={label}
                                    onChangeText={setLabel}
                                    placeholder="Name (optional)"
                                    placeholderTextColor={colors.text.tertiary}
                                    accessibilityLabel="Name for the pure proxy"
                                    editable={!busy}
                                    testID="pure-add-label"
                                />
                            )}
                        </View>
                        {controllers !== null && (
                            <View style={s.section}>
                                <FieldLabel title="Its proxies" />
                                {controllers.length === 0 ? (
                                    <Text style={s.empty}>It has no proxies.</Text>
                                ) : (
                                    controllers.map(relation => {
                                        const delegate = accountSs58(relation.delegate);
                                        const here = wallets.some(candidate =>
                                            isSameAccount(candidate.address, delegate)
                                        );
                                        return (
                                            <AccountListRow
                                                key={`${relation.delegate}-${relation.proxyType}-${relation.delay}`}
                                                flush="both"
                                                address={delegate}
                                                label={labelOf(relation.delegate)}
                                                caption={
                                                    here ? 'In wallet' : truncateAddress(delegate)
                                                }
                                                note={relationNote(
                                                    relation.proxyType,
                                                    relation.delay
                                                )}
                                            />
                                        );
                                    })
                                )}
                                {!controlled && (
                                    <InlineNotice
                                        tone="error"
                                        text="No full-control proxy of it is on this phone."
                                        testID="pure-add-not-controlled"
                                    />
                                )}
                            </View>
                        )}
                        {controlled && (
                            <View style={s.section}>
                                <SegmentedControl<'point' | 'block'>
                                    tabs={[
                                        {
                                            label: 'Creation point',
                                            value: 'point',
                                            testID: 'pure-add-point-tab',
                                        },
                                        {
                                            label: 'Creation block',
                                            value: 'block',
                                            testID: 'pure-add-block-tab',
                                        },
                                    ]}
                                    activeValue={tab}
                                    onValueChange={setTab}
                                />
                                {tab === 'point' ? (
                                    <>
                                        <AppButton
                                            variant="neutral"
                                            label="Paste creation point"
                                            icon="paste"
                                            disabled={busy}
                                            onPress={() => void paste()}
                                            testID="pure-add-paste"
                                        />
                                        {field(
                                            'Created by',
                                            fields.spawner,
                                            spawner => setFields({ spawner }),
                                            'pure-add-spawner',
                                            false
                                        )}
                                        {field(
                                            'Index',
                                            fields.index,
                                            index => setFields({ index }),
                                            'pure-add-index'
                                        )}
                                        {field(
                                            'Creation block',
                                            fields.height,
                                            height => setFields({ height }),
                                            'pure-add-height'
                                        )}
                                        {field(
                                            'Transaction index',
                                            fields.extIndex,
                                            extIndex => setFields({ extIndex }),
                                            'pure-add-ext-index'
                                        )}
                                        {fields.proxyType !== 'Any' && (
                                            <InlineNotice
                                                tone="error"
                                                text="Only a full-control pure proxy is added as an account."
                                            />
                                        )}
                                    </>
                                ) : (
                                    <>
                                        {byExtrinsic
                                            ? field(
                                                  'Extrinsic id',
                                                  extrinsicText,
                                                  setExtrinsicText,
                                                  'pure-add-extrinsic',
                                                  false
                                              )
                                            : field(
                                                  'Creation block',
                                                  blockText,
                                                  setBlockText,
                                                  'pure-add-block'
                                              )}
                                        <ToggleRow
                                            label="Use an extrinsic id"
                                            value={byExtrinsic}
                                            onValueChange={setByExtrinsic}
                                            disabled={busy}
                                            testID="pure-add-by-extrinsic"
                                        />
                                        <AppButton
                                            variant="neutral"
                                            label={busy ? 'Reading…' : 'Read the block'}
                                            disabled={busy || !lookupReady}
                                            onPress={() => void find()}
                                            testID="pure-add-find"
                                        />
                                    </>
                                )}
                            </View>
                        )}
                    </ScrollView>
                    <ScreenFooter testID="pure-add-footer">
                        {error && (
                            <InlineNotice tone="error" text={error} testID="pure-add-error" />
                        )}
                        {controlled ? (
                            <AppButton
                                variant="accent"
                                label={busy ? 'Adding…' : 'Add pure proxy'}
                                disabled={busy || tab !== 'point'}
                                onPress={() => void add()}
                                testID="pure-add-add"
                            />
                        ) : (
                            <AppButton
                                variant="accent"
                                label={busy ? 'Checking…' : 'Check its proxies'}
                                disabled={busy || !valid || refusedRow !== null}
                                onPress={() => void check()}
                                testID="pure-add-check"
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
        content: { gap: layout.sectionGap },
        section: { gap: spacing.sm },
        field: { gap: spacing.sm },
        empty: { ...textStyles(colors).caption, paddingTop: spacing.sm },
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
