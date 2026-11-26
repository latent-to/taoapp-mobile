/**
 * A site asks this app to sign a transaction it built.
 *
 * Nothing is shown before the request has been held to the live chain — this network, its
 * current runtime, a canonical checkpoint, an era that has not run out — and the call has
 * been read against this chain's own metadata. What fails is refused in words; what passes
 * is drawn as what it will do, and signing takes the swipe — then the fresh check App Lock's
 * "Confirm transactions" asks of a key here, or a Ledger's own approval on its device.
 *
 * An account without its key here signs for the site through a route: for the account
 * the request names, while the session grants it. A route that signs at once, through a
 * key in this app, hands the site the whole wrapped transaction to send (`signedTransaction`);
 * a site that cannot take one is refused in words. A route that waits for approvals or a
 * delay cannot answer in time: TAOApp starts it, and tells the site so — only a call that
 * may run late. The answer to each request is the route's own, by what the request can
 * take back;
 * a shielded flow never goes through a route; nothing is signed, booked or started once
 * the site stopped waiting.
 */
import { SIGN_WORDS, routeSlideWords } from '@/src/lib/route-words';
import { accountLabelOf, accountNameOf } from '@/src/lib/account-label';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Text, StyleSheet, View } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { DAPP_SHEET_OWNER } from './dapp-sheet-owner';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { siteDirectIssue, siteRoutedIssue } from '@/src/lib/walletconnect/site-slider-words';
import { AccountBadge } from '@/src/components/ui/AccountBadge';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { siteRelationsToken } from '@/src/backendless/site-sessions';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { AppButton } from '@/src/components/ui/AppButton';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useToast } from '@/src/contexts/ToastContext';
import { useWallet } from '@/src/hooks/useWallet';
import { isSameAccount } from '@/src/lib/address-format';
import { getNetworkDisplayName } from '@/src/lib/network-name';
import {
    dropSiteCreations,
    keepSiteCreations,
    signSiteCreations,
    type SiteCreations,
} from '@/src/lib/site-creations';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import type { CallStructure, DecodedCall } from '@/src/lib/subtensor-call-decoder';
import { dangersIn } from '@/src/lib/walletconnect/dangerous-calls';
import { raoToTaoString } from '@/src/lib/swap/amount';
import {
    REQUEST_REFUSED,
    STARTED_IN_APP_CODE,
    STARTED_IN_APP_DATA,
    startedInAppData,
    genesisMatchesChain,
    parseSignTransactionParams,
    promptSiteName,
    siteIdentity,
} from '@/src/lib/walletconnect/dapp-protocol';
import {
    claimSigning,
    dappRequestStillWaiting,
    fromBrowserOnThisPhone,
    isBeingSigned,
    liveSessionAddresses,
    refuseDappRequest,
    respondDappRequest,
    type DappRequestItem,
} from '@/src/lib/walletconnect/dapp-wallet-service';
import {
    isInAppSource,
    payloadSpecVersion,
    type StoredWallet,
    type TransactionPayload,
} from '@/src/types/wallet';
import { sheetPushMs, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { countdownText, deliveryToast } from './dapp-format';
import { signingFailureText } from '@/src/lib/walletconnect/site-authentication';
import { DappSiteHeader } from './DappSiteHeader';
import { SheetBlocks } from '@/src/components/ui/SheetBlocks';
import { DecodedCallView } from '@/src/components/call/DecodedCallView';
import { useRouteChooserParts } from '@/src/components/proxy/RouteChooserSheet';
import { useRouteDraft, walletByKey } from '@/src/hooks/useRouteDraft';
import { signingPick, useRouteUse } from '@/src/hooks/useRouteUse';
import { HelpHint } from '@/src/components/ui/HelpHint';
import Animated, { SlideInRight } from 'react-native-reanimated';
import { SheetTitle } from '@/src/components/ui/SheetTitle';
import {
    CostRowLine,
    DetailsDisclosure,
    DetailsGroup,
    DetailsRow,
} from '@/src/components/swap/DetailsGroup';
import { CallFace } from '@/src/components/call/CallFace';
import { summarizeCall, summaryTitle } from '@/src/lib/call-summary';
import { callTitle } from '@/src/components/call/call-format';
import { usePendingTransactions } from '@/src/contexts/PendingTransactionsContext';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import { useSigningRoute } from '@/src/hooks/useSigningRoute';
import { publicKeyOf, type PublicKeyHex } from '@/src/lib/proxy-relations';
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import {
    routeAnnounceWait,
    routedRefusalSentence,
    routedRefusalWord,
    signingRouteModeOf,
    siteRouteFlowRefusal,
    siteRoutedCallRefusal,
    siteRouteWaitsSentence,
} from '@/src/lib/signing-route';
import { ROUTE_UNREAD_SENTENCE } from '@/src/lib/route-words';
import {
    AccountSettlingError,
    transactionValidityFromPayload,
    type PendingTransaction,
} from '@/src/lib/pending-transactions';
import {
    SITE_STOPPED_WAITING,
    SITE_STOPPED_WAITING_START,
    routedSubmissionRefusal,
    type RoutedRefusal,
} from '@/src/lib/routed-signing';
import { isValidLedgerAccountDescriptor } from '@/src/lib/ledger-account';
import { ledgerProgressLabel, type LedgerProgress } from '@/src/types/ledger';
import { encodedCall } from '@/src/lib/subtensor-call-encoder';
import { routeCostRows } from '@/src/lib/route-cost-rows';
import type { TransactionStory } from '@/src/lib/transaction-copy';
import {
    LEDGER_SITE_WST_REFUSAL,
    SHIELD_ROUTED_REFUSAL,
    SITE_BUSY,
    SITE_DECLINED,
    SITE_EXPIRY_MARGIN_SECONDS,
    STARTED_IN_APP,
    siteEraPeriod,
    siteRefusalMessage,
    siteRequestStanding,
    siteRouteAnswer,
    LEDGER_NOT_CONNECTED,
} from '@/src/lib/walletconnect/site-signers';
import { attemptLine, transactionStepLabel } from '@/src/lib/transaction-copy';
import type { DirectSigningStatus } from '@/src/hooks/useDirectSigning';
import type { TransactionMethod } from '@/src/types/wallet';

/** The site built its call for a runtime the chain has left: it builds it again. */
const RUNTIME_CHANGED = 'The chain runtime changed. Ask the site for a fresh transaction.';

/** A routed account's refusal the site can act on: it reaches the site as it is (§7.3). */
class SiteActionableRefusal extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'SiteActionableRefusal';
    }
}
/** Subtensor's block time. Only the countdown reads it; the chain decides expiry. */
const BLOCK_SECONDS = 12;
/** Below this, a signature could not reach the chain before the era ends. */
const MIN_SECONDS_LEFT = 15;
const MS_PER_SECOND = 1000;
/** Past the cutoff, before or after Face ID: nothing is sent, the site is told to ask again. */
const TOO_LATE_TO_SIGN = 'Too late to sign: the transaction would expire. Ask the site again.';

