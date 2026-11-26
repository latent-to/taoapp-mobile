/**
 * Send — the page a transfer of free TAO is made on, pushed over the screen it was asked
 * from. The account it sends from is the one in the header, and it can be switched here:
 * the address and the amount stay, and everything is read again for the new account.
 */
import { accountLabelOf } from '@/src/lib/account-label';
import { endpointBlocksSend, noAccessLabelOf } from '@/src/backendless/features';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import { ReviewMovedError, ledgerProgressLabel } from '@/src/types/ledger';
import React, { useState, useCallback, useMemo, useContext, useEffect, useRef } from 'react';
import {
    AccountSettlingError,
    SignatureCheckFailedError,
    settlingSentence,
} from '@/src/lib/pending-transactions';
import { useAccountBusy } from '@/src/hooks/usePendingJournal';
import {
    Keyboard,
    Platform,
    ScrollView,
    View,
    StyleSheet,
    type TextInputInstance,
} from 'react-native';
import {
    useIsFocused,
    useNavigation,
    usePreventRemove,
    useRoute,
    type RouteProp,
} from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { AccountAddressField } from '@/src/components/AccountAddressField';
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { CurrencyToggleButton } from '@/src/components/ui/CurrencyToggleButton';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { TwoPane } from '@/src/components/ui/TwoPane';
import { ActivityPage } from '@/src/screens/ActivityScreen';
import { Divider } from '@/src/components/ui/Divider';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { QRScanner } from '@/src/components/QRScanner';
import { usePickedAccount } from '@/src/hooks/usePickedAccount';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { ConnectWalletPrompt } from '@/src/components/ConnectWalletPrompt';
import { SwapAmountCard } from '@/src/components/swap/SwapAmountCard';
import { SendTransactionDetails } from '@/src/components/send/SendTransactionDetails';
import { sendRouteDetails } from '@/src/lib/send-details';
import { AmountShares, type AmountShare } from '@/src/components/ui/AmountShares';
import { AmountFaultPill, resolveAmountSlot } from '@/src/components/ui/AmountSlot';
import { useActionModals } from '@/src/contexts/action-modals';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { NumericKeypad } from '@/src/components/ui/NumericKeypad';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { useToast } from '@/src/contexts/ToastContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    amountFigures,
    chromeMaxFontMultiplier,
    figureFitProps,
    swipeTrackHeight,
    useTheme,
    spacing,
    ColorPalette,
    type ModeLayout,
    textStyles,
} from '@/src/theme';
import { AmountText } from '@/src/components/ui/AmountText';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useKeyedEstimate } from '@/src/hooks/useKeyedEstimate';
import { useTaoUsdEntry } from '@/src/hooks/useTaoUsdEntry';
import { usdUnitFieldProps } from '@/src/lib/usd-unit-field';
import { useUsdAmountEntry } from '@/src/hooks/useUsdAmountEntry';
import {
    TransferConditionsChangedError,
    useSendTransaction,
    type SendTransactionStatus,
} from '@/src/hooks/useSendTransaction';
import { isValidSubstrateAddress, type AccountBalancesRao } from '@/src/lib/subtensor-ws-client';
import { raoToExactTaoString, raoToTaoString, taoStringToRao } from '@/src/lib/swap/amount';
import { computeMaxInputRao, shareOfRao } from '@/src/lib/swap/positions';
import { FREE_TAO_SIDE } from '@/src/lib/swap/sides';
import { fiatEstimateText, headerFreeBalanceText, sideUsdRate } from '@/src/lib/swap/usd-mode';
import { resolveFeeBreakdownState } from '@/src/lib/fee-breakdown';
import {
    SEND_READY_LABEL,
    SEND_RELEASE_LABEL,
    resolveSendForm,
    leavesRecipientBelowMinimum,
    spendableRao,
    transferFeeKey,
    sendFormIssue,
} from '@/src/lib/send-transfer';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import type { DetailsNote } from '@/src/components/ui/TransactionDetailsRow';
import { isSignerDeclined } from '@/src/lib/signer-declined';
import {
    transactionStepLabel,
    unconfirmedSentence,
    UNCONFIRMED_WORD,
    attemptLine,
} from '@/src/lib/transaction-copy';
import type { SliderLine } from '@/src/lib/signing-slider';
import { isSameAccount, SS58_ADDRESS_LENGTH, truncateAddress } from '@/src/lib/address-format';
import { captureError } from '@/src/lib/sentry-utils';
import { memoStyles } from '@/src/theme/styles-cache';
import { resolveWalletTradeCapability } from '@/src/lib/wallet-trade-capability';
import { TAO_SYMBOL } from '@/src/lib/format-utils';
import { isInAppSource } from '@/src/types/wallet';
import { AppButton } from '@/src/components/ui/AppButton';
import { RouteChooserSheet } from '@/src/components/proxy/RouteChooserSheet';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { useRouteDraft, walletByKey } from '@/src/hooks/useRouteDraft';
import { signingPick, useRouteUse } from '@/src/hooks/useRouteUse';
import { useSigningRoute } from '@/src/hooks/useSigningRoute';
import { accountChoices } from '@/src/lib/account-choices';
import { useSigningRouteReach } from '@/src/hooks/useSigningRouteReach';
import { publicKeyOf } from '@/src/lib/proxy-relations';
import type { RoutedRefusal } from '@/src/lib/routed-signing';
import {
    routedRefusalSentence,
    routedRefusalWord,
    routeAmountLimitRao,
    routedSpendLimit,
    routeAmountWaits,
    routedRefusalOf,
    shortOnAccount,
    signingRouteKey,
    signsThroughRoute,
} from '@/src/lib/signing-route';
import { useReviewError } from '@/src/hooks/useReviewError';
import { ROUTE_UNREAD_SENTENCE, routeSlideWords } from '@/src/lib/route-words';
import type { LedgerProgress } from '@/src/types/ledger';
import { useFontScale } from '@/src/hooks/useFontScale';
import { useTwoPane, useWindowLayout } from '@/src/hooks/useWindowLayout';

/** `preparing`: the review is checked against the chain before anything is signed. */
type TxStatus = 'idle' | 'preparing' | SendTransactionStatus;
/** The page's views: the form, the scanner in its place, the route choice in a sheet over it. */
type SendView = 'form' | 'scanner' | 'route';

/** What the chain says the sender can spend from, read afresh for each look at the form. */
interface SenderReading {
    balances: AccountBalancesRao;
    existentialDepositRao: bigint;
}

const NO_ALPHA_PRICES: Readonly<Record<string, bigint>> = Object.freeze({});

