import { getPresentSheets } from '@/src/lib/sheet-presence';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    FlatList,
    KeyboardAvoidingView,
    Keyboard,
    Linking,
    Platform,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { ledgerAccountLabel } from '@/src/lib/account-name';
import { truncateAddress } from '@/src/lib/address-format';
import { AccountListDivider } from '@/src/components/ui/AccountListDivider';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { CheckboxMark } from '@/src/components/ui/CheckboxMark';
import { AccountListMark } from '@/src/components/ui/AccountListMark';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { useFocusEffect, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { AppButton } from '@/src/components/ui/AppButton';
import { BottomModal } from '@/src/components/BottomModal';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { AddressCard } from '@/src/components/ui/AddressCard';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { OrbitSpinner } from '@/src/components/ui/OrbitSpinner';
import { useFocusAfterMount, useKeyboardDone } from '@/src/components/ui/KeyboardDoneBar';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWallet } from '@/src/hooks/useWallet';
import { useWalletSetupCompletion } from '@/src/hooks/useWalletSetupCompletion';
import { isExpoGo } from '@/src/lib/environment';
import { LedgerImport } from '@/src/lib/ledger-import';
import { ledgerAutoConnectStore } from '@/src/lib/ledger-auto-connect';
import {
    buildLedgerDerivationPath,
    nextLedgerDerivationIndexText,
    LEDGER_DERIVATION_INDEX_MAX_LENGTH,
    isValidLedgerAccountDescriptor,
} from '@/src/lib/ledger-account';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import type { WalletSetupParamList } from '@/src/navigation/WalletSetupNavigator';
import { WalletRegistry } from '@/src/wallets/WalletRegistry';
import { ADD_LEDGER_ACCOUNTS, ledgerProgressLabel, ledgerDeviceLabel } from '@/src/types/ledger';
import { useToast } from '@/src/contexts/ToastContext';
import {
    spacing,
    componentSizes,
    inputCentered,
    typography,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';
import { accountsOnPhone } from '@/src/lib/account-list';
import { isSameAccount } from '@/src/lib/address-format';

/** The line between the Ledger's accounts, chosen by their checkboxes: edge to edge. */
const FlushAccountListDivider = () => <AccountListDivider flush />;

/** One route owns discovery through persistence, or hands a verified reconnect to the provider. */
export function ConnectLedgerScreen({
    navigation,
}: {
    navigation: StackNavigationProp<WalletSetupParamList, 'ConnectLedger'>;
}) {
    const route = useRoute<RouteProp<WalletSetupParamList, 'ConnectLedger'>>();
    const wallet = useWallet();
    const adapter = WalletRegistry.getLedgerAdapter();
    const finish = useWalletSetupCompletion(navigation);
    const root = navigation.getParent<StackNavigationProp<RootStackParamList>>();
    const rootState = root?.getState();
    const owner = useRef({
        rootKey: rootState?.routes[rootState.index]?.key,
        routeKey: route.key,
        existingWalletId: route.params?.existingWalletId,
        linkWalletIds: route.params?.linkWalletIds,
    });
    const existingWalletId = owner.current.existingWalletId;
    const reconnecting = existingWalletId !== undefined;
    const linking = owner.current.linkWalletIds !== undefined;
    const { showToast } = useToast();
    const saved = wallet.wallets.find(item => item.id === existingWalletId);
    const descriptor = saved?.ledger;
    const reconnectAccountSelected =
        saved?.source === 'ledger' && wallet.activeWallet?.id === existingWalletId;
    const reconnectReady =
        !reconnecting ||
        (saved?.source === 'ledger' &&
            wallet.activeWallet?.id === existingWalletId &&
            isValidLedgerAccountDescriptor(descriptor, saved.address));
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const accountKeyboard = useKeyboardDone();
    const nameKeyboard = useKeyboardDone();
    const [available, setAvailable] = useState<boolean | null>(null);
    const [autoConnectPrompt, setAutoConnectPrompt] = useState(false);
    const [savingAutoConnect, setSavingAutoConnect] = useState(false);
    const autoConnectAnswerPending = useRef(false);
    const finishAfterPrompt = useRef(false);
    const [showIndex, setShowIndex] = useState(false);
    const [pathInputError, setPathInputError] = useState<string | null>(null);
    const [accountIndex, setAccountIndex] = useState(String(descriptor?.accountIndex ?? 0));
    const mounted = useRef(true);
    const context = useRef({ wallet, navigation, root, route, finish, showToast });
    context.current = { wallet, navigation, root, route, finish, showToast };
    const ownsRoute = () => {
        const { navigation, root, route } = context.current;
        const current = root?.getState();
        const nested = navigation.getState();
        return (
            mounted.current &&
            navigation.isFocused() &&
            owner.current.rootKey !== undefined &&
            current?.routes[current.index]?.key === owner.current.rootKey &&
            nested.routes[nested.index]?.key === owner.current.routeKey &&
            route.key === owner.current.routeKey &&
            route.params?.existingWalletId === owner.current.existingWalletId
        );
    };
    const flowRef = useRef<LedgerImport | null>(null);
    /** One account added (not linked): its page opens over the wallet, as every single add ends. */
    const addedOne = (): string | undefined => {
        const saved = flowRef.current?.registered ?? [];
        return owner.current.existingWalletId === undefined && saved.length === 1
            ? saved[0].id
            : undefined;
    };
    if (!flowRef.current)
        flowRef.current = new LedgerImport({
            adapter,
            wallet: () => context.current.wallet,
            ownsRoute,
            complete: accountsSaved => {
                const result = flowRef.current?.linkResult;
                const device = flowRef.current?.state.selectedDevice;
                if (result && device) {
                    const accounts = `${result.linked} ${result.linked === 1 ? 'account' : 'accounts'}`;
                    context.current.showToast(
                        result.linked === result.of
                            ? `${accounts} linked to ${ledgerDeviceLabel(device)}`
                            : `${accounts} of ${result.of} linked to ${ledgerDeviceLabel(device)}`,
                        { type: 'success' }
                    );
                }
                void (async () => {
                    if (accountsSaved) {
                        await ledgerAutoConnectStore.load();
                        if (!ownsRoute()) return;
                        if (
                            !ledgerAutoConnectStore.hasReadError() &&
                            !ledgerAutoConnectStore.hasValue() &&
                            getPresentSheets().length === 0
                        ) {
                            // Reserve this one question with its dismissal choice. Even
                            // closing the app or removing the route now means "Not now".
                            const ok = await ledgerAutoConnectStore.set(false);
                            if (!ownsRoute()) return;
                            if (ok && getPresentSheets().length === 0) {
                                setAutoConnectPrompt(true);
                                return;
                            }
                            if (!ok) {
                                context.current.showToast('Setting not saved', { type: 'error' });
                            }
                        }
                    }
                    context.current.finish(addedOne());
                })();
            },
            existingWalletId,
            linkWalletIds: owner.current.linkWalletIds,
        });
    const flow = flowRef.current;
    const [snapshot, setSnapshot] = useState(flow.state);
    const {
        stage,
        devices,
        selectedDevice,
        accounts,
        selected,
        labels,
        editing,
        progress,
        deviceStatus,
        error,
        errorCode,
        cleanupPending,
    } = snapshot;
    const renameFocus = useFocusAfterMount(editing !== null);
    const { setEditing, setError, select, loadAccounts, loadMore, register } = flow;
    useEffect(() => flow.subscribe(setSnapshot), [flow]);
    useEffect(() => {
        mounted.current = true;
        void adapter
            .isAvailable()
            .then(value => {
                if (mounted.current) setAvailable(value && !isExpoGo);
            })
            .catch(() => {
                if (mounted.current) setAvailable(false);
            });
        return () => {
            mounted.current = false;
            flow.cancel();
        };
    }, [adapter, flow]);
    useFocusEffect(useCallback(() => flow.cancel, [flow]));
    useEffect(() => {
        const remove = navigation.addListener('beforeRemove', flow.cancel);
        const removeParent = root?.addListener('beforeRemove', flow.cancel);
        return () => {
            remove();
            removeParent?.();
        };
    }, [navigation, root, flow]);
    useEffect(() => {
        if (!ownsRoute() && flow.state.stage !== 'prepare') flow.cancel();
    });
    useEffect(() => {
        if (!cleanupPending) return;
        const timer = setInterval(flow.refreshCleanup, 250);
        return () => clearInterval(timer);
    }, [flow, cleanupPending]);
    const back = () => {
        flow.cancel();
        navigation.getParent()?.goBack();
    };
    const startSearch = () => {
        setShowIndex(false);
        setPathInputError(null);
        if (reconnectReady && available) flow.search();
    };
    const observing = ['account', 'verifying', 'review', 'saving'].includes(stage);
    let requestedIndex: number | null = null;
    try {
        if (/^\d{1,10}$/.test(accountIndex)) {
            buildLedgerDerivationPath(Number(accountIndex), 0);
            requestedIndex = Number(accountIndex);
        }
    } catch {
        /* The field retains invalid input without reading a different account. */
    }

    const busy = ['connecting', 'verifying', 'saving'].includes(stage);
    const retryBlocked =
        cleanupPending || errorCode === 'cleanup-failed' || errorCode === 'unavailable';
    const canSearch = available && reconnectReady && (stage === 'prepare' || stage === 'error');
    const choosingAccounts = accounts.length > 0;
    const loadingLabel =
        stage === 'saving'
            ? linking
                ? 'Linking accounts…'
                : 'Adding accounts…'
            : stage === 'verifying'
              ? linking
                  ? 'Checking accounts…'
                  : 'Loading accounts…'
              : stage === 'connecting'
                ? 'Connecting…'
                : stage === 'scanning'
                  ? 'Looking for your Ledger…'
                  : null;
    const saveName = () => {
        if (busy) return;
        flow.saveName();
        Keyboard.dismiss();
    };
    const dismissAutoConnect = () => {
        if (autoConnectAnswerPending.current) return;
        finishAfterPrompt.current = true;
        setAutoConnectPrompt(false);
    };
    const enableAutoConnect = async () => {
        if (autoConnectAnswerPending.current) return;
        autoConnectAnswerPending.current = true;
        setSavingAutoConnect(true);
        const ok = await ledgerAutoConnectStore.set(true);
        autoConnectAnswerPending.current = false;
        if (!mounted.current) return;
        // Release the local busy state even if focus moved during the write.
        // Route ownership still gates navigation and feedback below.
        setSavingAutoConnect(false);
        if (!ownsRoute()) return;
        if (ok) dismissAutoConnect();
        else context.current.showToast('Setting not saved', { type: 'error' });
    };
    return (
        <KeyboardAvoidingView
            style={s.frame}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <View style={s.pinnedHeader}>
                <ScreenHeader
                    title={
                        choosingAccounts
                            ? ADD_LEDGER_ACCOUNTS
                            : reconnecting && saved?.ledger?.deviceId
                              ? 'Reconnect Ledger'
                              : linking
                                ? 'Find their Ledger'
                                : 'Connect Ledger'
                    }
                    onBack={back}
                    testID="ConnectLedgerTitle"
                />
            </View>
            <FlatList
                style={choosingAccounts ? s.accountList : s.frame}
                contentContainerStyle={s.container}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                data={accounts}
                keyExtractor={account => account.address}
                extraData={{ selected, labels, editing, busy, wallets: wallet.wallets }}
                ItemSeparatorComponent={FlushAccountListDivider}
                renderItem={({ item: account }) => {
                    const index = account.descriptor.accountIndex;
                    const added = accountsOnPhone(wallet.wallets, wallet.walletsDurable).some(
                        item => isSameAccount(item.address, account.address)
                    );
                    const checked = selected.has(account.address);
                    const name = labels[account.address] || ledgerAccountLabel(index);
                    const isEditing = editing?.address === account.address;
                    const disabled = busy || added || editing !== null;
                    return (
                        <View testID={`ledger-account-${index}`}>
                            <AccountListRow
                                flush="start"
                                address={account.address}
                                label={name}
                                labelContent={
                                    isEditing ? (
                                        <>
                                            <AppTextInput
                                                ref={renameFocus}
                                                inputAccessoryViewID={
                                                    nameKeyboard.inputAccessoryViewID
                                                }
                                                value={editing.value}
                                                onChangeText={value =>
                                                    setEditing({ address: account.address, value })
                                                }
                                                onSubmitEditing={saveName}
                                                returnKeyType="done"
                                                selectTextOnFocus
                                                editable={!busy}
                                                underlineColorAndroid="transparent"
                                                style={s.nameInput}
                                                accessibilityLabel={`Name for Ledger account ${index}`}
                                                testID={`ledger-name-${index}`}
                                            />
                                            {nameKeyboard.doneBar}
                                        </>
                                    ) : undefined
                                }
                                caption={
                                    name === ledgerAccountLabel(index)
                                        ? truncateAddress(account.address)
                                        : `${index} · ${truncateAddress(account.address)}`
                                }
                                note={added ? 'Already added' : undefined}
                                disabled={busy || added || (editing !== null && !isEditing)}
                                accessible={false}
                                onPress={() => flow.toggleAccount(account.address)}
                                trailing={
                                    <>
                                        {!added && (
                                            <HeaderIconButton
                                                icon={isEditing ? 'done' : 'rename'}
                                                label={isEditing ? 'Save name' : `Rename ${name}`}
                                                active={isEditing}
                                                disabled={busy || (editing !== null && !isEditing)}
                                                onPress={() =>
                                                    isEditing
                                                        ? saveName()
                                                        : setEditing({
                                                              address: account.address,
                                                              value: name,
                                                          })
                                                }
                                                testID={
                                                    isEditing
                                                        ? 'ledger-save-name'
                                                        : `ledger-rename-${index}`
                                                }
                                            />
                                        )}
                                        <TouchableOpacity
                                            style={s.selectionButton}
                                            hitSlop={{ left: spacing.md, right: spacing.md }}
                                            accessibilityRole="checkbox"
                                            accessibilityLabel={
                                                added
                                                    ? `${name}, index ${index}, already added`
                                                    : `Select ${name}, index ${index}`
                                            }
                                            accessibilityState={{
                                                checked: checked || added,
                                                disabled,
                                            }}
                                            disabled={disabled}
                                            onPress={() => flow.toggleAccount(account.address)}
                                            testID={`ledger-select-${index}`}
                                        >
                                            <CheckboxMark
                                                checked={checked || added}
                                                disabled={disabled}
                                            />
                                        </TouchableOpacity>
                                    </>
                                }
                            />
                        </View>
                    );
                }}
                ListHeaderComponent={
                    <View style={s.header}>
                        {available === null && (
                            <LoadingState status="loading" loadingLabel="Checking Bluetooth…" />
                        )}
                        {available === false && (
                            <InlineNotice
                                tone="info"
                                text="Ledger Bluetooth requires a native TAOApp build."
                                testID="ledger-unavailable"
                            />
                        )}
                        {available && !reconnectReady && (
                            <InlineNotice
                                tone="warning"
                                text={
                                    reconnectAccountSelected
                                        ? 'Add this Ledger account again to restore its connection details.'
                                        : 'Select the saved Ledger account before reconnecting.'
                                }
                                testID="ledger-invalid-reconnect"
                            />
                        )}
                        {available && reconnectReady && (
                            <>
                                <View style={s.deviceRow}>
                                    <View style={s.iconButton}>
                                        {/* Two lines tall, as the name and its state beside it. */}
                                        <Icon
                                            name="ledger"
                                            role="mark"
                                            color={colors.accent.primary}
                                        />
                                    </View>
                                    <View style={s.deviceText}>
                                        <Text style={s.body} testID="ledger-connected-name">
                                            {selectedDevice
                                                ? ledgerDeviceLabel(selectedDevice)
                                                : 'Connect over Bluetooth'}
                                        </Text>
                                        <Text
                                            style={s.caption}
                                            testID="ledger-device-status"
                                            accessibilityLiveRegion="polite"
                                        >
                                            {observing
                                                ? ledgerProgressLabel(deviceStatus)
                                                : stage === 'connecting'
                                                  ? ledgerProgressLabel(progress)
                                                  : 'Unlock your Ledger and enable Bluetooth.'}
                                        </Text>
                                    </View>
                                </View>
                                {reconnecting && saved && (
                                    <AddressCard address={saved.address} label={saved.label} />
                                )}
                                {stage === 'scanning' && devices.length > 0 && (
                                    <View>
                                        <View style={s.sectionHeading}>
                                            <GroupTitle title="Nearby devices" />
                                        </View>
                                        {devices.map((device, deviceIndex) => (
                                            <React.Fragment key={device.id}>
                                                {deviceIndex > 0 && <AccountListDivider />}
                                                <AccountListRow
                                                    label={ledgerDeviceLabel(device)}
                                                    avatar={
                                                        <AccountListMark
                                                            glyph="ledger"
                                                            tone="accent"
                                                        />
                                                    }
                                                    caption={null}
                                                    onPress={() => void select(device.id)}
                                                    trailing={
                                                        <Icon
                                                            name="open"
                                                            role="control"
                                                            color={colors.text.tertiary}
                                                        />
                                                    }
                                                    testID={`ledger-device-${device.id}`}
                                                />
                                            </React.Fragment>
                                        ))}
                                    </View>
                                )}
                                {loadingLabel &&
                                    !choosingAccounts &&
                                    !(stage === 'scanning' && devices.length > 0) && (
                                        <LoadingState
                                            status="loading"
                                            loadingLabel={loadingLabel}
                                        />
                                    )}
                                {stage === 'error' && error && (
                                    <InlineNotice
                                        tone="warning"
                                        text={error}
                                        testID="ledger-error"
                                    />
                                )}
                                {cleanupPending && (
                                    <Text style={s.hint}>Closing the previous connection…</Text>
                                )}
                            </>
                        )}
                    </View>
                }
                ListFooterComponent={
                    choosingAccounts ? (
                        <View style={s.moreAccounts}>
                            {stage === 'verifying' && loadingLabel && (
                                <View
                                    style={s.progressRow}
                                    accessibilityRole="progressbar"
                                    accessibilityLabel={loadingLabel}
                                >
                                    <OrbitSpinner size={typography.fontSize.lg} />
                                    <Text style={s.caption}>{loadingLabel}</Text>
                                </View>
                            )}
                            <AppButton
                                label="Load 5 more"
                                variant="neutral"
                                disabled={busy || editing !== null}
                                onPress={() => void loadMore()}
                                testID="ledger-load-more"
                            />
                            <TouchableOpacity
                                style={s.indexDisclosure}
                                accessibilityRole="button"
                                accessibilityState={{
                                    expanded: showIndex,
                                    disabled: busy || editing !== null,
                                }}
                                disabled={busy || editing !== null}
                                onPress={() => {
                                    setShowIndex(!showIndex);
                                    Keyboard.dismiss();
                                }}
                                testID="ledger-toggle-index"
                            >
                                <Text style={s.indexDisclosureText}>Find account by index</Text>
                                <Icon
                                    name={showIndex ? 'collapse' : 'expand'}
                                    role="control"
                                    color={colors.text.secondary}
                                />
                            </TouchableOpacity>
                            {showIndex && (
                                <View style={s.indexFields}>
                                    {/* The field: its caption and its input, as close as every field's. */}
                                    <View style={s.indexField}>
                                        <FieldLabel title="Account index" help="ledger-path" />
                                        <View style={s.indexRow}>
                                            <AppTextInput
                                                value={accountIndex}
                                                onChangeText={next => {
                                                    const accepted = nextLedgerDerivationIndexText(
                                                        accountIndex,
                                                        next
                                                    );
                                                    setPathInputError(
                                                        accepted === next
                                                            ? null
                                                            : 'Use a whole index from 0 through 2147483647.'
                                                    );
                                                    setAccountIndex(accepted);
                                                }}
                                                maxLength={LEDGER_DERIVATION_INDEX_MAX_LENGTH}
                                                keyboardType="number-pad"
                                                inputAccessoryViewID={
                                                    accountKeyboard.inputAccessoryViewID
                                                }
                                                editable={!busy && editing === null}
                                                style={[s.input, s.indexInput]}
                                                accessibilityLabel="Ledger account index"
                                                testID="ledger-account-index"
                                            />
                                            <AppButton
                                                label="Load account"
                                                variant="neutral"
                                                disabled={
                                                    busy ||
                                                    editing !== null ||
                                                    requestedIndex === null ||
                                                    pathInputError !== null
                                                }
                                                onPress={() => {
                                                    if (requestedIndex !== null && !pathInputError)
                                                        void loadAccounts([requestedIndex]);
                                                }}
                                                testID="ledger-load-index"
                                            />
                                        </View>
                                    </View>
                                    {accountKeyboard.doneBar}
                                    {pathInputError && (
                                        <InlineNotice
                                            tone="warning"
                                            text={pathInputError}
                                            testID="ledger-path-error"
                                        />
                                    )}
                                </View>
                            )}
                        </View>
                    ) : undefined
                }
            />
            {(canSearch || choosingAccounts) && (
                <ScreenFooter framed>
                    {canSearch && errorCode === 'permission-denied' && (
                        <AppButton
                            label="Open Settings"
                            variant="accent"
                            onPress={() => {
                                void Linking.openSettings().catch(() =>
                                    setError('Open your phone Settings to allow Bluetooth.')
                                );
                            }}
                            testID="ledger-open-settings"
                        />
                    )}
                    {canSearch && !retryBlocked && (
                        <AppButton
                            label={stage === 'prepare' ? 'Search for Ledger' : 'Search again'}
                            variant={errorCode === 'permission-denied' ? 'neutral' : 'accent'}
                            onPress={startSearch}
                            testID={stage === 'prepare' ? 'ledger-search' : 'ledger-retry'}
                        />
                    )}
                    {choosingAccounts && (
                        <AppButton
                            label={
                                stage === 'saving'
                                    ? 'Adding accounts…'
                                    : selected.size
                                      ? `Add ${selected.size} ${selected.size === 1 ? 'account' : 'accounts'}`
                                      : 'Select accounts'
                            }
                            variant="accent"
                            disabled={
                                busy ||
                                editing !== null ||
                                selected.size === 0 ||
                                deviceStatus !== 'ready'
                            }
                            onPress={() => void register()}
                            testID="ledger-register"
                        />
                    )}
                </ScreenFooter>
            )}
            <BottomModal
                visible={autoConnectPrompt}
                title="Connect your Ledger automatically?"
                subtitle="TAOApp keeps searching for it over Bluetooth, which drains the battery faster."
                onClose={dismissAutoConnect}
                dismissBlocked={savingAutoConnect}
                onCloseComplete={() => {
                    if (finishAfterPrompt.current && ownsRoute()) {
                        finishAfterPrompt.current = false;
                        context.current.finish(addedOne());
                    }
                }}
            >
                <View style={s.autoConnectActions}>
                    <AppButton
                        label="Turn on"
                        variant="accent"
                        disabled={savingAutoConnect}
                        onPress={() => void enableAutoConnect()}
                        testID="ledger-auto-connect-on"
                    />
                    <AppButton
                        label="Not now"
                        variant="neutral"
                        disabled={savingAutoConnect}
                        onPress={dismissAutoConnect}
                        testID="ledger-auto-connect-off"
                    />
                </View>
            </BottomModal>
        </KeyboardAvoidingView>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        frame: { flex: 1 },
        autoConnectActions: { gap: spacing.sm },
        accountList: { flexGrow: 0, flexShrink: 1 },
        container: {
            paddingHorizontal: layout.screenPadding,
        },
        pinnedHeader: {
            paddingHorizontal: layout.screenPadding,
            paddingTop: layout.screenPadding,
        },
        header: { gap: layout.sectionGap, paddingBottom: layout.sectionGap },
        deviceRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
        },
        deviceText: { flex: 1, gap: spacing.xs },
        body: { ...textStyles(colors).rowTitle },
        caption: { ...textStyles(colors).caption },
        hint: { ...textStyles(colors).caption },
        sectionHeading: {
            marginBottom: spacing.sm,
        },
        iconButton: {
            width: componentSizes.touchTarget,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        selectionButton: {
            width: spacing.lg,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        nameInput: { ...textStyles(colors).rowTitle, padding: 0 },
        moreAccounts: { gap: spacing.md, paddingTop: layout.sectionGap },
        indexFields: { gap: spacing.md },
        indexField: { gap: spacing.sm },
        indexDisclosure: {
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
        },
        indexDisclosureText: { ...textStyles(colors).caption },
        indexRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
        indexInput: { flex: 1, minWidth: componentSizes.numberFieldMinWidth },
        progressRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
        },
        input: {
            ...textStyles(colors).body,
            ...inputCentered(typography.fontSize.base),
            color: colors.text.primary,
            paddingHorizontal: spacing.md,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
    })
);
