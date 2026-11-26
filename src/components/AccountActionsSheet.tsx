/**
 * One account's actions, in a sheet — the phone's form of the browser extension's account
 * menu, the same in Manage accounts and behind ⋯ on the account's page (`accountActions`). The
 * removal's confirmation and a multisig's new operation switch inside the one sheet (one sheet at
 * a time); where a row leads opens only once the sheet is gone, through one
 * slot its host follows (`useAccountActionsHost`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { AccessibilityInfo, BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { BottomModal } from '@/src/components/BottomModal';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { PureMetadataActions } from '@/src/components/proxy/PureMetadataActions';
import { identiconInset, SubstrateIdenticon } from '@/src/components/ui/SubstrateIdenticon';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { SegmentedControl } from '@/src/components/ui/SegmentedControl';
import { useToast } from '@/src/contexts/ToastContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { noAccessLabelOf, offers } from '@/src/backendless/features';
import { OPERATION_UNAVAILABLE_HERE, REMOVAL_CHECKED_HERE } from '@/src/backendless/wording';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { chainBlockWords, chainWayOut, type ChainWayOut } from '@/src/lib/chain-removal';
import { PURE_GONE_WORDS } from '@/src/lib/pure-flows';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { useDevAccountSwitches } from '@/src/hooks/useDevAccounts';
import { useWallet } from '@/src/hooks/useWallet';
import { useRemovalFacts } from '@/src/hooks/useRemovalFacts';
import { useHandOverBlock } from '@/src/hooks/useHandOverBlock';
import type { RecoveryPackageRead } from '@/src/hooks/useRecoveryPackage';
import { useSigningRouteReach, type SigningRouteReach } from '@/src/hooks/useSigningRouteReach';
import { handOverBlockWords } from '@/src/lib/account-operation';
import {
    accountActions,
    isLastStoredAccount,
    removalPlan,
    signingRowBlock,
    type RemovalPlan,
    type RowBlock,
} from '@/src/lib/account-actions';
import { ledgerActionOf, type LedgerAction } from '@/src/lib/ledger-action';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import type { PendingView } from '@/src/lib/pending-center';
import type { AccountProxyState } from '@/src/lib/proxy-account-state';
import { creationPointExport, creationPointOf } from '@/src/lib/pure-creation-point';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { truncateAddress } from '@/src/lib/address-format';
import { devAccountNameOf } from '@/src/lib/dev-accounts';
import {
    accountRowIconSize,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { ledgerConnectionLabel } from '@/src/types/ledger';
import { isShownInPortfolio } from '@/src/types/wallet';

type SheetView = 'menu' | 'remove' | 'operation';

/** The step that ends a row on chain too, reviewed on its operation page. */
export type ChainRemoval = NonNullable<RemovalPlan['chainStep']>;
/** An operation the menu opens as the account: its chain removal, or handing a pure over. */
export type ReviewedOperation = ChainRemoval | 'hand-over';

/** Where a row leads, once the sheet has gone: the host follows it (`useAccountActionsHost`). */
export type AccountLead =
    | { readonly kind: 'details' }
    | { readonly kind: 'rename' }
    | { readonly kind: 'reveal' }
    | { readonly kind: 'ledger'; readonly action: LedgerAction }
    | { readonly kind: 'review'; readonly op: ReviewedOperation }
    | { readonly kind: 'way-out'; readonly way: ChainWayOut; readonly key?: string }
    | { readonly kind: 'export-metadata'; readonly metadata: string }
    | { readonly kind: 'send' }
    | { readonly kind: 'swap' }
    | { readonly kind: 'share-setup' }
    | { readonly kind: 'import-setup' };

const NO_VIEWS: ReadonlyMap<string, PendingView> = new Map();

/** What every row that leads somewhere says, by what it is. */
const LEAD_ROWS = {
    withdraw: { title: 'Withdraw funds', icon: 'send', spoken: 'Withdraw funds from' },
    'export-metadata': { title: 'Export metadata', icon: 'share', spoken: 'Export metadata of' },
    'hand-over': {
        title: 'Transfer ownership',
        icon: 'transfer-ownership',
        spoken: 'Transfer ownership of',
    },
    'new-operation': { title: 'New operation', icon: 'operation', spoken: 'New operation for' },
    'share-setup': { title: 'Share setup', icon: 'share', spoken: 'Share the setup of' },
    'import-setup': {
        title: 'Import setup',
        icon: 'multisig-import',
        spoken: 'Import a setup for',
    },
} as const;