type Phase =
    | { status: 'checking' }
    | { status: 'refused'; message: string; site?: string }
    | {
          status: 'ready';
          signer: StoredWallet;
          payload: TransactionPayload;
          call: DecodedCall;
          /** The same call read by type, for its face; null if unreadable (named by title). */
          structure: CallStructure | null;
          /** When the window closes, on this phone's clock. */
          endsAt: number;
          /**
           * The key account's route door: the request carries wST (the standard
           * `withSignedTransaction`), on a call a route may carry — the chooser may be
           * opened, the own key stays the default.
           */
          door: boolean;
      }
    /** An account without its key here: signed for through a route. */
    | {
          status: 'routed';
          target: StoredWallet;
          payload: TransactionPayload;
          call: DecodedCall;
          /** The site's own call, by its bytes: the route wraps it, it is never rebuilt. */
          intent: TransactionMethod;
          /** The same call read by type, for whether it may run late; null if unreadable. */
          structure: CallStructure | null;
      };

/**
 * A site's call on its review: its face when it is read by type, with the dangers in it above;
 * the call read out whole under "More details", open whenever the face cannot say all of it.
 * Read by name only otherwise — a call the typed reader cannot read is refused nothing new.
 */
function SiteCall({
    call,
    structure,
    runsAs,
    labelOf,
    nameOf,
}: {
    call: DecodedCall;
    structure: CallStructure | null;
    runsAs: string;
    labelOf: (key: PublicKeyHex) => string;
    nameOf: (account: string) => string | null;
}) {
    const summary = useMemo(
        () => (structure ? summarizeCall(structure, runsAs) : null),
        [structure, runsAs]
    );
    const { colors } = useTheme();
    const [open, setOpen] = useState<boolean | null>(null);
    if (!summary) {
        return (
            <View style={styles(colors).call}>
                {dangersIn(call).map(danger => (
                    <InlineNotice
                        key={danger.help}
                        tone="error"
                        text={danger.text}
                        helpTopic={danger.help}
                        testID={`dapp-tx-danger-${danger.help}`}
                    />
                ))}
                <DecodedCallView call={call} nameOf={nameOf} />
            </View>
        );
    }
    const shown = open ?? !summary.complete;
    return (
        <View style={styles(colors).call}>
            <CallFace
                summary={summary}
                labelOf={labelOf}
                dangers={dangersIn(call)}
                // The account row above is the account it runs as.
                runsAsAbove
                testID="dapp-tx-face"
            />
            <DetailsDisclosure
                expanded={shown}
                onToggle={() => setOpen(!shown)}
                testID="dapp-tx-call-details"
            />
            {shown && <DecodedCallView call={call} nameOf={nameOf} />}
        </View>
    );
}

/** What an expired request says above its slider, whose word is only "Expired". */

