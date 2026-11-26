/**
 * One operation on the account in view (§7.6): add or remove a proxy, create a pure proxy, hand
 * one over, or remove it. Filled in, reviewed with the route it takes and what it costs — read
 * on one finalized block — and signed by the account's own key or through its route. Any change
 * to what was filled in, to the account in view or to the network drops the review: only what
 * is on screen is ever signed. The verdict is said by the monitor; this page closes on it.
 */
import { routeSlideWords, type SlideWords } from '@/src/lib/route-words';
import { ScreenFooter } from '@/src/components/ui/ScreenFooter';
import { ProxyTypePicker } from '@/src/components/proxy/ProxyTypePicker';
import { DelayPicker } from '@/src/components/proxy/DelayPicker';
import { accountLabelOf } from '@/src/lib/account-label';
import React, { useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { AccountAddressField } from '@/src/components/AccountAddressField';
import { accountChoices } from '@/src/lib/account-choices';
import { ActiveAccountField } from '@/src/components/ActiveAccountField';
import {
    KeyboardAvoidingView,
    ScrollView,
    StyleSheet,
    Text,
    View,
    type ScrollViewInstance,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { SkeletonBox } from '@/src/components/ui/SkeletonBox';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { Divider } from '@/src/components/ui/Divider';
import { ChoiceField } from '@/src/components/ui/ChoiceField';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { ToggleRow } from '@/src/components/ui/ToggleRow';
import { CostRowLine, DetailsGroup, DetailsRow } from '@/src/components/swap/DetailsGroup';
import { AccountInline, inlineMarkSize } from '@/src/components/ui/AccountInline';
import { QRScanPage } from '@/src/components/QRScanner';
import { usePickedAccount } from '@/src/hooks/usePickedAccount';
import { routeCostRows } from '@/src/lib/route-cost-rows';
import { routeAnnounceWait } from '@/src/lib/signing-route';
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import type { RouteHop } from '@/src/lib/route-preferences';
import { CallPath } from '@/src/components/proxy/CallPath';
import { RedGrantSheet } from '@/src/components/proxy/RedGrantSheet';
import { RouteChooserSheet } from '@/src/components/proxy/RouteChooserSheet';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { useStepRouteFace } from '@/src/hooks/useStepRouteFace';
import { useRouteLookups, useRouteDraft } from '@/src/hooks/useRouteDraft';
import { useRouteUse } from '@/src/hooks/useRouteUse';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { NO_CHAIN_REMOVAL } from '@/src/backendless/wording';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';
import { useAsAccount } from '@/src/hooks/useAsAccount';
import { forgetRoutesThrough } from '@/src/lib/route-preferences';
import { PENDING_ITEM_READS, usePendingAccounts } from '@/src/hooks/usePendingAccounts';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useAccountProxyState } from '@/src/hooks/useAccountProxyState';
import { useChainWayOut } from '@/src/hooks/useChainWayOut';
import { signsAtOnceBy } from '@/src/hooks/useSigningRouteReach';
import { useWatchedRoutes } from '@/src/hooks/useWatchedRoutes';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import { useReviewedStep } from '@/src/hooks/useReviewedStep';
import { useAddAccountEnding } from '@/src/hooks/useAddAccountEnding';
import { isSameAccount } from '@/src/lib/address-format';
import { sortAccountsByLabel } from '@/src/lib/account-list';
import { suggestAccountName } from '@/src/lib/account-name';
import {
    actsHere,
    addProxyCheck,
    announcingDelegates,
    announcingLink,
    addAccountEnding,
    delayWords,
    endProxyBlocks,
    END_PROXY_BLOCK_WORDS,
    handOverBlocks,
    handOverBlockWords,
    handOverFormBlocked,
    isRetiredType,
    relationNote,
    giveUpRefusal,
    giveUpRelations,
    grantOf,
    guardsLastController,
    killRouteAllowed,
    ledgersNotConnected,
    MULTISIG_ROUTE_WORDS,
    operationMethod,
    announcingWords,
    announcementVerb,
    operationRecord,
    type AccountOperation,
    type ProxyTriple,
    accountRefreshIssue,
    pageSubject,
    subjectIssue,
} from '@/src/lib/account-operation';
import { attemptLine } from '@/src/lib/transaction-copy';
import {
    afterRemovalWait,
    awaitRemovalVerdict,
    removalExpectedOf,
    settledRemoval,
    settlingWords,
    type RemovalExpected,
} from '@/src/lib/removal-cleanup';
import { removalChain } from '@/src/lib/removal-chain';
import { readAccountProxyState, type AccountProxyState } from '@/src/lib/proxy-account-state';
import { grantRisks } from '@/src/lib/proxy-grant-risks';
import { accountSs58, publicKeyOf, readProxies } from '@/src/lib/proxy-relations';
import {
    feeFloatShortfall,
    handOverLeavesPhone,
    handOverShortfall,
    KILL_BLOCK_WORDS,
    leavesPhoneWords,
    PURE_GONE_WORDS,
    PURE_PROXY_TYPE,
    removalLeavesPhone,
    removesLastController,
    type KillBlock,
} from '@/src/lib/pure-flows';
import {
    chainWayOut,
    checkKill,
    removalRouteRefusal,
    type KillCheck,
} from '@/src/lib/chain-removal';
import { formatFeeAmount } from '@/src/lib/fee-breakdown';
import {
    creationsToSign,
    keepsSignature,
    newPureIntent,
    randomIntentHex,
    openPureIntentOf,
    signedPureIntentPatch,
    type PureIntent,
} from '@/src/lib/pure-creation';
import { captureNetworkCacheScope, type NetworkCacheScope } from '@/src/lib/network-cache-scope';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { attachSignerToWatched } from '@/src/lib/wallet-store';
import { forgetRelationship, markConsentsDue } from '@/src/lib/proxy-relationships-store';
import { isValidSubstrateAddress, type InclusionReceipt } from '@/src/lib/subtensor-ws-client';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import { isInAppSource, type StoredWallet } from '@/src/types/wallet';
import {
    readIntents,
    recordIntent,
    updateIntent,
    withFullOutcome,
} from '@/src/lib/wallet-recovery-store';
import type { HelpTopicId } from '@/src/lib/help-topics';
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

/** The marks in "who pays whose fees": as tall as its large body line. */
const SENTENCE_MARK = inlineMarkSize(typography.fontSize.md);

const TITLES: Record<AccountOperation['op'], string> = {
    'add-proxy': 'Add proxy',
    'remove-proxy': 'Remove proxy',
    'give-up-proxy': 'End proxy',
    'fee-consent': 'Who pays fees',
    'create-pure': 'Create pure proxy',
    'hand-over': 'Transfer ownership',
    'kill-pure': 'Remove pure proxy',
};

const SLIDE: Record<AccountOperation['op'], SlideWords> = {
    'add-proxy': { slide: 'Slide to add proxy', release: 'Release to add proxy' },
    'remove-proxy': { slide: 'Slide to remove proxy', release: 'Release to remove proxy' },
    'give-up-proxy': { slide: 'Slide to end proxy', release: 'Release to end proxy' },
    'fee-consent': { slide: 'Slide to set', release: 'Release to set' },
    'create-pure': { slide: 'Slide to create', release: 'Release to create' },
    'hand-over': { slide: 'Slide to transfer', release: 'Release to transfer' },
    'kill-pure': { slide: 'Slide to remove', release: 'Release to remove' },
};

/** Fee consent says which way it turns. */
const FEE_CONSENT_SLIDE = {
    on: { slide: 'Slide to turn on', release: 'Release to turn on' },
    off: { slide: 'Slide to turn off', release: 'Release to turn off' },
} as const;

/**
 * The header's (?), only where the page has none of its own on the same idea: Add proxy's type
 * field, Remove proxy's "Returned to" cost and the kill's error notice say theirs.
 */
const HELP: Partial<Record<AccountOperation['op'], HelpTopicId>> = {
    'give-up-proxy': 'proxy-give-up',
    'fee-consent': 'real-pays-fees',
    'create-pure': 'pure-proxy',
    'hand-over': 'pure-hand-over',
};

/** No account to read Pending for. */
const NO_ROWS: readonly StoredWallet[] = [];

/** A relation as the hand-over names it: its delegate and its delay, one string. */
const relationKey = (relation: { delegate: string; delay: number }) =>
    `${relation.delegate}:${relation.delay}`;

/** Whether this phone holds a key for the row: it signs for itself, not through a route. */
export function AccountOperationScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'AccountOperation'>>();
    const { params } = useRoute<RouteProp<RootStackParamList, 'AccountOperation'>>();
    const fromAddAccount = params.from === 'add-account';
    const finish = useAddAccountEnding(fromAddAccount);
    const followWayOut = useChainWayOut();
    const { showToast } = useToast();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { capabilities, generation } = useNetwork();
    const {
        activeWallet,
        wallets: rows,
        labelsOnDevice,
        reloadWallets,
        removeWallet,
        isHydrated,
        puresKnown,
    } = useWallet();
    const wallets = sortAccountsByLabel(rows);
    // The rows Pending signs for, as it finds them: one rule for its offers and these words.
    const { planRoute } = useAccountSigning();
    const available = offers(capabilities, 'routedSigning');
    // The account the page is for: opened for one, that one alone, and only while it is the
    // active one does anything sign (`pageSubject`).
    const subject = pageSubject({
        walletId: 'walletId' in params ? params.walletId : undefined,
        activeId: activeWallet?.id,
        rows,
    });
    const account = available
        ? subject.kind === 'active'
            ? (activeWallet ?? null)
            : subject.kind === 'gone'
              ? null
              : subject.row
        : null;
    const asAccount = useAsAccount();
    // Its row gone from the list, the page leaves — once the list is whole (pures join it only
    // once read), and never twice: a removal this page ends leaves by its own way.
    const ending = useRef(false);
    useEffect(() => {
        if (subject.kind === 'gone' && isHydrated && puresKnown && !ending.current) {
            ending.current = true;
            navigation.goBack();
        }
    }, [subject.kind, isHydrated, puresKnown, navigation]);
    const { data, failed, refresh } = useAccountProxyState(account?.address ?? null);
    const { reachable } = useWatchedRoutes(rows, [
        ...(data ? [data.account] : []),
        ...(data?.announcementsOpen ?? []).map(entry => entry.delegate),
    ]);
    // What waits through a pure in Pending, read for a transfer of it alone: a change of its
    // controller would strand it.
    const { views: waitingViews } = usePendingAccounts(
        params.op === 'hand-over' && account ? [account] : NO_ROWS,
        PENDING_ITEM_READS
    );
    const labelOf = useMemo(() => accountLabelOf(wallets), [wallets]);

    // The form. Every change to it drops the review: only what is shown is ever signed.
    const [address, setAddressValue] = useState('');
    const [scanning, setScanning] = useState(false);
    const [proxyType, setProxyTypeValue] = useState<string>('Staking');
    // In blocks, the ecosystem's own unit for a delay; the presets only set a number of them.
    const [delay, setDelayValue] = useState(0);
    const [label, setLabelValue] = useState('');
    const [controller, setControllerValue] = useState<string | null>(null);
    const [removeOld, setRemoveOldValue] = useState(true);
    const edit =
        <T,>(set: (value: T) => void) =>
        (value: T) => {
            set(value);
            step.drop();
        };
    const setAddress = edit(setAddressValue);
    const setProxyType = edit(setProxyTypeValue);
    const setDelay = edit(setDelayValue);
    const setLabel = edit(setLabelValue);
    const setController = edit(setControllerValue);
    const setRemoveOld = edit(setRemoveOldValue);

    // The review and the signature: one step, reviewed then signed (`useReviewedStep`).
    // Another account active: nothing is reviewed or signed for this page's account.
    const step = useReviewedStep<AccountOperation>(
        subject.kind === 'other' ? null : account,
        labelOf,
        'Account details'
    );
    // A review appears at the end of the page: brought into view, so what the slide signs is
    // seen before it is slid.
    const scrollRef = useRef<ScrollViewInstance>(null);
    const showReview = useRef(false);
    // Set before the new layout reports its size, so the scroll it asks for is the next one.
    useLayoutEffect(() => {
        if (step.review) showReview.current = true;
    }, [step.review]);
    const { busy, status } = step;
    const review = step.review;
    // What the slider asks: what the route signs first when it waits, else the operation's own.
    const operationWords = routeSlideWords(
        review?.kind === 'routed' ? review.plan.route.stages[0].kind : null,
        params.op === 'fee-consent' ? FEE_CONSENT_SLIDE[params.on ? 'on' : 'off'] : SLIDE[params.op]
    );
    const [redSheet, setRedSheet] = useState(false);
    // The route chooser over the step's plan: opened from the slider's
    // signature icon, or in place of a dead "no route" refusal.
    const [routeSheet, setRouteSheet] = useState(false);
    // The prefix behind the chooser's pick for this step: what it reopens on.
    const [routePick, setRoutePick] = useState<readonly RouteHop[] | null>(null);
    // The step's own rule over routes, in the flow's words — the chooser says it per branch.
    const routeRefuse = useMemo(
        () =>
            params.op === 'kill-pure' || params.op === 'give-up-proxy'
                ? (route: ResolvedRoute) =>
                      killRouteAllowed(route) ? null : MULTISIG_ROUTE_WORDS[params.op]
                : undefined,
        [params.op]
    );
    // What the chooser shows: the review's plan, or the plan that stopped at the choice.
    const routeTree = step.routeChoice
        ? { fold: step.routeChoice.fold, routes: step.routeChoice.routes }
        : review?.kind === 'routed'
          ? { fold: review.plan.fold, routes: review.plan.routes }
          : null;
    // The signature icon shows only with something to choose between.
    const routeAlternatives =
        review?.kind === 'routed'
            ? review.plan.routes.filter(
                  route =>
                      route.block === null &&
                      (review.request.allows?.(route) ?? true) &&
                      (routeRefuse?.(route) ?? null) === null
              ).length
            : 0;
    // The slider's face over the review: armed by one live way, the stored default or an
    // explicit choice; otherwise the slide is the "Choose signer" button.
    const { face: routeFace, stored: storedRoute } = useStepRouteFace({
        account,
        review,
        liveCount: routeAlternatives,
        ...(routeRefuse ? { refuse: routeRefuse } : {}),
        labelOf,
    });
    const proxyMarks = useProxyMarks();
    const routeUse = useRouteUse(account?.address ?? null);
    const routeLookups = useRouteLookups(wallets);
    const routeDraft = useRouteDraft({
        host: 'signing',
        fold: routeTree?.fold ?? null,
        routes: routeTree?.routes ?? [],
        stored: storedRoute,
        chosen: routePick ?? (review?.kind === 'routed' ? review.plan.route.hops : null),
        picked: routePick,
        ...(routeRefuse ? { refuse: routeRefuse } : {}),
        verb: 'sign this',
        labelOf,
        thresholdOf: routeLookups.thresholdOf,
        accountKindOf: routeLookups.accountKindOf,
        openToken: routeSheet,
        open: routeSheet,
    });
    const [rejectFee, setRejectFee] = useState<bigint | null>(null);
    // Bumped when a confirmed slide did not sign (the grant sheet was closed): the thumb returns.
    const [swipeReset, setSwipeReset] = useState(0);

    const isMultisig = account ? signerDescriptorOf(account)?.kind === 'multisig' : false;
    const kill = useKillReadiness(
        params.op === 'kill-pure' ? account?.address : undefined,
        data,
        planRoute,
        wallets
    );
    const typeOptions = useMemo(
        () => (data?.table?.types ?? []).filter(type => !type.deprecated).map(type => type.name),
        [data?.table]
    );
    const entered = address.trim();
    const enteredValid = entered !== '' && isValidSubstrateAddress(entered);
    const controllers = useMemo(
        () =>
            (data?.proxies.relations ?? []).filter(
                relation => relation.proxyType === PURE_PROXY_TYPE
            ),
        [data]
    );
    // By default the controller this phone holds is the one handed over.
    const defaultController =
        controllers.find(relation => actsHere(wallets, accountSs58(relation.delegate))) ??
        controllers[0];
    const chosenController =
        controllers.find(relation => relationKey(relation) === controller) ?? defaultController;
    const leavesPhone =
        params.op === 'hand-over' &&
        enteredValid &&
        handOverLeavesPhone({
            newController: entered,
            removeOld,
            controllers,
            replaced: chosenController,
            onPhone: account => actsHere(wallets, account),
        });
    // A transfer's blocks, by the rule its menu shows them by (`handOverBlocks`), and the form's
    // own: the controller it replaces still announcing against the pure.
    const handOverAccountBlocks =
        params.op === 'hand-over' && data
            ? handOverBlocks({
                  relations: data.proxies.relations,
                  actsHere: delegate => actsHere(wallets, accountSs58(delegate)),
                  openAnnouncementsBy: data.openAnnouncementsBy,
                  ...(account && waitingViews.has(account.id)
                      ? { waitingThrough: waitingViews.get(account.id)!.items.length }
                      : {}),
              })
            : [];
    const handOverFormBlock =
        params.op === 'hand-over' &&
        !!data &&
        handOverFormBlocked({
            openAnnouncementsBy: data.openAnnouncementsBy,
            replaced: removeOld && chosenController ? chosenController : null,
        });
    const removing =
        params.op === 'remove-proxy'
            ? {
                  delegate: publicKeyOf(params.delegate),
                  proxyType: params.proxyType,
                  delay: params.delay,
              }
            : null;
    // Ending this phone's proxies: every relation of the account to a key here, and no other —
    // one to a multisig, a pure or a proxy row is someone else's access (Proxy delegates, one at a
    // time).
    const keysHere = useMemo(
        () =>
            new Set(
                rows
                    .filter(row => isInAppSource(row.source) || row.source === 'ledger')
                    .map(row => publicKeyOf(row.address))
            ),
        [rows]
    );
    const giveUp = useMemo(
        () =>
            params.op === 'give-up-proxy' && data
                ? giveUpRelations(data.proxies.relations, delegate => keysHere.has(delegate))
                : [],
        [params.op, data, keysHere]
    );
    const removed: readonly ProxyTriple[] = removing ? [removing] : giveUp;
    const announcingTo = data
        ? announcingLink(data.announcementsOpen, data.account, removed)
        : null;
    // The one announcement to open, as the account in view lists it; else Pending.
    const announcingWayOut = chainWayOut('announcing', announcingTo);
    const pair =
        params.op === 'add-proxy' && data && enteredValid
            ? addProxyCheck(data.proxies.relations, {
                  delegate: publicKeyOf(entered),
                  proxyType,
                  delay,
              })
            : null;
    // Whose only full-control proxy is never removed from here: a pure proxy, and any account
    // this phone holds no key for unless its address proves it a multisig, which still signs
    // through its signatories — a pure not known as such would be lost (§10.4).
    const keepsLastController = !!account && guardsLastController(account);
    // What keeps these relations, by the rule the removal view offers their ending by
    // (`endProxyBlocks`): that only full-control proxy, and a delegate's announcement still open
    // against the account, which would run after its proxy is gone.
    const endBlocks = data
        ? endProxyBlocks({
              relations: data.proxies.relations,
              removed,
              guarded: keepsLastController,
              openAnnouncementsBy: data.openAnnouncementsBy,
          })
        : [];
    const lastController = endBlocks.includes('last-controller');
    const announcing = endBlocks.includes('announcing');
    // Named by what clears it from here, as Pending offers it: the account's veto, else the
    // delegate's withdrawal — each where its side signs at once (`announcementVerb`).
    const announcingSentence = announcingWords(
        data
            ? announcementVerb(
                  data.announcementsOpen,
                  data.account,
                  removed,
                  signsAtOnceBy(rows, reachable)
              )
            : null
    );
    // Its only full-control proxy on this phone removed while one elsewhere stays: the phone no
    // longer reaches the account. Said, as a hand-over says it (2026-10-30).
    const removalLeaves =
        !!data &&
        !!removing &&
        keepsLastController &&
        !lastController &&
        removalLeavesPhone({
            relations: data.proxies.relations,
            removing: [removing],
            onPhone: delegate => actsHere(wallets, accountSs58(delegate)),
        });

    /** The operation the form describes now, or null while it is not complete or not allowed. */
    const operation = useMemo((): AccountOperation | null => {
        if (!data || !account) return null;
        switch (params.op) {
            case 'add-proxy':
                return enteredValid && !isSameAccount(entered, data.account) && pair !== 'exists'
                    ? { op: 'add-proxy', delegate: publicKeyOf(entered), proxyType, delay }
                    : null;
            case 'remove-proxy':
                // An only full-control proxy is never removed from an account this phone holds no
                // key for: a pure proxy (or one not known as such) would be lost (§10.4).
                return removing && !lastController && !announcing
                    ? { op: 'remove-proxy', ...removing }
                    : null;
            case 'give-up-proxy':
                return giveUp.length > 0 && !lastController && !announcing
                    ? { op: 'give-up-proxy', relations: giveUp }
                    : null;
            case 'fee-consent':
                // Only a change: setting what is already set signs nothing.
                return data.consents.has(publicKeyOf(params.delegate)) === params.on
                    ? null
                    : { op: 'fee-consent', delegate: publicKeyOf(params.delegate), on: params.on };
            case 'create-pure':
                return {
                    op: 'create-pure',
                    label: label.trim() || suggestAccountName(labelsOnDevice),
                };
            case 'hand-over': {
                if (handOverAccountBlocks.length > 0 || handOverFormBlock) return null;
                if (!chosenController || !enteredValid) return null;
                const to = publicKeyOf(entered);
                if (isSameAccount(entered, data.account)) return null;
                if (isSameAccount(entered, chosenController.delegate)) return null;
                // Kept, the new controller is added beside the others: one already there is not.
                if (
                    !removeOld &&
                    controllers.some(relation => isSameAccount(entered, relation.delegate))
                ) {
                    return null;
                }
                return removeOld
                    ? {
                          op: 'hand-over',
                          from: chosenController.delegate,
                          fromDelay: chosenController.delay,
                          to,
                      }
                    : { op: 'add-proxy', delegate: to, proxyType: PURE_PROXY_TYPE, delay: 0 };
            }
            case 'kill-pure':
                return kill.meta && kill.blocks?.length === 0
                    ? { op: 'kill-pure', ...kill.meta }
                    : null;
        }
    }, [
        data,
        account,
        params.op,
        enteredValid,
        entered,
        proxyType,
        delay,
        removing,
        giveUp,
        lastController,
        announcing,
        pair,
        label,
        wallets,
        chosenController,
        removeOld,
        kill,
        // The blocks by what they are: a new list each render is the same blocks.
        handOverAccountBlocks.join(','),
        handOverFormBlock,
    ]);

    // A refresh that leaves the form describing nothing (a relation gone, a guard now holding)
    // drops the review: it was for an operation that is no longer offered.
    useEffect(() => {
        if (operation === null && status === null) step.drop();
        // `step.drop` is stable in what it does: only the operation and status start this.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [operation, status]);

    const reviewed = review?.tag;
    // The slider's face, by the one rule every signing slider follows (`signingSlider`): an
    // account that could not be refreshed blocks the slide (its figures may be out of date),
    // and a step that failed with its review still standing is the slider's red word.
    // From the slide until a removal's verdict is read the slider is shut, and a swipe on it, which
    // it no longer takes, does not carry the page away with the wait.
    const [settling, setSettling] = useState<RemovalExpected | null>(null);
    useEffect(() => {
        navigation.setOptions({ gestureEnabled: status === null && settling === null });
    }, [navigation, status, settling]);
    const slider = useSigningSlider({
        flight: null,
        chainWait: settling ? { sentence: settlingWords([settling]) } : null,
        gate: false,
        issue:
            subject.kind === 'other'
                ? subjectIssue(subject.row.label, () => void asAccount(subject.row.id, () => {}))
                : failed
                  ? accountRefreshIssue(refresh)
                  : null,
        attempt: review && step.error ? attemptLine('failed', 'Not signed', step.error) : null,
        ready: operationWords,
        strip: false,
    });
    // What the review grants: an added proxy, or the new controller a hand-over gives `Any`.
    const granted = reviewed ? grantOf(reviewed) : null;
    const risks = (() => {
        if (!granted) return [];
        const filter = data?.table?.types.find(type => type.name === granted.proxyType);
        return filter ? grantRisks(filter, { isMultisig }) : [];
    })();

    // What the review costs this account itself, and the fee float it keeps to reject an announcement when it signs for itself.
    const ownSpend =
        review && data
            ? (review.kind === 'routed' ? review.plan.costs : review.costs).lines
                  // A refund is given back, never spent.
                  .filter(line => line.account === data.account && line.kind !== 'refund')
                  .reduce((sum, line) => sum + line.rao, 0n)
            : 0n;
    useEffect(() => {
        setRejectFee(null);
        if (
            review?.kind !== 'direct' ||
            review.tag.op !== 'add-proxy' ||
            review.tag.delay === 0 ||
            !account
        )
            return;
        let active = true;
        getActiveSubtensorClient()
            .estimateFeeRao(
                account.address,
                {
                    moduleName: 'Proxy',
                    callName: 'reject_announcement',
                    args: {
                        delegate: review.tag.delegate,
                        call_hash: `0x${'00'.repeat(32)}`,
                    },
                },
                getTransactionSigningProfile(account)
            )
            .then(fee => {
                if (active) setRejectFee(fee);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [review, account]);
    const floatShort =
        review?.kind === 'direct' && rejectFee !== null && data
            ? feeFloatShortfall({
                  balance: data.balance,
                  existentialDeposit: data.constants.existentialDeposit,
                  spend: ownSpend,
                  feeFloat: rejectFee,
              })
            : 0n;
    const handOverShort =
        params.op === 'hand-over' && data
            ? handOverShortfall({
                  balance: data.balance,
                  existentialDeposit: data.constants.existentialDeposit,
                  proxyDepositFactor: data.constants.proxyDepositFactor,
                  // The fee falls on the pure only when it pays its controller's fees.
                  feeFloat:
                      review && data
                          ? (review.kind === 'routed' ? review.plan.costs : review.costs).lines
                                .filter(
                                    line => line.kind === 'fee' && line.account === data.account
                                )
                                .reduce((sum, line) => sum + line.rao, 0n)
                          : 0n,
              })
            : 0n;

    const prepare = async (chosen?: readonly RouteHop[]) => {
        if (!account || !operation || busy) return;
        // A pick belongs to the chooser-picked plan alone: a fresh review drops it.
        if (!chosen) setRoutePick(null);
        // Last-good figures whose refresh failed are not reviewed: they may be out of date.
        if (failed) {
            refresh();
            return;
        }
        await step.prepare(
            {
                intent: operationMethod(operation),
                // A pure is destroyed, or a proxy ended, at once or through its controller's
                // announcement (§9): never on another signatory's check long past.
                ...(operation.op === 'kill-pure' || operation.op === 'give-up-proxy'
                    ? { allows: killRouteAllowed }
                    : {}),
                // The chooser's pick: reviewed on the chain it named.
                ...(chosen ? { chosen } : {}),
            },
            operation,
            {
                // One creation at a time per spawner: an open one may still land (§10.7).
                before: async () =>
                    operation.op === 'create-pure' &&
                    openPureIntentOf(await readIntents(captureNetworkCacheScope()), account.address)
                        ? 'A pure proxy from this account is still being created.'
                        : null,
                // Through a multisig, another signatory would run it on a check long past; a
                // route it may take that waits on something of the moment says that instead.
                accept: planned =>
                    operation.op === 'kill-pure' || operation.op === 'give-up-proxy'
                        ? removalRouteRefusal(planned, operation.op, labelOf)
                        : null,
                refused: planned =>
                    operation.op === 'give-up-proxy'
                        ? giveUpRefusal(planned, account.label, ledgersNotConnected(wallets))
                        : null,
            }
        );
    };

    // Who pays fees has no form: what it signs is known on arrival, so it is reviewed at once
    // and the slider stands ready (2026-10-27). Once per read of the account: a refresh
    // reviews again, a failed review is not retried in a loop.
    const reviewedRead = useRef<typeof data>(null);
    useEffect(() => {
        if (params.op !== 'fee-consent' || !operation || !data || review || step.reading) return;
        if (step.routeChoice || reviewedRead.current === data) return;
        reviewedRead.current = data;
        void prepare();
        // `prepare` reads what this render holds; the read, the operation and the review start it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [params.op, operation, data, review, step.reading, step.routeChoice]);

    const sign = async () => {
        if (!account || !review) return;
        setRedSheet(false);
        const operationNow = review.tag;
        const scope = captureNetworkCacheScope();
        // A pure proxy's creation is written down before it is signed (§10.7).
        let intent: PureIntent | null = null;
        const result = await step.sign({
            record: operationRecord(operationNow, account.label, labelOf),
            before: async () => {
                // What a kill strands is read again right before signing, not trusted from review.
                if (operationNow.op === 'kill-pure') {
                    const now = await checkKill(account.address, planRoute, wallets);
                    if (now.blocks.length > 0) {
                        kill.retry();
                        return KILL_BLOCK_WORDS[now.blocks[0]].text;
                    }
                }
                const removedNow =
                    operationNow.op === 'remove-proxy'
                        ? [operationNow]
                        : operationNow.op === 'give-up-proxy'
                          ? operationNow.relations
                          : [];
                // An only full-control proxy is read again on the head and the finalized block:
                // a relation removed a moment ago (here or on another device) is not finalized.
                if (removedNow.length > 0 && keepsLastController) {
                    const views = await readRelationsNow(account.address);
                    if (
                        views.some(relations =>
                            removesLastController({
                                isPure: true,
                                relations,
                                removing: removedNow,
                            })
                        )
                    ) {
                        refresh();
                        return END_PROXY_BLOCK_WORDS['last-controller'].text;
                    }
                }
                // So is an announcement through it: one made a moment ago is not finalized yet.
                if (removedNow.length > 0 && (await announcingNow(account.address, removedNow))) {
                    refresh();
                    return announcingSentence;
                }
                if (operationNow.op === 'create-pure') {
                    // One creation at a time per spawner: an open one may still land (§10.7).
                    if (openPureIntentOf(await readIntents(scope), account.address)) {
                        return 'A pure proxy from this account is still being created.';
                    }
                    // What it creates and waits on, read from the very bytes signed.
                    const plan = review.kind === 'routed' ? review.plan : null;
                    const client = getActiveSubtensorClient();
                    const created = await creationsToSign(client, {
                        callHex: await client.encodeCallAsHex(
                            plan ? plan.route.stages[0].method : operationMethod(operationNow)
                        ),
                        origin: plan ? plan.leaf.address : account.address,
                        announced: (plan?.preimages ?? []).flatMap(entry =>
                            entry.ref.kind === 'announcement'
                                ? [{ callHash: entry.ref.callHash, callHex: entry.callHex }]
                                : []
                        ),
                    });
                    const [creation] = created;
                    if (
                        created.length !== 1 ||
                        !isSameAccount(accountSs58(creation.spawner), account.address)
                    ) {
                        return 'What this signs could not be read as the creation.';
                    }
                    intent = newPureIntent({
                        spawner: account.address,
                        label: operationNow.label,
                        proxyType: creation.proxyType,
                        index: creation.index,
                        path: creation.path,
                        now: new Date(),
                        randomHex: randomIntentHex,
                    });
                    await recordIntent(scope, intent);
                }
                return null;
            },
            beforePublish: async signed => {
                const kept = intent;
                if (!kept) return;
                const signedValidity = signed.signedValidity;
                if (!signedValidity) throw new Error('The step could not be kept.');
                await withFullOutcome('Nothing was sent.', () =>
                    updateIntent(
                        scope,
                        kept.id,
                        signedPureIntentPatch({
                            extrinsicHash: signed.extrinsicHash,
                            signedValidity,
                            ...(signed.route ? { route: signed.route.layers } : {}),
                        })
                    )
                );
                // Written and read back: nothing is sent that could not be found later.
                if (!keepsSignature(await readIntents(scope), kept.id, signed.extrinsicHash)) {
                    throw new Error('The step could not be kept.');
                }
            },
            abandon: async () => {
                const kept = intent;
                if (kept) await updateIntent(scope, kept.id, { state: 'absent' });
            },
        });
        if (!result) return;
        // Signed through its route: a watched row first used this way becomes delegated.
        // Done after the outcome, so nothing here can let go of what already went out; before a
        // removal's wait, which ends the page its own way.
        if (
            result.review.kind === 'routed' &&
            account.source === 'viewonly' &&
            signerDescriptorOf(account) === null
        ) {
            await attachSignerToWatched(
                account.address,
                { v: 1, kind: 'delegated' },
                { scope }
            ).catch(() => null);
            await reloadWallets().catch(() => undefined);
        }
        // Run now, not announced: what it ended is read back on a final block — the row goes
        // for a kill or a give-up, and the relations settled leave this phone's records.
        const expected =
            result.outcome === 'done' ? removalExpectedOf(operationNow, account.address) : null;
        if (expected) {
            await settleRemoval(expected, result.receipt, scope);
            return;
        }
        // Who pays the fees changed on chain, the relations did not: read again from the block it
        // landed in on.
        if (result.outcome === 'done' && operationNow.op === 'fee-consent') {
            const real = account.address;
            // Due on the network it was signed on.
            const due = (landed: number | null) => markConsentsDue(scope, real, landed ?? 0);
            if (result.receipt) {
                void getActiveSubtensorClient()
                    .getBlockNumberForHash(result.receipt.blockHash)
                    .then(due, () => due(null));
            } else due(null);
        }
        const ending = fromAddAccount ? addAccountEnding(operationNow, result.outcome) : null;
        if (ending) showToast(ending, { type: 'success' });
        // A proxy added to the account in view ends on its page; a pure being created has no
        // row here yet, so it ends back past Add account.
        finish(operationNow.op === 'add-proxy' ? account.id : undefined);
    };

    // Waited for only while the page is open on the network it was signed on: leaving keeps the row.
    // What is waited for, while it is: the words of its banner come from it.
    const open = useRef(true);
    useEffect(
        () => () => {
            open.current = false;
        },
        []
    );
    const generationNow = useRef(generation);
    generationNow.current = generation;
    const settleRemoval = async (
        expected: RemovalExpected,
        receipt: InclusionReceipt,
        scope: NetworkCacheScope
    ) => {
        if (!account) return;
        const signedOn = generation;
        const current = () => open.current && generationNow.current === signedOn;
        setSettling(expected);
        const verdict = await awaitRemovalVerdict(removalChain(account.address), {
            expected,
            receipt,
            current,
        }).catch(error => {
            console.warn('[AccountOperation] could not read the removal back:', error);
            return null;
        });
        // Each relation it ended that the chain settled leaves this phone's records, on the
        // network it was signed on — whatever becomes of the account.
        if (verdict) {
            for (const triple of settledRemoval(expected, verdict).forget) {
                void forgetRelationship(
                    scope,
                    { real: account.address, ...triple },
                    verdict.height
                ).catch(error =>
                    console.warn('[AccountOperation] could not forget a relation:', error)
                );
                void forgetRoutesThrough(scope, { real: account.address, ...triple }).catch(error =>
                    console.warn('[AccountOperation] could not forget a default:', error)
                );
            }
        }
        const next = afterRemovalWait({
            open: open.current,
            sameNetwork: generationNow.current === signedOn,
            settled: verdict?.settled ?? false,
            kind: expected.kind,
        });
        if (next === 'nothing') return;
        setSettling(null);
        // Another network in view: its verdict cannot be read here, and the account stays.
        if (next === 'stay') return;
        if (next === 'remove') {
            // Its own end: the row it removes does not send the page back a second time.
            ending.current = true;
            try {
                await removeWallet(account.id);
                showToast(`${account.label} removed from this phone`, { type: 'success' });
            } catch (error) {
                console.warn('[AccountOperation] could not remove the row:', error);
            }
        }
        finish();
    };

    const confirm = () => (risks.length > 0 ? setRedSheet(true) : void sign());
    const cancel = step.cancel;
    const signer = step.signer;
    const stepLabel = step.stepLabel;

    // An account picked on the account picker comes in as a typed one does, once.
    usePickedAccount(params.picked, navigation, setAddress);

    if (scanning) {
        return (
            <QRScanPage
                colors={colors}
                onScanned={scanned => setAddress(scanned.trim())}
                onClose={() => setScanning(false)}
            />
        );
    }

    // What is wrong with the address as entered, said under the field and on its edge.
    // Its format is the field's to judge; what the address means here is this screen's.
    const addressError =
        enteredValid && account && isSameAccount(entered, account.address)
            ? 'This is the account itself.'
            : enteredValid &&
                params.op === 'hand-over' &&
                chosenController &&
                (isSameAccount(entered, chosenController.delegate) ||
                    (!removeOld &&
                        controllers.some(relation => isSameAccount(entered, relation.delegate))))
              ? 'It already controls this account.'
              : null;
    const addressField = (
        title: string,
        placeholder: string,
        purpose: 'delegate' | 'controller'
    ) => (
        <View style={s.section}>
            <AccountAddressField
                title={title}
                placeholder={placeholder}
                value={address}
                onChangeText={setAddress}
                error={addressError}
                wallets={wallets}
                // With no other account to pick, no button for it.
                onPickAccounts={
                    accountChoices(purpose, wallets, account ? [account.address] : []).length > 0
                        ? () =>
                              navigation.navigate('PickAccounts', {
                                  purpose,
                                  title,
                                  exclude: account ? [account.address] : [],
                              })
                        : undefined
                }
                onScan={() => setScanning(true)}
                busy={busy}
                testID="operation-address"
            />
        </View>
    );

    const announcingNotice = announcing && (
        <View style={s.section}>
            <InlineNotice tone="error" text={announcingSentence} testID="operation-announcing" />
            {announcingWayOut && account && (
                <AppButton
                    variant="neutral"
                    label={announcingWayOut.label}
                    onPress={() =>
                        followWayOut(announcingWayOut.way, account, announcingWayOut.key)
                    }
                    testID="operation-announcing-pending"
                />
            )}
        </View>
    );
    // Who gives the rights, said as plainly as who gets them below.
    const realAccountField = fromAddAccount ? (
        <ActiveAccountField
            title={params.op === 'add-proxy' ? 'Real account' : 'Created by'}
            disabled={busy || settling !== null}
            testID="operation-account"
        />
    ) : null;

    const body = () => {
        if (!data || !account) return null;
        switch (params.op) {
            case 'add-proxy':
                return (
                    <>
                        {/* One flat form: a field a row, a dotted line between two. */}
                        <View style={s.fields}>
                            {realAccountField}
                            {realAccountField && <Divider />}
                            {addressField('Delegate', 'Enter delegate address', 'delegate')}
                            <Divider />
                            <ProxyTypePicker
                                types={typeOptions}
                                value={proxyType}
                                onChange={setProxyType}
                                disabled={busy}
                                testID="operation-proxy-type"
                            />
                            <Divider />
                            {/* Blocks are what is signed; the time is only their reading. */}
                            <DelayPicker value={delay} onChange={setDelay} disabled={busy} />
                        </View>
                        {pair === 'exists' && (
                            <InlineNotice
                                tone="error"
                                text="This proxy already exists."
                                testID="operation-pair-exists"
                            />
                        )}
                        {pair === 'same-delegate' && (
                            <InlineNotice
                                tone="warning"
                                text="It is already a proxy here with another type or delay."
                                testID="operation-pair-same-delegate"
                            />
                        )}
                    </>
                );
            case 'fee-consent': {
                // What happens, said once as a sentence, then who pays now and after
                // (2026-10-27): not the words the proxy machinery is built from.
                const delegate = accountSs58(params.delegate);
                const delegateName = labelOf(publicKeyOf(params.delegate));
                const realName = account?.label ?? '';
                const realPays = `${realName} pays them`;
                const ownPays = `${delegateName} pays its own`;
                return (
                    <View style={s.section}>
                        <View
                            style={s.sentence}
                            accessible
                            accessibilityRole="header"
                            accessibilityLabel={
                                params.on
                                    ? `${realName} pays ${delegateName}’s fees`
                                    : `${delegateName} pays its own fees`
                            }
                        >
                            {params.on && account && (
                                <>
                                    <AccountInline
                                        address={account.address}
                                        label={realName}
                                        style={s.sentenceWords}
                                        size={SENTENCE_MARK}
                                    />
                                    <Text style={s.sentenceWords}> pays </Text>
                                </>
                            )}
                            <AccountInline
                                address={delegate}
                                label={delegateName}
                                style={s.sentenceWords}
                                size={SENTENCE_MARK}
                            />
                            <Text style={s.sentenceWords}>
                                {params.on ? '’s fees' : ' pays its own fees'}
                            </Text>
                        </View>
                        <View>
                            <DetailsRow label="Now" value={params.on ? ownPays : realPays} />
                            <DetailsRow label="After" value={params.on ? realPays : ownPays} />
                        </View>
                        {data.consents.has(publicKeyOf(params.delegate)) === params.on && (
                            <Text style={s.empty}>
                                {params.on ? 'Already on.' : 'Already off.'}
                            </Text>
                        )}
                    </View>
                );
            }
            case 'give-up-proxy':
                return giveUp.length === 0 ? (
                    <InlineNotice
                        tone="info"
                        text={NO_CHAIN_REMOVAL}
                        testID="operation-nothing-to-end"
                    />
                ) : (
                    <View style={s.section}>
                        {giveUp.map(relation => (
                            <AccountListRow
                                key={`${relation.delegate}-${relation.proxyType}-${relation.delay}`}
                                address={accountSs58(relation.delegate)}
                                label={labelOf(relation.delegate)}
                                note={relationNote(
                                    relation.proxyType,
                                    relation.delay,
                                    isRetiredType(data.table ?? null, relation.proxyType)
                                )}
                            />
                        ))}
                        {lastController && (
                            <InlineNotice
                                tone="error"
                                text={END_PROXY_BLOCK_WORDS['last-controller'].text}
                                helpTopic={END_PROXY_BLOCK_WORDS['last-controller'].topic}
                                testID="operation-last-controller"
                            />
                        )}
                        {announcingNotice}
                        {giveUp.some(relation => data.consents.has(relation.delegate)) && (
                            <InlineNotice
                                tone="info"
                                text="Its consent to pay these proxies’ fees is cleared with them."
                                helpTopic="proxy-remove-consent"
                            />
                        )}
                        {data.proxies.relations.length > giveUp.length && (
                            <InlineNotice tone="info" text="Its other proxies stay." />
                        )}
                    </View>
                );
            case 'remove-proxy':
                return (
                    <View style={s.section}>
                        <AccountListRow
                            address={accountSs58(params.delegate)}
                            label={labelOf(publicKeyOf(params.delegate))}
                            note={relationNote(
                                params.proxyType,
                                params.delay,
                                isRetiredType(data?.table ?? null, params.proxyType)
                            )}
                        />
                        {lastController && (
                            <InlineNotice
                                tone="error"
                                text={END_PROXY_BLOCK_WORDS['last-controller'].text}
                                helpTopic={END_PROXY_BLOCK_WORDS['last-controller'].topic}
                                testID="operation-last-controller"
                            />
                        )}
                        {announcingNotice}
                        {removalLeaves && (
                            <InlineNotice
                                tone="warning"
                                text={leavesPhoneWords(account.label)}
                                testID="operation-remove-leaves-phone"
                            />
                        )}
                        {removing && data.consents.has(removing.delegate) && (
                            <InlineNotice
                                tone="info"
                                text="Its consent to pay this proxy’s fees is cleared with it."
                                helpTopic="proxy-remove-consent"
                            />
                        )}
                    </View>
                );
            case 'create-pure':
                return (
                    <AppTextInput
                        style={s.textField}
                        value={label}
                        onChangeText={setLabel}
                        placeholder="Name (optional)"
                        placeholderTextColor={colors.text.tertiary}
                        accessibilityLabel="Name for the pure proxy"
                        editable={!busy}
                        testID="operation-pure-label"
                    />
                );
            case 'hand-over':
                return handOverAccountBlocks.length > 0 ? (
                    <View style={s.section}>
                        {handOverAccountBlocks.map(block => {
                            const words = handOverBlockWords(
                                block,
                                account ? (waitingViews.get(account.id)?.items.length ?? 0) : 0
                            );
                            return (
                                <InlineNotice
                                    key={block}
                                    tone="error"
                                    text={words.text}
                                    {...(words.topic ? { helpTopic: words.topic } : {})}
                                    testID={`operation-hand-over-block-${block}`}
                                />
                            );
                        })}
                    </View>
                ) : (
                    <>
                        {addressField(
                            'New full-control proxy',
                            'Enter wallet address',
                            'controller'
                        )}
                        {removeOld && controllers.length > 1 && chosenController && (
                            <ChoiceField
                                label="Full-control proxy to replace"
                                options={controllers.map(relation => ({
                                    value: relationKey(relation),
                                    label: `${labelOf(relation.delegate)}${relation.delay > 0 ? ` · ${delayWords(relation.delay)}` : ''}`,
                                }))}
                                value={relationKey(chosenController)}
                                onChange={setController}
                                disabled={busy}
                            />
                        )}
                        <ToggleRow
                            label={`Remove ${chosenController ? labelOf(chosenController.delegate) : 'the current full-control proxy'}`}
                            value={removeOld}
                            onValueChange={setRemoveOld}
                            disabled={busy}
                            testID="operation-remove-old"
                        />
                        {handOverFormBlock && (
                            <InlineNotice
                                tone="error"
                                text={END_PROXY_BLOCK_WORDS.announcing.text}
                                testID="operation-hand-over-announcing"
                            />
                        )}
                        {leavesPhone && (
                            <InlineNotice
                                tone="warning"
                                text={leavesPhoneWords(account.label)}
                                testID="operation-hand-over-leaves-phone"
                            />
                        )}
                        {removeOld &&
                            chosenController &&
                            data.consents.has(chosenController.delegate) && (
                                <InlineNotice
                                    tone="info"
                                    text="Its consent to pay the replaced full-control proxy’s fees is cleared."
                                    helpTopic="proxy-remove-consent"
                                />
                            )}
                        {handOverShort > 0n && (
                            <InlineNotice
                                tone="warning"
                                text={`Send at least ${formatFeeAmount(handOverShort)} to this pure proxy first.`}
                            />
                        )}
                    </>
                );
            case 'kill-pure':
                // Read inside a page already shown: its own line, never the whole page.
                return kill.failed ? (
                    <View style={s.section}>
                        <InlineNotice tone="error" text="Could not check what it holds." />
                        <AppButton
                            variant="neutral"
                            label="Retry"
                            onPress={kill.retry}
                            testID="operation-kill-retry"
                        />
                    </View>
                ) : kill.blocks === null ? (
                    <View
                        accessible
                        accessibilityLabel="Checking what it holds"
                        testID="operation-kill-checking"
                    >
                        <SkeletonBox
                            width="100%"
                            height={componentSizes.touchTarget}
                            borderRadius={layout.radius.control}
                        />
                    </View>
                ) : data.proxies.relations.length === 0 ? (
                    <InlineNotice
                        tone="warning"
                        text={PURE_GONE_WORDS.text}
                        helpTopic={PURE_GONE_WORDS.topic}
                        testID="operation-kill-gone"
                    />
                ) : (
                    <View style={s.section}>
                        {kill.blocks.map(block => {
                            const way = chainWayOut(block, kill.announcement);
                            return (
                                <View key={block} style={s.section}>
                                    <InlineNotice
                                        tone="warning"
                                        text={KILL_BLOCK_WORDS[block].text}
                                        helpTopic={KILL_BLOCK_WORDS[block].topic}
                                    />
                                    {way && (
                                        <AppButton
                                            variant="neutral"
                                            label={way.label}
                                            onPress={() => followWayOut(way.way, account, way.key)}
                                            testID={`operation-kill-${way.way}`}
                                        />
                                    )}
                                </View>
                            );
                        })}
                        {kill.blocks.length === 0 && (
                            <InlineNotice
                                tone="error"
                                text="Nobody can sign for it again."
                                helpTopic="pure-kill"
                            />
                        )}
                    </View>
                );
        }
    };

    const rides =
        review?.kind === 'routed' &&
        removing !== null &&
        review.plan.route.hops.some(
            hop =>
                hop.kind === 'proxy' &&
                publicKeyOf(hop.delegate) === removing.delegate &&
                hop.proxyType === removing.proxyType &&
                hop.delay === removing.delay
        );

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title={TITLES[params.op]}
                {...(fromAddAccount ? {} : { subtitle: account?.label })}
                testID="AccountOperationTitle"
                onBack={() => navigation.goBack()}
                help={HELP[params.op]}
            />
            {!available ? (
                <NetworkUnavailable feature="routedSigning" />
            ) : !account ? (
                <Text style={s.empty}>Choose an account first.</Text>
            ) : data === null ? (
                <LoadingState
                    status={failed ? 'failed' : 'loading'}
                    loadingLabel="Reading the account"
                    failedLabel="Could not read the account"
                    onRetry={refresh}
                />
            ) : (
                <KeyboardAvoidingView style={s.flex} behavior="padding">
                    <ScrollView
                        ref={scrollRef}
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
                        {params.op !== 'add-proxy' && realAccountField}
                        {/* Who pays fees reads as blocks, a dotted line between two, as the
                            account's page it opens from (2026-10-27). */}
                        {params.op === 'fee-consent' && <Divider />}
                        {body()}
                        {params.op === 'fee-consent' && review && <Divider />}
                        {review && (
                            <View style={[s.section, params.op === 'fee-consent' && s.blocks]}>
                                {review.tag.op === 'hand-over' && (
                                    <DetailsRow
                                        first
                                        label="Removes"
                                        value={labelOf(review.tag.from)}
                                    />
                                )}
                                {/* Who pays fees says what its costs and route are for
                                    (2026-10-27); every other operation keeps the shared words. */}
                                <DetailsGroup
                                    title={
                                        params.op === 'fee-consent'
                                            ? 'To make this change'
                                            : 'Costs'
                                    }
                                >
                                    {routeCostRows({
                                        networkHelp: 'operation-network-fee',
                                        lines: (review.kind === 'routed'
                                            ? review.plan.costs
                                            : review.costs
                                        ).lines,
                                        warnings:
                                            review.kind === 'routed'
                                                ? review.plan.costs.warnings
                                                : review.costs.warnings,
                                        stages:
                                            review.kind === 'routed'
                                                ? review.plan.route.stages.map(stage => stage.kind)
                                                : null,
                                        labelOf,
                                        withAmount: true,
                                        wait:
                                            review.kind === 'routed'
                                                ? routeAnnounceWait(review.plan.route)
                                                : null,
                                    }).map((row, at) => (
                                        <CostRowLine
                                            key={`cost-${row.label}-${at}`}
                                            row={row}
                                            label={
                                                params.op === 'fee-consent' && row.kind === 'payer'
                                                    ? 'Paid by'
                                                    : row.label
                                            }
                                        />
                                    ))}
                                </DetailsGroup>
                                {params.op === 'fee-consent' && review.kind === 'routed' && (
                                    <Divider />
                                )}
                                {review.kind === 'routed' && (
                                    <CallPath
                                        hops={review.plan.route.hops}
                                        accounts={review.plan.route.accounts}
                                        labelOf={labelOf}
                                        actorRole="signs"
                                        title="Sign with"
                                        help="route"
                                        copyable
                                        testID="operation-route"
                                    />
                                )}
                                {rides && (
                                    <InlineNotice
                                        tone="warning"
                                        text="This phone reaches this account through it, and no longer will."
                                        testID="operation-rides"
                                    />
                                )}
                            </View>
                        )}
                        {floatShort > 0n && (
                            <InlineNotice
                                tone="warning"
                                text={`Keep ${formatFeeAmount(floatShort)} more here to reject an announcement later.`}
                                testID="operation-float-short"
                            />
                        )}
                    </ScrollView>
                    {/* Pinned: what stands in the way, right above the actions it stops. */}
                    <ScreenFooter testID="operation-footer">
                        {failed && !review && (
                            <InlineNotice
                                tone="error"
                                text="Could not refresh the account. Tap Review to try again."
                                testID="operation-stale"
                            />
                        )}
                        {step.error && !review && (
                            <InlineNotice
                                tone={step.errorTone}
                                text={step.error}
                                testID="operation-error"
                            />
                        )}
                        {settling && (
                            <InlineNotice
                                tone="info"
                                text={settlingWords([settling])}
                                testID="operation-settling"
                            />
                        )}
                        {/* A repeat wraps the call in batch_all, which a give-up already is. */}
                        {step.repeatable !== null &&
                            params.op !== 'give-up-proxy' &&
                            !review &&
                            operation !== null &&
                            JSON.stringify(step.repeatable) === JSON.stringify(operation) && (
                                <AppButton
                                    variant="neutral"
                                    label="Open a second one"
                                    disabled={busy}
                                    onPress={() => void step.repeat()}
                                    testID="operation-repeat"
                                />
                            )}
                        {review && routeFace.kind === 'choose' ? (
                            // More than one live way and no default stands: the slide is
                            // the "Choose signer" button; a removed default says why.
                            <>
                                {routeFace.reason !== null && (
                                    <View style={s.routeReason}>
                                        <Text style={s.routeReasonText}>{routeFace.reason}</Text>
                                    </View>
                                )}
                                <AppButton
                                    variant="accent"
                                    label="Choose signer"
                                    disabled={busy}
                                    onPress={() => setRouteSheet(true)}
                                    testID="operation-choose-route"
                                />
                            </>
                        ) : review ? (
                            <>
                                {/* Above the slide, so the slide never moves as these come and go. */}
                                {status === 'signing' &&
                                    !step.checking &&
                                    signer?.source === 'ledger' && (
                                        <AppButton
                                            variant="neutral"
                                            label="Cancel"
                                            onPress={cancel}
                                            testID="operation-cancel"
                                        />
                                    )}
                                <SwipeToConfirm
                                    testID="operation-sign"
                                    onConfirm={confirm}
                                    {...(routeFace.kind === 'slider' && routeFace.icon
                                        ? {
                                              trailingAction: {
                                                  onPress: () => setRouteSheet(true),
                                                  accessibilityLabel: 'Change signer',
                                                  disabled: status !== null || settling !== null,
                                                  testID: 'operation-route-icon',
                                              },
                                          }
                                        : {})}
                                    status={
                                        status === null
                                            ? 'idle'
                                            : status === 'signing'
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
                                    resetToken={`${String(step.reading)}:${swipeReset}`}
                                    colors={colors}
                                />
                            </>
                        ) : step.routeChoice ? (
                            // The plan stopped at the route choice: the chooser is
                            // the way on — live branches to pick, or the diagnostic tree.
                            <AppButton
                                variant={step.routeChoice.face === 'choose' ? 'accent' : 'neutral'}
                                label={
                                    step.routeChoice.face === 'choose'
                                        ? 'Choose signer'
                                        : 'Routes unavailable'
                                }
                                disabled={busy}
                                onPress={() => setRouteSheet(true)}
                                testID="operation-choose-route"
                            />
                        ) : (
                            <AppButton
                                variant="accent"
                                label={step.reading ? 'Checking…' : 'Review'}
                                disabled={busy || settling !== null || operation === null}
                                onPress={() => void prepare()}
                                testID="operation-review"
                            />
                        )}
                    </ScreenFooter>
                </KeyboardAvoidingView>
            )}
            {granted && risks.length > 0 && (
                <RedGrantSheet
                    visible={redSheet}
                    typeName={granted.proxyType}
                    delegateLabel={labelOf(granted.delegate)}
                    risks={risks}
                    onConfirm={() => void sign()}
                    onClose={() => {
                        setRedSheet(false);
                        setSwipeReset(value => value + 1);
                    }}
                />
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
                    onRetry={() => void prepare()}
                    onUse={result =>
                        routeUse(result, picked => {
                            setRoutePick(picked.prefix);
                            void prepare(picked.route.hops);
                        })
                    }
                    testID="operation-route-chooser"
                />
            )}
        </ScreenWrapper>
    );
}

/** Whether a delegate among those removed has an announcement open, on the head or finalized. */
async function announcingNow(address: string, removed: readonly ProxyTriple[]) {
    const client = getActiveSubtensorClient();
    const [head, finalized] = await Promise.all([
        client.getHeadBlockHash(),
        client.getFinalizedBlockHash(),
    ]);
    const views = await Promise.all(
        [head, finalized].map(
            async hash =>
                (await readAccountProxyState(client, address, await client.pinnedStateReader(hash)))
                    .openAnnouncementsBy
        )
    );
    return views.some(openBy => announcingDelegates(openBy, removed).length > 0);
}

/** The account's proxy relations on the best head and on the last finalized block. */
async function readRelationsNow(address: string) {
    const client = getActiveSubtensorClient();
    const [head, finalized] = await Promise.all([
        client.getHeadBlockHash(),
        client.getFinalizedBlockHash(),
    ]);
    const account = publicKeyOf(address);
    return Promise.all(
        [head, finalized].map(async hash => {
            const lists = await readProxies(await client.pinnedStateReader(hash), [account]);
            return lists.get(account)?.relations ?? [];
        })
    );
}

function useKillReadiness(
    address: string | undefined,
    data: AccountProxyState | null,
    planRoute: ReturnType<typeof useAccountSigning>['planRoute'],
    wallets: readonly StoredWallet[]
) {
    const [state, setState] = useState<{
        meta: KillCheck['meta'];
        blocks: KillBlock[] | null;
        announcement: KillCheck['announcement'];
        failed: boolean;
    }>({ meta: null, blocks: null, announcement: null, failed: false });
    const [token, setToken] = useState(0);
    const walletsRef = useRef(wallets);
    walletsRef.current = wallets;
    useEffect(() => {
        if (!address || !data) return;
        let active = true;
        setState({ meta: null, blocks: null, announcement: null, failed: false });
        checkKill(address, planRoute, walletsRef.current)
            .then(result => {
                if (active) setState({ ...result, failed: false });
            })
            .catch(error => {
                console.warn('[AccountOperation] could not check the pure proxy:', error);
                if (active)
                    setState({ meta: null, blocks: null, announcement: null, failed: true });
            });
        return () => {
            active = false;
        };
    }, [address, data, planRoute, token]);
    const retry = useCallback(() => setToken(value => value + 1), []);
    return { ...state, retry };
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        flex: { flex: 1 },
        content: { gap: layout.sectionGap },
        section: { gap: spacing.sm },
        // Blocks parted by a dotted line keep the page's own gap on both sides of it.
        blocks: { gap: layout.sectionGap },
        fields: { gap: spacing.md },
        // Who pays whose fees, as one line with each account's mark: the page's subject.
        sentence: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
        sentenceWords: { ...textStyles(colors).bodyLarge, color: colors.text.primary },
        empty: textStyles(colors).caption,
        routeReason: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
        },
        routeReasonText: textStyles(colors).caption,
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
