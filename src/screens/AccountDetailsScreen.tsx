/**
 * Account details: one page for every kind of account, drawn from one model (`accountDetails`,
 * gathered by `useAccountDetails`; the account model in `src/lib/account-details.ts`). The head — a
 * twin of the Pending item's — with its facts; then who controls it and what it controls, what
 * waits on it, its default route, and everything else behind "Details". The page never branches
 * on the account's kind: the model already has.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    RefreshControl,
    ScrollView,
    StyleSheet,
    View,
    type ScrollViewInstance,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { AccountDefaultRoute } from '@/src/components/account-details/AccountDefaultRoute';
import { AccountDetailsSheet } from '@/src/components/account-details/AccountDetailsSheet';
import { AccountHead } from '@/src/components/account-details/AccountHead';
import { AccountSection } from '@/src/components/account-details/AccountSection';
import { AccountPending } from '@/src/components/account-details/AccountPending';
import { AccountPureIntents } from '@/src/components/account-details/AccountPureIntents';
import { PureIntentSheet } from '@/src/components/account-details/PureIntentSheet';
import { RealPaysFeesRows } from '@/src/components/account-details/RealPaysFeesRows';
import { RetryLine } from '@/src/components/account-details/RetryLine';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { SettingsRow } from '@/src/components/SettingsRow';
import { AccountActionsSheet } from '@/src/components/AccountActionsSheet';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { CurrencyToggleButton } from '@/src/components/ui/CurrencyToggleButton';
import { HeaderIconButton } from '@/src/components/ui/HeaderIconButton';
import { Divider } from '@/src/components/ui/Divider';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { useAccountActionsHost } from '@/src/hooks/useAccountActionsHost';
import { useAccountDetails } from '@/src/hooks/useAccountDetails';
import { useInlineRename } from '@/src/hooks/useInlineRename';
import { useWallet } from '@/src/hooks/useWallet';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { RouteChooserSheet } from '@/src/components/proxy/RouteChooserSheet';
import { useAccountRoutes } from '@/src/hooks/useAccountRoutes';
import { useDefaultRoute } from '@/src/hooks/useDefaultRoute';
import { useRouteLookups, useRouteDraft } from '@/src/hooks/useRouteDraft';
import { useRouteUse } from '@/src/hooks/useRouteUse';
import { useSigningRouteReach } from '@/src/hooks/useSigningRouteReach';
import { publicKeyOf } from '@/src/lib/proxy-relations';
import { accountPageLeaves } from '@/src/lib/account-details';
import { ledgerActionOf } from '@/src/lib/ledger-action';
import { admitsWithoutCall, defaultStanding } from '@/src/lib/route-chooser';
import { holdsOwnKey } from '@/src/lib/signer-descriptor';
import { useToast } from '@/src/contexts/ToastContext';
import { useAsAccount } from '@/src/hooks/useAsAccount';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import type { StoredWallet } from '@/src/types/wallet';
import { memoStyles } from '@/src/theme/styles-cache';

/** The section read before what waits on the account: a multisig's signatories. */
const LEAD_SECTIONS: ReadonlySet<string> = new Set(['signatories']);