export function AccountActionsSheet({
    walletId,
    host,
    onClose,
    onLead,
    onClosed,
    pendingViews = NO_VIEWS,
    recovery,
    reach: hostReach,
    proxyState,
    presentation = 'sheet',
}: {
    /**
     * `pane`: drawn as the page beside Manage accounts' list on a window with room —
     * the same rows and steps, with no sheet around them:
     * a row leads at once, and a step back to the menu is the header's back.
     */
    presentation?: 'sheet' | 'pane';
    /** The account the sheet is about; null keeps the sheet shut. */
    walletId: string | null;
    /** Manage accounts lists every account and leads to each page; the page is the account's own. */
    host: 'manage' | 'page';
    onClose: () => void;
    /** Follows where a row leads — called once this sheet has fully closed. */
    onLead: (walletId: string, lead: AccountLead) => void;
    /** Once the sheet has fully gone, after any lead. */
    onClosed?: () => void;
    /** The host's last Pending read, by row id: what a removal leaves waiting. */
    pendingViews?: ReadonlyMap<string, PendingView>;
    /** The host's read of the recovery package: a pure's creation point. */
    recovery: RecoveryPackageRead;
    /** The host's own read of the account's routes, where it has one (the page). */
    reach?: SigningRouteReach;
    /** The host's own read of the account's proxies, where it has one (the page). */
    proxyState?: { readonly data: AccountProxyState | null };
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const wallet = useWallet();
    const devAccounts = useDevAccountSwitches();
    const { showToast } = useToast();
    const copy = useCopyValue();
    const [view, setView] = useState<SheetView>('menu');
    const [pending, setPending] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [where, setWhere] = useState<'phone' | 'chain'>('phone');
    const { capabilities } = useNetwork();
    // Said aloud as it appears: a screen reader would not otherwise reach it under the buttons.
    useEffect(() => {
        if (error) AccessibilityInfo.announceForAccessibility(error);
    }, [error]);
    // Where the sheet leads once it has closed: one slot, the last tap's.
    const pendingLead = useRef<{ walletId: string; lead: AccountLead } | null>(null);
    const sheetFor = useRef(walletId);
    sheetFor.current = walletId;

    // By id, from the live list: an account removed elsewhere closes its sheet. While it
    // closes — for whatever reason — it keeps showing the account it was about, so the
    // sheet never empties mid-animation and its close always completes.
    const live = wallet.wallets.find(item => item.id === walletId) ?? null;
    const lastAccount = useRef(live);
    if (live) lastAccount.current = live;
    const account = live ?? lastAccount.current;
    const visible = live !== null;

    const handleOpen = useCallback(() => {
        setView('menu');
        setWhere('phone');
        setPending(null);
        setError(null);
        pendingLead.current = null;
    }, []);
    // In a pane each account is its own instance (keyed by the host), so it opens on its menu.
    const inPane = presentation === 'pane';
    // In a pane Android's back steps back to the menu first, as it does in the sheet; only while
    // the list is the page in front.
    const focused = useIsFocused();
    const atMenu = view === 'menu';
    useEffect(() => {
        if (!inPane || !focused || atMenu) return;
        const back = BackHandler.addEventListener('hardwareBackPress', () => {
            setView('menu');
            setError(null);
            return true;
        });
        return () => back.remove();
    }, [inPane, focused, atMenu]);

    const handleCloseComplete = useCallback(() => {
        const next = pendingLead.current;
        pendingLead.current = null;
        // Closed from outside (the account removed elsewhere): the host forgets it too.
        onClose();
        // A Ledger is asked only while no sheet has opened since, and a connection only for
        // the account still active.
        const ledgerGone =
            next?.lead.kind === 'ledger' &&
            (sheetFor.current !== null ||
                (next.lead.action !== 'link' && wallet.activeWallet?.id !== next.walletId));
        if (next && !ledgerGone) onLead(next.walletId, next.lead);
        onClosed?.();
    }, [onClose, onLead, onClosed, wallet.activeWallet?.id]);

    const removal = useRemovalFacts(account, visible && view === 'remove', pendingViews);
    const routes = offers(capabilities, 'routedSigning');
    const acts = account !== null && signerDescriptorOf(account) !== null;
    // Read only where a row waits on it: a pure's or a multisig's, and only while it is shown.
    const ownReach = useSigningRouteReach(
        hostReach === undefined &&
            visible &&
            routes &&
            (removal.kind === 'pure' || removal.kind === 'multisig')
            ? account
            : null
    );
    const reach = hostReach ?? ownReach;
    // A pure's rows that sign as it: whether the chain still holds it, and why its page would
    // refuse a transfer (`handOverBlocks`).
    const pureRead = useHandOverBlock({
        address:
            visible && view === 'menu' && removal.kind === 'pure' && routes
                ? (account?.address ?? null)
                : null,
        ...(proxyState ? { hostRead: proxyState } : {}),
        ...(account && pendingViews.has(account.id)
            ? { waitingThrough: pendingViews.get(account.id)!.items.length }
            : {}),
    });

    if (!account || (inPane && !live)) return null;

    const active = wallet.activeWallet?.id === account.id;
    const ledger = ledgerActionOf(account, { active, connected: active && wallet.isConnected });
    // A pure's creation point, from the host's one read of the package on the network in view.
    const genesis = (() => {
        try {
            return captureNetworkCacheScope().genesisHash.toLowerCase();
        } catch {
            return null;
        }
    })();
    const point =
        removal.kind === 'pure' && recovery.pkg
            ? creationPointOf(recovery.pkg, account.address, genesis)
            : null;
    const actions = accountActions(account, {
        ledger,
        routes,
        pure: removal.kind === 'pure',
        multisig: removal.kind === 'multisig',
        // Not read yet: a pure's rows wait; a read that failed draws them without Export.
        ...(removal.kind !== 'pure'
            ? {}
            : recovery.failed
              ? { metadata: false }
              : recovery.pkg !== undefined
                ? { metadata: point?.kind === 'here' }
                : {}),
    });
    const metadata = point?.kind === 'here' ? creationPointExport(point.meta) : null;
    // A new operation whose command left the list (the network switched) is back at the menu.
    const current: SheetView =
        view === 'operation' && !actions.includes('new-operation') ? 'menu' : view;
    const busy = pending !== null;
    // Among the rows stored here, on every network; a row a session added is never the last.
    const isLastAccount = !account.ephemeral && isLastStoredAccount(wallet.walletsDurable);
    // What signs as it — its page's words where that page would refuse it.
    const noAccess = noAccessLabelOf({ actsThroughOthers: acts, reach, capabilities });
    const sends = offers(capabilities, 'send');
    const swaps = offers(capabilities, 'stake') || offers(capabilities, 'trade');
    const unavailable: RowBlock = { text: OPERATION_UNAVAILABLE_HERE };
    const firstHandOver = pureRead?.blocks[0];
    const rowBlocks: Partial<Record<keyof typeof LEAD_ROWS, RowBlock | null>> = {
        withdraw: signingRowBlock({
            gone: pureRead?.gone === true,
            noAccess,
            own: sends ? null : unavailable,
        }),
        'hand-over': signingRowBlock({
            gone: pureRead?.gone === true,
            own: firstHandOver
                ? handOverBlockWords(firstHandOver, pendingViews.get(account.id)?.items.length)
                : null,
        }),
        'new-operation': signingRowBlock({ noAccess, own: sends || swaps ? null : unavailable }),
    };

    /** Closes the sheet, leading where the row does once it has gone. */
    const lead = (next: AccountLead) => {
        // A pane has no sheet to wait for: the row leads at once.
        if (inPane) return onLead(account.id, next);
        pendingLead.current = { walletId: account.id, lead: next };
        onClose();
    };

    const run = async (key: string, operation: () => Promise<void>) => {
        setPending(key);
        setError(null);
        try {
            await operation();
            return true;
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not update account.');
            return false;
        } finally {
            setPending(null);
        }
    };

    const plan = removal.facts
        ? removalPlan(account.source, removal.kind, removal.facts)
        : removalPlan(account.source, removal.kind, {
              isLastAccount,
              network: removal.network,
          });
    // Ended on chain only where its operation page can sign it.
    const chainStep = routes ? plan.chainStep : null;
    // Shown, never hidden, and inactive once a fresh read finds its operation page would refuse it
    // — the same rule (`chain-removal`): while it is read, or when it could not be, it stays a
    // choice, and the page decides.
    const chainBlocks = removal.facts?.chainBlocks ?? [];
    const chainOpen = chainBlocks.length === 0;
    // Every reason in its page's words, each with its page's way out (2026-10-30).
    const announcement = removal.facts?.chainAnnouncement;
    const chainReasons = chainBlocks.flatMap(block => {
        const words = chainBlockWords(block, account.label, announcement?.verb ?? null);
        return words
            ? [{ block, ...words, wayOut: chainWayOut(block, announcement?.link ?? null) }]
            : [];
    });
    // The choice made stays made: a block that arrives under it closes its Review, and only the
    // person switches back to "This phone" — never a destructive button swapped in under the
    // finger (2026-10-30).
    const onChain = chainStep !== null && where === 'chain';

    // Switched off, it leaves the list, and the sheet closes with it.
    const disableDevAccount = async () => {
        const name = devAccountNameOf(account.id);
        if (name === null || !(await devAccounts.set(name, false))) {
            throw new Error('Could not save. Try again.');
        }
    };

    // The removal's buttons, pinned under what it says: nothing read late moves them. Removing
    // it from this phone waits for what this phone holds only, never for the chain's step.
    const removeFooter =
        current === 'remove' ? (
            <View style={s.form}>
                {onChain ? (
                    <AppButton
                        variant="danger"
                        label={`Review as ${account.label}`}
                        disabled={busy || !chainOpen}
                        onPress={() => lead({ kind: 'review', op: chainStep })}
                        testID="account-action-remove-review"
                    />
                ) : (
                    <AppButton
                        variant="danger"
                        label={pending === 'remove' ? 'Removing…' : plan.confirm}
                        disabled={busy || removal.facts === null}
                        onPress={() =>
                            void run('remove', () => wallet.removeWallet(account.id)).then(
                                removed => {
                                    if (removed) onClose();
                                }
                            )
                        }
                        accessibilityLabel={'Remove ' + account.label}
                        testID="account-action-remove-confirm"
                    />
                )}
                <AppButton
                    variant="neutral"
                    label="Cancel"
                    disabled={busy}
                    onPress={() => setView('menu')}
                    testID="account-action-remove-cancel"
                />
            </View>
        ) : current === 'operation' ? (
            <View style={s.form}>
                <AppButton
                    variant="neutral"
                    label="Cancel"
                    onPress={() => setView('menu')}
                    testID="account-action-operation-cancel"
                />
            </View>
        ) : undefined;

    // A row that leads to a page of its own, inactive with its page's words where that page
    // would refuse it; while that is read it stays a choice.
    const leadRow = (action: keyof typeof LEAD_ROWS, onPress: () => void) => {
        const row = LEAD_ROWS[action];
        const block = rowBlocks[action] ?? null;
        return (
            <SettingsRow
                key={action}
                icon={row.icon}
                title={row.title}
                trailing="chevron"
                disabled={busy || block !== null}
                {...(block
                    ? {
                          description: block.text,
                          descriptionIsState: true,
                      }
                    : {})}
                onPress={onPress}
                accessibilityLabel={`${row.spoken} ${account.label}`}
                testID={`account-action-${action}`}
            />
        );
    };

    const backToMenu = () => {
        if (current === 'menu') return false;
        setView('menu');
        setError(null);
        return true;
    };
    // The rows and steps, the same in a sheet and in a pane.
    const body = (
        <>
            {current === 'menu' && (
                // In a sheet the rows sit level with the title's mark, on its ink edge; in a
                // pane, with the title itself, on the gutter.
                <View style={inPane ? undefined : s.menu}>
                    <SettingsSection>
                        {actions.map(action => {
                            switch (action) {
                                case 'details':
                                    // On its own page, the page is already open.
                                    if (host === 'page') return null;
                                    return (
                                        <SettingsRow
                                            key={action}
                                            icon="account-details"
                                            title="Account details"
                                            trailing="chevron"
                                            disabled={busy}
                                            onPress={() => lead({ kind: 'details' })}
                                            accessibilityLabel={
                                                'Account details for ' + account.label
                                            }
                                            testID="account-action-details"
                                        />
                                    );
                                case 'copy':
                                    return (
                                        <SettingsRow
                                            key={action}
                                            icon="copy"
                                            title="Copy address"
                                            onPress={() =>
                                                void copy(account.address).catch(() =>
                                                    showToast('Failed to copy address', {
                                                        type: 'error',
                                                    })
                                                )
                                            }
                                            accessibilityLabel={'Copy address of ' + account.label}
                                            testID="account-action-copy"
                                        />
                                    );
                                case 'rename':
                                    return (
                                        <SettingsRow
                                            key={action}
                                            icon="rename"
                                            title="Rename"
                                            disabled={busy}
                                            onPress={() => lead({ kind: 'rename' })}
                                            accessibilityLabel={'Rename ' + account.label}
                                            testID="account-action-rename"
                                        />
                                    );
                                case 'reveal':
                                    return (
                                        <SettingsRow
                                            key={action}
                                            icon="secret"
                                            title="Show seed phrase"
                                            trailing="chevron"
                                            disabled={busy}
                                            onPress={() => lead({ kind: 'reveal' })}
                                            accessibilityLabel={
                                                'Show seed phrase for ' + account.label
                                            }
                                            testID="account-action-reveal"
                                        />
                                    );
                                case 'reconnect': {
                                    if (!ledger) return null;
                                    // A Ledger with no device recorded is connected for the first
                                    // time; the active one's state is said only on its own row.
                                    const connects = ledger !== 'reconnect';
                                    return (
                                        <SettingsRow
                                            key={action}
                                            icon="ledger"
                                            title={
                                                connects
                                                    ? 'Connect Ledger'
                                                    : (ledgerConnectionLabel(
                                                          wallet.ledgerConnection
                                                      ) ?? 'Reconnect')
                                            }
                                            disabled={busy || (active && wallet.isConnecting)}
                                            onPress={() => {
                                                if (sheetFor.current !== account.id) return;
                                                lead({ kind: 'ledger', action: ledger });
                                            }}
                                            accessibilityLabel={
                                                (connects ? 'Connect ' : 'Reconnect ') +
                                                account.label
                                            }
                                            testID="account-action-reconnect"
                                        />
                                    );
                                }
                                case 'withdraw':
                                    return leadRow(action, () => lead({ kind: 'send' }));
                                case 'export-metadata':
                                    return leadRow(action, () => {
                                        if (metadata) lead({ kind: 'export-metadata', metadata });
                                    });
                                case 'hand-over':
                                    return leadRow(action, () =>
                                        lead({ kind: 'review', op: 'hand-over' })
                                    );
                                case 'new-operation':
                                    return leadRow(action, () => {
                                        setError(null);
                                        setView('operation');
                                    });
                                case 'share-setup':
                                    return leadRow(action, () => lead({ kind: 'share-setup' }));
                                case 'import-setup':
                                    return leadRow(action, () => lead({ kind: 'import-setup' }));
                                case 'portfolio':
                                    return (
                                        <SettingsRow
                                            key={action}
                                            icon="portfolio"
                                            title="Show in portfolio"
                                            trailing="switch"
                                            value={isShownInPortfolio(account)}
                                            busy={busy}
                                            onPress={() =>
                                                void run('portfolio', () =>
                                                    wallet.setShownInPortfolio(
                                                        account.id,
                                                        !isShownInPortfolio(account)
                                                    )
                                                )
                                            }
                                            accessibilityLabel={
                                                'Show ' + account.label + ' in portfolio'
                                            }
                                            testID="account-action-portfolio"
                                        />
                                    );
                                case 'remove':
                                    return (
                                        <SettingsRow
                                            key={action}
                                            icon="delete"
                                            title="Remove account"
                                            tone="destructive"
                                            disabled={busy}
                                            onPress={() => {
                                                setError(null);
                                                // Each time it opens on this phone alone: ending it
                                                // on chain is chosen anew, never kept from before.
                                                setWhere('phone');
                                                setView('remove');
                                            }}
                                            accessibilityLabel={'Remove ' + account.label}
                                            testID="account-action-remove"
                                        />
                                    );
                                case 'disable':
                                    return (
                                        <SettingsRow
                                            key={action}
                                            icon="disable"
                                            title={
                                                pending === 'disable'
                                                    ? 'Disabling…'
                                                    : 'Disable account'
                                            }
                                            disabled={busy}
                                            onPress={() => void run('disable', disableDevAccount)}
                                            accessibilityLabel={'Disable ' + account.label}
                                            testID="account-action-disable"
                                        />
                                    );
                            }
                        })}
                    </SettingsSection>
                </View>
            )}

            {current === 'operation' && (
                // Its step, as the multisig: each page offers what it signs for it by its own
                // gates; the row promises no more.
                <View style={inPane ? undefined : s.menu}>
                    <SettingsSection>
                        {sends && (
                            <SettingsRow
                                icon="send"
                                title="Send"
                                trailing="chevron"
                                onPress={() => lead({ kind: 'send' })}
                                accessibilityLabel={'Send from ' + account.label}
                                testID="account-action-operation-send"
                            />
                        )}
                        {swaps && (
                            <SettingsRow
                                icon="swap"
                                title="Swap"
                                trailing="chevron"
                                onPress={() => lead({ kind: 'swap' })}
                                accessibilityLabel={'Swap as ' + account.label}
                                testID="account-action-operation-swap"
                            />
                        )}
                    </SettingsSection>
                </View>
            )}

            {current === 'remove' && (
                <View style={s.form}>
                    {chainStep && (
                        <SegmentedControl<'phone' | 'chain'>
                            role="radio"
                            tabs={[
                                {
                                    label: 'This phone',
                                    value: 'phone',
                                    testID: 'account-action-remove-phone',
                                },
                                {
                                    label: 'This phone and chain',
                                    value: 'chain',
                                    disabled: !chainOpen,
                                    // Said as shown: why it cannot be chosen now.
                                    ...(chainOpen
                                        ? {}
                                        : {
                                              accessibilityHint:
                                                  chainReasons.length > 0
                                                      ? chainReasons
                                                            .map(reason => reason.text)
                                                            .join(' ')
                                                      : PURE_GONE_WORDS.text,
                                          }),
                                    testID: 'account-action-remove-chain',
                                },
                            ]}
                            activeValue={where}
                            onValueChange={setWhere}
                        />
                    )}
                    {/* Why the chain's choice is inactive, right under it, in its page's words and
                        with its page's ways out; a gone pure's own line says it. Removing it from
                        this phone stays below (2026-10-30). */}
                    {chainStep &&
                        chainReasons.map(({ block, text, topic, wayOut }) => (
                            <View key={block} style={s.form}>
                                <View style={s.reasonRow}>
                                    <Text
                                        style={[s.checking, s.reasonText]}
                                        testID={`account-action-remove-chain-reason-${block}`}
                                    >
                                        {text}
                                    </Text>
                                    {topic ? <HelpHint topic={topic} /> : null}
                                </View>
                                {wayOut && (
                                    <AppButton
                                        variant="neutral"
                                        label={wayOut.label}
                                        disabled={busy}
                                        onPress={() =>
                                            lead({
                                                kind: 'way-out',
                                                way: wayOut.way,
                                                ...(wayOut.key ? { key: wayOut.key } : {}),
                                            })
                                        }
                                        testID={`account-action-remove-way-${wayOut.way}`}
                                    />
                                )}
                            </View>
                        ))}
                    {onChain ? (
                        <>
                            {chainBlocks.includes('gone') ? (
                                // Picked while it was read, then found gone: said here too.
                                <InlineNotice
                                    tone="warning"
                                    text={PURE_GONE_WORDS.text}
                                    helpTopic={PURE_GONE_WORDS.topic}
                                />
                            ) : chainOpen ? (
                                <InlineNotice
                                    tone="warning"
                                    text={
                                        chainStep === 'kill-pure'
                                            ? 'Removes it from the chain for good. It goes from this phone once that is final.'
                                            : 'Ends your keys’ proxies on the chain. It goes from this phone once that is final.'
                                    }
                                    helpTopic={
                                        chainStep === 'kill-pure' ? 'pure-kill' : 'proxy-give-up'
                                    }
                                />
                            ) : null}
                        </>
                    ) : (
                        <>
                            {plan.lines.map(line => (
                                <InlineNotice
                                    key={line.text}
                                    tone={line.tone}
                                    text={line.text}
                                    {...(line.help ? { helpTopic: line.help } : {})}
                                />
                            ))}
                            {/* What this phone holds is read before a removal can be confirmed: a
                                key's dependents, a pure's or a multisig's ties, a proxy's records —
                                bounded by `REMOVAL_FACTS_CHAIN_MS`, a moment for local ones. */}
                            {removal.facts === null && (
                                <Text style={s.checking}>Checking what depends on it…</Text>
                            )}
                            {removal.failed && (
                                <Text style={s.checking}>
                                    Could not check everything that depends on it.
                                </Text>
                            )}
                            {/* What the chain said is the network in view's alone. */}
                            {removal.kind !== 'watched' &&
                                removal.facts !== null &&
                                !removal.failed && (
                                    <Text style={s.checking}>{REMOVAL_CHECKED_HERE}</Text>
                                )}
                            {removal.facts?.creationPoint && (
                                <PureMetadataActions
                                    metadata={removal.facts.creationPoint}
                                    accountLabel={account.label}
                                    disabled={busy}
                                    testID="account-action-metadata"
                                />
                            )}
                        </>
                    )}
                </View>
            )}

            {error && <Text style={s.error}>{error}</Text>}
        </>
    );

    if (inPane) {
        return (
            <ScreenWrapper>
                {/* The list's own title beside it, so the two stand level: the account's mark
                    and address are on its row there, Copy address among the rows here. */}
                <ScreenHeader
                    title={account.label}
                    onBack={current === 'menu' ? undefined : () => void backToMenu()}
                />
                <ScrollView
                    contentContainerStyle={s.paneContent}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                >
                    {body}
                </ScrollView>
                {removeFooter ? <ScreenFooter>{removeFooter}</ScreenFooter> : null}
            </ScreenWrapper>
        );
    }

    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            onOpen={handleOpen}
            onCloseComplete={handleCloseComplete}
            footer={removeFooter}
            onInternalBack={backToMenu}
            title={
                <View style={s.title}>
                    <SubstrateIdenticon value={account.address} size={accountRowIconSize} />
                    <View style={s.titleIdentity}>
                        <Text style={s.titleText} numberOfLines={1} accessibilityRole="header">
                            {account.label}
                        </Text>
                        <Text style={s.titleAddress} numberOfLines={1}>
                            {truncateAddress(account.address)}
                        </Text>
                    </View>
                </View>
            }
        >
            {body}
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        form: { gap: spacing.md },
        paneContent: { paddingBottom: spacing.xl },
        menu: {
            paddingLeft: identiconInset(accountRowIconSize),
            // The rows' chevrons stand in the ✕'s column: its glyph centres in a touch-target
            // box on the content edge, so the rows end where that centring begins.
            paddingRight: (componentSizes.touchTarget - typography.fontSize.lg) / 2,
        },
        // Clear of the ✕ the sheet sets in this row.
        title: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingRight: componentSizes.touchTarget,
        },
        titleIdentity: { flex: 1, gap: spacing.xs },
        titleAddress: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.address,
            color: colors.text.tertiary,
        },
        titleText: { ...textStyles(colors).h2, color: colors.text.primary, flexShrink: 1 },
        checking: { ...textStyles(colors).caption, color: colors.text.secondary },
        // A reason and its (?) on one line, the mark right of the words.
        reasonRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        reasonText: { flexShrink: 1 },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
            paddingTop: spacing.sm,
        },
    })
);