export function SendScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'Send'>>();
    const picked = useRoute<RouteProp<RootStackParamList, 'Send'>>().params?.picked;
    const isFocused = useIsFocused();
    const insets = useSafeAreaInsets();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = sendStyles(colors, layout);
    const { unstakedRao, liveBalanceStatus, refresh, hasVisibleWalletSnapshot, snapshotAddress } =
        usePortfolio();
    // The free balance in rao, as the portfolio read it: a new read follows its changes.
    const availableRao = liveBalanceStatus === 'ready' ? unstakedRao : 0n;
    const amountInputRef = useRef<TextInputInstance>(null);
    const { showToast } = useToast();
    const { profile, generation } = useNetwork();
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const { submitTransfer, submitRoutedTransfer, cancelLedger, ledgerProgress } =
        useSendTransaction();
    const signingProfile = getTransactionSigningProfile(wallet?.activeWallet);
    const walletId = wallet?.activeWallet?.id;
    const replyOwner = useRef<object | null>(null);
    const replyContext = useRef({ walletId, generation });
    replyContext.current = { walletId, generation };
    // A transfer signed through a route: its leaf is cancelled when the page is left.
    const routedSigning = useRef<AbortController | null>(null);
    const [leafProgress, setLeafProgress] = useState<LedgerProgress | null>(null);
    // Leaving the page gives up what it was waiting on; a page pushed over it (a notification
    // opened mid-transfer) does not — the transfer goes on, and its answer lands here.
    // Ledger's journal keeps a transfer already handed to the device alive.
    const cancelLedgerRef = useRef(cancelLedger);
    cancelLedgerRef.current = cancelLedger;
    useEffect(
        () => () => {
            replyOwner.current = null;
            cancelLedgerRef.current();
            routedSigning.current?.abort();
        },
        []
    );
    const { openAccountSheet } = useActionModals();
    const [recipientAddress, setRecipientAddress] = useState('');
    const [amount, setAmount] = useState('');
    const [view, setView] = useState<SendView>('form');
    const [amountFocused, setAmountFocused] = useState(false);
    const [recipientFocused, setRecipientFocused] = useState(false);
    const [txStatus, setTxStatus] = useState<TxStatus>('idle');
    // A transfer sent: the page goes back once nothing holds it any more.
    const [completed, setCompleted] = useState(false);
    // Each opening of the page, and each "conditions changed", reads the chain again. A trip
    // to a page over it (the account picker) is part of the same form: its figures stay.
    const [reading, setReading] = useState(0);
    const isSubmitting = txStatus !== 'idle';
    // Sent while a page stood over it: it goes back once it is in view again.
    useEffect(() => {
        if (completed && !isSubmitting && isFocused) navigation.goBack();
    }, [completed, isSubmitting, isFocused, navigation]);
    const sender = wallet?.address ?? null;

    const recipient = recipientAddress.trim();
    const isAddressValid = useMemo(() => isValidSubstrateAddress(recipient), [recipient]);
    const isSelfSend = isAddressValid && sender !== null && isSameAccount(recipient, sender);

    // Why the account cannot send is one of the form's issues: the slider stays shut on
    // it, so a watch account never reaches a signing failure. A watched account a key here
    // reaches through a proxy or a multisig sends by that route.
    const reach = useSigningRouteReach(wallet?.activeWallet ?? null);
    const tradeCapability = resolveWalletTradeCapability({
        activeWallet: wallet?.activeWallet ?? null,
        address: sender,
        isConnected: wallet?.isConnected ?? false,
        routed: reach === 'routes',
    });
    // Why this account or network cannot send at all. A view-only account on a custom
    // network without direct send is blocked by the ENDPOINT, so that reason comes first.
    // A watched account whose route is still being read is not watch-only yet: it waits.
    const checkingAccess = wallet?.activeWallet?.source === 'viewonly' && reach === 'unknown';
    // One whose route could not be read (offline) is said so — it is read again on its own —
    // and keeps the account switch, as watch-only does.
    const blockedBy = endpointBlocksSend(profile)
        ? ('send_unavailable' as const)
        : tradeCapability === 'ready' || tradeCapability === 'routed' || checkingAccess
          ? null
          : tradeCapability === 'view-only'
            ? reach === 'unread'
                ? ('route_unread' as const)
                : ('view_only' as const)
            : ('connect' as const);
    // The route section: for a routed account, and for one with its own key that a route
    // reaches too — its own key stays the default.
    const routeOffered =
        blockedBy === null &&
        (tradeCapability === 'routed' || (tradeCapability === 'ready' && reach === 'routes'));
    const wallets = wallet?.wallets;
    const labelOf = useMemo(() => accountLabelOf(wallets ?? []), [wallets]);

    // What the sender can send: free, less the existential deposit or what locks keep.
    const senderReadEnabled =
        sender !== null && subtensor !== null && liveBalanceStatus === 'ready';
    const senderReading = useKeyedEstimate<SenderReading>({
        key: `${generation}:${sender}:${availableRao}:${reading}`,
        enabled: senderReadEnabled,
        label: 'SendScreen balance',
        connected: Boolean(subtensor?.isConnected),
        estimate: async () => {
            const [balances, existentialDepositRao] = await Promise.all([
                subtensor!.getAccountBalancesRaoStrict(sender!),
                subtensor!.getExistentialDepositRao(),
            ]);
            return existentialDepositRao === null ? null : { balances, existentialDepositRao };
        },
    });
    const chain = senderReading.isCurrent ? senderReading.value : null;
    const spendable = chain ? spendableRao(chain.balances, chain.existentialDepositRao) : null;

    // The fee, priced once for the most the account can send: no smaller amount costs more.
    const fee = useKeyedEstimate<bigint>({
        key:
            spendable === null || sender === null
                ? ''
                : `${transferFeeKey({ networkGeneration: generation, sender, spendableRao: spendable, profile: signingProfile })}:${reading}`,
        enabled: spendable !== null && sender !== null && subtensor !== null,
        label: 'SendScreen fee',
        connected: Boolean(subtensor?.isConnected),
        estimate: () =>
            subtensor!.estimateFeeRao(
                sender!,
                subtensor!.buildTransferMethod({ dest: sender!, amount: spendable! }),
                signingProfile
            ),
    });
    const feeRao = fee.isCurrent ? fee.value : null;

    // What the recipient holds decides whether a new account gets enough to exist.
    const recipientReadEnabled = isAddressValid && subtensor !== null;
    const recipientReading = useKeyedEstimate<bigint>({
        key: `${generation}:${recipient}:${reading}`,
        enabled: recipientReadEnabled,
        label: 'SendScreen recipient',
        connected: Boolean(subtensor?.isConnected),
        estimate: async () => (await subtensor!.getAccountBalancesRaoStrict(recipient)).free,
    });
    const recipientFreeRao = recipientReading.isCurrent ? recipientReading.value : null;

    // The amount is the field's token string, read as rao exactly: what is checked is what
    // is signed. Fiat figures are a draft over it (see useUsdAmountEntry).
    const usd = useTaoUsdEntry();
    const taoUsdRate = useMemo(
        () => sideUsdRate(FREE_TAO_SIDE, NO_ALPHA_PRICES, usd.taoUsdPrice, usd.fx),
        [usd.taoUsdPrice, usd.fx]
    );
    const usdDisplayActive = usd.usdMode && taoUsdRate !== null;
    const amountEntry = useUsdAmountEntry({
        tokenValue: amount,
        setTokenValue: setAmount,
        side: FREE_TAO_SIDE,
        tokenUnit: TAO_SYMBOL,
        displayRate: taoUsdRate,
        entryRate: usd.fresh ? taoUsdRate : null,
        displayActive: usdDisplayActive,
        entryActive: usdDisplayActive && usd.fresh,
        fiat: usd.fiat,
    });
    const usdEntryActive = usdDisplayActive && usd.fresh;
    const amountRao = useMemo(() => taoStringToRao(amount), [amount]);

    // The call a route is planned for: this very transfer — or its marked repeat, when the
    // multisig already holds one just like it (the hook's). The recipient stands in for
    // itself once it is whole; until then the sender does, so the route shows early.
    const transferIntent = useMemo(() => {
        if (!routeOffered || !subtensor || sender === null) return null;
        return subtensor.buildTransferMethod({
            dest: isAddressValid ? recipient : sender,
            amount: amountRao,
        });
    }, [routeOffered, subtensor, sender, isAddressValid, recipient, amountRao]);
    const route = useSigningRoute({
        account: wallet?.activeWallet ?? null,
        intent: transferIntent,
        intentSpendRao: amountRao,
        enabled: routeOffered,
        verb: 'send TAO',
        labelOf,
    });
    const proxyMarks = useProxyMarks();
    const walletOf = useMemo(() => walletByKey(wallets ?? []), [wallets]);
    const routeUse = useRouteUse(wallet?.activeWallet?.address ?? null);
    const routeDraft = useRouteDraft({
        host: 'signing',
        fold: route.fold,
        routes: route.routes,
        stored: route.stored,
        chosen: route.chosenPrefix ?? (route.defaultLive ? (route.stored?.prefix ?? null) : null),
        picked: route.chosenPrefix,
        repeat: route.repeatHops,
        verb: 'send TAO',
        labelOf,
        thresholdOf: route.thresholdOf,
        accountKindOf: route.accountKindOf,
        openToken: view === 'route',
        open: view === 'route',
    });
    // Signed through a route: always for a routed account, and for an own-key one only when
    // a route other than its key is picked or remembered.
    const signsByRoute = signsThroughRoute(
        routeOffered,
        tradeCapability === 'routed',
        route.selectedKey
    );
    // Signed: only the plan current for this very transfer. Shown: that one, or the last one
    // while the next is read — figures stay put between keystrokes.
    const routedPlan = signsByRoute && route.result?.ok ? route.result.plan : null;
    const shownPlan = signsByRoute && route.shown?.ok ? route.shown.plan : null;
    const amountWaits = routeAmountWaits(routedPlan);
    // A transaction of this account whose outcome is not known yet holds the slider shut ahead
    // of the slide, as the signature itself refuses it: read for the account and, through a
    // route, for the key that signs.
    const accountHold = useAccountBusy({
        targets: sender ? [sender] : [],
        leaf: signsByRoute ? (shownPlan?.leaf.address ?? null) : null,
    });
    // What a signature that stopped for a busy account said, until the next reading takes over.
    const [heldAtSlide, setHeldAtSlide] = useState<{
        blocks: number | null;
        address: string | null;
    } | null>(null);
    useEffect(() => setHeldAtSlide(null), [accountHold.answered, walletId, generation]);
    const refreshHold = accountHold.refresh;
    // What the last attempt said belongs to the transfer it was about: this account on this
    // network, this recipient and amount, the route the person picked, the repeat mark. Any of
    // them changes, it goes for good; a read again of the figures is a new review too.
    const reviewStable = [
        walletId ?? '',
        generation,
        recipientAddress,
        amountRao.toString(),
        route.chosenHops === null ? '-' : signingRouteKey(route.chosenHops),
        route.intent === transferIntent ? '' : 'repeat',
    ].join('|');
    const review = useReviewError<SliderLine>(`${reviewStable}|${reading}`, reviewStable);
    const txError = review.error;
    // Not while this page's own transfer is in the air: its own entry is not a wait.
    const held = isSubmitting
        ? null
        : (heldAtSlide ?? (accountHold.known && accountHold.busy ? accountHold : null));
    // The cost block's rows hold their place through a refusal: the last plan's, veiled.
    const lastShownPlan = useRef<{ sender: string | null; plan: NonNullable<typeof shownPlan> }>(
        null
    );
    if (shownPlan) lastShownPlan.current = { sender, plan: shownPlan };
    const rowsPlan =
        shownPlan ??
        (signsByRoute && lastShownPlan.current?.sender === sender
            ? lastShownPlan.current.plan
            : null);
    const routedRefusal: RoutedRefusal | null = signsByRoute ? routedRefusalOf(route.result) : null;
    const targetKey = sender !== null ? publicKeyOf(sender) : null;
    // Short on the account it sends from: the amount's fault. Short anywhere else on the route,
    // or refused for any other reason: the route's, in its own words.
    const targetShort = shortOnAccount(routedRefusal, targetKey);
    const refusedRoutes = route.result && !route.result.ok ? route.result.routes : undefined;
    const routeIssue =
        routedRefusal && !targetShort
            ? {
                  // Said by the slider, in its word: never a notice beside it.
                  word: routedRefusalWord(routedRefusal, labelOf, refusedRoutes),
                  retryable: route.retryable,
              }
            : signsByRoute && route.failed
              ? { word: ROUTE_UNREAD_SENTENCE, retryable: true }
              : null;
    // A SmallTransfer route moves strictly less than its limit: MAX stays below it.
    // The route's strict amount limit (SmallTransfer): the plan's, or a refusal's.
    const routeLimitRao = signsByRoute ? routeAmountLimitRao(route.shown, route.selectedKey) : null;

    // Through a route, Swap's rule too (`routedSpendLimit`): from what the account can spend as
    // the plan read it, less what else it pays on the route; under a SmallTransfer limit,
    // below it — also when the amount already went past it.
    const routedLimit = routedSpendLimit({
        plan: shownPlan,
        refusal: routedRefusal,
        target: targetKey,
        spendableRao: spendable,
        routeLimitRao,
    });
    const routeCosts = routedLimit.costs;
    const maxRao = signsByRoute
        ? routedLimit.maxRao
        : spendable !== null && feeRao !== null
          ? computeMaxInputRao(spendable, feeRao)
          : null;
    const exceedsBalance = signsByRoute
        ? amountRao > 0n &&
          (targetShort ||
              (!amountWaits &&
                  routedLimit.spendMaxRao !== null &&
                  amountRao > routedLimit.spendMaxRao))
        : spendable !== null && feeRao !== null && amountRao > 0n && amountRao + feeRao > spendable;
    const recipientShortfallRao =
        chain !== null &&
        recipientFreeRao !== null &&
        leavesRecipientBelowMinimum({
            recipientFreeRao,
            amountRao,
            existentialDepositRao: chain.existentialDepositRao,
        })
            ? chain.existentialDepositRao - recipientFreeRao
            : null;
    // A read that ran and came back empty — not one that is off or still on its way.
    const readFailed =
        senderReadEnabled && senderReading.isCurrent && !senderReading.loading && chain === null;
    const recipientReadFailed =
        recipientReadEnabled &&
        recipientReading.isCurrent &&
        !recipientReading.loading &&
        recipientFreeRao === null;
    const feeFailed = spendable !== null && fee.isCurrent && !fee.loading && fee.value === null;

    // An address being typed by hand is not wrong until it is whole: it is judged once it
    // has an address's full length, or once the field is left. Pasted and scanned ones
    // arrive whole.
    const recipientJudged =
        recipient.length >= SS58_ADDRESS_LENGTH || !recipientFocused || isAddressValid;

    // Where the form stands: ready (the fee shows and the slider slides), blocked (the
    // slider names the issue in the error's ink), or pending (it says what is still to do).
    const form = resolveSendForm({
        blockedBy,
        // One that acts through others has no route on this network, not no key (§7.8).
        noAccessLabel: noAccessLabelOf({
            actsThroughOthers:
                !!wallet?.activeWallet && signerDescriptorOf(wallet.activeWallet) !== null,
            reach,
            capabilities: profile.capabilities,
        }),
        balance:
            liveBalanceStatus === 'loading'
                ? 'loading'
                : liveBalanceStatus === 'unavailable' || readFailed
                  ? 'unavailable'
                  : chain === null
                    ? 'loading'
                    : 'ready',
        recipient:
            recipient === '' || (!isAddressValid && !recipientJudged)
                ? 'none'
                : !isAddressValid
                  ? 'invalid'
                  : recipientReadFailed
                    ? 'unavailable'
                    : recipientFreeRao === null
                      ? 'loading'
                      : 'ready',
        amountRao,
        // Through a route its plan is the fee: until it is read, the fee is on its way, and a
        // route that refuses or fails says so as the route's issue.
        fee: signsByRoute
            ? routedPlan !== null
                ? 'ready'
                : 'loading'
            : feeRao !== null
              ? 'ready'
              : feeFailed
                ? 'unknown'
                : 'loading',
        exceedsBalance,
        recipientShortfallRao,
        routeIssue,
        checkingAccess,
        ...(signsByRoute ? { insufficientLabel: 'Not enough TAO' } : {}),
        formatRao: rao => `${raoToExactTaoString(rao)} ${TAO_SYMBOL}`,
    });
    const issue = form.status === 'blocked' ? form.issue : null;
    // What the amount was filled with — MAX or a share — and on which account. A fill
    // follows the account to the next one, taken again from that one's maximum; a figure
    // typed by hand stays as typed, and is judged against the new account.
    const [shareFill, setShareFill] = useState<{
        percent: AmountShare;
        sender: string | null;
    } | null>(null);
    // A MAX or share still to be taken again from a new account's maximum: nothing is sent
    // until it is, so a swipe begun on the old figure cannot send the new one.
    const refillPending = shareFill !== null && shareFill.sender !== sender;
    const canSend =
        isFocused &&
        form.status === 'ready' &&
        !isSubmitting &&
        !route.settling &&
        !refillPending &&
        accountHold.known &&
        held === null;
    // Header back, system back and the edge swipe all wait while a transfer is in the air;
    // Ledger's journal keeps a handed-off transfer alive after the page is left.
    usePreventRemove(
        isSubmitting && (routedPlan ? routedPlan.profile : signingProfile) !== 'ledger',
        () => {}
    );
    // The field an error is about wears the error's edge. Judged on its own, not on which
    // issue is named first: a watch account's pill speaks of the account, while its
    // address is still wrong.
    const amountAtFault = amountRao > 0n && (exceedsBalance || recipientShortfallRao !== null);
    // An issue answers a tap where the cure is one tap away: a read that failed is asked
    // again — the portfolio's own, when that is the one that failed; a watch-only account
    // opens the account switcher.
    const onIssuePress =
        issue === null
            ? undefined
            : issue.reason === 'route_unavailable'
              ? issue.retryable
                  ? route.retry
                  : undefined
              : issue.reason === 'fee_unknown'
                ? fee.retry
                : issue.reason === 'balance_unavailable' && liveBalanceStatus !== 'ready'
                  ? () => void refresh()
                  : issue.retryable
                    ? () => setReading(count => count + 1)
                    : issue.reason === 'view_only' || issue.reason === 'route_unread'
                      ? () => openAccountSheet({ view: 'switcher' })
                      : undefined;
    const issueHint =
        issue?.reason === 'view_only' || issue?.reason === 'route_unread'
            ? 'Opens the account switcher'
            : issue?.retryable
              ? 'Tries again'
              : undefined;
    // A route that waits signs a first step, not the transfer: the slider says which.
    const slideWords = routeSlideWords((routedPlan ?? shownPlan)?.route.stages[0].kind, {
        slide: SEND_READY_LABEL,
        release: SEND_RELEASE_LABEL,
    }); // The slider's face, by the one rule every signing slider follows (`signingSlider`).
    const slider = useSigningSlider({
        flight: null,
        chainWait:
            held !== null
                ? {
                      sentence: settlingSentence(
                          held.blocks,
                          held.address ? labelOf(held.address) : 'this account'
                      ),
                  }
                : null,
        // Shut with the ready words: in the air, off screen, a route or a refill settling, the
        // account's busy check not answered.
        gate: isSubmitting || !isFocused || route.settling || refillPending || !accountHold.known,
        issue: sendFormIssue(
            form,
            onIssuePress && issueHint ? { press: onIssuePress, hint: issueHint } : undefined
        ),
        attempt: txError,
        ready: slideWords,
        strip: true,
    });
    // The sheet says the slider's one sentence first, then why the slider asks for a signer.
    const detailsNotes: DetailsNote[] = [
        ...(slider.sentence
            ? [
                  {
                      key: 'slider',
                      text: slider.sentence.text,
                      tone: slider.sentence.tone,
                      ...(slider.sentence.helpTopic
                          ? { helpTopic: slider.sentence.helpTopic }
                          : {}),
                  },
              ]
            : []),
        ...(route.face.kind === 'choose' && route.face.reason
            ? [
                  {
                      key: 'default',
                      text: route.face.reason,
                      tone: 'info' as const,
                      helpTopic: 'route-remember' as const,
                  },
              ]
            : []),
    ];

    const fillShare = useCallback(
        (percent: AmountShare) => {
            if (maxRao === null) return;
            amountEntry.fill(raoToTaoString(shareOfRao(maxRao, percent)), null);
            setShareFill({ percent, sender });
        },
        [maxRao, amountEntry, sender]
    );
    // The new account's maximum is final only once how it sends is known: its reach read,
    // the route it would take settled, and — through a route — that route's costs read.
    // Before that, the figure is the direct send's, which a route may lower or forbid.
    const maxSettled =
        maxRao !== null &&
        !checkingAccess &&
        reach !== 'unknown' &&
        !route.settling &&
        (!signsByRoute || routeCosts !== undefined || routeLimitRao !== null);
    // Once per switch, as soon as that maximum is final — never again on its own, so a
    // route's plan read for the new amount cannot chase the amount round.
    useEffect(() => {
        if (shareFill === null || shareFill.sender === sender || !maxSettled) return;
        fillShare(shareFill.percent);
    }, [shareFill, sender, maxSettled, fillShare]);
    const typeAmount = useCallback(
        (value: string) => {
            setShareFill(null);
            amountEntry.change(value);
        },
        [amountEntry]
    );

    // The amount is typed on the page's pad. Android keeps a keyboard already up over a field
    // that asks for none, so there it is put away first — once — and the amount takes the focus
    // when it has gone (dismissing blurs whatever holds the focus). iOS swaps it away itself.
    const awaitingKeyboardHide = useRef(false);
    const amountAfterKeyboard = useCallback(() => {
        if (awaitingKeyboardHide.current) return;
        awaitingKeyboardHide.current = true;
        const hidden = Keyboard.addListener('keyboardDidHide', () => {
            hidden.remove();
            awaitingKeyboardHide.current = false;
            amountInputRef.current?.focus();
        });
        Keyboard.dismiss();
    }, []);
    const keyboardInTheWay = () => Platform.OS === 'android' && Keyboard.isVisible();
    const focusAmount = useCallback(() => {
        if (keyboardInTheWay()) amountAfterKeyboard();
        else requestAnimationFrame(() => amountInputRef.current?.focus());
    }, [amountAfterKeyboard]);
    const amountFocusChange = useCallback(
        (focused: boolean) => {
            if (focused && keyboardInTheWay()) {
                amountAfterKeyboard();
                return;
            }
            setAmountFocused(focused);
        },
        [amountAfterKeyboard]
    );
    const chooseRecipient = useCallback((address: string) => {
        setRecipientAddress(address);
        setView('form');
    }, []);

    // Scanned, the address is in, and the card it becomes says so.
    const handleQRScanned = chooseRecipient;

    // Through a route the leaf signs: its key decides whether signing is a wait on a device.
    const inAppSigner = routedPlan
        ? isInAppSource(routedPlan.leaf.source)
        : wallet?.activeWallet != null && isInAppSource(wallet.activeWallet.source);
    const recipientLabel = isAddressValid ? labelOf(recipient) : truncateAddress(recipient);

    const handleSend = useCallback(async () => {
        if (!canSend || replyOwner.current !== null) return;
        if (signsByRoute ? routedPlan === null || route.intent === null : feeRao === null) return;
        const reply = {};
        replyOwner.current = reply;
        const ownsReply = () =>
            replyOwner.current === reply &&
            replyContext.current.walletId === wallet?.activeWallet?.id &&
            replyContext.current.generation === generation;
        const at = review.mark();
        review.set(null, at);
        setTxStatus('preparing');
        try {
            if (signsByRoute && routedPlan && route.intent) {
                const own = new AbortController();
                routedSigning.current = own;
                const outcome = await submitRoutedTransfer({
                    recipientAddress: recipient,
                    amountRao,
                    intent: route.intent,
                    reviewed: routedPlan,
                    reviewedWalletId: wallet?.activeWallet?.id,
                    networkGeneration: generation,
                    labels: {
                        from: wallet?.activeWallet?.label || truncateAddress(sender ?? ''),
                        to: recipientLabel,
                    },
                    signal: own.signal,
                    onLeafProgress: setLeafProgress,
                    onStatus: status => {
                        if (ownsReply()) setTxStatus(status);
                    },
                });
                if (!ownsReply()) return;
                if (outcome.status === 'refused' && outcome.result.refusal.kind === 'in-flight') {
                    // Another signature for this account is still out: the same wait as a booking.
                    setHeldAtSlide({ blocks: null, address: sender });
                    refreshHold();
                    return;
                }
                if (outcome.status === 'refused') {
                    const refusal = outcome.result.refusal;
                    // Moved under the review: the route is read again and says the rest, once.
                    if (
                        (refusal.kind === 'conditions-changed' || refusal.kind === 'chosen-gone') &&
                        review.reread(refusal.kind, at)
                    ) {
                        route.retry();
                        return;
                    }
                    review.set(
                        attemptLine(
                            'failed',
                            routedRefusalWord(refusal, labelOf, outcome.result.routes),
                            routedRefusalSentence(refusal, labelOf, outcome.result.routes)
                        ),
                        at
                    );
                    // Read again: what refused it may have moved, and a fresh plan says how.
                    route.retry();
                    return;
                }
                if (outcome.status === 'timeout') {
                    // It may still land: the account waits for the chain's answer, and the page
                    // says so for as long as it waits — not after it has answered.
                    setHeldAtSlide({ blocks: null, address: sender });
                    refreshHold();
                    // Shut until the transfer it was about changes: signing it again could
                    // send it twice.
                    review.set(
                        attemptLine(
                            'unconfirmed',
                            UNCONFIRMED_WORD,
                            unconfirmedSentence('Activity')
                        ),
                        at
                    );
                    route.retry();
                    return;
                }
                if (outcome.status === 'failed') {
                    review.set(attemptLine('failed', 'Transfer failed', outcome.message), at);
                    route.retry();
                    return;
                }
                setCompleted(true);
                return;
            }
            if (feeRao === null) return;
            await submitTransfer({
                recipientAddress: recipient,
                amountRao,
                reviewedFeeRao: feeRao,
                reviewedProfile: signingProfile,
                reviewedWalletId: wallet?.activeWallet?.id,
                networkGeneration: generation,
                labels: {
                    from: wallet?.activeWallet?.label || truncateAddress(sender ?? ''),
                    to: recipientLabel,
                },
                detachConfirmation: true,
                onStatus: status => {
                    if (ownsReply()) setTxStatus(status);
                },
            });
            if (ownsReply()) setCompleted(true);
        } catch (error) {
            if (!ownsReply()) return;
            // What was reviewed no longer holds: nothing was signed. The figures are read
            // again and the transfer waits for a new confirmation.
            // A Ledger's review that moved before it signed is the same change.
            if (
                error instanceof TransferConditionsChangedError ||
                error instanceof ReviewMovedError
            ) {
                if (review.reread('figures', at)) {
                    setReading(count => count + 1);
                    if (signsByRoute) route.retry();
                } else {
                    // The same change twice in a row: said, not read again a third time.
                    review.set(attemptLine('failed', 'Review again', error.message), at);
                }
                return;
            }
            // Nothing could be checked, nothing was signed: sliding again asks again.
            if (error instanceof SignatureCheckFailedError) {
                review.set(attemptLine('failed', error.word, error.message), at);
                return;
            }
            // Waiting, not failing: the message says for how long, and nothing is reported.
            if (error instanceof AccountSettlingError) {
                setHeldAtSlide({ blocks: error.blocks, address: error.address ?? sender });
                refreshHold();
                return;
            }
            if (isSignerDeclined(error, inAppSigner)) {
                showToast('Transaction cancelled', { type: 'info' });
                return;
            }
            captureError(error, 'transaction', 'transfer', {
                wallet_type: wallet?.activeWallet?.source ?? 'unknown',
                routed: signsByRoute,
            });
            review.set(
                attemptLine(
                    'failed',
                    'Transfer failed',
                    error instanceof Error ? error.message : 'Transaction failed'
                ),
                at
            );
            showToast('Transaction failed', { type: 'error' });
        } finally {
            routedSigning.current = null;
            setLeafProgress(null);
            if (replyOwner.current === reply) {
                replyOwner.current = null;
                setTxStatus('idle');
            }
            // Whatever came of it, the account is read again before the next slide.
            refreshHold();
        }
    }, [
        refreshHold,
        canSend,
        feeRao,
        signsByRoute,
        routedPlan,
        routeOffered,
        route,
        submitRoutedTransfer,
        labelOf,
        sender,
        submitTransfer,
        recipient,
        amountRao,
        generation,
        recipientLabel,
        inAppSigner,
        showToast,
        wallet,
    ]);

    // The steps are named as a swap's are: a connected wallet's signature is a wait.
    const statusLabel =
        ledgerProgressLabel(leafProgress ?? ledgerProgress, txStatus) ??
        (txStatus === 'idle'
            ? undefined
            : transactionStepLabel(txStatus === 'preparing' ? undefined : txStatus, inAppSigner));

    const feeState = resolveFeeBreakdownState({
        applicable: senderReadEnabled && !readFailed,
        loading: chain === null || fee.loading || (spendable !== null && !fee.isCurrent),
        totalRao: feeRao,
    });
    // One slot above the pad, one tenant at a time, as on Swap: the shares while nothing is
    // typed, the fault while the amount is wrong, the slider otherwise — and the slider at
    // once for what no amount can cure, and for a route still to be chosen: until it is,
    // there is no maximum for the shares to take.
    const slotTenant =
        held !== null || route.face.kind === 'choose' || route.face.kind === 'unavailable'
            ? 'slider'
            : resolveAmountSlot({
                  busy: isSubmitting,
                  amountAtFault: slider.stripLine !== null,
                  entered: amount !== '',
              });

    // The details open once there is a transfer to cost — through a route, from the last plan
    // while the next is read, so the row does not blink between keystrokes. A fee that could
    // not be priced offers its Retry there.
    const costsShown = form.status === 'ready' || (signsByRoute && shownPlan !== null);
    const routeDetails = useMemo(
        () =>
            rowsPlan
                ? sendRouteDetails({
                      plan: rowsPlan,
                      warnings: routedPlan?.costs.warnings ?? [],
                      amountRao,
                      sender: targetKey,
                      labelOf,
                      thresholdOf: route.thresholdOf,
                  })
                : null,
        [rowsPlan, routedPlan, amountRao, targetKey, labelOf, route.thresholdOf]
    );
    const detailsState = costsShown
        ? signsByRoute
            ? rowsPlan
                ? 'ready'
                : 'idle'
            : feeState
        : !signsByRoute && feeState === 'error'
          ? 'error'
          : 'idle';
    const fontScale = useFontScale();
    const windowWidth = useWindowLayout().width;
    const bottomInset = Math.max(insets.bottom, spacing.md);
    const recipientChoices =
        accountChoices('recipient', wallet?.wallets ?? [], sender !== null ? [sender] : []).length >
        0;
    // Where the foot stands: measured once — the page, the form as first shown and the foot —
    // and kept, so neither a keyboard that shrinks the page nor a foot that grows moves it.
    // Another window width or text size is another page: measured again.
    const [viewportHeight, setViewportHeight] = useState<number | null>(null);
    const [baseFormHeight, setBaseFormHeight] = useState<number | null>(null);
    const [formHeight, setFormHeight] = useState(0);
    const [baseFootHeight, setBaseFootHeight] = useState<number | null>(null);
    const [footHeight, setFootHeight] = useState(0);
    // Each part's first layout after the page changes shape is taken anew; until then, kept.
    const frame = `${windowWidth}:${fontScale}`;
    const measuredFor = useRef(frame);
    const remeasure = useRef({ viewport: false, form: false, foot: false });
    if (measuredFor.current !== frame) {
        measuredFor.current = frame;
        remeasure.current = { viewport: true, form: true, foot: true };
    }
    const measured = (
        part: 'viewport' | 'form' | 'foot',
        height: number,
        set: (update: (kept: number | null) => number) => void
    ) => {
        const anew = remeasure.current[part];
        remeasure.current[part] = false;
        set(kept => (anew ? height : (kept ?? height)));
    };
    // The foot's bottom edge, where the keys end: in the middle of the room the form first
    // left, with the foot as first measured. A slot that grows (a message on the slider)
    // takes from the room above it; the keys stay put.
    const footBottom =
        viewportHeight === null || baseFormHeight === null || baseFootHeight === null
            ? null
            : baseFormHeight +
              Math.max(
                  layout.sectionGap,
                  (viewportHeight - spacing.sm - bottomInset - baseFormHeight - baseFootHeight) / 2
              ) +
              baseFootHeight;
    const footGap =
        footBottom === null
            ? layout.sectionGap
            : Math.max(layout.sectionGap, footBottom - formHeight - footHeight);
    // The address takes the typing once the page has come in, not while it slides: the
    // keyboard never rides the push. Once — a return from a page over it is not an arrival.
    const recipientInputRef = useRef<TextInputInstance>(null);
    const arrived = useRef(false);
    useEffect(
        () =>
            navigation.addListener('transitionEnd', event => {
                if (event.data.closing || arrived.current) return;
                arrived.current = true;
                recipientInputRef.current?.focus();
            }),
        [navigation]
    );
    // Back while the camera is up closes the camera, not the page and the form with it.
    useEffect(() => {
        if (view !== 'scanner') return;
        return navigation.addListener('beforeRemove', event => {
            // Only a way back (the edge, the back button) closes the camera instead.
            if (!['GO_BACK', 'POP'].includes(event.data.action.type)) return;
            event.preventDefault();
            setView('form');
        });
    }, [view, navigation]);
    // An account picked on the account picker comes back as the recipient, once.
    usePickedAccount(picked, navigation, chooseRecipient);

    // The route choice is offered only while a route through another account is: once none
    // is, its sheet gives way to the form.
    useEffect(() => {
        if (view === 'route' && (!routeOffered || targetKey === null)) setView('form');
    }, [view, routeOffered, targetKey]);

    const openRoute = () => {
        amountInputRef.current?.blur();
        setAmountFocused(false);
        setView('route');
    };

    // The free TAO, as Swap's header carries it: τ, or its worth in the currency in view.
    const showHeaderBalance =
        sender !== null && snapshotAddress === sender && hasVisibleWalletSnapshot;

    // On a window with room the form keeps a small phone's width and the account's own
    // transfers stand beside it (the owner's decision, 2026-11-12).
    const twoPane = useTwoPane();

    if (view === 'scanner') {
        return (
            <ScreenWrapper backgroundColor={colors.background.primary}>
                <QRScanner
                    onScanned={handleQRScanned}
                    onCancel={() => setView('form')}
                    colors={colors}
                />
            </ScreenWrapper>
        );
    }

    return (
        <TwoPane
            twoPane={twoPane}
            list={
                <ScreenWrapper ground="account">
                    <ScreenHeader
                        title="Send"
                        testID="SendTitle"
                        onBack={() => navigation.goBack()}
                        actions={
                            // The page's money, as every page that offers it switches it: the amount,
                            // the balance and the costs all read in the one chosen.
                            usd.usdAvailable && (
                                <CurrencyToggleButton
                                    isUsd={usd.usdMode}
                                    fiat={usd.fiat}
                                    onPress={() => {
                                        amountEntry.resetDraft();
                                        usd.changeUsdMode(!usd.usdMode);
                                    }}
                                    testID="send-currency-toggle"
                                />
                            )
                        }
                    />
                    <Divider />
                    <View style={s.accountRow}>
                        <AccountHeaderRow
                            signing
                            disabled={isSubmitting}
                            onPress={() => openAccountSheet({ view: 'switcher' })}
                            balance={
                                showHeaderBalance
                                    ? headerFreeBalanceText(
                                          unstakedRao,
                                          usdDisplayActive ? taoUsdRate : null,
                                          usd.fiat
                                      )
                                    : null
                            }
                        />
                    </View>
                    <Divider />
                    {/* Fixed, as Swap's form stands: the page is laid out to the screen and never
                        scrolls — kept a scroll view only so a tap lands while the keyboard is up. */}
                    <ScrollView
                        style={s.scroll}
                        contentContainerStyle={[s.container, { paddingBottom: bottomInset }]}
                        keyboardShouldPersistTaps="handled"
                        scrollEnabled={false}
                        alwaysBounceVertical={false}
                        showsVerticalScrollIndicator={false}
                        onLayout={event => {
                            const { height } = event.nativeEvent.layout;
                            measured('viewport', height, setViewportHeight);
                        }}
                    >
                        <View
                            style={s.form}
                            onLayout={event => {
                                const { height } = event.nativeEvent.layout;
                                setFormHeight(height);
                                measured('form', height, setBaseFormHeight);
                            }}
                        >
                            {/* Recipient: typed, pasted, scanned, or one of this phone's accounts picked
                            on a page of its own; a valid address becomes the account it names. */}
                            <View style={s.fieldGroup}>
                                <AccountAddressField
                                    title="Recipient"
                                    placeholder="Enter wallet address"
                                    value={recipientAddress}
                                    onChangeText={setRecipientAddress}
                                    // The page opens into typing: address first, once it has slid in. The
                                    // return key is the way forward, and hands the typing to the amount.
                                    inputRef={recipientInputRef}
                                    onSubmitEditing={focusAmount}
                                    onFocus={() => setRecipientFocused(true)}
                                    onBlur={() => setRecipientFocused(false)}
                                    wallets={wallet?.wallets ?? []}
                                    // With no other account to pick, no button for it.
                                    onPickAccounts={
                                        recipientChoices
                                            ? () =>
                                                  navigation.navigate('PickAccounts', {
                                                      purpose: 'recipient',
                                                      title: 'Recipient',
                                                      exclude: sender !== null ? [sender] : [],
                                                  })
                                            : undefined
                                    }
                                    onScan={() => setView('scanner')}
                                    busy={isSubmitting}
                                    testID="send-recipient-input"
                                    cardTestID="send-recipient-card"
                                    choicesTestID="send-my-accounts"
                                />
                                {isSelfSend && (
                                    <InlineNotice
                                        tone="warning"
                                        text="This is the account you are sending from."
                                        testID="send-self-notice"
                                    />
                                )}
                            </View>

                            {/* Amount: the swap's own card as a single field, TAO fixed — nothing to
                            choose — and no balance line: the header carries the account's. MAX is the
                            shares' own, under it: one MAX on the page. */}
                            <View style={s.fieldGroup}>
                                {/* The figure in the other unit stands on the caption's line, at its far
                                    right — in τ while the page speaks a currency, roughly in the currency
                                    while it speaks τ: the field holds only what is typed. */}
                                <FieldLabel
                                    title="Amount"
                                    trailing={
                                        usd.usdAvailable ? (
                                            <AmountText
                                                style={s.amountEquivalent}
                                                {...figureFitProps}
                                                maxFontSizeMultiplier={chromeMaxFontMultiplier}
                                                testID="send-amount-equivalent"
                                            >
                                                {(usd.usdMode
                                                    ? amountEntry.equivalent
                                                    : fiatEstimateText(
                                                          amount,
                                                          taoUsdRate,
                                                          usd.fiat
                                                      )) ?? ' '}
                                            </AmountText>
                                        ) : undefined
                                    }
                                />
                                <SwapAmountCard
                                    compact
                                    label="Amount"
                                    value={amountEntry.value}
                                    onChangeValue={typeAmount}
                                    {...usdUnitFieldProps(
                                        usd,
                                        usdEntryActive,
                                        amountEntry.resetDraft
                                    )}
                                    active={amountFocused}
                                    error={amountAtFault}
                                    onFocusChange={amountFocusChange}
                                    inputRef={amountInputRef}
                                    testID="send-amount"
                                />
                                {/* Every figure of the transfer is behind this one row, as on Swap: quiet
                                until the transfer is priced, then a door to its details. It stands under
                                the amount at Swap's step under its cards (the group's gap). */}
                                {sender !== null && (
                                    <SendTransactionDetails
                                        state={detailsState}
                                        onRetry={signsByRoute ? undefined : fee.retry}
                                        sender={sender}
                                        senderName={labelOf(sender)}
                                        recipient={isAddressValid ? recipient : null}
                                        recipientName={recipientLabel}
                                        amountRao={amountRao}
                                        feeRao={feeRao}
                                        route={signsByRoute ? routeDetails : null}
                                        notes={detailsNotes}
                                        labelOf={labelOf}
                                        blocked={isSubmitting}
                                    />
                                )}
                            </View>

                            {route.repeatable && (
                                <AppButton
                                    variant="neutral"
                                    label="Open a second one"
                                    disabled={isSubmitting}
                                    onPress={route.repeat}
                                    testID="send-repeat"
                                />
                            )}
                        </View>
                        {/* The page's foot: the slot and the keys, set once in the middle of the room
                            the form first leaves, and kept there — what appears above it later (a
                            notice, a line in another currency) takes from the room, never moves it. */}
                        <View style={{ height: footGap }} />
                        <View
                            style={[s.foot, footBottom === null && s.veiled]}
                            // Unseen until it is placed: not touched or read out either.
                            pointerEvents={footBottom === null ? 'none' : 'box-none'}
                            accessibilityElementsHidden={footBottom === null}
                            importantForAccessibility={
                                footBottom === null ? 'no-hide-descendants' : 'auto'
                            }
                            onLayout={event => {
                                const { height } = event.nativeEvent.layout;
                                setFootHeight(height);
                                measured('foot', height, setBaseFootHeight);
                            }}
                        >
                            {blockedBy === 'connect' && !isSubmitting ? (
                                <ConnectWalletPrompt />
                            ) : slotTenant === 'chips' ? (
                                <AmountShares
                                    ready={maxSettled}
                                    onFill={fillShare}
                                    verb="Send"
                                    height={swipeTrackHeight(fontScale)}
                                    testIDPrefix="send"
                                />
                            ) : slotTenant === 'fault' && slider.stripLine !== null ? (
                                // A blocker cured elsewhere — the amount among them — stands in the
                                // slider's place, its tap the cure; one the slider says over (an
                                // outcome not known yet) leaves the slider there.
                                <AmountFaultPill
                                    label={slider.stripLine.word}
                                    fontScale={fontScale}
                                    onPress={slider.stripLine.remedy?.press}
                                    accessibilityHint={slider.stripLine.remedy?.hint}
                                    testID="send-issue"
                                />
                            ) : slotTenant === 'slider' &&
                              (route.face.kind === 'choose' ||
                                  route.face.kind === 'unavailable') ? (
                                // The slider IS the button while there is no live chosen route
                                // choosing arms it; the diagnostic face opens the
                                // all-disabled tree with every reason.
                                <View style={s.faceBlock}>
                                    <AppButton
                                        label={
                                            route.face.kind === 'choose'
                                                ? 'Choose signer'
                                                : 'Routes unavailable'
                                        }
                                        variant={
                                            route.face.kind === 'choose' ? 'accent' : 'neutral'
                                        }
                                        onPress={openRoute}
                                        disabled={isSubmitting}
                                        testID="send-route-face"
                                    />
                                </View>
                            ) : slotTenant === 'slider' ? (
                                <SwipeToConfirm
                                    testID="send-confirm-slider"
                                    onConfirm={handleSend}
                                    slideLabel={slider.slideLabel}
                                    releaseLabel={slider.releaseLabel}
                                    labelTone={slider.labelTone}
                                    onBlockedPress={slider.onBlockedPress}
                                    accessibilityHint={slider.accessibilityHint}
                                    disabled={slider.disabled}
                                    held={slider.held}
                                    trailingAction={
                                        route.face.kind === 'slider' && route.face.icon
                                            ? {
                                                  onPress: openRoute,
                                                  accessibilityLabel: 'Change signer',
                                                  disabled: isSubmitting,
                                                  testID: 'send-route-pen',
                                              }
                                            : undefined
                                    }
                                    status={
                                        txStatus === 'idle' || txStatus === 'signing'
                                            ? txStatus
                                            : 'submitting'
                                    }
                                    statusLabel={statusLabel}
                                    // Each new reading is a new review, and so is another account or
                                    // amount: a gesture begun on the last one cannot confirm this one.
                                    resetToken={`${walletId ?? ''}:${reading}:${amountRao}:${route.selectedKey ?? ''}:${route.intent === transferIntent ? '' : 'repeat'}`}
                                    colors={colors}
                                />
                            ) : null}
                            {/* The pad, the page's own last block — in the flow, never over it. It is the
                                page's and stays under every sheet, the route chooser's included
                                (2026-10-31), as on Swap: nothing on the page moves as a sheet opens or
                                closes. While a transfer is in the air it keeps its place, unseen and
                                untouchable, so the slider above it does not move. */}
                            <View
                                style={[s.keypadDock, isSubmitting && s.veiled]}
                                pointerEvents={isSubmitting ? 'none' : 'auto'}
                                accessibilityElementsHidden={isSubmitting}
                                importantForAccessibility={
                                    isSubmitting ? 'no-hide-descendants' : 'auto'
                                }
                            >
                                <NumericKeypad
                                    onKey={key => {
                                        setShareFill(null);
                                        amountEntry.applyKey(key);
                                    }}
                                    onHoldClear={() => typeAmount('')}
                                    testIDPrefix="send"
                                />
                            </View>
                        </View>
                    </ScrollView>

                    {/* The route choice as a sheet over the page, as on Swap. */}
                    {targetKey !== null && (
                        <RouteChooserSheet
                            visible={view === 'route'}
                            onClose={() => setView('form')}
                            draft={routeDraft}
                            target={targetKey}
                            labelOf={labelOf}
                            walletOf={walletOf}
                            proxyMarkOf={proxyMarks}
                            onUse={result => routeUse(result, signingPick(route))}
                            onRetry={route.retry}
                            failed={route.failed}
                            disabled={isSubmitting}
                            testID="send-route-choice"
                        />
                    )}
                </ScreenWrapper>
            }
            detail={
                <ActivityPage
                    only={{ kinds: ['send'], account: sender, empty: 'No transfers yet.' }}
                />
            }
        />
    );
}

const sendStyles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        accountRow: {
            paddingTop: spacing.sm,
        },
        // The other unit's figure on the Amount caption's line, at its right edge.
        amountEquivalent: {
            ...textStyles(colors).label,
            ...amountFigures,
            color: colors.text.tertiary,
            writingDirection: 'ltr',
            flexShrink: 1,
            textAlign: 'right',
        },
        scroll: {
            flex: 1,
        },
        // Fills the viewport, so the foot can take the screen's bottom edge when the page is
        // shorter than the screen.
        container: {
            flexGrow: 1,
            paddingTop: spacing.sm,
        },
        form: {
            gap: layout.sectionGap,
        },
        foot: {
            gap: spacing.sm,
        },
        keypadDock: {
            gap: spacing.sm,
            paddingTop: spacing.sm,
        },
        fieldGroup: {
            gap: spacing.sm,
        },
        // Present and taking its place, but not seen, touched or read out.
        veiled: {
            opacity: 0,
        },
        faceBlock: {
            gap: spacing.sm,
        },
    })
);