export function AccountDetailsScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'AccountDetails'>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'AccountDetails'>>();
    const proxyMarks = useProxyMarks();
    const { showToast } = useToast();
    const asAccount = useAsAccount();
    const { colors } = useTheme();
    const s = styles(colors);
    const details = useAccountDetails(params.walletId);
    const [sheetOpen, setSheetOpen] = useState(false);
    const [intentOpen, setIntentOpen] = useState<string | null>(null);
    // Where the creation's sheet leads opens only once the sheet has gone.
    const intentLead = useRef<(() => void) | null>(null);
    const { wallet: live, model: liveModel } = details;
    // While the page leaves, it keeps showing the account it was about: its head never empties
    // mid-way.
    const lastShown = useRef<{ wallet: StoredWallet; model: NonNullable<typeof liveModel> } | null>(
        null
    );
    if (live && liveModel && details.ready) lastShown.current = { wallet: live, model: liveModel };
    const wallet = live ?? lastShown.current?.wallet ?? null;
    const model = (live ? liveModel : lastShown.current?.model) ?? null;
    const { wallets: allWallets, activeWallet, isConnected, isHydrated, puresKnown } = useWallet();
    // The default route's chooser: the account's routes judged without a call while it is open.
    const [defaultOpen, setDefaultOpen] = useState(false);
    // Routes read on one network are never chosen on another: a switch closes the chooser.
    const { generation } = useNetwork();
    useEffect(() => setDefaultOpen(false), [generation]);
    const { preference: storedRoute } = useDefaultRoute(wallet?.address ?? null);
    // A kept default is judged on the page too, from the same read the chooser opens on: in the
    // background, its last answer standing while the next is read.
    const { routes: accountRoutes, retry: retryRoutes } = useAccountRoutes(
        wallet?.address ?? null,
        defaultOpen ? 'chooser' : storedRoute !== null ? 'standing' : 'none'
    );
    const standing = defaultStanding({
        stored: storedRoute,
        read: accountRoutes.status === 'ready' ? accountRoutes : null,
        admit: admitsWithoutCall,
        ownKeyHere: wallet ? holdsOwnKey(wallet) : false,
    });
    const reach = useSigningRouteReach(wallet ?? null);
    const routeUse = useRouteUse(wallet?.address ?? null);
    const routeLookups = useRouteLookups(allWallets);
    const routeDraft = useRouteDraft({
        host: 'account',
        fold: accountRoutes.status === 'ready' ? accountRoutes.fold : null,
        routes: accountRoutes.status === 'ready' ? accountRoutes.routes : [],
        stored: storedRoute,
        chosen: null,
        picked: null,
        admit: admitsWithoutCall,
        labelOf: details.labelOf,
        thresholdOf: routeLookups.thresholdOf,
        accountKindOf: routeLookups.accountKindOf,
        // A new read is a new opening: the draft starts again on what it found.
        openToken: `${defaultOpen}:${accountRoutes.status}`,
        open: defaultOpen,
        readFailed: accountRoutes.status === 'failed',
    });

    // Its name, renamed in its head; its actions, the same sheet as Manage accounts'.
    const rename = useInlineRename();
    const scrollRef = useRef<ScrollViewInstance>(null);
    const [delegatesY, setDelegatesY] = useState<number | null>(null);
    const actions = useAccountActionsHost({
        rename: rename.start,
        recovery: details.recovery,
        // Its delegates are on this page: the way out to them scrolls there.
        showDelegates: () => {
            if (delegatesY !== null) scrollRef.current?.scrollTo({ y: delegatesY, animated: true });
        },
    });
    // A creation that ended under its sheet takes the sheet with it, and does not reopen it.
    const openIntent = model?.pureIntents.find(row => row.id === intentOpen) ?? null;
    useEffect(() => {
        if (intentOpen !== null && openIntent === null) setIntentOpen(null);
    }, [intentOpen, openIntent]);
    // The sheets on screen, closing included: the page never leaves from under one.
    const [actionsShown, setActionsShown] = useState(false);
    const [detailsShown, setDetailsShown] = useState(false);
    const [defaultShown, setDefaultShown] = useState(false);
    const [intentShown, setIntentShown] = useState(false);
    const sheetShown = actionsShown || detailsShown || defaultShown || intentShown;
    const leaves = accountPageLeaves({
        present: live !== null,
        listWhole: isHydrated && puresKnown,
        sheetShown,
    });
    const left = useRef(false);
    useEffect(() => {
        if (leaves === 'wait') {
            // Gone under an open sheet: it closes, and the page leaves once it has.
            setSheetOpen(false);
            setDefaultOpen(false);
            setIntentOpen(null);
            actions.close();
        }
        if (leaves !== 'leave' || left.current) return;
        left.current = true;
        // From under an operation page, this page alone.
        navigation.goBack();
        // `actions.close` is stable; the verdict alone moves this.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [leaves, navigation]);
    const openActions = useCallback(() => {
        if (!live) return;
        setActionsShown(true);
        actions.open(live.id);
    }, [actions, live]);

    const header = (
        <ScreenHeader
            title="Account details"
            testID="AccountDetailsTitle"
            onBack={() => navigation.goBack()}
            actions={
                <>
                    {details.currency.toggle && (
                        <CurrencyToggleButton
                            isUsd={details.currency.isUsd}
                            fiat={details.currency.fiat}
                            onPress={details.currency.toggle}
                            testID="account-details-currency-toggle"
                        />
                    )}
                    {/* Its slot always there, so τ/$ never shifts; inactive until it is read. */}
                    <HeaderIconButton
                        icon="more"
                        label="Actions"
                        onPress={openActions}
                        // Its rows are decided once the recovery package is read: they never
                        // grow under the finger.
                        disabled={!live || !liveModel || !details.ready || !actions.ready}
                        testID="account-details-actions"
                    />
                </>
            }
        />
    );
    // Every sheet of the page, in every branch of it: one closing as the account goes still has
    // its page under it.
    const sheets = (
        <>
            {wallet && (
                <RouteChooserSheet
                    visible={defaultOpen}
                    onClose={() => setDefaultOpen(false)}
                    onCloseComplete={() => setDefaultShown(false)}
                    draft={routeDraft}
                    forDefault
                    target={publicKeyOf(wallet.address)}
                    labelOf={details.labelOf}
                    walletOf={routeLookups.walletOf}
                    proxyMarkOf={proxyMarks}
                    onUse={result => routeUse(result, () => undefined)}
                    onRetry={retryRoutes}
                    failed={accountRoutes.status === 'failed'}
                    testID="account-default-route"
                />
            )}
            {model && (
                <AccountDetailsSheet
                    visible={sheetOpen}
                    onClose={() => setSheetOpen(false)}
                    sheet={model.sheet}
                    labelOf={details.labelOf}
                    onCloseComplete={() => setDetailsShown(false)}
                />
            )}
            <PureIntentSheet
                intent={openIntent}
                onClose={() => setIntentOpen(null)}
                onCloseComplete={() => {
                    setIntentShown(false);
                    const lead = intentLead.current;
                    intentLead.current = null;
                    lead?.();
                }}
                onImportShare={() => {
                    intentLead.current = () =>
                        navigation.navigate('MultisigImport', { address: wallet!.address });
                    setIntentOpen(null);
                }}
                onAddExisting={() => {
                    intentLead.current = () => navigation.navigate('PureAddExisting');
                    setIntentOpen(null);
                }}
                onStopFollowing={details.stopFollowingIntent}
            />
            <AccountActionsSheet
                walletId={actions.actionsFor}
                host="page"
                onClose={actions.close}
                onLead={actions.follow}
                onClosed={() => setActionsShown(false)}
                pendingViews={details.pendingViews}
                recovery={details.recovery}
                reach={reach}
                proxyState={{ data: details.proxyState }}
            />
        </>
    );
    if (!wallet || !model) {
        return (
            <ScreenWrapper backgroundColor={colors.background.primary}>
                {header}
                {live ? (
                    <LoadingState status="loading" loadingLabel="Reading the account" />
                ) : (
                    // Opened for a row no longer here: nothing to detail.
                    <PageMessage text="This account is no longer on this device." />
                )}
                {sheets}
            </ScreenWrapper>
        );
    }
    if (!details.ready && live) {
        return (
            <ScreenWrapper backgroundColor={colors.background.primary}>
                {header}
                <LoadingState status="loading" loadingLabel="Reading the account" />
                {sheets}
            </ScreenWrapper>
        );
    }

    // An operation runs on the account in view: this one becomes it first.
    const asThisAccount = (open: () => void) => void asAccount(wallet.id, open);
    const section = (entry: (typeof model.sections)[number]) => (
        <AccountSection
            key={entry.id}
            section={entry}
            // A related account on this phone opens its own details, above this one.
            onOpen={held => navigation.push('AccountDetails', { walletId: held.id })}
            onRetry={entry.id === 'proxy-delegates' ? details.retry.proxies : details.retry.pending}
            onForget={relation =>
                void details.forget(relation).catch((error: unknown) => {
                    console.warn('[AccountDetails] Could not forget a relation:', error);
                    showToast('Could not forget it. Try again.', { type: 'error' });
                })
            }
            // One of its own delegates, removed on its operation page as it.
            onRemove={relation =>
                asThisAccount(() =>
                    navigation.navigate('AccountOperation', {
                        op: 'remove-proxy',
                        delegate: relation.delegate,
                        proxyType: relation.proxyType,
                        delay: relation.delay,
                        walletId: wallet.id,
                    })
                )
            }
        />
    );
    // The pures it is creating, right after "Pure proxies" — where that list stands, or would.
    const intents =
        model.pureIntents.length > 0 ? (
            <AccountPureIntents
                key="pure-intents"
                intents={model.pureIntents}
                onOpen={intent => {
                    setIntentOpen(intent.id);
                    setIntentShown(true);
                }}
                onRefresh={details.refreshIntents}
            />
        ) : null;
    // What it is made of before what waits on it (as the extension's page).
    const leads = model.sections.filter(entry => LEAD_SECTIONS.has(entry.id));
    const relations = model.sections.filter(entry => !LEAD_SECTIONS.has(entry.id));
    // Who pays its delegates' fees, right under its delegates (the model lists the multisigs
    // it signs for after them, above its default route: 2026-10-27).
    const fees =
        model.realPaysFees && model.realPaysFees.length > 0 ? (
            <RealPaysFeesRows
                key="real-pays-fees"
                rows={model.realPaysFees}
                onChange={(delegate, on) =>
                    asThisAccount(() =>
                        navigation.navigate('AccountOperation', {
                            op: 'fee-consent',
                            delegate,
                            on,
                            walletId: wallet.id,
                        })
                    )
                }
            />
        ) : null;
    // Its blocks in the page's order, a dotted line between two.
    const blocks = [
        ...leads.map(section),
        details.waiting.some(group => group.rows.length > 0) ? (
            <AccountPending
                key="pending"
                groups={details.waiting}
                onOpen={(account, key) => navigation.navigate('PendingItem', { account, key })}
            />
        ) : null,
        ...(relations.some(entry => entry.id === 'pure-proxies') ? [] : [intents]),
        ...relations.flatMap(entry => [
            section(entry),
            entry.id === 'pure-proxies' ? intents : null,
            entry.id === 'proxy-delegates' ? fees : null,
        ]),
        model.defaultRoute ? (
            <AccountDefaultRoute
                key="default-route"
                route={model.defaultRoute}
                read={details.routeRead}
                standing={standing}
                labelOf={details.labelOf}
                // Something to choose between where a route other than the key is proven, and
                // a kept default to change or remove whatever the chain says.
                {...(reach === 'routes' || storedRoute !== null
                    ? {
                          onOpen: () => {
                              setDefaultShown(true);
                              setDefaultOpen(true);
                              // Each opening reads the routes again.
                              if (storedRoute !== null) retryRoutes();
                          },
                      }
                    : {})}
            />
        ) : null,
        <SettingsRow
            key="details"
            title="Details"
            trailing="chevron"
            onPress={() => {
                setDetailsShown(true);
                setSheetOpen(true);
            }}
            accessibilityLabel="Details"
            testID="account-details-more"
        />,
    ].filter((block): block is React.ReactElement => block !== null);

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            {header}
            <ScrollView
                ref={scrollRef}
                contentContainerStyle={s.content}
                // The name's field keeps the taps on its ✓ while the keyboard is up.
                keyboardShouldPersistTaps="handled"
                // A pull reads what waits on it and its proxies now: a relation the chain no
                // longer holds is found Not found at once.
                refreshControl={
                    <RefreshControl
                        refreshing={details.pulling}
                        onRefresh={details.pull}
                        tintColor={colors.accent.primary}
                        colors={[colors.accent.primary]}
                    />
                }
            >
                <AccountHead
                    wallet={wallet}
                    model={model}
                    proxyMark={proxyMarks(wallet)}
                    // As the extension's balance and stake: the account becomes the active one,
                    // its wallet opens (its positions are there).
                    onOpenWallet={() =>
                        asThisAccount(() => navigation.popTo('Main', { screen: 'Wallet' }))
                    }
                    onOpenAccount={walletId => navigation.push('AccountDetails', { walletId })}
                    // By the one Ledger rule (`ledgerActionOf`): the active one is connected and
                    // linked at once, another linked.
                    onConnectLedger={() =>
                        navigation.navigate(
                            'WalletSetup',
                            ledgerActionOf(wallet, {
                                active: activeWallet?.id === wallet.id,
                                connected: activeWallet?.id === wallet.id && isConnected,
                            }) === 'connect'
                                ? { initialRoute: 'ConnectLedger', existingWalletId: wallet.id }
                                : { initialRoute: 'ConnectLedger', linkWalletIds: [wallet.id] }
                        )
                    }
                    {...(rename.renaming?.id === wallet.id
                        ? {
                              nameField: style => (
                                  <View style={s.nameRow}>
                                      <AppTextInput
                                          ref={rename.focus}
                                          value={rename.renaming?.value ?? ''}
                                          onChangeText={rename.change}
                                          onSubmitEditing={rename.finish}
                                          onBlur={rename.finish}
                                          returnKeyType="done"
                                          // Wraps as the name does; Return still saves.
                                          multiline
                                          submitBehavior="blurAndSubmit"
                                          scrollEnabled={false}
                                          selectTextOnFocus
                                          underlineColorAndroid="transparent"
                                          style={[style, s.nameInput]}
                                          accessibilityLabel={'New name for ' + wallet.label}
                                          testID="account-details-rename-input"
                                      />
                                      <View style={s.nameSave}>
                                          <HeaderIconButton
                                              icon="done"
                                              label="Save name"
                                              active
                                              onPress={rename.finish}
                                              testID="account-details-rename-save"
                                          />
                                      </View>
                                  </View>
                              ),
                          }
                        : {})}
                />
                {details.holdingsFailed && (
                    <RetryLine
                        words="Could not read the balance"
                        onRetry={details.retry.holdings}
                        testID="account-details-retry"
                    />
                )}
                {blocks.map(block => (
                    <React.Fragment key={block.key}>
                        <Divider />
                        {block.key === 'proxy-delegates' ? (
                            // Where a way out to its delegates scrolls to.
                            <View onLayout={event => setDelegatesY(event.nativeEvent.layout.y)}>
                                {block}
                            </View>
                        ) : (
                            block
                        )}
                    </React.Fragment>
                ))}
            </ScrollView>
            {sheets}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        content: { paddingBottom: spacing.xl, gap: spacing.sm },
        // The field and its ✓ in the name's own lines, as tall as the name: nothing under it
        // moves. The ✓ keeps its touch target, reaching past the line above and below.
        nameRow: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            minHeight: textStyles(colors).h3.lineHeight,
        },
        nameInput: { flex: 1, padding: 0, paddingTop: 0, paddingBottom: 0 },
        nameSave: {
            marginVertical: -(componentSizes.touchTarget - textStyles(colors).h3.lineHeight) / 2,
        },
    })
);