export function DappTransactionSheet({ item }: { item: DappRequestItem }) {
    const { colors } = useTheme();
    const { wallets, signPayloadForSite, signSitePayloadOnLedger } = useWallet();
    const { signRoute, signRouteForSite } = useAccountSigning();
    const { resolveNow } = usePendingTransactions();
    // Where a route started in the app stands, for the slider's words.
    const [routeStatus, setRouteStatus] = useState<DirectSigningStatus | null>(null);
    const { profile } = useNetwork();
    const proxyMarks = useProxyMarks(siteRelationsToken([item.chainId], profile.caip2));
    const { showToast } = useToast();
    const [phase, setPhase] = useState<Phase>({ status: 'checking' });
    const [signing, setSigning] = useState(false);
    // The BLE ritual lives inside this sheet: where the device stands, and its cancel.
    const [ledgerProgress, setLedgerProgress] = useState<LedgerProgress | null>(null);
    const ledgerAbort = useRef<AbortController | null>(null);
    useEffect(
        () => () => {
            ledgerAbort.current?.abort();
        },
        []
    );
    const [attempt, setAttempt] = useState(0);
    const [now, setNow] = useState(Date.now());
    const answered = useRef(false);
    const signingRef = useRef(false);
    const site = siteIdentity(item.peer.url, item.verify);

    useEffect(() => {
        let active = true;
        // Checked again on a network switch: the review must be of the chain in front of it.
        setPhase({ status: 'checking' });
        (async () => {
            // Asked of an account that signs through a route: what the site is told is narrowed.
            let routedAsk = false;
            try {
                const { address, payload, shield } = parseSignTransactionParams(item.params);
                if (!liveSessionAddresses(item).some(entry => isSameAccount(entry, address))) {
                    throw new Error('This account is not connected to the site.');
                }
                if (
                    !genesisMatchesChain(payload.genesisHash, item.chainId) ||
                    payload.genesisHash.toLowerCase() !== profile.expectedGenesisHash.toLowerCase()
                ) {
                    throw new Error('This transaction is for a different network.');
                }
                const signer = wallets.find(wallet => isSameAccount(wallet.address, address));
                const client = getActiveSubtensorClient();
                // Without its key here, through a route. The site's nonce and era are not
                // used — the route's own are — so only its network and runtime are held to it.
                if (signer?.source === 'viewonly') {
                    routedAsk = true;
                    // Before anything is read or planned: a flow the site will shield is
                    // answered at once — a route never goes under MEV Shield.
                    if (shield) throw new SiteActionableRefusal(SHIELD_ROUTED_REFUSAL);
                    // Read by the runtime the site built it for, which the node's own runtime,
                    // read beside them, must be — or nothing is shown.
                    const spec = payloadSpecVersion(payload);
                    const [runtime, shown, structure] = await Promise.allSettled([
                        client.getRuntimeVersion(),
                        client.decodeCallHex(payload.method, spec),
                        client.readCallHex(payload.method, spec).catch(() => null),
                    ]);
                    if (!active) return;
                    // The runtime first: a payload for another one is said as such, never as a
                    // metadata error from reading it.
                    if (runtime.status === 'rejected') throw runtime.reason;
                    if (runtime.value.specVersion !== spec) {
                        throw new SiteActionableRefusal(RUNTIME_CHANGED);
                    }
                    if (shown.status === 'rejected') throw shown.reason;
                    const decoded = shown.value;
                    const typed = structure.status === 'fulfilled' ? structure.value : null;
                    // Read by type too: the rules below judge what it carries (whether it may run late, the shield).
                    if (decoded.status !== 'decoded' || typed?.status !== 'read') {
                        throw new Error('This transaction could not be read, so it is not signed.');
                    }
                    // The shield's own call, anywhere in it: never through a route — inside a
                    // proxy its transaction is never decrypted, and the fee is lost. An account's
                    // control is removed only in the app, where its guards run (§10.4).
                    const refusal =
                        decoded.call.pallet === 'MevShield'
                            ? SHIELD_ROUTED_REFUSAL
                            : siteRoutedCallRefusal(typed.call);
                    if (refusal) throw new SiteActionableRefusal(refusal);
                    setPhase({
                        status: 'routed',
                        target: signer,
                        payload,
                        call: decoded.call,
                        intent: encodedCall(payload.method),
                        structure: typed?.status === 'read' ? typed.call : null,
                    });
                    return;
                }
                if (signer?.source === 'ledger') {
                    // A Ledger signs on its device, once its device is named by a
                    // connection made from its own account.
                    if (
                        !isValidLedgerAccountDescriptor(signer.ledger, signer.address) ||
                        !signer.ledger?.deviceId
                    ) {
                        throw new Error(LEDGER_NOT_CONNECTED);
                    }
                    // The device signs only its own metadata digest (mode1), never a site's
                    // mode0 bytes: the answer is the rebuilt transaction, which the site must
                    // ask to get back.
                    if (payload.withSignedTransaction !== true) {
                        throw new Error(LEDGER_SITE_WST_REFUSAL);
                    }
                } else if (!signer || !isInAppSource(signer.source)) {
                    throw new Error('This account is not on this device.');
                }
                // Read by the runtime the site built it for, which the payload check beside them
                // holds to the node's own.
                const spec = payloadSpecVersion(payload);
                const [held, shown, structure] = await Promise.allSettled([
                    client.checkExternalPayloadCurrent(payload),
                    client.decodeCallHex(payload.method, spec),
                    client.readCallHex(payload.method, spec).catch(() => null),
                ]);
                if (!active) return;
                // Its standing first: a payload for another runtime says so, not how its call
                // failed to read.
                if (held.status === 'rejected') throw held.reason;
                if (shown.status === 'rejected') throw shown.reason;
                const standing = held.value;
                const decoded = shown.value;
                // What cannot be read is not signed. The call is read against the chain's own
                // metadata, so an honest site never sends one; one that cannot be read is
                // garbage the chain would refuse, or built to hide what it does.
                if (decoded.status !== 'decoded') {
                    throw new Error('This transaction could not be read, so it is not signed.');
                }
                const typed =
                    structure.status === 'fulfilled' && structure.value?.status === 'read'
                        ? structure.value.call
                        : null;
                // The route door: only with wST (`withSignedTransaction`), on a call a
                // route may carry — never a shielded flow or an account's control (§10.4).
                const door =
                    payload.withSignedTransaction === true &&
                    !shield &&
                    decoded.call.pallet !== 'MevShield' &&
                    typed !== null &&
                    siteRoutedCallRefusal(typed) === null;
                if (!active) return;
                setPhase({
                    status: 'ready',
                    signer,
                    payload,
                    call: decoded.call,
                    structure: typed,
                    endsAt:
                        Date.now() +
                        (standing.deathBlock - standing.currentBlock) *
                            BLOCK_SECONDS *
                            MS_PER_SECOND,
                    door,
                });
            } catch (error) {
                if (!active) return;
                const message =
                    error instanceof Error ? error.message : 'The request is malformed.';
                setPhase({
                    status: 'refused',
                    message,
                    // A routed account's reason stays in the app unless the site can act on it.
                    ...(routedAsk
                        ? { site: error instanceof SiteActionableRefusal ? message : SITE_DECLINED }
                        : {}),
                });
            }
        })();
        return () => {
            active = false;
        };
        // One check per request and network; the wallets list is read at the moment it is made.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [item.id, profile.expectedGenesisHash]);

    useEffect(() => {
        if (phase.status !== 'ready' && phase.status !== 'routed') return;
        const timer = setInterval(() => setNow(Date.now()), MS_PER_SECOND);
        return () => clearInterval(timer);
    }, [phase.status]);
    // Told once a signature for this account failed on an earlier one still settling: a Reject
    // then tells the site the account is busy, not merely declined.
    const [busy, setBusy] = useState(false);
    // What the last slide was refused for, while the sheet stays: the slider's word and the
    // sentence above it, until the route is picked again or another slide starts. A change the
    // route re-reads by itself says nothing — the route is read again.
    const [slideRefusal, setSlideRefusal] = useState<{
        word: string;
        sentence: string;
        pick: string | null;
    } | null>(null);
    // The route choice, a view of this sheet in place of the request.
    const [routeView, setRouteView] = useState(false);
    // ── Through a route ──
    const routedPhase = phase.status === 'routed' ? phase : null;
    // The key account's route door: the same chooser over the same plan, by choice only.
    const doorHost = phase.status === 'ready' && phase.door ? phase : null;
    // Only a request with routes to choose among keeps the view: any other closes it.
    useEffect(() => {
        if (phase.status !== 'routed' && !(phase.status === 'ready' && phase.door)) {
            setRouteView(false);
        }
    }, [phase]);
    // The expiry closes the chooser — nothing is choosable for a request gone cold.
    const routeViewExpired =
        (routedPhase !== null || doorHost !== null) &&
        item.expiryTimestamp !== null &&
        now > (item.expiryTimestamp - SITE_EXPIRY_MARGIN_SECONDS) * MS_PER_SECOND;
    useEffect(() => {
        if (routeViewExpired && routeView) setRouteView(false);
    }, [routeViewExpired, routeView]);

    const labelOf = useMemo(() => accountLabelOf(wallets), [wallets]);
    const nameOf = useMemo(() => accountNameOf(wallets), [wallets]);
    const structure = routedPhase?.structure ?? doorHost?.structure ?? null;
    const acceptsSigned = (routedPhase ?? doorHost)?.payload.withSignedTransaction === true;
    const refuseRoute = useCallback(
        (candidate: ResolvedRoute) => siteRouteFlowRefusal(candidate, structure, acceptsSigned),
        [structure, acceptsSigned]
    );
    const doorIntent = useMemo(
        () => (doorHost ? encodedCall(doorHost.payload.method) : null),
        [doorHost]
    );
    const route = useSigningRoute({
        account: routedPhase?.target ?? doorHost?.signer ?? null,
        intent: routedPhase?.intent ?? doorIntent,
        // What the site's call spends the chain judges; the route's fees and deposits are
        // checked here.
        intentSpendRao: 0n,
        enabled: routedPhase !== null || doorHost !== null,
        refuse: refuseRoute,
        // The own key stays the site's default: routed signing by explicit choice only.
        ownKeyDefault: doorHost !== null,
        verb: 'sign this',
        labelOf,
    });
    const routeAccount = (routedPhase?.target ?? doorHost?.signer ?? null)?.address ?? null;
    const routeTarget = routeAccount ? publicKeyOf(routeAccount) : null;
    const walletOf = useMemo(() => walletByKey(wallets), [wallets]);
    const routeUse = useRouteUse(routeAccount);
    const routeDraft = useRouteDraft({
        host: 'signing',
        fold: route.fold,
        routes: route.routes,
        stored: route.stored,
        // The door signs with the own key until a route is picked: it opens on that, never on a
        // stored default the site's request does not take.
        chosen:
            route.chosenPrefix ??
            (doorHost !== null ? [] : route.defaultLive ? (route.stored?.prefix ?? null) : null),
        picked: route.chosenPrefix,
        repeat: route.repeatHops,
        ownKey: doorHost !== null,
        refuse: refuseRoute,
        verb: 'sign this',
        labelOf,
        thresholdOf: route.thresholdOf,
        accountKindOf: route.accountKindOf,
        openToken: routeView,
        open: routeView,
    });
    // While a route is chosen the clock is said twice, not every second: a minute left, then 15 s.
    const routeSecondsLeft =
        item.expiryTimestamp === null
            ? null
            : ((item.expiryTimestamp - SITE_EXPIRY_MARGIN_SECONDS) * MS_PER_SECOND - now) /
              MS_PER_SECOND;
    const countdownSaid = useRef<number | null>(null);
    useEffect(() => {
        if (!routeView || routeSecondsLeft === null) {
            countdownSaid.current = null;
            return;
        }
        const mark = routeSecondsLeft <= 15 ? 15 : routeSecondsLeft <= 60 ? 60 : null;
        if (mark === null || countdownSaid.current === mark) return;
        // Opened already past the minute: said at 15 s. Past 15 s there is no later mark: said now.
        if (countdownSaid.current === null && mark === 60 && routeSecondsLeft < mark - 1) {
            countdownSaid.current = mark;
            return;
        }
        countdownSaid.current = mark;
        // The seconds as they are: 15 when the mark is crossed, fewer when opened past it.
        const seconds = Math.max(1, Math.ceil(routeSecondsLeft));
        AccessibilityInfo.announceForAccessibility(
            mark === 60
                ? 'The site’s request expires in a minute'
                : `The site’s request expires in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
        );
    }, [routeView, routeSecondsLeft]);
    const chooserParts = useRouteChooserParts({
        visible: routeView,
        onClose: () => setRouteView(false),
        draft: routeDraft,
        target: routeTarget ?? '',
        labelOf,
        walletOf,
        proxyMarkOf: proxyMarks,
        onUse: result => routeUse(result, signingPick(route)),
        onRetry: route.retry,
        failed: route.failed,
        disabled: signing,
        testID: 'dapp-tx-route-choice',
    });
    // The door's pick turns the request routed, through the very same machinery; picking the
    // own key (or nothing) keeps the plain review and the site's own nonce series.
    const routed =
        routedPhase ??
        (doorHost && doorIntent && (route.chosenHops?.length ?? 0) > 0
            ? {
                  target: doorHost.signer,
                  payload: doorHost.payload,
                  call: doorHost.call,
                  intent: doorIntent,
                  structure: doorHost.structure,
              }
            : null);
    const routedPlan = routed && route.result?.ok ? route.result.plan : null;
    const shownPlan = routed && route.shown?.ok ? route.shown.plan : null;
    const taken = route.takenRoute;
    // What to do with the site's transaction, from the route the plan took.
    const flowRefusal = taken ? siteRouteFlowRefusal(taken, structure, acceptsSigned) : null;
    const runtimeChanged =
        routed !== null &&
        routedPlan !== null &&
        routedPlan.specVersion !== payloadSpecVersion(routed.payload);
    const answer = !routed
        ? null
        : siteRouteAnswer({
              shield: false,
              flowRefusal,
              // What the site can act on: build the transaction again, or wait.
              refusalForSite: runtimeChanged
                  ? RUNTIME_CHANGED
                  : route.result && !route.result.ok && route.result.refusal.kind === 'in-flight'
                    ? SITE_BUSY
                    : null,
              reading: route.loading,
              refusal:
                  // The site's bytes mean its own runtime's call: planned on another, they are
                  // not what is shown (a review read again after an upgrade).
                  runtimeChanged
                      ? RUNTIME_CHANGED
                      : route.result && !route.result.ok
                        ? routedRefusalSentence(route.result.refusal, labelOf, route.result.routes)
                        : route.failed
                          ? `${ROUTE_UNREAD_SENTENCE}.`
                          : null,
              mode: routedPlan ? signingRouteModeOf(routedPlan.route) : null,
              withSignedTransaction: routed.payload.withSignedTransaction === true,
          });
    const routeRefusal = answer?.kind === 'refuse' ? answer.text : null;
    // The request acts for the account it names, while the session still grants it.
    const actsFor = useCallback(
        () =>
            routed &&
            liveSessionAddresses(item).some(entry => isSameAccount(entry, routed.target.address))
                ? routed.target.address
                : null,
        [routed, item]
    );
    const siteRecord = useMemo(() => {
        if (!routed) return null;
        // "add stake for Treasury, asked by app.tao.app": the call for the account, and who asked.
        const asker = site.confirmed ? site.host : 'a site';
        const what = routed.structure
            ? summaryTitle(summarizeCall(routed.structure, routed.target.address))
            : callTitle(routed.call.call);
        const to = `${what.toLowerCase()} for ${routed.target.label}`;
        const story: TransactionStory = { kind: 'site', amount: null, from: asker, to };
        return {
            story,
            journal: {
                kind: 'site' as const,
                summary: {
                    operation: 'site',
                    sourceLabel: asker,
                    destLabel: to,
                    amountRao: null,
                    outputRao: null,
                },
            },
        };
    }, [routed, site.confirmed, site.host]);

    const close = useCallback(() => {
        if (answered.current || signingRef.current || isBeingSigned(item)) return;
        answered.current = true;
        // A routed account's reason stays in the app (`siteRefusalMessage`); a plain reject is the
        // rejection every request gets.
        const message =
            phase.status === 'refused'
                ? (phase.site ?? phase.message)
                : routed
                  ? (siteRefusalMessage(answer) ?? (busy ? SITE_BUSY : undefined))
                  : null;
        void refuseDappRequest(
            item,
            message != null ? { code: REQUEST_REFUSED, message } : undefined
        );
    }, [item, phase, routed, answer, busy]);

    // Where the site's request stands: nothing is signed, booked or started once it has gone.
    const routedStanding = siteRequestStanding({
        expiryTimestamp: item.expiryTimestamp,
        nowMs: now,
        stillWaiting: true,
    });
    const siteStillWaits = useCallback(
        async () =>
            siteRequestStanding({
                expiryTimestamp: item.expiryTimestamp,
                nowMs: Date.now(),
                stillWaiting: await dappRequestStillWaiting(item),
            }) === 'open',
        [item]
    );
    const failRouted = useCallback(
        (error: unknown) => {
            setAttempt(value => value + 1);
            if (error instanceof AccountSettlingError) setBusy(true);
            const text = routedSubmissionRefusal(error)?.sentence ?? signingFailureText(error);
            if (text) showToast(text, { type: 'error' });
        },
        [showToast]
    );

    /** The route's leaf signs for the site: its key in this app, or its Ledger. */
    const signLeafForSite = useCallback(
        async (leaf: StoredWallet, payload: TransactionPayload) => {
            if (leaf.source !== 'ledger') {
                return signPayloadForSite(
                    leaf.address,
                    payload,
                    `Sign for ${promptSiteName(site)}`
                );
            }
            const controller = new AbortController();
            ledgerAbort.current?.abort();
            ledgerAbort.current = controller;
            setLedgerProgress(null);
            try {
                return await signSitePayloadOnLedger(
                    leaf.address,
                    payload,
                    `Sign for ${promptSiteName(site)}`,
                    { signal: controller.signal, onProgress: setLedgerProgress }
                );
            } finally {
                if (ledgerAbort.current === controller) ledgerAbort.current = null;
                setLedgerProgress(null);
            }
        },
        [signPayloadForSite, signSitePayloadOnLedger, site]
    );

    /** A route that signs at once: the site gets the whole wrapped transaction to send. */
    const routePick = route.selectedKey ?? null;
    const lastMove = useRef<string | null>(null);
    const tellRefusal = useCallback(
        (refusal: RoutedRefusal, routes?: readonly ResolvedRoute[]) => {
            // Moved under the review: the route is read again and says the rest itself — and
            // the same move met again on the next slide is said after all.
            const moved = refusal.kind === 'conditions-changed' || refusal.kind === 'chosen-gone';
            const key = `${refusal.kind}|${routePick ?? ''}`;
            if (moved && lastMove.current !== key) {
                lastMove.current = key;
                return;
            }
            lastMove.current = null;
            setSlideRefusal({
                // The route the line shows decides, as it does on Send and Swap.
                word: routedRefusalWord(refusal, labelOf, routes),
                sentence: routedRefusalSentence(refusal, labelOf, routes),
                pick: routePick,
            });
        },
        [labelOf, routePick]
    );
    // Another route picked is another slide: the last refusal goes with the old one.
    const shownRefusal =
        slideRefusal !== null && slideRefusal.pick === routePick ? slideRefusal : null;
    const confirmRouted = useCallback(async () => {
        if (!routed || !routedPlan || !siteRecord || answered.current || signingRef.current) {
            return;
        }
        const release = claimSigning(item);
        if (!release) return;
        signingRef.current = true;
        setSigning(true);
        // Busy is what the last attempt met: a new one starts clear.
        setBusy(false);
        setSlideRefusal(null);
        // A pure the site's call creates is kept before it is signed (§10.7).
        let creations: SiteCreations | null = null;
        let given = false;
        try {
            if (!(await siteStillWaits())) throw new Error(SITE_STOPPED_WAITING);
            creations = await keepSiteCreations(getActiveSubtensorClient(), {
                callHex: routed.payload.method,
                origin: routed.target.address,
            });
            const outcome = await signRouteForSite({
                request: {
                    target: routed.target.address,
                    intent: routed.intent,
                    preference: null,
                    intentSpendRao: 0n,
                    chosen: routedPlan.route.hops,
                },
                reviewed: routedPlan,
                journal: siteRecord.journal,
                siteRuntime: {
                    specVersion: payloadSpecVersion(routed.payload),
                    transactionVersion: Number(BigInt(routed.payload.transactionVersion)),
                    eraPeriod: siteEraPeriod(routed.payload.era),
                },
                stillWaiting: siteStillWaits,
                actsFor,
                // The leaf's own key or its Ledger, with a fresh check naming the site.
                signForSite: payload => signLeafForSite(routedPlan.leaf, payload),
            });
            if (!outcome.ok) {
                await dropSiteCreations(creations);
                setAttempt(value => value + 1);
                if (outcome.refusal.kind === 'in-flight') setBusy(true);
                tellRefusal(outcome.refusal, outcome.routes);
                route.retry();
                return;
            }
            const { entry } = outcome;
            if (entry.signedValidity) {
                await signSiteCreations(creations, {
                    extrinsicHash: entry.extrinsicHash,
                    signedValidity: entry.signedValidity,
                    ...(entry.route ? { route: entry.route.layers } : {}),
                });
            }
            answered.current = true;
            given = true;
            const delivery = await respondDappRequest(item, {
                signature: outcome.signature,
                signedTransaction: outcome.signedExtrinsic,
            });
            if (delivery === 'gone') await dropSiteCreations(creations);
            const toast =
                delivery === 'gone'
                    ? {
                          // Signed, booked and journalled, never sent: it holds this account
                          // until its era ends, as anything signed does.
                          text: 'The site stopped waiting: the key that signed is free again once its signature expires.',
                          type: 'error' as const,
                      }
                    : deliveryToast(
                          delivery,
                          'Signed — the site sends it',
                          fromBrowserOnThisPhone(item)
                      );
            showToast(toast.text, { type: toast.type });
            // The journal follows it to its verdict, whoever sends it.
            void resolveNow();
        } catch (error) {
            if (!given) await dropSiteCreations(creations);
            failRouted(error);
        } finally {
            release();
            signingRef.current = false;
            setSigning(false);
        }
    }, [
        routed,
        routedPlan,
        siteRecord,
        item,
        signRouteForSite,
        actsFor,
        signLeafForSite,
        site,
        showToast,
        labelOf,
        route,
        resolveNow,
        siteStillWaits,
        failRouted,
        tellRefusal,
    ]);

    /**
     * A route that waits cannot answer in time: TAOApp starts it — opens the operation or
     * announces the call — and tells the site once it has left.
     */
    const startInApp = useCallback(async () => {
        if (!routed || !routedPlan || !siteRecord || answered.current || signingRef.current) {
            return;
        }
        const release = claimSigning(item);
        if (!release) return;
        signingRef.current = true;
        setSigning(true);
        setSlideRefusal(null);
        let told = false;
        // What left this phone: the site follows it on chain by its hash, in its blocks.
        let sent: PendingTransaction | null = null;
        const tell = () => {
            if (told) return;
            told = true;
            answered.current = true;
            // Information, not a refusal: the site stops waiting for a signature (4002).
            void refuseDappRequest(item, {
                code: STARTED_IN_APP_CODE,
                message: STARTED_IN_APP,
                data: sent?.signedValidity
                    ? startedInAppData({
                          extrinsicHash: sent.extrinsicHash,
                          signedValidity: sent.signedValidity,
                      })
                    : { ...STARTED_IN_APP_DATA },
            });
        };
        setBusy(false);
        // A pure the site's call creates is kept before it is signed, from the very bytes the
        // leaf signs — what it waits on is the route's (§10.7).
        let creations: SiteCreations | null = null;
        let kept = false;
        try {
            // A site that stopped waiting gets nothing started for it.
            if (!(await siteStillWaits())) throw new Error(SITE_STOPPED_WAITING_START);
            const client = getActiveSubtensorClient();
            creations = await keepSiteCreations(client, {
                callHex: await client.encodeCallAsHex(routedPlan.route.stages[0].method),
                origin: routedPlan.leaf.address,
                announced: routedPlan.preimages.flatMap(entry =>
                    entry.ref.kind === 'announcement'
                        ? [{ callHash: entry.ref.callHash, callHex: entry.callHex }]
                        : []
                ),
            });
            const outcome = await signRoute({
                request: {
                    target: routed.target.address,
                    intent: routed.intent,
                    preference: null,
                    intentSpendRao: 0n,
                    chosen: routedPlan.route.hops,
                },
                reviewed: routedPlan,
                journal: siteRecord.journal,
                story: siteRecord.story,
                site: {
                    actsFor,
                    signAsLeaf: async payload => {
                        // No Face ID for a site that left while the route was read again.
                        if (!(await siteStillWaits())) {
                            throw new Error(SITE_STOPPED_WAITING_START);
                        }
                        const signed = await signLeafForSite(routedPlan.leaf, payload);
                        // The Face ID took time: the session must still grant the account,
                        // and the site must still wait — else nothing is sent.
                        if (actsFor() === null) {
                            throw new Error(
                                'The site no longer has this account. Nothing was sent.'
                            );
                        }
                        if (!(await siteStillWaits())) throw new Error(SITE_STOPPED_WAITING_START);
                        return signed.signedExtrinsic;
                    },
                },
                // Its signed identity is kept before anything is sent: once kept, it is
                // settled from the chain, whatever becomes of this sheet.
                beforePublish: async entry => {
                    if (creations && entry.signedValidity) {
                        await signSiteCreations(creations, {
                            extrinsicHash: entry.extrinsicHash,
                            signedValidity: entry.signedValidity,
                            ...(entry.route ? { route: entry.route.layers } : {}),
                        });
                        kept = true;
                    }
                    sent = entry;
                },
                // Told as soon as it has left: the sheet may be gone before its verdict.
                onStatus: status => {
                    setRouteStatus(status);
                    if (status === 'accepted' || status === 'verifying') tell();
                },
            });
            if (outcome.status === 'refused') {
                await dropSiteCreations(creations);
                if (told) return;
                setAttempt(value => value + 1);
                if (outcome.result.refusal.kind === 'in-flight') setBusy(true);
                tellRefusal(outcome.result.refusal, outcome.result.routes);
                route.retry();
                return;
            }
            tell();
        } catch (error) {
            // Signed and kept, it may have left: the chain says what became of it.
            if (!kept) await dropSiteCreations(creations);
            if (!told) failRouted(error);
        } finally {
            release();
            signingRef.current = false;
            setSigning(false);
            setRouteStatus(null);
        }
    }, [
        routed,
        routedPlan,
        siteRecord,
        item,
        signRoute,
        actsFor,
        signLeafForSite,
        site,
        showToast,
        labelOf,
        route,
        siteStillWaits,
        failRouted,
        tellRefusal,
    ]);

    const secondsLeft = phase.status === 'ready' ? (phase.endsAt - now) / MS_PER_SECOND : 0;
    const expired = phase.status === 'ready' && secondsLeft < MIN_SECONDS_LEFT;

    const confirm = useCallback(async () => {
        if (phase.status !== 'ready' || answered.current || signingRef.current) return;
        const release = claimSigning(item);
        if (!release) return;
        const pastCutoff = () => Date.now() > phase.endsAt - MIN_SECONDS_LEFT * MS_PER_SECOND;
        const refuseTooLate = () => {
            answered.current = true;
            setNow(Date.now());
            void refuseDappRequest(item, { code: REQUEST_REFUSED, message: TOO_LATE_TO_SIGN });
            showToast(TOO_LATE_TO_SIGN, { type: 'error' });
        };
        signingRef.current = true;
        setSigning(true);
        // A pure the site's call creates is kept before it is signed (§10.7).
        let creations: SiteCreations | null = null;
        let given = false;
        try {
            // Read again before signing: the review may have sat open.
            const client = getActiveSubtensorClient();
            await client.checkExternalPayloadCurrent(phase.payload);
            if (answered.current) return;
            if (pastCutoff()) return refuseTooLate();
            creations = await keepSiteCreations(client, {
                callHex: phase.payload.method,
                origin: phase.signer.address,
            });
            // The chokepoint asks a key here for Face ID or the PIN when "Confirm transactions"
            // is on; a Ledger is never asked — it reviews the transaction on its device.
            const signed = await signLeafForSite(phase.signer, phase.payload);
            if (answered.current) return await dropSiteCreations(creations);
            // Face ID can return inside the last seconds: such a signature would die unsent.
            if (pastCutoff()) {
                await dropSiteCreations(creations);
                return refuseTooLate();
            }
            if (creations.ids.length > 0) {
                await signSiteCreations(creations, {
                    extrinsicHash: client.hashExtrinsic(signed.signedExtrinsic),
                    signedValidity: transactionValidityFromPayload(phase.payload),
                });
            }
            answered.current = true;
            given = true;
            const delivery = await respondDappRequest(
                item,
                phase.payload.withSignedTransaction
                    ? { signature: signed.signature, signedTransaction: signed.signedExtrinsic }
                    : { signature: signed.signature }
            );
            if (delivery === 'gone') await dropSiteCreations(creations);
            const toast = deliveryToast(
                delivery,
                'Signed — the site sends it',
                fromBrowserOnThisPhone(item)
            );
            showToast(toast.text, { type: toast.type });
        } catch (error) {
            if (!given) await dropSiteCreations(creations);
            setAttempt(value => value + 1);
            const text = signingFailureText(error);
            if (text) showToast(text, { type: 'error' });
        } finally {
            release();
            signingRef.current = false;
            setSigning(false);
        }
    }, [phase, site, item, signLeafForSite, route, showToast]);

    const s = styles(colors);
    // Both sliders' faces, by the one rule every signing slider follows (`signingSlider`): an
    // expired request is a blocker with its cure in the word; a refused slide a failed attempt,
    // the slider still live — sliding again plans again.
    const routedSlider = useSigningSlider({
        flight: null,
        chainWait: null,
        gate: answer?.kind !== 'sign' && answer?.kind !== 'start-in-app',
        issue: siteRoutedIssue({
            expired: routedStanding !== 'open',
            planned: routedPlan !== null,
        }),
        attempt:
            shownRefusal !== null
                ? attemptLine('failed', shownRefusal.word, shownRefusal.sentence)
                : null,
        ready: routeSlideWords(routedPlan?.route.stages[0].kind),
        strip: false,
    });
    const directSlider = useSigningSlider({
        flight: null,
        chainWait: null,
        gate: false,
        issue: siteDirectIssue(expired),
        attempt: null,
        ready: SIGN_WORDS,
        strip: false,
    });
    // The request's blocks under the site's head, a line between them (`SheetBlocks`).
    let blocks: React.ReactNode[];
    let footer: React.ReactNode;
    if (phase.status === 'checking') {
        blocks = [
            <LoadingState
                key="checking"
                status="loading"
                mode="fill"
                loadingLabel="Checking the transaction"
            />,
        ];
        footer = null;
    } else if (phase.status === 'refused') {
        // A refusal that has its explanation carries its (?): the shield's wrapper.
        const refusalHelp =
            phase.message === SHIELD_ROUTED_REFUSAL ? ('dapp-shield-wrapper' as const) : undefined;
        blocks = [
            <InlineNotice
                key="refused"
                tone="error"
                text={phase.message}
                {...(refusalHelp ? { helpTopic: refusalHelp } : {})}
                testID="dapp-tx-refused"
            />,
        ];
        footer = <AppButton label="Close" variant="neutral" onPress={close} />;
    } else if (routed !== null) {
        // The routed phase, or the key account gone routed by the door's pick.
        const { call, target } = routed;
        const waits = answer?.kind === 'start-in-app';
        const routedExpired = routedStanding !== 'open';
        blocks = [
            // Flush: it stands on the content's edges, as the site's head above it does.
            <AccountListRow
                key="account"
                flush="both"
                address={target.address}
                label={target.label}
                badge={<AccountBadge wallet={target} proxyMark={proxyMarks(target)} />}
            />,
            // What the site's own call does — never the route's wrapper around it.
            <SiteCall
                key="call"
                call={call}
                structure={routed.structure}
                runsAs={target.address}
                labelOf={labelOf}
                nameOf={nameOf}
            />,
            shownPlan ? (
                // The route's costs, as Pending lists them for the same plan.
                <DetailsGroup key="costs" title="Costs">
                    {routeCostRows({
                        lines: shownPlan.costs.lines,
                        warnings: shownPlan.costs.warnings,
                        stages: shownPlan.route.stages.map(stage => stage.kind),
                        labelOf,
                        networkHelp: 'site-network-fee',
                        wait: routeAnnounceWait(shownPlan.route),
                    }).map((row, at) => (
                        <CostRowLine key={`cost-${row.label}-${at}`} row={row} />
                    ))}
                </DetailsGroup>
            ) : null,
            <View key="request" style={s.request}>
                <View>
                    <DetailsRow label="Network" value={getNetworkDisplayName(profile.id)} />
                    {item.expiryTimestamp !== null ? (
                        <DetailsRow
                            label="Expires in"
                            value={
                                routedExpired
                                    ? 'Expired'
                                    : countdownText(
                                          // Counted to the moment it stops being signed:
                                          // the margin before the site's own expiry.
                                          ((item.expiryTimestamp - SITE_EXPIRY_MARGIN_SECONDS) *
                                              MS_PER_SECOND -
                                              now) /
                                              MS_PER_SECOND
                                      )
                            }
                            testID="dapp-tx-expiry"
                        />
                    ) : null}
                </View>
                {/* What the slide below will do, said right above it. */}
                {routeRefusal ? (
                    <InlineNotice tone="error" text={routeRefusal} testID="dapp-tx-route-refused" />
                ) : waits && routedPlan ? (
                    <InlineNotice
                        tone="info"
                        text={siteRouteWaitsSentence(routedPlan.route)}
                        helpTopic="dapp-route-in-app"
                        testID="dapp-tx-route-waits"
                    />
                ) : null}
                {routeRefusal && route.retryable ? (
                    <AppButton
                        label="Read again"
                        variant="neutral"
                        onPress={route.retry}
                        disabled={signing}
                        testID="dapp-tx-route-retry"
                    />
                ) : null}
            </View>,
        ];
        footer = (
            <View style={s.footer}>
                {answer?.kind === 'refuse' ? null : !routedExpired &&
                  (route.face.kind === 'choose' || route.face.kind === 'unavailable') ? (
                    // The slider IS the button while there is no live chosen route;
                    // the site's own extinguishers (expiry, busy) stand above the faces.
                    <View style={s.faceBlock}>
                        {route.face.kind === 'choose' && route.face.reason !== null && (
                            <InlineNotice
                                tone="info"
                                text={route.face.reason}
                                testID="dapp-tx-route-reason"
                            />
                        )}
                        <AppButton
                            label={
                                route.face.kind === 'choose'
                                    ? 'Choose signer'
                                    : 'Routes unavailable'
                            }
                            variant={route.face.kind === 'choose' ? 'accent' : 'neutral'}
                            onPress={() => setRouteView(true)}
                            disabled={signing}
                            testID="dapp-tx-route-face"
                        />
                    </View>
                ) : (
                    // Always in its place while the route is read, so nothing jumps; it slides
                    // only on a plan current for this very call.
                    <>
                        {/* The device may sit on its review: its cancel, above the
                            slide — once the device flow holds something to cancel. */}
                        {signing && ledgerProgress !== null && (
                            <AppButton
                                label="Cancel"
                                variant="neutral"
                                onPress={() => ledgerAbort.current?.abort()}
                                testID="dapp-tx-ledger-cancel"
                            />
                        )}
                        <SwipeToConfirm
                            onConfirm={waits ? startInApp : confirmRouted}
                            slideLabel={routedSlider.slideLabel}
                            releaseLabel={routedSlider.releaseLabel}
                            labelTone={routedSlider.labelTone}
                            onBlockedPress={routedSlider.onBlockedPress}
                            accessibilityHint={routedSlider.accessibilityHint}
                            disabled={routedSlider.disabled}
                            held={routedSlider.held}
                            trailingAction={
                                route.face.kind === 'slider' && route.face.icon && !routedExpired
                                    ? {
                                          onPress: () => setRouteView(true),
                                          accessibilityLabel: 'Change signer',
                                          disabled: signing,
                                          testID: 'dapp-tx-route-pen',
                                      }
                                    : undefined
                            }
                            status={
                                !signing
                                    ? 'idle'
                                    : routeStatus === null || routeStatus === 'signing'
                                      ? 'signing'
                                      : 'submitting'
                            }
                            statusLabel={
                                ledgerProgressLabel(ledgerProgress) ??
                                (routeStatus
                                    ? transactionStepLabel(
                                          routeStatus,
                                          routedPlan ? isInAppSource(routedPlan.leaf.source) : true
                                      )
                                    : 'Signing…')
                            }
                            resetToken={`${attempt}:${route.selectedKey ?? ''}`}
                            colors={colors}
                            testID="dapp-tx-swipe"
                        />
                    </>
                )}
                <AppButton
                    label="Reject"
                    variant="neutral"
                    onPress={close}
                    disabled={signing}
                    testID="dapp-tx-reject"
                />
            </View>
        );
    } else if (phase.status === 'ready') {
        const { call, payload, signer } = phase;
        const tip = BigInt(payload.tip);
        const isShieldWrapper = call.pallet === 'MevShield' && call.call === 'submit_encrypted';
        blocks = [
            // Flush: it stands on the content's edges, as the site's head above it does.
            <AccountListRow
                key="account"
                flush="both"
                address={signer.address}
                label={signer.label}
                badge={<AccountBadge wallet={signer} proxyMark={proxyMarks(signer)} />}
            />,
            <SiteCall
                key="call"
                call={call}
                structure={phase.structure}
                runsAs={signer.address}
                labelOf={labelOf}
                nameOf={nameOf}
            />,
            <View key="request" style={s.request}>
                <View>
                    <DetailsRow label="Network" value={getNetworkDisplayName(profile.id)} />
                    <DetailsRow
                        label="Expires in"
                        value={expired ? 'Expired' : countdownText(secondsLeft)}
                        testID="dapp-tx-expiry"
                    />
                    {tip > 0n ? (
                        <DetailsRow label="Tip" value={`${raoToTaoString(tip)} τ`} />
                    ) : null}
                    <DetailsRow label="Nonce" value={BigInt(payload.nonce).toString()} />
                </View>
                {isShieldWrapper ? (
                    <InlineNotice
                        tone="info"
                        text="Encrypted transaction"
                        helpTopic="dapp-shield-wrapper"
                        testID="dapp-tx-encrypted"
                    />
                ) : null}
            </View>,
        ];
        footer = (
            <View style={s.footer}>
                {/* The device may sit on its review: its cancel, above the slide —
                    once the device flow holds something to cancel. */}
                {signing && ledgerProgress !== null && (
                    <AppButton
                        label="Cancel"
                        variant="neutral"
                        onPress={() => ledgerAbort.current?.abort()}
                        testID="dapp-tx-ledger-cancel"
                    />
                )}
                <SwipeToConfirm
                    onConfirm={confirm}
                    {...(doorHost !== null &&
                    route.face?.kind === 'slider' &&
                    route.face.icon &&
                    !expired
                        ? {
                              // The route door: opened from the slide, never the default.
                              trailingAction: {
                                  onPress: () => setRouteView(true),
                                  accessibilityLabel: 'Change signer',
                                  disabled: signing,
                                  testID: 'dapp-tx-door-pen',
                              },
                          }
                        : {})}
                    slideLabel={directSlider.slideLabel}
                    releaseLabel={directSlider.releaseLabel}
                    labelTone={directSlider.labelTone}
                    onBlockedPress={directSlider.onBlockedPress}
                    accessibilityHint={directSlider.accessibilityHint}
                    disabled={directSlider.disabled}
                    held={directSlider.held}
                    status={signing ? 'signing' : 'idle'}
                    statusLabel={ledgerProgressLabel(ledgerProgress) ?? 'Signing…'}
                    resetToken={String(attempt)}
                    colors={colors}
                    testID="dapp-tx-swipe"
                />
                <AppButton
                    label="Reject"
                    variant="neutral"
                    onPress={close}
                    disabled={signing}
                    testID="dapp-tx-reject"
                />
            </View>
        );
    } else {
        // Unreachable: a routed phase always has `routed` and rendered above.
        blocks = [];
        footer = null;
    }

    let body: React.ReactNode = (
        <SheetBlocks head={<DappSiteHeader peer={item.peer} verify={item.verify} />}>
            {blocks}
        </SheetBlocks>
    );
    const choosing = routeView && (routed !== null || doorHost !== null) && routeTarget !== null;
    if (choosing && routeTarget !== null) {
        body = (
            // Pushed in from the right, as the swap's relay list is.
            <View style={s.routeView}>
                <DappSiteHeader peer={item.peer} verify={item.verify} />
                <Animated.View key="route" entering={SlideInRight.duration(sheetPushMs)}>
                    <View style={s.routeViewWrap}>
                        {/* What the site allows, and how long it waits, on one line. */}
                        <View style={s.routeLimitRow}>
                            <Text style={s.routeWords}>This site’s request limits the routes</Text>
                            <HelpHint topic="site-route-limits" />
                            {item.expiryTimestamp !== null && (
                                <Text style={s.routeExpiry} testID="dapp-tx-route-expiry">
                                    {routeViewExpired
                                        ? 'Expired'
                                        : `Expires in ${countdownText(
                                              ((item.expiryTimestamp - SITE_EXPIRY_MARGIN_SECONDS) *
                                                  MS_PER_SECOND -
                                                  now) /
                                                  MS_PER_SECOND
                                          )}`}
                                </Text>
                            )}
                        </View>
                        {doorHost !== null && (
                            // The door's one consequence, named at the choice: a routed answer
                            // leaves the site's nonce series.
                            <View style={s.routeLimitRow}>
                                <Text style={s.routeWords}>
                                    A route signs with its own nonce, not the site’s
                                </Text>
                                <HelpHint topic="site-route-nonce" />
                            </View>
                        )}
                        {chooserParts.body}
                    </View>
                </Animated.View>
            </View>
        );
        // The slide is the request's: it waits while the route is chosen.
        footer = chooserParts.footer ?? null;
    }

    return (
        <BottomModal
            surface="primary"
            presenceOwner={DAPP_SHEET_OWNER}
            visible
            onClose={close}
            title={
                choosing ? (
                    <SheetTitle
                        title="Sign with"
                        help="route-choices"
                        onBack={() => setRouteView(false)}
                        backTestID="dapp-tx-route-back"
                    />
                ) : (
                    'Sign transaction'
                )
            }
            // A rightward swipe, or Android's back, walks the route choice up a level, then back
            // to the request.
            scrollViewRef={chooserParts.scrollViewRef}
            onInternalBack={() => {
                if (!routeView) return false;
                if (routeDraft.back()) return true;
                setRouteView(false);
                return true;
            }}
            footer={footer}
            // While a route is chosen the way out is back to the request: a swipe down would
            // refuse the whole request, and the ✕ is not drawn.
            closeHidden={choosing}
            dismissBlocked={signing ? true : choosing ? 'close-only' : false}
        >
            <View style={s.body} testID="dapp-tx-sheet">
                {body}
            </View>
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        body: {
            paddingBottom: spacing.base,
        },
        // The site's call, its unfold under it.
        call: {
            gap: spacing.sm,
        },
        // The request's facts, then what the slide will do.
        request: {
            gap: spacing.base,
        },
        footer: {
            gap: spacing.md,
        },
        routeView: {
            gap: spacing.base,
        },
        routeViewWrap: {
            gap: spacing.sm,
        },
        routeLimitRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        routeWords: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            flexShrink: 1,
        },
        routeExpiry: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            marginLeft: 'auto',
        },
        faceBlock: {
            gap: spacing.sm,
        },
    })
);
