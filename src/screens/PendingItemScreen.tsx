/**
 * One item waiting on chain (§7.5), for the account its row was opened from: what it is, where it
 * stands, and what this phone can do about it as that account — approve, execute or cancel a
 * multisig operation; execute or withdraw an announcement made by it; veto one made against it;
 * execute one it is no party to. Opening it never switches the account in view: a signature is
 * only ever for that one, so an account not in view is acted as by one tap that puts it
 * there. Each action is reviewed with its route and costs and signed by a slide, as every account
 * operation is (`useReviewedStep`). A call only its hash names can be pasted here: kept only
 * when it matches.
 */
import { SwitchSupersededError } from '@/src/lib/account-switch';
import { routeSlideWords, type SlideWords } from '@/src/lib/route-words';
import type { StageKind } from '@/src/lib/route-calls';
import { PageMessage } from '@/src/components/ui/PageMessage';
import { ListErrorState } from '@/src/components/ui/PaginatedListShell';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { accountLabelOf, accountNameOf } from '@/src/lib/account-label';
import React, { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import {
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
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { forgetRoutesThrough } from '@/src/lib/route-preferences';
import { SIGN_WORDS } from '@/src/lib/route-words';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { DecodedCallView } from '@/src/components/call/DecodedCallView';
import { AccountBadge, accountBadgeSpeech } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { COPY_ADDRESS_HINT, CopyGlyph } from '@/src/components/ui/CopyGlyph';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { useAccountIdentityNames, useValidatorNames } from '@/src/hooks/useValidatorNames';
import { useSubnetList } from '@/src/backendless/useSubnetList';
import {
    routeSignsAlone,
    signsAtOnceHere,
    routeDelayOf,
    signsAtOnceBy,
    walletsSignature,
} from '@/src/hooks/useSigningRouteReach';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { callTitle } from '@/src/components/call/call-format';
import { CostRowLine, DetailsGroup, DetailsRow } from '@/src/components/swap/DetailsGroup';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import { PendingItemView } from '@/src/components/pending/PendingItemView';
import { SettingsRow } from '@/src/components/SettingsRow';
import { BottomModal } from '@/src/components/BottomModal';
import { CallFace } from '@/src/components/call/CallFace';
import { callAt, containerWords } from '@/src/lib/call-summary';
import { dangersIn } from '@/src/lib/walletconnect/dangerous-calls';
import { CallPath } from '@/src/components/proxy/CallPath';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { useToast } from '@/src/contexts/ToastContext';
import { groupThousands } from '@/src/lib/group-thousands';
import { useWallet } from '@/src/hooks/useWallet';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWatchedRoutes } from '@/src/hooks/useWatchedRoutes';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import { useKeepAboveKeyboard } from '@/src/hooks/useKeepAboveKeyboard';
import { itemKey, PENDING_ITEM_READS, usePendingAccounts } from '@/src/hooks/usePendingAccounts';
import { useReviewedStep, type StepRequest } from '@/src/hooks/useReviewedStep';
import {
    checkMultisigExecutionFunding,
    type RoutedPlan,
    type RoutedPlanResult,
} from '@/src/lib/routed-signing';
import type { AccountChange } from '@/src/lib/account-change';
import { stepRecord } from '@/src/lib/account-operation';
import { attemptLine } from '@/src/lib/transaction-copy';
import { routeCostRows } from '@/src/lib/route-cost-rows';
import { executionFundingIssue, routeAnnounceWait } from '@/src/lib/signing-route';
import type { ExecutionFunding } from '@/src/lib/route-costs';
import { RouteChooserSheet } from '@/src/components/proxy/RouteChooserSheet';
import { useStepRouteFace } from '@/src/hooks/useStepRouteFace';
import { useRouteLookups, useRouteDraft } from '@/src/hooks/useRouteDraft';
import { useRouteUse } from '@/src/hooks/useRouteUse';
import { HelpHint } from '@/src/components/ui/HelpHint';
import type { RouteHop } from '@/src/lib/route-preferences';
import { isSameAccount, truncateAddress, truncateHash } from '@/src/lib/address-format';
import { useBlockCountdown } from '@/src/hooks/useBlockCountdown';
import { estimatedBlock } from '@/src/lib/block-countdown';
import { formatFeeAmount } from '@/src/lib/fee-breakdown';
import { captureNetworkCacheScope, type NetworkCacheScope } from '@/src/lib/network-cache-scope';
import {
    announcementOffers,
    itemPageState,
    signingRowOf,
    chosenWay,
    firstAccentAction,
    isOwnAnnouncement,
    itemBadge,
    itemSigners,
    itemLine,
    itemMark,
    factLabel,
    factValidators,
    subnetLabel,
    itemDangers,
    itemFacts,
    offerGroups,
    operationExecuteLabel,
    operationSignatoryOffers,
    itemHeadline,
    itemTitle,
    matureWays,
    type PendingAnnouncementItem,
    type PendingItem,
    type PendingOperationItem,
    relationDelayWords,
    reviewOutlivedRuntime,
    signsForRow,
    wayRuns,
    weightStillFits,
    LAST_ACTION_CHECKING,
    delayedVetoRefusal,
    pendingPartiesOf,
    planCanSign,
    announcementWaitFacts,
    blocksWords,
    checkOffer,
    offerAccess,
    pendingKindOf,
    type OfferCheck,
} from '@/src/lib/pending-center';
import { plainWatchedRows } from '@/src/lib/watch-capability';
import { accountSs58, publicKeyOf, type PublicKeyHex } from '@/src/lib/proxy-relations';
import { executionMaxWeight } from '@/src/lib/route-calls';
import { encodedCall } from '@/src/lib/subtensor-call-encoder';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import { blocksUntilAccountSettles, settlingSentence } from '@/src/lib/pending-transactions';
import { usePendingItemChecking, useSettlingBlocks } from '@/src/hooks/usePendingJournal';
import {
    keepSharedCall,
    NotKeptError,
    RecoveryPackageFullError,
} from '@/src/lib/wallet-recovery-store';
import { preimageFits } from '@/src/lib/wallet-recovery';
import { readPureHoldings } from '@/src/lib/pure-holdings';
import { killedAccounts } from '@/src/lib/call-dispatch';
import {
    announcedRemovals,
    announcedRevoke,
    awaitRemovalVerdict,
    executedKills,
    settledRemoval,
    settlingWords as removalSettlingWords,
    type RemovalExpected,
} from '@/src/lib/removal-cleanup';
import { forgetRelationship } from '@/src/lib/proxy-relationships-store';
import { removalChain } from '@/src/lib/removal-chain';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import type { InclusionReceipt } from '@/src/lib/subtensor-ws-client';
import { useNetwork } from '@/src/contexts/NetworkContext';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { isInAppSource, type StoredWallet, type TransactionMethod } from '@/src/types/wallet';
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
import { Icon } from '@/src/components/icons';

type PendingAction =
    'approve' | 'execute' | 'cancel' | 'execute-announcement' | 'withdraw' | 'reject';

const ACTIONS: Record<
    PendingAction,
    {
        readonly label: string;
        /** Said in the error with the account it was to sign as: "Reject is not possible as X." */
        readonly verb: string;
        /** What its slider asks, and what letting go of it does. */
        readonly words: SlideWords;
        readonly change: AccountChange;
        readonly variant: 'accent' | 'neutral' | 'danger';
    }
> = {
    execute: {
        // Shown as `operationExecuteLabel` says: "Execute", or "Approve & Execute".
        label: 'Execute',
        verb: 'Execute',
        words: { slide: 'Slide to execute', release: 'Release to execute' },
        change: 'execute-operation',
        variant: 'accent',
    },
    approve: {
        label: 'Approve',
        verb: 'Approve',
        words: { slide: 'Slide to approve', release: 'Release to approve' },
        change: 'approve-operation',
        variant: 'accent',
    },
    cancel: {
        label: 'Cancel operation',
        verb: 'Cancel operation',
        words: { slide: 'Slide to cancel', release: 'Release to cancel' },
        change: 'cancel-operation',
        variant: 'danger',
    },
    'execute-announcement': {
        label: 'Execute & Sign',
        verb: 'Execute & Sign',
        words: { slide: 'Slide to execute', release: 'Release to execute' },
        change: 'execute-announcement',
        variant: 'accent',
    },
    withdraw: {
        label: 'Withdraw announcement',
        verb: 'Withdraw',
        words: { slide: 'Slide to withdraw', release: 'Release to withdraw' },
        change: 'withdraw-announcement',
        // A withdrawal stops a call, as cancelling and rejecting do: the same red.
        variant: 'danger',
    },
    reject: {
        label: 'Reject announcement',
        verb: 'Reject',
        words: { slide: 'Slide to reject', release: 'Release to reject' },
        change: 'reject-announcement',
        variant: 'danger',
    },
};

/**
 * What a reviewed action's slider asks: what its route signs first when that waits — a
 * signatory multisig's own second operation, an announcement — else the action's own.
 */
function reviewedWords(reviewed: {
    readonly tag: PendingAction;
    readonly kind: string;
    readonly plan?: {
        readonly route: { readonly stages: readonly { readonly kind: StageKind }[] };
    };
}): SlideWords {
    return routeSlideWords(
        reviewed.kind === 'routed' ? reviewed.plan?.route.stages[0]?.kind : null,
        ACTIONS[reviewed.tag].words
    );
}

/** The actions that run a call or sign towards running it; the rest stop or withdraw one. */
const RUNS_OR_SIGNS: ReadonlySet<PendingAction> = new Set<PendingAction>([
    'execute',
    'approve',
    'execute-announcement',
]);

const firstAccent = (
    actions: readonly PendingAction[],
    variantOf: (action: PendingAction) => (typeof ACTIONS)[PendingAction]['variant'] = action =>
        ACTIONS[action].variant
): PendingAction | null => firstAccentAction(actions, action => variantOf(action) === 'accent');

/** Stands in for the call of a step that never carries it: an approval by hash, a cancel. */
const NO_CALL: TransactionMethod = {
    moduleName: 'System',
    callName: 'remark',
    args: { remark: '0x' },
};

export function PendingItemScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'PendingItem'>>();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { activeWallet, wallets, switchWallet, removeWallet } = useWallet();
    const proxyMarks = useProxyMarks();
    const { generation } = useNetwork();
    const { available, centers, failed, refresh, readNow } = usePendingAccounts(
        wallets,
        PENDING_ITEM_READS
    );
    // The account the action is for: the row's. Signed for only once it is the one in view.
    const actor = wallets.find(wallet => isSameAccount(wallet.address, params.account)) ?? null;
    const inView = actor !== null && actor.id === activeWallet?.id;
    const account = available && inView ? actor : null;
    const [switching, setSwitching] = useState(false);
    const actAs = async (wallet: StoredWallet) => {
        setSwitching(true);
        try {
            navigation.setParams({ account: wallet.address });
            if (wallet.id !== activeWallet?.id) await switchWallet(wallet.id);
        } catch (cause) {
            if (!(cause instanceof SwitchSupersededError)) {
                console.warn('[PendingItem] could not switch:', cause);
            }
            // Nothing waits for an account that did not come into view.
            setQueued(null);
        } finally {
            setSwitching(false);
        }
    };
    // Found by its identity on chain, in the actor's own view first, else in any: an
    // announcement waits for its delegate and its real, and anyone may execute it once mature.
    const found =
        (actor ? centers.get(actor.id) : undefined)?.view.items.find(
            candidate => itemKey(candidate) === params.key
        ) !== undefined
            ? centers.get(actor!.id)!
            : [...centers.values()].find(candidate =>
                  candidate.view.items.some(entry => itemKey(entry) === params.key)
              );
    const center = found ?? null;
    const seen = found?.view.items.find(candidate => itemKey(candidate) === params.key) ?? null;
    // As the actor sees it: its delegate withdraws it, its real vetoes it, anyone else runs it.
    const actorKey = actor ? publicKeyOf(actor.address) : null;
    const role: 'delegate' | 'real' | 'other' =
        seen?.kind !== 'announcement'
            ? 'other'
            : actorKey === seen.delegate
              ? 'delegate'
              : actorKey === seen.real
                ? 'real'
                : 'other';
    const item: PendingItem | null =
        seen?.kind === 'announcement' && role !== 'other'
            ? { ...seen, direction: role === 'delegate' ? 'outgoing' : 'incoming' }
            : seen;
    const labelOf = useMemo(() => accountLabelOf(wallets), [wallets]);
    const nameOf = useMemo(() => accountNameOf(wallets), [wallets]);
    const step = useReviewedStep<PendingAction>(account, labelOf, 'Pending');
    // A review appears at the end of the page: brought into view, so what the slide signs is
    // seen before it is slid.
    const scrollRef = useRef<ScrollViewInstance>(null);
    const keepAbove = useKeepAboveKeyboard(scrollRef);
    const showReview = useRef(false);
    // Set before the new layout reports its size, so the scroll it asks for is the next one.
    useLayoutEffect(() => {
        if (step.review) showReview.current = true;
    }, [step.review]);
    const [pasted, setPasted] = useState('');
    const [pasteError, setPasteError] = useState<string | null>(null);

    const data = item ? center?.callData.get(itemKey(item)) : undefined;
    const decoded = item ? center?.decoded.get(itemKey(item)) : undefined;
    const structure = item ? center?.structures.get(itemKey(item)) : undefined;
    // A call is known only once it is read out: what is executed or approved with its call is
    // always shown first, and a call kept but unreadable here is handled as unknown.
    const callHex = data?.status === 'known' && decoded ? data.callHex : null;
    const unreadable = data?.status === 'known' && !decoded;
    const summary = item ? center?.summaries.get(itemKey(item)) : undefined;
    // Where it stands, ticking once a block from the last read; a read again when it is due.
    const now = useBlockCountdown(
        center
            ? [
                  {
                      blockNumber: center.view.blockNumber,
                      readAt: center.view.readAt,
                      waitsFor: item?.kind === 'announcement' ? [item.maturity] : [],
                  },
              ]
            : [],
        refresh
    );
    const estimatedNow = center
        ? estimatedBlock(center.view.blockNumber, center.view.readAt, now)
        : 0;
    // What it does, in a few words: the journal, the toast and the notification say it.
    const title = item ? itemTitle(item, summary, decoded) : '';
    const headline = item ? itemHeadline(item, summary, decoded) : null;
    // An operation announcing a call: what it announces, its bytes kept here or not.
    const announcing = item && center ? (center.announcing.get(itemKey(item)) ?? null) : null;
    const [addingAnnounced, setAddingAnnounced] = useState(false);
    // What the head names, its validators by their network names.
    const facts =
        item && center ? itemFacts(item, summary, center.view.account, true, announcing) : [];
    const validatorNames = useValidatorNames(factValidators(facts));
    // The signatories named by their on-chain identities, where this phone has no name for them.
    const signerNames = useAccountIdentityNames(
        item?.kind === 'multisig-op' ? item.signatories.map(accountSs58) : []
    );
    // A subnet named as the app names it elsewhere: its name, then "SN n" (`useSubnetList`).
    const subnets = useSubnetList();
    /** Its one call, when it is one: the head says it whole. */
    const single =
        summary && summary.container === 'single' && summary.leaves.length === 1
            ? summary.leaves[0]
            : null;
    // Its details, path and call live in one sheet, opened from the page.
    const [detailsOpen, setDetailsOpen] = useState(false);
    // An item that leaves (run, cancelled) takes its sheet with it: it never reopens on its own.
    useEffect(() => {
        if (!item) setDetailsOpen(false);
    }, [item]);
    // A signatory signs here by its key, or through a route its row keeps (a definition, a
    // delegation) or that is proven on chain to a key here (a plain watched row).
    const { reachable, reachableKey, reachOf, readAgain } = useWatchedRoutes(wallets, [
        params.account,
        ...(seen ? pendingPartiesOf([seen]) : []),
    ]);
    const { planRoute } = useAccountSigning();
    const signsHere = signsAtOnceBy(wallets, reachable);
    const [runFrom, setRunFrom] = useState<StoredWallet | null>(null);
    // An action tapped for another account: reviewed once that account is in view.
    const [queued, setQueued] = useState<{
        readonly action: PendingAction;
        readonly as: string;
        readonly signatory?: PublicKeyHex;
    } | null>(null);
    const [planning, setPlanning] = useState(false);
    // The signatory an operation's offer pinned: the chooser's floor starts below it.
    const [pinnedSignatory, setPinnedSignatory] = useState<PublicKeyHex | null>(null);
    // The route chooser over the step's plan: from the slider's signature icon, or
    // in place of a dead "no route" refusal.
    const [routeSheet, setRouteSheet] = useState(false);
    // The prefix behind the chooser's pick for this step: what it reopens on.
    const [routePick, setRoutePick] = useState<readonly RouteHop[] | null>(null);
    // The one offer button whose tap is being planned: its action and its group's row.
    const [pressed, setPressed] = useState<{
        readonly action: PendingAction;
        readonly as: string;
    } | null>(null);
    const { showToast } = useToast();
    const copyValue = useCopyValue();
    // A runtime upgrade drops the review: what it decoded and weighed was the old one's (§10.8).
    const specVersion = center?.specVersion;
    const reviewedOn = useRef(specVersion);
    const fundingKey = JSON.stringify([
        account?.id,
        generation,
        specVersion,
        params.key,
        callHex,
        item?.kind === 'multisig-op'
            ? [
                  item.operation.callHash,
                  item.operation.when,
                  item.operation.depositor,
                  item.operation.depositRao.toString(),
                  item.operation.approvals,
              ]
            : null,
    ]);
    const fundingTurn = useRef({ key: fundingKey, serial: 0 });
    if (fundingTurn.current.key !== fundingKey) {
        fundingTurn.current = { key: fundingKey, serial: fundingTurn.current.serial + 1 };
    }
    const [funding, setFunding] = useState<{
        key: string;
        plan: RoutedPlan;
        result: ExecutionFunding;
    } | null>(null);
    const dropReview = () => {
        fundingTurn.current.serial += 1;
        setFunding(null);
        step.drop();
    };
    useEffect(() => {
        setFunding(null);
        setPlanning(false);
        step.drop();
        // This item's identity, not the changing hook object, invalidates a read.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fundingKey]);
    useEffect(() => {
        // Not mid-signature: the signature goes on with what it reviewed, and its outcome says;
        // the drop waits for it to end, so a review kept after a cancel is still dropped.
        const signing = step.status !== null;
        if (reviewOutlivedRuntime({ reviewedOn: reviewedOn.current, now: specVersion, signing })) {
            dropReview();
        }
        if (!signing) reviewedOn.current = specVersion;
        // `step.drop` only clears: the runtime and the end of a signature start this.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [specVersion, step.status]);

    // Whether this phone signs as the actor at all: only then is an alarm said where it can act.
    const actorSigns = (): boolean => actor !== null && signsForRow(actor, reachable);
    // A party's row, when this phone signs for it.
    const signingRow = (party: PublicKeyHex) => signingRowOf(wallets, party, reachable);
    // A multisig delegate's signatories with their keys here: any of them may run its mature
    // announcement, which the multisig itself could only vote on.
    const runnersOf = (delegate: PublicKeyHex): StoredWallet[] => {
        const descriptor = wallets
            .map(wallet =>
                isSameAccount(wallet.address, delegate) ? signerDescriptorOf(wallet) : null
            )
            .find(found => found?.kind === 'multisig');
        if (descriptor?.kind !== 'multisig') return [];
        return wallets.filter(
            wallet =>
                (isInAppSource(wallet.source) || wallet.source === 'ledger') &&
                descriptor.signatories.some(signatory => isSameAccount(signatory, wallet.address))
        );
    };
    /**
     * What can be done here, each action with the account it is signed as: an
     * operation as its multisig's row; an announcement as its real (reject), its delegate
     * (withdraw), and the row itself or a party (execute) — both sides' actions on the one row.
     */
    const offered = ((): {
        readonly offers: readonly {
            readonly action: PendingAction;
            readonly as: StoredWallet;
            /** The account the review runs as, when it is not `as` (an operation's actor). */
            readonly via?: StoredWallet;
            /** The signatory whose approval this offer casts: pins the route's head. */
            readonly signatory?: PublicKeyHex;
        }[];
        readonly fromElsewhere: boolean;
        readonly unexpected: boolean;
        readonly quietRun: boolean;
    } => {
        const none = { fromElsewhere: false, unexpected: false, quietRun: false };
        if (!seen) return { offers: [], ...none };
        if (seen.kind === 'multisig-op') {
            if (!actor || !actorSigns()) return { offers: [], ...none };
            // Whose approval is cast is chosen here, one group per signatory; the
            // route chooser below a group only ever picks how that signatory signs. The page
            // stays the operation's own: every offer is reviewed as the actor (`via`).
            return {
                offers: operationSignatoryOffers(seen, {
                    signsHere,
                    callKnown: callHex !== null,
                }).flatMap(({ action, signatory }) => {
                    const row = signingRow(signatory);
                    return row ? [{ action, as: row, via: actor, signatory }] : [];
                }),
                ...none,
            };
        }
        return announcementOffers(seen, {
            blockNumber: center?.view.blockNumber ?? 0,
            callKnown: callHex !== null,
            ours: center ? isOwnAnnouncement(center.ours, seen) : false,
            real: signingRow(seen.real),
            delegate: signingRow(seen.delegate),
            row: actor && actorSigns() ? actor : null,
            // Its own key or a Ledger signs at once; a route, once read, when one of
            // its routes has no announcing hop. Not read yet: not offered.
            atOnce: wallet => signsAtOnceHere(wallet, wallets),
            // A multisig on its route runs nothing by one signature: a key that signs alone runs
            // it — a multisig delegate's signatories here among them.
            runsAlone: wallet =>
                isInAppSource(wallet.source) ||
                wallet.source === 'ledger' ||
                routeSignsAlone(wallet.address, wallets) === true,
            runners: runnersOf(seen.delegate),
        });
    })();
    // A multisig's withdrawal already open: no second one is offered, and the page
    // leads to that operation, where it is approved.
    const withdrawalKey =
        seen?.kind === 'announcement' ? (center?.withdrawals.get(itemKey(seen)) ?? null) : null;
    const withdrawalAt = withdrawalKey
        ? (wallets.find(wallet =>
              centers.get(wallet.id)?.view.items.some(entry => itemKey(entry) === withdrawalKey)
          ) ?? null)
        : null;
    const withdrawal = withdrawalAt
        ? (centers
              .get(withdrawalAt.id)
              ?.view.items.find(
                  (entry): entry is PendingOperationItem =>
                      entry.kind === 'multisig-op' && itemKey(entry) === withdrawalKey
              ) ?? null)
        : null;
    const candidates = withdrawal
        ? offered.offers.filter(offer => offer.action !== 'withdraw')
        : offered.offers;
    // A row only read for a route may reach the account yet not be allowed this action (a proxy
    // type that does not let it through, a depth a multisig pushes past the limit): its action is
    // offered once its own plan finds a way to sign, not refused after the tap.
    const readForRoute = (as: StoredWallet) => plainWatchedRows([as]).length === 1;
    const offerId = (offer: (typeof candidates)[number]) =>
        `${offer.action}:${offer.as.id}:${offer.signatory ?? ''}`;
    const [offerChecks, setOfferChecks] = useState<ReadonlyMap<string, OfferCheck>>(new Map());
    const [checkAttempt, setCheckAttempt] = useState(0);
    const toCheck = candidates.filter(offer => readForRoute(offer.as));
    const checksKey = JSON.stringify([
        params.key,
        callHex,
        specVersion,
        generation,
        checkAttempt,
        walletsSignature(wallets),
        reachableKey,
        toCheck.map(offerId),
    ]);
    useEffect(() => {
        if (toCheck.length === 0) return;
        let active = true;
        setOfferChecks(new Map());
        void Promise.all(
            toCheck.map(
                async offer =>
                    [offerId(offer), await checkOffer(() => offerCanSign(offer))] as const
            )
        ).then(results => {
            if (active) setOfferChecks(new Map(results));
        });
        return () => {
            active = false;
        };
        // `checksKey` stands for the item, its call, what a plan starts from and the offers read.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [checksKey]);
    const offers = candidates.filter(
        offer => !readForRoute(offer.as) || offerChecks.get(offerId(offer)) === 'can'
    );
    // Still read: said so. Could not be read: said so, with another try. Never that there is
    // nothing to do, and never a button on a plan that was not read.
    const access = offerAccess(
        toCheck.map(offer => offerChecks.get(offerId(offer))),
        seen ? [params.account, ...pendingPartiesOf([seen])].map(reachOf) : []
    );
    // Said by the sides this phone holds, never by which row was opened: a delegate
    // here that did not announce it from here, a real here facing one made elsewhere.
    const { fromElsewhere, unexpected } = offered;
    const offeredActions = offers.map(offer => offer.action);
    // A run of an announcement this phone did not make steps back beside another run or
    // signature; offered alone among them, it is the page's accent, as any one run is
    // (2026-10-22).
    const runsOffered = offeredActions.filter(action => RUNS_OR_SIGNS.has(action)).length;
    const variantOf = (action: PendingAction) =>
        action === 'execute-announcement' && offered.quietRun && runsOffered > 1
            ? 'neutral'
            : ACTIONS[action].variant;
    // An action sent for this item whose verdict is not known yet: nothing more is done with it
    // until the chain answers — the page opens, its actions wait.
    const checking = usePendingItemChecking()(params.key, center?.view.blockNumber ?? 0);
    // An account still holding a transaction cannot sign again yet: its actions wait, said in
    // the words the signature would say, before any review or slide.
    const waits = useSettlingBlocks(offers.map(offer => offer.as.address));
    const waitOf = (as: StoredWallet) => waits.get(as.address) ?? 0;
    const settlingLines = [
        ...new Map(
            offers
                .filter(offer => waitOf(offer.as) > 0)
                .map(offer => [offer.as.id, settlingSentence(waitOf(offer.as), offer.as.label)])
        ).values(),
    ];
    /** The same question asked of a key a plan signs with: null when it need not wait. */
    const settlingWords = async (address: string | null): Promise<string | null> => {
        if (!address) return null;
        // Unanswered, nothing is said here: the signature asks again and says it itself.
        const wait = await (async () => {
            const chain = getActiveSubtensorClient();
            return blocksUntilAccountSettles(address, {
                accountNonce: at => chain.getAccountNonce(at),
                headBlockNumber: () => chain.getBlockNumber(),
            });
        })().catch(() => 0);
        return wait > 0 ? settlingSentence(wait, labelOf(publicKeyOf(address))) : null;
    };

    /** The step an action signs, from the item as last read. */
    const requestOf = async (
        target: PendingItem,
        action: PendingAction,
        /** For an announcement executed: the type of the relation it runs through. */
        proxyType?: string
    ): Promise<StepRequest | string> => {
        if (target.kind === 'multisig-op') {
            const shared = {
                multisig: target.multisig,
                callHash: target.operation.callHash,
                timepoint: target.operation.when,
            };
            if (action === 'execute') {
                if (!callHex) return 'The call is not known on this phone.';
                const weight = await getActiveSubtensorClient().queryCallWeight(
                    encodedCall(callHex)
                );
                if (!weight) return 'The call’s weight could not be read. Try again.';
                return {
                    intent: encodedCall(callHex),
                    existing: {
                        kind: 'multisig-execute',
                        ...shared,
                        maxWeight: executionMaxWeight(weight),
                    },
                };
            }
            return {
                intent: action === 'approve' && callHex ? encodedCall(callHex) : NO_CALL,
                existing: {
                    kind: action === 'approve' ? 'multisig-approve' : 'multisig-cancel',
                    ...shared,
                    callKnown: action === 'approve' && callHex !== null,
                },
            };
        }
        if (action === 'execute-announcement') {
            if (!callHex) return 'The call is not known on this phone.';
            return {
                intent: {
                    moduleName: 'Proxy',
                    callName: 'proxy_announced',
                    args: {
                        delegate: target.delegate,
                        real: target.real,
                        // Named, so the pallet runs it through the relation chosen for it.
                        force_proxy_type: proxyType ?? null,
                        call: encodedCall(callHex),
                    },
                },
                existing: {
                    kind: 'announced',
                    real: target.real,
                    delegate: target.delegate,
                    callHash: target.callHash,
                },
            };
        }
        // A veto takes a route that signs at once wherever there is one, the remembered route
        // included; only when every route waits is it refused, before the slide (`accept`).
        const signsAtOnce = (route: ResolvedRoute) => !route.modes.includes('announce');
        return action === 'withdraw'
            ? {
                  intent: {
                      moduleName: 'Proxy',
                      callName: 'remove_announcement',
                      args: { real: target.real, call_hash: target.callHash },
                  },
                  allows: signsAtOnce,
              }
            : {
                  intent: {
                      moduleName: 'Proxy',
                      callName: 'reject_announcement',
                      args: { delegate: target.delegate, call_hash: target.callHash },
                  },
                  allows: signsAtOnce,
              };
    };

    /**
     * The relation an announcement is executed through: of those already mature, soonest first,
     * the first whose type lets its call through — the filter decides, as the chain will. The
     * ways are planned at once; the plan found is the one reviewed.
     */
    const executableWay = async (
        target: PendingAnnouncementItem
    ): Promise<{ request: StepRequest; planned: RoutedPlanResult } | string> => {
        const now = center?.view.blockNumber ?? 0;
        const requests: StepRequest[] = [];
        for (const way of matureWays(target, now)) {
            const request = await requestOf(target, 'execute-announcement', way.proxyType);
            if (typeof request === 'string') return request;
            requests.push(request);
        }
        if (requests.length === 0) return 'No relation lets this call run.';
        const started = Date.now();
        // A way that could not be planned answers only where a walk way by way would have met
        // it: before the first that runs.
        const settled = await Promise.allSettled(requests.map(request => step.plan(request)));
        const plans: RoutedPlanResult[] = [];
        for (const result of settled) {
            if (result.status === 'rejected') throw result.reason;
            plans.push(result.value);
            if (wayRuns(result.value)) break;
        }
        if (__DEV__) {
            console.log('[StepTiming] ways', requests.length, Date.now() - started, 'ms');
        }
        const chosen = chosenWay(plans);
        return { request: requests[chosen]!, planned: plans[chosen]! };
    };

    /** The step limited to casting this signatory's approval: the "As X" group owns whose it is. */
    const pinnedTo = (
        request: StepRequest,
        target: PendingOperationItem,
        signatory: PublicKeyHex
    ): StepRequest => {
        const multisig = publicKeyOf(target.multisig);
        const pinned = publicKeyOf(signatory);
        return {
            ...request,
            allows: route =>
                route.hops[0]?.kind === 'multisig' &&
                publicKeyOf(route.hops[0].multisig) === multisig &&
                publicKeyOf(route.hops[0].signatory) === pinned,
        };
    };

    /** Whether an offer's own plan finds a way to sign, on the same terms its review will ask. */
    const offerCanSign = async (offer: (typeof candidates)[number]): Promise<boolean> => {
        if (!seen) return false;
        const planFor = async (request: StepRequest) =>
            planCanSign(
                await planRoute({
                    target: (offer.via ?? offer.as).address,
                    intent: request.intent,
                    // As the review asks (`useReviewedStep`): a pending action spends no amount.
                    intentSpendRao: 0n,
                    ...(request.existing ? { existing: request.existing } : {}),
                    ...(request.allows ? { allows: request.allows } : {}),
                }),
                request.allows as ((route: never) => boolean) | undefined
            );
        if (offer.action === 'execute-announcement' && seen.kind === 'announcement') {
            for (const way of matureWays(seen, center?.view.blockNumber ?? 0)) {
                const request = await requestOf(seen, offer.action, way.proxyType);
                if (typeof request !== 'string' && (await planFor(request))) return true;
            }
            return false;
        }
        const request = await requestOf(seen, offer.action);
        if (typeof request === 'string') return false;
        return planFor(
            offer.signatory && seen.kind === 'multisig-op'
                ? pinnedTo(request, seen, offer.signatory)
                : request
        );
    };

    const review = async (
        action: PendingAction,
        signatory?: PublicKeyHex,
        chosen?: readonly RouteHop[]
    ) => {
        if (!item || planning || step.busy) return;
        dropReview();
        const turn = fundingTurn.current.serial;
        const current = () =>
            open.current &&
            fundingTurn.current.key === fundingKey &&
            fundingTurn.current.serial === turn;
        setRunFrom(null);
        setPlanning(true);
        // A pick belongs to the chooser-picked plan alone: a fresh review drops it.
        if (!chosen) setRoutePick(null);
        setPinnedSignatory(signatory && item.kind === 'multisig-op' ? signatory : null);
        try {
            let request: StepRequest | string;
            let planned: RoutedPlanResult | undefined;
            try {
                if (action === 'execute-announcement' && item.kind === 'announcement') {
                    const way = await executableWay(item);
                    if (typeof way === 'string') request = way;
                    else ({ request, planned } = way);
                } else {
                    request = await requestOf(item, action);
                }
            } catch (cause) {
                console.warn('[PendingItem] could not prepare:', cause);
                if (current()) step.setError('Could not read the chain. Try again.');
                return;
            }
            if (!current()) return;
            if (typeof request === 'string') {
                step.setError(request);
                return;
            }
            if (signatory && item.kind === 'multisig-op') {
                // The "As X" group owns whose approval is cast: the plan takes only
                // routes casting it as this signatory; the chooser picks how it signs below.
                request = pinnedTo(request, item, signatory);
            }
            // The chooser's pick: reviewed on the chain it named.
            if (chosen) request = { ...request, chosen };
            if (!current()) return;
            await step.prepare(request, action, {
                // A plan made before the choice does not stand for the chain chosen.
                ...(planned && !chosen ? { planned } : {}),
                accept: async planned => {
                    // A multisig of two or more executing its announcement would open an
                    // operation its other signatories could not complete here: run it from a
                    // key instead — a signatory on this phone.
                    const opening = planned.route.stages.find(
                        stage => stage.kind === 'open-multisig'
                    );
                    if (action === 'execute-announcement' && opening) {
                        setRunFrom(
                            wallets.find(
                                wallet =>
                                    (isInAppSource(wallet.source) || wallet.source === 'ledger') &&
                                    isSameAccount(wallet.address, accountSs58(opening.signer))
                            ) ?? null
                        );
                        return 'Execute it from a signatory’s own key.';
                    }
                    // A veto through a delayed proxy would itself be announced and wait as long
                    // as the call it stops: refused here, before it costs a deposit.
                    // The withdrawal pointed at is one that signs at once: a delegate here
                    // holding its own key.
                    const instant = offers.find(
                        offer =>
                            offer.action === 'withdraw' &&
                            (isInAppSource(offer.as.source) || offer.as.source === 'ledger')
                    );
                    const veto = delayedVetoRefusal(
                        action,
                        planned.route.modes,
                        instant ? instant.as.label : null
                    );
                    if (veto) return veto;
                    // The key the route signs with, and the account it acts for, asked as the
                    // signature will ask them: one still holding a transaction stops here, not
                    // after the slide.
                    const settling =
                        (await settlingWords(planned.leaf.address)) ??
                        (await settlingWords(account?.address ?? null));
                    if (settling) return settling;
                    if (!current()) return 'The review changed. Review it again.';
                    if (action === 'execute') {
                        const result = await checkMultisigExecutionFunding(
                            getActiveSubtensorClient(),
                            {
                                plan: planned,
                                request: request as StepRequest,
                            }
                        );
                        if (!current()) return 'The review changed. Review it again.';
                        // A reviewable funding issue belongs to this exact plan. Returning a
                        // refusal here would discard the review instead of disabling its slider.
                        setFunding({ key: fundingKey, plan: planned, result });
                    }
                    return null;
                },
            });
        } finally {
            if (current()) setPlanning(false);
        }
    };

    const offerTapped = async (offer: {
        readonly action: PendingAction;
        readonly as: StoredWallet;
        readonly via?: StoredWallet;
        readonly signatory?: PublicKeyHex;
    }) => {
        // An operation's offer is reviewed as the actor whatever signatory it casts.
        const target = offer.via ?? offer.as;
        setPressed({ action: offer.action, as: offer.as.id });
        if (target.id === actor?.id && inView) {
            await review(offer.action, offer.signatory);
            return;
        }
        setQueued({
            action: offer.action,
            as: target.id,
            ...(offer.signatory ? { signatory: offer.signatory } : {}),
        });
        await actAs(target);
    };
    // The account switched to is in view and its item read again: its action is reviewed now.
    useEffect(() => {
        if (!queued || switching || !inView || actor?.id !== queued.as || !item) return;
        const action = queued.action;
        setQueued(null);
        if (
            offers.some(
                offer =>
                    offer.action === action &&
                    (offer.via ?? offer.as).id === queued.as &&
                    offer.signatory === queued.signatory
            )
        ) {
            void review(action, queued.signatory);
        } else {
            step.setError(`${ACTIONS[action].verb} is not possible as ${actor.label} now.`);
        }
        // `review` reads what the render it runs in holds; the queue alone starts it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [queued, switching, inView, actor?.id, item]);

    const sign = async () => {
        if (!account || !step.review || fundingIssue || planning || step.reading) return;
        const signingReview = step.review;
        const turn = fundingTurn.current.serial;
        const action = signingReview.tag;
        // The network it is signed on: the relations it ends are forgotten there alone.
        let scope: NetworkCacheScope | null = null;
        try {
            scope = captureNetworkCacheScope();
        } catch {
            scope = null;
        }
        const record = stepRecord(ACTIONS[action].change, account.label, title);
        const result = await step.sign({
            // The item it acts on rides in the journal: it reads "checking" until the verdict.
            record: { ...record, journal: { ...record.journal, pendingItem: params.key } },
            // A call that removes a pure proxy runs only while that pure holds nothing, read
            // again now on the head and the finalized block — funds may have come since.
            before: async () => {
                if (!item) return null;
                if (action !== 'execute' && action !== 'execute-announcement') return null;
                // Never run a call this phone could not read out: what it removes is unknown.
                if (!decoded) return 'The call could not be read here. Nothing was sent.';
                // Weighed again right before: a weight that grew since the review is not
                // allowed by the max_weight it signs (§10.8).
                const existing = step.review?.request.existing;
                if (existing?.kind === 'multisig-execute' && callHex) {
                    const weight = await getActiveSubtensorClient().queryCallWeight(
                        encodedCall(callHex)
                    );
                    if (!weightStillFits(weight, existing.maxWeight)) {
                        return 'The call’s weight changed. Review it again.';
                    }
                }
                if (action === 'execute' && signingReview.kind === 'routed') {
                    const result = await checkMultisigExecutionFunding(getActiveSubtensorClient(), {
                        plan: signingReview.plan,
                        request: signingReview.request,
                    });
                    if (
                        fundingTurn.current.key !== fundingKey ||
                        fundingTurn.current.serial !== turn
                    )
                        return 'The review changed. Nothing was sent.';
                    if (result.kind === 'shortfall')
                        return `Not enough TAO on ${labelOf(result.account)}. Nothing was sent.`;
                    if (result.kind === 'unsupported')
                        return 'This call’s TAO requirements cannot be checked. Nothing was sent.';
                    if (result.kind === 'unknown')
                        return 'Could not verify available TAO. Refresh and review again.';
                }
                // What it removes is found in the call read by type: without it, it is not run.
                if (!structure) return 'The call could not be read here. Nothing was sent.';
                const killed = killedAccounts(
                    structure,
                    item.kind === 'multisig-op' ? item.multisig : item.real
                );
                if (killed.length === 0) return null;
                const client = getActiveSubtensorClient();
                const hashes = await Promise.all([
                    client.getHeadBlockHash(),
                    client.getFinalizedBlockHash(),
                ]);
                const readers = await Promise.all(
                    hashes.map(hash => client.pinnedStateReader(hash))
                );
                // Every pure on both blocks at once; the first in order that holds is named.
                const holds = await Promise.all(
                    killed.map(async pure =>
                        (
                            await Promise.all(
                                readers.map(reader => readPureHoldings(reader, accountSs58(pure)))
                            )
                        ).some(held => held.length > 0)
                    )
                );
                const holding = killed.find((_pure, index) => holds[index]);
                return holding
                    ? `${labelOf(holding)} still holds something. Nothing was sent.`
                    : null;
            },
        });
        if (!result) return;
        refresh();
        const pures = keysOf(wallet => signerDescriptorOf(wallet)?.kind === 'pure_proxy');
        // An announcement run now: what it removes from this phone goes once that is final, and
        // the relations it ends for its account leave this phone's records.
        const removals: RemovalExpected[] =
            action === 'execute-announcement' &&
            result.outcome === 'done' &&
            structure &&
            item?.kind === 'announcement'
                ? [
                      // Its own relations first: forgotten before a row it names goes.
                      ...[announcedRevoke(structure, item.real)].filter(
                          (revoke): revoke is RemovalExpected => revoke !== null
                      ),
                      ...announcedRemovals({
                          structure,
                          real: item.real,
                          pures,
                          proxies: keysOf(
                              wallet => signerDescriptorOf(wallet)?.kind === 'delegated'
                          ),
                          keysHere: keysOf(
                              wallet => isInAppSource(wallet.source) || wallet.source === 'ledger'
                          ),
                      }),
                  ]
                : // A multisig operation executed here that kills a pure: it goes once final.
                  action === 'execute' &&
                    result.outcome === 'done' &&
                    structure &&
                    item?.kind === 'multisig-op'
                  ? executedKills(structure, item.multisig, pures)
                  : [];
        if (removals.length > 0) await settleRemovals(removals, result.receipt, scope);
        if (open.current) navigation.goBack();
    };

    const keysOf = (holds: (wallet: StoredWallet) => boolean) =>
        wallets.filter(holds).map(wallet => publicKeyOf(wallet.address));

    // Waited for only while the page is open on the network it ran on: leaving keeps the rows.
    // What is waited for, while it is: the words of its banner come from it.
    const [settling, setSettling] = useState<readonly RemovalExpected[] | null>(null);
    const open = useRef(true);
    useEffect(
        () => () => {
            open.current = false;
        },
        []
    );
    const generationNow = useRef(generation);
    generationNow.current = generation;
    const settleRemovals = async (
        removals: readonly RemovalExpected[],
        receipt: InclusionReceipt,
        scope: NetworkCacheScope | null
    ) => {
        const signedOn = generation;
        const current = () => open.current && generationNow.current === signedOn;
        setSettling(removals);
        try {
            for (const expected of removals) {
                const address = accountSs58(
                    expected.kind === 'kill' ? expected.pure : expected.real
                );
                const row = wallets.find(wallet => isSameAccount(wallet.address, address));
                if (!row) continue;
                const verdict = await awaitRemovalVerdict(removalChain(address), {
                    expected,
                    receipt,
                    current,
                }).catch(error => {
                    console.warn('[PendingItem] could not read the removal back:', error);
                    return null;
                });
                if (!current()) return;
                const settled = settledRemoval(expected, verdict);
                // Each relation it ended that the chain settled leaves this phone's records,
                // before the account it names goes.
                if (scope && verdict) {
                    for (const triple of settled.forget) {
                        await forgetRelationship(
                            scope,
                            { real: address, ...triple },
                            verdict.height
                        ).catch(error =>
                            console.warn('[PendingItem] could not forget a relation:', error)
                        );
                        await forgetRoutesThrough(scope, { real: address, ...triple }).catch(
                            error =>
                                console.warn('[PendingItem] could not forget a default:', error)
                        );
                    }
                }
                // A revoke ends a relation; the account stays.
                if (!settled.remove) continue;
                await removeWallet(row.id).then(
                    () => showToast(`${row.label} removed from this phone`, { type: 'success' }),
                    error => console.warn('[PendingItem] could not remove the row:', error)
                );
            }
        } finally {
            if (open.current) setSettling(null);
        }
    };

    /**
     * Keeps a pasted call, checked against the hash it must have: the item's own call, or — for an
     * operation announcing a call — the call it announces, kept as that announcement's.
     */
    const keepPasted = async (target: 'item' | 'announced') => {
        if (!item) return;
        setPasteError(null);
        const callHash = item.kind === 'multisig-op' ? item.operation.callHash : item.callHash;
        const announcedHash = announcing?.callHash ?? null;
        try {
            await keepSharedCall(
                captureNetworkCacheScope(),
                target === 'announced' && announcedHash
                    ? { kind: 'announcement', callHash: announcedHash }
                    : item.kind === 'multisig-op'
                      ? { kind: 'multisig', multisig: accountSs58(item.multisig), callHash }
                      : { kind: 'announcement', callHash },
                pasted
            );
            setAddingAnnounced(false);
            setPasted('');
            refresh();
        } catch (cause) {
            // Call bytes over the size this phone keeps, no room left, and a network that cannot
            // be written now are said as such; anything else is not this item's call.
            const bytes = pasted.trim();
            setPasteError(
                /^0x([0-9a-fA-F]{2})+$/.test(bytes) && !preimageFits(bytes)
                    ? 'This call is too large to keep on this phone.'
                    : cause instanceof RecoveryPackageFullError ||
                        (cause instanceof NotKeptError && cause.refusal)
                      ? cause.message
                      : 'This is not the call this item names.'
            );
        }
    };

    /** A call's bytes pasted in, to keep against its hash: the item's own, or the one it announces. */
    const pasteArea = (target: 'item' | 'announced') => (
        <>
            <AppTextInput
                style={s.textField}
                value={pasted}
                onChangeText={text => {
                    setPasted(text.trim());
                    setPasteError(null);
                }}
                placeholder="Call data (0x…)"
                placeholderTextColor={colors.text.tertiary}
                accessibilityLabel="Call data"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!step.busy}
                testID={target === 'item' ? 'pending-paste-call' : 'pending-paste-announced'}
                {...keepAbove.fieldProps}
            />
            {pasteError && (
                <Text style={s.fieldError} accessibilityRole="alert">
                    {pasteError}
                </Text>
            )}
            <View ref={keepAbove.lastRef} onLayout={keepAbove.onLastLayout} style={s.actions}>
                <AppButton
                    variant="neutral"
                    label="Paste"
                    icon="paste"
                    onPress={async () => {
                        setPasted((await Clipboard.getStringAsync()).trim());
                        setPasteError(null);
                    }}
                    disabled={step.busy}
                    style={s.action}
                />
                <AppButton
                    variant={
                        target === 'item' && firstAccent(offeredActions, variantOf) === null
                            ? 'accent'
                            : 'neutral'
                    }
                    label="Use this call"
                    onPress={() => void keepPasted(target)}
                    disabled={step.busy || pasted === ''}
                    style={s.action}
                    testID={target === 'item' ? 'pending-keep-call' : 'pending-keep-announced'}
                />
            </View>
        </>
    );

    const reviewed = step.review;
    const stepLabel = step.stepLabel;
    // The slider's face, by the one rule every signing slider follows (`signingSlider`): a step
    // that failed while its review still stands (a Ledger's cancel keeps it) is the slider's
    // red word; sliding again tries again.
    // From the slide until a removal's verdict is read the slider is shut, and a swipe on it, which
    // it no longer takes, does not carry the page away with the wait.
    useEffect(() => {
        navigation.setOptions({ gestureEnabled: step.status === null && settling === null });
    }, [navigation, step.status, settling]);
    const checksFunding =
        reviewed?.kind === 'routed' &&
        reviewed.tag === 'execute' &&
        reviewed.request.existing?.kind === 'multisig-execute' &&
        reviewed.plan.route.stages[0]?.kind === 'submit';
    const fundingIssue = checksFunding
        ? executionFundingIssue(
              funding?.key === fundingKey && funding.plan === reviewed.plan ? funding.result : null,
              labelOf
          )
        : null;
    const slider = useSigningSlider({
        flight: null,
        chainWait: settling ? { sentence: removalSettlingWords(settling) } : null,
        gate: planning || step.reading,
        issue: fundingIssue,
        attempt: reviewed && step.error ? attemptLine('failed', 'Not signed', step.error) : null,
        ready: reviewed ? reviewedWords(reviewed) : SIGN_WORDS,
        strip: false,
    });
    // What the route chooser shows: the review's plan, or the plan stopped at the choice.
    const routeTree = step.routeChoice
        ? { fold: step.routeChoice.fold, routes: step.routeChoice.routes }
        : reviewed?.kind === 'routed'
          ? { fold: reviewed.plan.fold, routes: reviewed.plan.routes }
          : null;
    const chooserTag = step.routeChoice?.tag ?? reviewed?.tag ?? null;
    // A veto takes only a route that signs at once: the chooser says it per branch.
    const chooserRefuse = useMemo(
        () =>
            chooserTag === 'withdraw' || chooserTag === 'reject'
                ? (route: ResolvedRoute) => delayedVetoRefusal(chooserTag, route.modes, null)
                : undefined,
        [chooserTag]
    );
    // An operation's offer pinned its signatory: the chooser walks from that hop down.
    const lockedPrefix: readonly RouteHop[] | undefined =
        pinnedSignatory && item?.kind === 'multisig-op'
            ? [
                  {
                      kind: 'multisig',
                      multisig: publicKeyOf(item.multisig),
                      signatory: publicKeyOf(pinnedSignatory),
                  },
              ]
            : undefined;
    // The signature icon shows only with something to choose between.
    const routeAlternatives =
        reviewed?.kind === 'routed'
            ? reviewed.plan.routes.filter(
                  route =>
                      route.block === null &&
                      (reviewed.request.allows?.(route) ?? true) &&
                      (chooserRefuse?.(route) ?? null) === null
              ).length
            : 0;
    // The slider's face over the review: armed by one live way, the stored default or an
    // explicit choice; otherwise the slide is the "Choose signer" button.
    const { face: routeFace, stored: storedRoute } = useStepRouteFace({
        account,
        review: reviewed,
        liveCount: routeAlternatives,
        ...(chooserRefuse ? { refuse: chooserRefuse } : {}),
        labelOf,
    });
    const routeUse = useRouteUse(account?.address ?? null);
    const routeLookups = useRouteLookups(wallets);
    const routeDraft = useRouteDraft({
        host: 'signing',
        fold: routeTree?.fold ?? null,
        routes: routeTree?.routes ?? [],
        stored: storedRoute,
        // The chooser opens on what the step signs with — its pinned signatory kept above the
        // floor — or, before a review, on that signatory alone.
        chosen:
            routePick ??
            (reviewed?.kind === 'routed' ? reviewed.plan.route.hops : (lockedPrefix ?? null)),
        picked: routePick,
        floor: lockedPrefix?.length ?? 0,
        ...(chooserRefuse ? { refuse: chooserRefuse } : {}),
        verb: 'sign this',
        labelOf,
        thresholdOf: routeLookups.thresholdOf,
        accountKindOf: routeLookups.accountKindOf,
        openToken: routeSheet,
        open: routeSheet,
    });

    const hashOf = (target: PendingItem) =>
        target.kind === 'multisig-op' ? target.operation.callHash : target.callHash;

    /** The call's hash, short, copied whole by a tap: what an approval by hash names. */
    const hashRow = (target: PendingItem) => (
        <DetailsRow
            label="Call hash"
            value={truncateHash(hashOf(target))}
            copy={{ value: hashOf(target), copied: 'Call hash copied' }}
        />
    );

    /** An account in the sheet: the app's row, its tap copying the whole address. */
    const accountRow = (account: PublicKeyHex, spoken: string) => {
        const address = accountSs58(account);
        return (
            <AccountListRow
                key={account}
                flush="both"
                address={address}
                label={labelOf(account)}
                {...(labelOf(account) === truncateAddress(address) ? { caption: null } : {})}
                accessibilityLabel={spoken}
                accessibilityHint={COPY_ADDRESS_HINT}
                onPress={() => void copyValue(address)}
                trailing={<CopyGlyph />}
            />
        );
    };

    /**
     * Signatures, on the page under the facts: every signatory, who opened it
     * first, by its name here, else its identity, else its short address; "Signed" or, until
     * enough have, "Waiting".
     */
    const signaturesBlock = (target: PendingOperationItem) => {
        const met = target.operation.approvals.length >= target.threshold;
        return (
            <View style={s.section}>
                <GroupTitle
                    // Signed, of every signatory the multisig has (2026-10-22); how many are
                    // needed is its badge and its dots.
                    title={`Signed ${target.operation.approvals.length} of ${target.signatories.length}`}
                />
                <View>
                    {itemSigners(target).map(signer => {
                        const address = accountSs58(signer.account);
                        // Its name on this phone, else its on-chain identity, else its address.
                        const label =
                            nameOf(address) ?? signerNames.get(address) ?? truncateAddress(address);
                        const state = signer.signed ? 'Signed' : met ? null : 'Waiting';
                        // An account held on this phone wears its badge (Ledger, Watch, Dev).
                        const held =
                            wallets.find(wallet => isSameAccount(wallet.address, address)) ?? null;
                        return (
                            <AccountListRow
                                key={signer.account}
                                flush="both"
                                address={address}
                                label={label}
                                badge={
                                    held ? (
                                        <AccountBadge wallet={held} proxyMark={proxyMarks(held)} />
                                    ) : null
                                }
                                // An unnamed account's label is its short address already.
                                {...(label === truncateAddress(address) ? { caption: null } : {})}
                                accessibilityLabel={[
                                    label,
                                    held &&
                                        accountBadgeSpeech({
                                            wallet: held,
                                            form: 'icon',
                                            proxyMark: proxyMarks(held),
                                        }),
                                    state,
                                ]
                                    .filter(Boolean)
                                    .join(', ')}
                                accessibilityHint={COPY_ADDRESS_HINT}
                                onPress={() => void copyValue(address)}
                                trailing={
                                    <View style={s.signerEnd}>
                                        {state === 'Signed' ? (
                                            <View style={s.signerState}>
                                                <Icon
                                                    name="done"
                                                    role="inline"
                                                    color={colors.status.success}
                                                />
                                                <Text style={s.signed}>Signed</Text>
                                            </View>
                                        ) : state === 'Waiting' ? (
                                            <Text style={s.waiting}>Waiting</Text>
                                        ) : null}
                                        <CopyGlyph />
                                    </View>
                                }
                                testID={`pending-signer-${signer.account}`}
                            />
                        );
                    })}
                    {itemSigners(target).map(signer => {
                        // Waits on it, this phone reaches it, and every way there waits.
                        const address = accountSs58(signer.account);
                        const delay =
                            !met && !signer.signed && signingRow(signer.account)
                                ? routeDelayOf(address, wallets)
                                : null;
                        if (delay === null) return null;
                        return (
                            <DetailsRow
                                key={`delayed-${signer.account}`}
                                label={`${nameOf(address) ?? signerNames.get(address) ?? truncateAddress(address)} can't sign here`}
                                help="pending-signatory-delayed"
                                value={`Its proxy: ${blocksWords(delay)}`}
                                testID={`pending-signer-delayed-${signer.account}`}
                            />
                        );
                    })}
                </View>
            </View>
        );
    };

    /** An announcement whose path is not drawn (its call unknown): who announced it, for whom. */
    const partiesBlock = (target: PendingAnnouncementItem) => (
        <View style={s.section}>
            <GroupTitle title="Announcement" />
            <View>
                <Text style={s.rowLabel}>Announced by</Text>
                {accountRow(target.delegate, `Announced by ${labelOf(target.delegate)}`)}
                <Text style={s.rowLabel}>For</Text>
                {accountRow(target.real, `For ${labelOf(target.real)}`)}
            </View>
            {/* Each proxy type it may run through, with that relation's own delay. */}
            <DetailsGroup title="Ways to run it">
                {target.ways.map(way => (
                    <DetailsRow
                        key={`${way.proxyType}-${way.delay}`}
                        label={`${way.proxyType} proxy`}
                        value={relationDelayWords(way.delay)}
                    />
                ))}
            </DetailsGroup>
        </View>
    );

    const delegateDeposit =
        seen?.kind === 'announcement'
            ? ([...centers.values()].find(candidate => candidate.view.account === seen.delegate)
                  ?.view.announcementDepositRao ?? null)
            : null;

    /** Technical, last and quiet: deposit, where it was made, its hash and bytes. */
    const technicalBlock = (target: PendingItem) => (
        <DetailsGroup title="Technical" touchTarget>
            {target.kind === 'multisig-op' ? (
                <DetailsRow
                    label="Deposit"
                    value={formatFeeAmount(target.operation.depositRao)}
                    help="multisig-deposit"
                />
            ) : role === 'delegate' && delegateDeposit !== null ? (
                // Reserved on its delegate, read in the delegate's own view.
                <DetailsRow
                    label="Deposit"
                    value={formatFeeAmount(delegateDeposit)}
                    help="announcement-deposit"
                />
            ) : null}
            {/* With a path drawn and more than one way, each proxy type it may run through with
                its own delay (without a path they stand under who announced it). */}
            {target.kind === 'announcement' &&
                target.ways.length > 1 &&
                decoded &&
                summary?.path &&
                target.ways.map(way => (
                    <DetailsRow
                        key={`${way.proxyType}-${way.delay}`}
                        label={`${way.proxyType} proxy`}
                        value={relationDelayWords(way.delay)}
                    />
                ))}
            {/* Call data, then its hash: the extension's order. */}
            {callHex !== null && (
                <DetailsRow
                    label="Call data"
                    value={truncateHash(callHex)}
                    copy={{ value: callHex, copied: 'Call data copied' }}
                />
            )}
            {hashRow(target)}
            {/* Where it was made, last (2026-10-27). */}
            {target.kind === 'multisig-op' ? (
                <DetailsRow
                    label="Opened at"
                    value={`Block ${groupThousands(String(target.operation.when.height))} · ${target.operation.when.index}`}
                />
            ) : (
                <DetailsRow
                    label="Announced at"
                    value={`Block ${groupThousands(String(target.height))}`}
                />
            )}
        </DetailsGroup>
    );

    /** What runs: the call the path ends at, named on the right of its caption. */
    const callBlock = () => {
        if (!decoded || !summary) return null;
        const body = callAt(decoded, summary.bodyTrail);
        // A batch says how its calls run (its own calls, not those of a batch inside it); a call
        // and its fallback, or one call, its name.
        const name =
            summary.container === 'single'
                ? callTitle(body.call)
                : (containerWords(summary.container, summary.containerCalls) ??
                  callTitle(body.call));
        return (
            <View style={s.section}>
                <GroupTitle title="Call" trailing={<Text style={s.callName}>{name}</Text>} />
                <DecodedCallView call={body} nameOf={nameOf} named={false} />
            </View>
        );
    };

    const pageState = itemPageState({
        read: centers.size > 0,
        found: !!item && !!center,
        readNow,
    });

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                // The head says the kind; the title says where you are.
                title="Pending"
                testID="PendingItemTitle"
                onBack={() => navigation.goBack()}
            />
            {!available ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : !actor ? (
                <Text style={s.empty}>This account is no longer on this phone.</Text>
            ) : pageState === 'waiting' ? (
                // Opened on an item the last-good read may not hold yet: it waits for this read.
                <LoadingState
                    status={failed ? 'failed' : 'loading'}
                    loadingLabel="Reading what waits"
                    failedLabel="Could not read what waits"
                    onRetry={refresh}
                />
            ) : pageState === 'gone' || !item || !center ? (
                <PageMessage text="This no longer waits on chain." />
            ) : (
                <KeyboardAvoidingView style={s.flex} behavior="padding">
                    <ScrollView
                        ref={scrollRef}
                        onLayout={event =>
                            keepAbove.onScrollLayout(event.nativeEvent.layout.height)
                        }
                        // Scrolled once the review is laid out, not before: its end is where the slide's subject is.
                        onContentSizeChange={() => {
                            if (!showReview.current) return;
                            showReview.current = false;
                            scrollRef.current?.scrollToEnd({ animated: true });
                        }}
                        contentContainerStyle={[s.content, { paddingBottom: spacing.lg }]}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}
                    >
                        {/* The item and the way into its details, one block: the Details row
                            follows it at the block's own gap, not a section's. */}
                        <View style={s.headBlock}>
                            {/* One view with the list's row: what it does and asks for,
                            the account it names, its progress. */}
                            <PendingItemView
                                mode="head"
                                kind={pendingKindOf(item, summary)}
                                title={headline?.title ?? title}
                                dangers={decoded ? itemDangers(dangersIn(decoded), summary) : []}
                                badge={itemBadge(
                                    item,
                                    center.view.blockNumber,
                                    estimatedNow,
                                    checking,
                                    // Its signature offered here — to approve, or to approve and run it: one it waits on.
                                    offeredActions.includes('approve') ||
                                        offeredActions.includes('execute')
                                        ? 'yours'
                                        : 'others'
                                )}
                                mark={itemMark(item, center.view.blockNumber, estimatedNow)}
                                line={itemLine(item, {
                                    blockNumber: center.view.blockNumber,
                                    estimated: estimatedNow,
                                    checking,
                                    full: true,
                                })}
                                facts={facts
                                    .map(fact =>
                                        'account' in fact
                                            ? {
                                                  ...fact,
                                                  label: factLabel(fact, labelOf, validatorNames),
                                              }
                                            : fact.word === 'on'
                                              ? {
                                                    ...fact,
                                                    label: subnetLabel(
                                                        fact.netuid,
                                                        subnets.find(
                                                            subnet => subnet.netuid === fact.netuid
                                                        )?.subnetName ?? null
                                                    ),
                                                }
                                              : fact
                                    )
                                    .concat(
                                        announcementWaitFacts(
                                            item,
                                            center.view.blockNumber,
                                            estimatedNow
                                        )
                                    )}
                                amount={headline?.amount ?? null}
                                // A multisig announcing a call: what that is, behind its (?).
                                // An operation whose call is a step on another operation is a
                                // second operation: said as what it is, same topic.
                                // Its delay, when read, carries that (?) beside it.
                                {...(single?.deferred === 'announce'
                                    ? announcing?.delay
                                        ? {}
                                        : { help: 'pending-announce-call' as const }
                                    : item.kind === 'multisig-op' &&
                                        (single?.deferred === 'approve' ||
                                            single?.deferred === 'cancel')
                                      ? { help: 'route-second-operation' as const }
                                      : {})}
                                // No record on this phone: a (!) beside the title, no plate.
                                alert={
                                    unexpected
                                        ? {
                                              help: 'pending-unexpected',
                                              text: 'This phone has no record of this announcement.',
                                          }
                                        : fromElsewhere
                                          ? {
                                                help: 'pending-veto',
                                                text: 'Not announced from this phone.',
                                            }
                                          : null
                                }
                                // The signatures under the facts, as the sheet had them.
                                afterFacts={
                                    item.kind === 'multisig-op' ? signaturesBlock(item) : null
                                }
                                testID="pending-head"
                            />
                            {/* The call it announces, not on this phone: its bytes can be given here —
                                copied from the extension, checked against the announced hash. */}
                            {announcing && announcing.title === null && (
                                <View style={s.section}>
                                    {addingAnnounced ? (
                                        pasteArea('announced')
                                    ) : (
                                        <AppButton
                                            variant="neutral"
                                            label="Add call data"
                                            icon="add"
                                            onPress={() => {
                                                setPasted('');
                                                setPasteError(null);
                                                setAddingAnnounced(true);
                                            }}
                                            testID="pending-add-announced"
                                        />
                                    )}
                                </View>
                            )}
                            {/* One call is said by the head (its title and facts); several are listed. */}
                            {decoded ? (
                                summary ? (
                                    single ? null : (
                                        <CallFace
                                            summary={summary}
                                            labelOf={labelOf}
                                            bodyOnly
                                            testID="pending-call-face"
                                        />
                                    )
                                ) : (
                                    <DecodedCallView call={decoded} nameOf={nameOf} />
                                )
                            ) : unreadable ? (
                                <View style={s.section}>
                                    <InlineNotice
                                        tone="warning"
                                        text="This call could not be read here."
                                        helpTopic="pending-unreadable-call"
                                    />
                                    {hashRow(item)}
                                </View>
                            ) : (
                                <View style={s.section}>
                                    <InlineNotice
                                        tone="warning"
                                        text={
                                            item.kind === 'announcement'
                                                ? 'Its call is not on this phone.'
                                                : data?.status === 'share-only'
                                                  ? 'Only who opened it can share this call.'
                                                  : data?.status === 'unknown' && data.blockUnserved
                                                    ? 'The block that opened it is no longer kept here: approve now, or paste its call data to execute.'
                                                    : 'No call data — approve now, or provide call data to execute.'
                                        }
                                        helpTopic="pending-call-missing"
                                    />
                                    {hashRow(item)}
                                    {pasteArea('item')}
                                </View>
                            )}
                            {/* Everything else about it — its details, its path, the call read out and
                            its bytes — in one sheet (2026-10-22). */}
                            <SettingsRow
                                title="Details"
                                trailing="chevron"
                                onPress={() => setDetailsOpen(true)}
                                accessibilityLabel="Details"
                                testID="pending-details"
                            />
                        </View>
                        {reviewed && (
                            <View style={s.section}>
                                <DetailsGroup title="Costs">
                                    {routeCostRows({
                                        networkHelp: 'pending-network-fee',
                                        lines: (reviewed.kind === 'routed'
                                            ? reviewed.plan.costs
                                            : reviewed.costs
                                        ).lines,
                                        warnings:
                                            reviewed.kind === 'routed'
                                                ? reviewed.plan.costs.warnings
                                                : reviewed.costs.warnings,
                                        stages:
                                            reviewed.kind === 'routed'
                                                ? reviewed.plan.route.stages.map(
                                                      stage => stage.kind
                                                  )
                                                : null,
                                        labelOf,
                                        withAmount: true,
                                        wait:
                                            reviewed.kind === 'routed'
                                                ? routeAnnounceWait(reviewed.plan.route)
                                                : null,
                                    }).map((row, at) => (
                                        <CostRowLine key={`cost-${row.label}-${at}`} row={row} />
                                    ))}
                                </DetailsGroup>
                                {reviewed.kind === 'routed' && (
                                    <CallPath
                                        hops={reviewed.plan.route.hops}
                                        accounts={reviewed.plan.route.accounts}
                                        labelOf={labelOf}
                                        actorRole="signs"
                                        title="Sign with"
                                        help="route"
                                        copyable
                                        testID="pending-route"
                                    />
                                )}
                                {reviewed.tag === 'execute' &&
                                    reviewed.kind === 'routed' &&
                                    reviewed.plan.route.stages[0]?.kind === 'submit' && (
                                        <InlineNotice
                                            tone="warning"
                                            text="It runs now, from the multisig."
                                            testID="pending-runs-now"
                                        />
                                    )}
                                {reviewed.tag === 'cancel' && (
                                    <InlineNotice
                                        tone="info"
                                        text="Its approvals are dropped."
                                        testID="pending-approvals-dropped"
                                    />
                                )}
                                {reviewed.tag === 'approve' && callHex === null && (
                                    <InlineNotice
                                        tone="warning"
                                        text="You approve a call you cannot see."
                                        helpTopic="pending-approve"
                                        testID="pending-approve-unseen"
                                    />
                                )}
                            </View>
                        )}
                        {!reviewed && access === 'unchecked' && (
                            <ListErrorState
                                error="Could not check access."
                                onRetry={() => {
                                    readAgain();
                                    setCheckAttempt(attempt => attempt + 1);
                                }}
                            />
                        )}
                        {!reviewed &&
                            offers.length === 0 &&
                            !withdrawal &&
                            access !== 'unchecked' && (
                                <Text style={s.empty}>
                                    {access === 'checking'
                                        ? 'Checking access…'
                                        : 'Nothing to do here from this phone.'}
                                </Text>
                            )}
                    </ScrollView>
                    {/* Pinned: what stands in the way, right above the actions it stops. */}
                    <ScreenFooter testID="pending-footer">
                        {settling && (
                            <InlineNotice
                                tone="info"
                                text={removalSettlingWords(settling)}
                                testID="pending-settling"
                            />
                        )}
                        {/* Above the actions, in the page's own state line: why they wait. Not
                            while this page signs it: its slide says that itself. */}
                        {reviewed || step.busy ? null : checking ? (
                            <InlineNotice
                                tone="info"
                                text={LAST_ACTION_CHECKING}
                                testID="pending-checking"
                            />
                        ) : (
                            settlingLines.map(line => (
                                <InlineNotice
                                    key={line}
                                    tone="info"
                                    text={line}
                                    testID="pending-account-settling"
                                />
                            ))
                        )}
                        {step.error && !reviewed && (
                            <InlineNotice
                                tone={step.errorTone}
                                text={step.error}
                                testID="pending-error"
                            />
                        )}
                        {step.error && runFrom && !reviewed && (
                            <View style={s.group}>
                                <Text style={s.as} testID="pending-run-from-as">
                                    {`As ${runFrom.label}`}
                                </Text>
                                <AppButton
                                    variant="neutral"
                                    label={ACTIONS['execute-announcement'].label}
                                    onPress={() => {
                                        setRunFrom(null);
                                        step.setError(null);
                                        void offerTapped({
                                            action: 'execute-announcement',
                                            as: runFrom,
                                        });
                                    }}
                                    disabled={switching}
                                    testID="pending-run-from"
                                />
                            </View>
                        )}
                        {reviewed && routeFace.kind === 'choose' ? (
                            // More than one live way and no default stands: the slide is
                            // the "Choose signer" button; a removed default says why.
                            <>
                                {routeFace.reason !== null && (
                                    <View style={s.routeReason}>
                                        <Text style={s.empty}>{routeFace.reason}</Text>
                                    </View>
                                )}
                                <AppButton
                                    variant="accent"
                                    label="Choose signer"
                                    disabled={step.busy || planning}
                                    onPress={() => setRouteSheet(true)}
                                    testID="pending-choose-route"
                                />
                                <AppButton
                                    variant="neutral"
                                    label="Back to actions"
                                    onPress={dropReview}
                                    testID="pending-back"
                                />
                            </>
                        ) : reviewed ? (
                            <>
                                {/* Above the slide, so the slide never moves as these come and go. */}
                                {step.status === 'signing' &&
                                    !step.checking &&
                                    step.signer?.source === 'ledger' && (
                                        <AppButton
                                            variant="neutral"
                                            label="Cancel"
                                            onPress={step.cancel}
                                            testID="pending-cancel-signing"
                                        />
                                    )}
                                {step.status === null && (
                                    <AppButton
                                        variant="neutral"
                                        label="Back to actions"
                                        onPress={dropReview}
                                        testID="pending-back"
                                    />
                                )}
                                <SwipeToConfirm
                                    testID="pending-sign"
                                    onConfirm={() => void sign()}
                                    {...(routeFace.kind === 'slider' && routeFace.icon
                                        ? {
                                              trailingAction: {
                                                  onPress: () => setRouteSheet(true),
                                                  accessibilityLabel: 'Change signer',
                                                  disabled:
                                                      step.status !== null || settling !== null,
                                                  testID: 'pending-route-icon',
                                              },
                                          }
                                        : {})}
                                    status={
                                        step.status === null
                                            ? 'idle'
                                            : step.status === 'signing'
                                              ? 'signing'
                                              : 'submitting'
                                    }
                                    statusLabel={stepLabel}
                                    slideLabel={slider.slideLabel}
                                    releaseLabel={slider.releaseLabel}
                                    labelTone={slider.labelTone}
                                    onBlockedPress={slider.onBlockedPress}
                                    accessibilityHint={slider.accessibilityHint}
                                    disabled={slider.disabled}
                                    held={slider.held}
                                    resetToken={String(step.reading)}
                                    colors={colors}
                                />
                            </>
                        ) : step.routeChoice ? (
                            // The plan stopped at the route choice: the chooser is
                            // the way on — live branches to pick, or the diagnostic tree.
                            <>
                                <AppButton
                                    variant={
                                        step.routeChoice.face === 'choose' ? 'accent' : 'neutral'
                                    }
                                    label={
                                        step.routeChoice.face === 'choose'
                                            ? 'Choose signer'
                                            : 'Routes unavailable'
                                    }
                                    disabled={step.busy || planning}
                                    onPress={() => setRouteSheet(true)}
                                    testID="pending-choose-route"
                                />
                                <AppButton
                                    variant="neutral"
                                    label="Back to actions"
                                    onPress={dropReview}
                                    testID="pending-back"
                                />
                            </>
                        ) : (
                            // Each group of actions has its account named once above it; one tap
                            // puts that account in view and reviews. A Ledger connects only then.
                            <View style={s.groups}>
                                {withdrawal && withdrawalAt && (
                                    <AppButton
                                        variant="neutral"
                                        label={`Withdrawal open · ${withdrawal.operation.approvals.length} of ${withdrawal.signatories.length} signed`}
                                        // Pushed: back returns to this announcement.
                                        onPress={() =>
                                            navigation.push('PendingItem', {
                                                account: withdrawalAt.address,
                                                key: itemKey(withdrawal),
                                            })
                                        }
                                        testID="pending-withdrawal-open"
                                    />
                                )}
                                {offerGroups(offers).map((group, index) => (
                                    <View key={`${group.as.id}-${index}`} style={s.group}>
                                        {/* A withdrawal a multisig signs is an operation of its
                                            own, and the announcement may run first: its (!). */}
                                        <View style={s.secondOperation}>
                                            <Text style={s.as} testID={`pending-as-${group.as.id}`}>
                                                {`As ${group.as.label}`}
                                            </Text>
                                            {group.offers.some(
                                                offer => offer.action === 'withdraw'
                                            ) &&
                                                signerDescriptorOf(group.as)?.kind ===
                                                    'multisig' && (
                                                    <HelpHint topic="pending-withdraw-multisig" />
                                                )}
                                        </View>
                                        {/* A multisig signatory's part is an operation of its
                                            own: the complexity is named at the choice. */}
                                        {item.kind === 'multisig-op' &&
                                            (() => {
                                                const descriptor = signerDescriptorOf(group.as);
                                                return (
                                                    descriptor?.kind === 'multisig' &&
                                                    descriptor.threshold >= 2
                                                );
                                            })() && (
                                                <View
                                                    style={s.secondOperation}
                                                    testID={`pending-second-operation-${group.as.id}`}
                                                >
                                                    <Text style={s.empty}>
                                                        Opens a second operation
                                                    </Text>
                                                    <HelpHint topic="route-second-operation" />
                                                </View>
                                            )}
                                        {group.offers.map(offer => (
                                            <AppButton
                                                key={`${offer.action}-${offer.as.id}`}
                                                variant={
                                                    // One accent per page: the first of them; the rest step back.
                                                    variantOf(offer.action) === 'accent' &&
                                                    offer.action !==
                                                        firstAccent(offeredActions, variantOf)
                                                        ? 'neutral'
                                                        : variantOf(offer.action)
                                                }
                                                label={
                                                    ((step.reading || planning || switching) &&
                                                        pressed?.action === offer.action &&
                                                        pressed.as === offer.as.id) ||
                                                    (checking && offer === offers[0])
                                                        ? 'Checking…'
                                                        : offer.action === 'execute' &&
                                                            seen?.kind === 'multisig-op'
                                                          ? operationExecuteLabel(seen)
                                                          : ACTIONS[offer.action].label
                                                }
                                                disabled={
                                                    step.busy ||
                                                    planning ||
                                                    switching ||
                                                    checking ||
                                                    waitOf(offer.as) > 0
                                                }
                                                onPress={() => void offerTapped(offer)}
                                                testID={
                                                    offers.findIndex(
                                                        other => other.action === offer.action
                                                    ) === offers.indexOf(offer)
                                                        ? `pending-action-${offer.action}`
                                                        : `pending-action-${offer.action}-${offer.as.id}`
                                                }
                                            />
                                        ))}
                                    </View>
                                ))}
                            </View>
                        )}
                    </ScreenFooter>
                    <BottomModal
                        visible={detailsOpen}
                        onClose={() => setDetailsOpen(false)}
                        title="Details"
                    >
                        {/* Who signs, the path, what runs, then the technical: each its own
                            block, a line between them and none between a block's rows. */}
                        <SheetBlocks testID="pending-details-sheet">
                            {/* An operation's signatures are on the page (2026-10-22). */}
                            {item.kind === 'multisig-op' || (decoded && summary?.path)
                                ? null
                                : partiesBlock(item)}
                            {decoded && summary?.path ? (
                                <CallPath
                                    hops={summary.path.hops}
                                    accounts={summary.path.accounts}
                                    labelOf={labelOf}
                                    // No role words: the path's last account plainly
                                    // announced it (2026-10-22).
                                    copyable
                                    testID="pending-path"
                                />
                            ) : null}
                            {callBlock()}
                            {technicalBlock(item)}
                        </SheetBlocks>
                    </BottomModal>
                </KeyboardAvoidingView>
            )}
            {account && routeTree && (
                <RouteChooserSheet
                    visible={routeSheet}
                    onClose={() => setRouteSheet(false)}
                    draft={routeDraft}
                    target={publicKeyOf(account.address)}
                    labelOf={labelOf}
                    walletOf={routeLookups.walletOf}
                    proxyMarkOf={proxyMarks}
                    onRetry={() => {
                        if (chooserTag) void review(chooserTag, pinnedSignatory ?? undefined);
                    }}
                    onUse={result =>
                        routeUse(result, picked => {
                            if (!chooserTag) return;
                            setRoutePick(picked.prefix);
                            void review(
                                chooserTag,
                                pinnedSignatory ?? undefined,
                                picked.route.hops
                            );
                        })
                    }
                    testID="pending-route-chooser"
                />
            )}
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        flex: { flex: 1 },
        content: { gap: layout.sectionGap },
        section: { gap: spacing.sm },
        headBlock: { gap: spacing.md },
        // Actions signed as one account, under the line that names it.
        group: { gap: spacing.sm },
        // Groups stand further apart than a group's own lines, so each "As" reads with its buttons.
        groups: { gap: spacing.xl },
        rowLabel: { ...textStyles(colors).label, color: colors.text.tertiary },
        signerEnd: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
        signerState: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        signed: { ...textStyles(colors).caption, color: colors.status.success },
        waiting: { ...textStyles(colors).caption, color: colors.text.tertiary },
        callName: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
            flexShrink: 1,
            textAlign: 'right',
        },
        // The account the buttons under it sign as: a step above a caption, centred over them
        // (2026-10-22).
        as: { ...textStyles(colors).body, color: colors.text.secondary, textAlign: 'center' },
        empty: textStyles(colors).caption,
        secondOperation: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
        },
        routeReason: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
        },
        actions: { flexDirection: 'row', gap: spacing.sm },
        action: { flex: 1 },
        textField: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            minHeight: componentSizes.touchTarget,
            paddingHorizontal: spacing.base,
            paddingVertical: spacing.md,
        },
        fieldError: { ...textStyles(colors).caption, color: colors.status.error },
    })
);
