import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import { useReviewError } from '@/src/hooks/useReviewError';
import { ownKeyRefusal } from '@/src/lib/signer-descriptor';
import { WATCH_ONLY_WORD } from '@/src/lib/signing-slider';
import { ledgerProgressLabel } from '@/src/types/ledger';
/**
 * Buying into a root validator's basket: a stack page with Send's amount form.
 *
 * The amount is the field read as rao, checked against the fund's own minimum (every leg of
 * the split must buy something, dividends the chain adds first included), what the account
 * can spend alive, and the exit the buy would
 * leave behind. The review is the form frozen: right before signing, everything is read
 * again from the chain, and a change stops the slide for a new look. Always behind the MEV
 * shield — the chain sets no price limit on the ~125 purchases a buy makes.
 *
 * Nothing on screen estimates what the buy will be worth: no figure on chain can. The
 * risk is said once, in one notice with its (!), and the rest lives behind the (?)s.
 */
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
    type TextInputInstance,
    type ScrollViewInstance,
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
import { AccountHeaderRow } from '@/src/components/AccountHeaderRow';
import { useActionModals } from '@/src/contexts/action-modals';
import { ScreenWrapper } from '@/src/components/ScreenWrapper';
import { ScreenHeader } from '@/src/components/ui/ScreenHeader';
import { Divider } from '@/src/components/ui/Divider';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { ConnectWalletPrompt } from '@/src/components/ConnectWalletPrompt';
import { ACCOUNT_NEEDED_LABEL } from '@/src/lib/connect-wallet-prompt';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { SwapAmountCard } from '@/src/components/swap/SwapAmountCard';
import { DetailsRow } from '@/src/components/swap/DetailsGroup';
import { AmountShares, type AmountShare } from '@/src/components/ui/AmountShares';
import { AmountFaultPill, resolveAmountSlot } from '@/src/components/ui/AmountSlot';
import { NumericKeypad } from '@/src/components/ui/NumericKeypad';
import { InlineNotice } from '@/src/components/ui/InlineNotice';
import { CommandCapsule } from '@/src/components/ui/CommandCapsule';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { WalletContext } from '@/src/contexts/WalletContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useToast } from '@/src/contexts/ToastContext';
import { useAppMode } from '@/src/contexts/AppModeContext';
import { useMevPreference } from '@/src/contexts/MevPreferenceContext';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useKeyedEstimate } from '@/src/hooks/useKeyedEstimate';
import { useMevSetup } from '@/src/hooks/useMevSetup';
import { useRelayFunding } from '@/src/hooks/useRelayFunding';
import { useTaoUsdEntry } from '@/src/hooks/useTaoUsdEntry';
import { usdUnitFieldProps } from '@/src/lib/usd-unit-field';
import { useUsdAmountEntry } from '@/src/hooks/useUsdAmountEntry';
import {
    useBasketBuySubmit,
    BasketBuyConditionsChangedError,
    type BasketBuyReview,
} from '@/src/hooks/useBasketBuySubmit';
import {
    buildStakeIntoBasketMethod,
    basketCoverage,
    buyAdmission,
    buyReturnRao,
    coverPercentText,
    coverWarns,
    buyMaximumForMode,
    buyMinimumRao,
    basketSliderIssue,
    BASKET_BLOCK_LABELS,
    BASKET_GATE_LABELS,
    type BasketBuyCheck,
    type BasketIssue,
} from '@/src/lib/basket-buy';
import {
    AccountSettlingError,
    SignatureCheckFailedError,
    settlingSentence,
} from '@/src/lib/pending-transactions';
import { useAccountBusy } from '@/src/hooks/usePendingJournal';
import { accountLabelOf } from '@/src/lib/account-label';
import type { AccountBalancesRao } from '@/src/lib/subtensor-ws-client';
import {
    formatRaoFixedDown,
    raoToExactTaoString,
    raoToTaoString,
    taoStringToRao,
} from '@/src/lib/swap/amount';
import { shareOfRao } from '@/src/lib/swap/positions';
import { FREE_TAO_LABEL, FREE_TAO_SIDE } from '@/src/lib/swap/sides';
import { sideUsdRate } from '@/src/lib/swap/usd-mode';
import {
    applyRelayFunding,
    isMevModeSupported,
    resolvePreferredMevMode,
    type SwapMevMode,
} from '@/src/lib/swap/mev-mode';
import { estimateFeeForMode, type SwapFeeEstimate } from '@/src/lib/swap/fee';
import { feeBreakdownValue, resolveFeeBreakdownState } from '@/src/lib/fee-breakdown';
import {
    transactionStepLabel,
    UNCONFIRMED_WORD,
    attemptLine,
    type TransactionStory,
} from '@/src/lib/transaction-copy';
import type { SliderLine } from '@/src/lib/signing-slider';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { isSignerDeclined } from '@/src/lib/signer-declined';
import { captureError } from '@/src/lib/sentry-utils';
import { resolveWalletTradeCapability } from '@/src/lib/wallet-trade-capability';
import { TAO_SYMBOL } from '@/src/lib/format-utils';
import {
    spacing,
    swipeTrackHeight,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useFontScale } from '@/src/hooks/useFontScale';

const NO_ALPHA_PRICES: Readonly<Record<string, bigint>> = Object.freeze({});

/** An exact τ figure without trailing zeros: shorter, never rounded. */
function exactTao(rao: bigint): string {
    const exact = raoToExactTaoString(rao);
    return exact.includes('.') ? exact.replace(/0+$/, '').replace(/\.$/, '') : exact;
}
const READY_LABEL = 'Slide to buy';
/** The estimate is shown to four decimals: one unit of the last digit, in rao. */
const RETURN_UNIT = 100_000n;
const RELEASE_LABEL = 'Release to buy';

/** What the chain says the buyer can spend, and its floor, read afresh for each look. */
interface BuyerReading {
    balances: AccountBalancesRao;
    existentialDepositRao: bigint;
    chainMinimumRao: bigint;
}

export function BasketBuyScreen() {
    const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'BasketBuy'>>();
    const route = useRoute<RouteProp<RootStackParamList, 'BasketBuy'>>();
    const { hotkey, validatorName } = route.params;
    const isFocused = useIsFocused();
    const insets = useSafeAreaInsets();
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const { showToast } = useToast();
    const { openAccountSheet } = useActionModals();
    const { profile, generation } = useNetwork();
    const subtensor = useContext(SubtensorContext);
    const wallet = useContext(WalletContext);
    const { mode: level } = useAppMode();
    const { preference } = useMevPreference();
    const {
        submit,
        status: submitStatus,
        inAppSigner,
        cancelLedger,
        ledgerProgress,
    } = useBasketBuySubmit();
    const signingProfile = getTransactionSigningProfile(wallet?.activeWallet);
    // Reply ownership only; the submit coordinator owns preflight eligibility and cancellation.
    const replyOwner = useRef<object | null>(null);
    useEffect(
        () => () => {
            replyOwner.current = null;
        },
        []
    );
    const amountInputRef = useRef<TextInputInstance>(null);
    const scrollViewRef = useRef<ScrollViewInstance | null>(null);
    const [amount, setAmount] = useState('');
    const [amountFocused, setAmountFocused] = useState(false);
    const [busy, setBusy] = useState(false);
    const [completed, setCompleted] = useState(false);
    // Preserve the sheet's dismissal lock for header, system Back and the edge swipe.
    usePreventRemove(busy && signingProfile !== 'ledger', () => {});
    useEffect(() => {
        if (completed && !busy && navigation.isFocused()) navigation.goBack();
    }, [completed, busy, navigation]);
    // Each opening, and each "the basket changed", reads the chain again — a new review.
    const [reading, setReading] = useState(0);
    useEffect(() => {
        if (isFocused) setReading(count => count + 1);
    }, [isFocused]);

    const address = wallet?.address ?? null;
    const reviewScope = JSON.stringify([generation, address, wallet?.activeWallet?.id, hotkey]);
    const reviewScopeRef = useRef(reviewScope);
    reviewScopeRef.current = reviewScope;
    useEffect(() => {
        replyOwner.current = null;
        setBusy(false);
        setCompleted(false);
        cancelLedger();
    }, [isFocused, reviewScope, cancelLedger]);
    const tradeCapability = resolveWalletTradeCapability({
        activeWallet: wallet?.activeWallet ?? null,
        address,
        isConnected: wallet?.isConnected ?? false,
    });

    // --- the transport: always shielded, routed as a swap is --------------------------
    const mev = useMevSetup(address);
    const routeMode = resolvePreferredMevMode({
        level,
        // A basket buy is never sent in the clear: the chain sets no price limit on it.
        enabled: true,
        preferred: preference.mode,
        support: mev.support,
        relayAccount: mev.relayAccount,
    });
    // The fee does not depend on the amount (a fixed-width u64), so one call prices it.
    const pricedMethod = useMemo(() => buildStakeIntoBasketMethod(hotkey, 1n), [hotkey]);
    const relayFunding = useRelayFunding({
        traderProfile: signingProfile,
        relayAddress: routeMode === 'personal' ? (mev.personalRelay?.address ?? null) : null,
        traderAddress: address,
        carries: { method: pricedMethod },
        active: isFocused,
        networkGeneration: generation,
    });
    const transport = applyRelayFunding({
        level,
        mode: routeMode,
        support: mev.support,
        funding: relayFunding.funding,
    });
    const modeSupported = isMevModeSupported(transport.mode, mev.support);
    const shieldMode: Exclude<SwapMevMode, 'off'> | null =
        transport.mode === 'off' || !modeSupported ? null : transport.mode;

    // --- what is read: the basket, the buyer, the fee ---------------------------------
    const readsEnabled = isFocused && address !== null && subtensor !== null;
    const checkReading = useKeyedEstimate<BasketBuyCheck>({
        key: `${generation}:${address}:${hotkey}:${reading}`,
        enabled: readsEnabled,
        label: 'BasketBuy check',
        connected: Boolean(subtensor?.isConnected),
        estimate: () => subtensor!.getBasketBuyCheck(address!, hotkey),
    });
    const check = checkReading.isCurrent ? checkReading.value : null;
    const buyerReading = useKeyedEstimate<BuyerReading>({
        key: `${generation}:${address}:${reading}`,
        enabled: readsEnabled,
        label: 'BasketBuy balance',
        connected: Boolean(subtensor?.isConnected),
        estimate: async () => {
            const [balances, existentialDepositRao, chainMinimumRao] = await Promise.all([
                subtensor!.getAccountBalancesRaoStrict(address!),
                subtensor!.getExistentialDepositRao(),
                subtensor!.getMinStakeRao(),
            ]);
            return existentialDepositRao === null || chainMinimumRao === null
                ? null
                : { balances, existentialDepositRao, chainMinimumRao };
        },
    });
    const buyer = buyerReading.isCurrent ? buyerReading.value : null;
    const feeReading = useKeyedEstimate<SwapFeeEstimate>({
        key:
            shieldMode === null
                ? ''
                : `${generation}:${address}:${hotkey}:${shieldMode}:${transport.gate}:${reading}:${signingProfile}:${mev.personalRelay?.address ?? ''}:standard:${profile.relay?.feeAddress ?? ''}:${profile.relay?.feeRao ?? 0n}`,
        enabled: readsEnabled && shieldMode !== null && transport.gate === 'none',
        label: 'BasketBuy fee',
        connected: Boolean(subtensor?.isConnected),
        estimate: () =>
            estimateFeeForMode(subtensor!, {
                address: address!,
                profile: signingProfile,
                wrapperAddress: mev.personalRelay?.address,
                method: pricedMethod,
                mode: shieldMode!,
                relay: profile.relay,
                knownWrapperRao:
                    relayFunding.funding.status === 'known'
                        ? relayFunding.funding.wrapperFeeRao
                        : null,
            }),
    });
    const fee = feeReading.isCurrent ? feeReading.value : null;

    // --- the amount, in rao -----------------------------------------------------------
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
    // What the last buy said belongs to the buy it was about: this account and validator on
    // this network, this amount, this way of sending; a read again of the basket is a new review.
    const reviewStable = `${reviewScope}|${amountRao}|${transport.mode}`;
    const buyReview = useReviewError<SliderLine>(`${reviewStable}|${reading}`, reviewStable);
    const txError = buyReview.error;
    // A transaction of this account — or of the relay that pays beside it — whose outcome is
    // not known yet holds the slider shut ahead of the slide, as Send's and Swap's, and as the
    // signature itself refuses it; it opens by itself once the chain has answered.
    const relayBeside =
        transport.mode === 'personal' && mev.personalRelay && mev.personalRelay.address !== address
            ? mev.personalRelay.address
            : null;
    const labelOf = useMemo(() => accountLabelOf(wallet?.wallets ?? []), [wallet?.wallets]);
    const accountHold = useAccountBusy({
        targets: address ? [address, ...(relayBeside ? [relayBeside] : [])] : [],
        leaf: null,
    });
    const [heldAtSlide, setHeldAtSlide] = useState<{
        blocks: number | null;
        address: string | null;
    } | null>(null);
    useEffect(() => setHeldAtSlide(null), [accountHold.answered, address, generation]);
    const refreshHold = accountHold.refresh;
    const held = busy
        ? null
        : (heldAtSlide ?? (accountHold.known && accountHold.busy ? accountHold : null));

    const minimumRao =
        check !== null && buyer !== null
            ? buyMinimumRao(buyer.chainMinimumRao, check.summary.holdings, check.queue)
            : null;
    const maximumRao =
        buyer !== null && fee !== null && shieldMode !== null
            ? buyMaximumForMode({
                  balances: buyer.balances,
                  existentialDepositRao: buyer.existentialDepositRao,
                  fee,
                  mode: shieldMode,
              })
            : null;
    const cannotReachMinimum =
        minimumRao !== null && maximumRao !== null && maximumRao < minimumRao;
    const admission =
        check !== null && minimumRao !== null && maximumRao !== null
            ? buyAdmission({ check, amountRao, minimumRao, maximumRao })
            : null;
    const coverage = useMemo(
        () => (check !== null ? basketCoverage(check.summary) : null),
        [check]
    );
    const coverText = coverage !== null ? coverPercentText(coverage) : null;
    // No amount can be bought: the fills that would type one are shut.
    const noAmountFits = cannotReachMinimum || admission?.block === 'poor-cover';

    const readFailed = (estimate: { isCurrent: boolean; loading: boolean; value: unknown }) =>
        estimate.isCurrent && !estimate.loading && estimate.value === null;
    const rereadAll = useCallback(() => setReading(count => count + 1), []);

    // --- where the form stands --------------------------------------------------------
    const issue: BasketIssue | null = (() => {
        if (tradeCapability === 'view-only') {
            return { label: ownKeyRefusal(wallet?.activeWallet, WATCH_ONLY_WORD) };
        }
        // No account to buy with (or a Ledger to connect): the slot below offers the way to one.
        if (tradeCapability !== 'ready') return { label: ACCOUNT_NEEDED_LABEL };
        if (shieldMode === null) return { label: 'No MEV Shield here' };
        if (transport.gate !== 'none') {
            return {
                label: BASKET_GATE_LABELS[transport.gate],
                pending: transport.gate === 'relay_checking',
                retry:
                    transport.gate === 'relay_balance_unknown' ? relayFunding.recheck : undefined,
            };
        }
        if (readFailed(checkReading)) {
            return { label: 'Basket unavailable', retry: checkReading.retry };
        }
        if (readFailed(buyerReading)) {
            return { label: 'Balances unavailable', retry: buyerReading.retry };
        }
        if (readFailed(feeReading)) {
            return { label: 'Fee unavailable', retry: feeReading.retry };
        }
        if (admission === null) return null;
        // Too little to reach this basket's minimum once the fee is kept: said before any
        // amount is typed, not after the user has worked it out key by key.
        if (
            cannotReachMinimum &&
            (admission.block === 'below-minimum' || admission.block === 'over-balance')
        ) {
            return { label: 'Not enough TAO' };
        }
        const block = admission.block;
        if (block === 'dividends-settling') {
            return {
                label: BASKET_BLOCK_LABELS[block],
                helpTopic: 'basket-dividends-settling',
            };
        }
        if (block === 'poor-cover') {
            return {
                label: `Returns ${coverText} of a buy`,
                sentence: `A buy here comes back as about ${coverText} of what you put in`,
                helpTopic: 'basket-cover',
            };
        }
        if (block === null || amountRao === 0n) {
            return block !== null && block !== 'below-minimum' && block !== 'over-balance'
                ? { label: BASKET_BLOCK_LABELS[block] }
                : null;
        }
        if (block === 'below-minimum') {
            return {
                label: `At least ${exactTao(minimumRao!)} ${TAO_SYMBOL}`,
                amount: true,
                fill: minimumRao!,
            };
        }
        if (block === 'over-balance') {
            return { label: 'Not enough TAO + fee', amount: true };
        }
        return { label: BASKET_BLOCK_LABELS[block] };
    })();
    const ready =
        issue === null && admission !== null && admission.block === null && amountRao > 0n;
    const pendingLabel =
        issue === null && !ready
            ? admission === null
                ? 'Checking the basket…'
                : 'Enter an amount'
            : null;

    const fillShare = useCallback(
        (percent: AmountShare) => {
            if (maximumRao === null) return;
            amountEntry.fill(raoToTaoString(shareOfRao(maximumRao, percent)), null);
        },
        [maximumRao, amountEntry]
    );
    // A tap on the issue does what cures it: reads again, or fills exactly the minimum.
    const onIssuePress =
        issue === null
            ? undefined
            : issue.fill !== undefined
              ? () => amountEntry.fill(raoToExactTaoString(issue.fill!), null)
              : issue.retry;
    // What a tap on the issue does, for a screen reader that cannot see the cure.
    const issueHint =
        issue === null
            ? undefined
            : issue.fill !== undefined
              ? 'Fills the minimum'
              : issue.retry !== undefined
                ? 'Tries again'
                : undefined;

    const story: TransactionStory = useMemo(
        () => ({
            kind: 'basket',
            amount: { rao: amountRao, unit: TAO_SYMBOL },
            from: FREE_TAO_LABEL,
            to: `${validatorName} basket`,
        }),
        [amountRao, validatorName]
    );

    const handleBuy = useCallback(async () => {
        if (
            !navigation.isFocused() ||
            busy ||
            replyOwner.current !== null ||
            !ready ||
            !subtensor ||
            address === null ||
            shieldMode === null ||
            fee === null ||
            coverage === null
        )
            return;
        const reply = {};
        replyOwner.current = reply;
        const ownsReply = () =>
            replyOwner.current === reply &&
            navigation.isFocused() &&
            reviewScopeRef.current === reviewScope;
        const at = buyReview.mark();
        buyReview.set(null, at);
        setBusy(true);
        try {
            const review: BasketBuyReview = {
                signingProfile,
                walletId: wallet?.activeWallet?.id,
                address,
                hotkey,
                amountRao,
                reviewedFeeRao: fee.totalRao,
                coverage,
                mode: shieldMode,
                relay: profile.relay ? { ...profile.relay } : null,
                personalRelay:
                    shieldMode === 'personal' && mev.personalRelay
                        ? {
                              walletId: mev.personalRelay.walletId,
                              address: mev.personalRelay.address,
                          }
                        : null,
                story,
            };
            const outcome = await submit(review, ownsReply);
            if (!ownsReply()) return;
            if (outcome.status === 'bought') {
                setCompleted(true);
                return;
            }
            if (outcome.status === 'unknown') {
                // It may still land, or landed and could not be read: the account waits for the
                // chain's answer, and once it has answered the page still says what to check
                // before buying again.
                buyReview.set(attemptLine('unconfirmed', UNCONFIRMED_WORD, outcome.message), at);
                setHeldAtSlide({ blocks: null, address });
                refreshHold();
                return;
            }
            buyReview.set(attemptLine('failed', 'Buy failed', outcome.message), at);
        } catch (error) {
            if (!ownsReply()) return;
            // The basket moved under the review: read again, and said only if it moves again.
            if (error instanceof BasketBuyConditionsChangedError) {
                if (buyReview.reread('basket', at)) rereadAll();
                else buyReview.set(attemptLine('failed', 'Review again', error.message), at);
                return;
            }
            if (error instanceof AccountSettlingError) {
                setHeldAtSlide({ blocks: error.blocks, address: error.address ?? address });
                refreshHold();
                return;
            }
            if (error instanceof SignatureCheckFailedError) {
                buyReview.set(attemptLine('failed', error.word, error.message), at);
                return;
            }
            if (isSignerDeclined(error, inAppSigner)) {
                showToast('Transaction cancelled', { type: 'info' });
                return;
            }
            captureError(error, 'transaction', 'basket', {
                wallet_type: wallet?.activeWallet?.source ?? 'unknown',
            });
            buyReview.set(
                attemptLine(
                    'failed',
                    'Buy failed',
                    error instanceof Error ? error.message : 'The buy failed'
                ),
                at
            );
        } finally {
            // Whatever came of it, the account is read again before the next slide.
            refreshHold();
            if (ownsReply()) {
                replyOwner.current = null;
                setBusy(false);
            }
        }
    }, [
        ready,
        subtensor,
        address,
        shieldMode,
        fee,
        coverage,
        hotkey,
        pricedMethod,
        profile.relay,
        relayFunding.funding,
        amountRao,
        rereadAll,
        mev.personalRelay,
        story,
        submit,
        navigation,
        busy,
        reviewScope,
        inAppSigner,
        showToast,
        wallet,
    ]);

    const statusLabel = busy
        ? (ledgerProgressLabel(ledgerProgress, submitStatus) ??
          transactionStepLabel(submitStatus === 'idle' ? undefined : submitStatus, inAppSigner))
        : undefined;
    const feeState = resolveFeeBreakdownState({
        applicable: readsEnabled && shieldMode !== null,
        loading: feeReading.loading || (fee === null && !readFailed(feeReading)),
        totalRao: fee?.totalRao ?? null,
    });
    const keypadShown = amountFocused && !busy;
    // The slider's face, by the one rule every signing slider follows (`signingSlider`). A
    // Ledger that cannot sign the direct shield is a blocker of its own.
    const ledgerBlocked =
        !modeSupported && mev.support.ledger === true && transport.mode === 'direct';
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
        gate: busy || !isFocused || !accountHold.known,
        issue: basketSliderIssue({
            ledgerBlocked,
            issue,
            ...(onIssuePress && issueHint
                ? { remedy: { press: onIssuePress, hint: issueHint } }
                : {}),
            pendingLabel,
            checking: admission === null,
        }),
        attempt: txError,
        ready: { slide: READY_LABEL, release: RELEASE_LABEL },
        // The fault strip stands in the slot only beside the pad.
        strip: keypadShown && held === null,
    });
    const slotTenant =
        keypadShown && held === null
            ? resolveAmountSlot({
                  busy,
                  amountAtFault: issue?.amount === true || slider.stripLine !== null,
                  entered: amount !== '',
              })
            : 'slider';
    const fontScale = useFontScale();
    useEffect(() => {
        if (!keypadShown) return;
        requestAnimationFrame(() => scrollViewRef.current?.scrollToEnd({ animated: true }));
    }, [keypadShown]);

    // One notice, the most pressing first: a basket that keeps most of a buy, a buy that
    // would stop Claim all, a loss with its size, then the risk.
    // With no "Transaction details" sheet here, the slider's note — an account held, a buy not
    // confirmed yet — is the one line above it; an error is the slider's word alone.
    const notice =
        slider.note !== null
            ? slider.note
            : admission?.claimAllBreaks
              ? {
                    tone: 'warning' as const,
                    text: 'After this buy, claiming all at once would no longer go through',
                    helpTopic: 'root-claim-all' as const,
                }
              : coverage !== null && coverWarns(coverage)
                ? {
                      tone: 'warning' as const,
                      // The "You get" row's (?) explains it: no second one here.
                      text: `You get back about ${coverText} of what you put in`,
                  }
                : {
                      tone: 'warning' as const,
                      text: 'You can get back less than you put in',
                      helpTopic: 'basket-risk' as const,
                  };
    // What the part is expected to be worth: an estimate, so to the nearest shown digit.
    const returnRao =
        coverage !== null && amountRao > 0n ? buyReturnRao(amountRao, coverage) : null;
    const returnText =
        returnRao === null
            ? '—'
            : returnRao > 0n && returnRao < RETURN_UNIT / 2n
              ? `< 0.0001 ${TAO_SYMBOL}`
              : `≈ ${formatRaoFixedDown(((returnRao + RETURN_UNIT / 2n) / RETURN_UNIT) * RETURN_UNIT, 4)} ${TAO_SYMBOL}`;

    return (
        <ScreenWrapper backgroundColor={colors.background.primary}>
            <ScreenHeader
                title="Buy into basket"
                testID="BasketBuyTitle"
                onBack={() => navigation.goBack()}
            />
            <Divider />
            <View style={s.accountRow}>
                <AccountHeaderRow
                    signing
                    disabled={busy}
                    onPress={() => {
                        if (!busy) openAccountSheet({ view: 'switcher' });
                    }}
                />
            </View>
            <Divider />
            <ScrollView
                ref={scrollViewRef}
                contentContainerStyle={{
                    flexGrow: 1,
                    paddingBottom:
                        Math.max(insets.bottom, spacing.md) + (keypadShown ? 0 : spacing.lg),
                }}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                automaticallyAdjustKeyboardInsets
                showsVerticalScrollIndicator={false}
            >
                <Pressable
                    style={s.content}
                    accessible={false}
                    onPress={() => amountInputRef.current?.blur()}
                >
                    <View style={s.form}>
                        <View style={s.headerRow}>
                            <Text style={s.subtitle} numberOfLines={1}>
                                {validatorName}
                            </Text>
                            {/* The least this basket takes, filled to the rao: the chain's floor or
                        the one that gives every holding a rao, whichever is higher. */}
                            <CommandCapsule
                                label={
                                    minimumRao === null
                                        ? 'Min'
                                        : `Min ${exactTao(minimumRao)} ${TAO_SYMBOL}`
                                }
                                enabled={minimumRao !== null && !noAmountFits && !busy}
                                accessibilityLabel="Fill the minimum for this basket"
                                testID="basket-min"
                                onPress={() => {
                                    if (minimumRao === null) return;
                                    amountEntry.fill(raoToExactTaoString(minimumRao), null);
                                }}
                            />
                        </View>
                        <SwapAmountCard
                            compact
                            label="You put in"
                            value={amountEntry.value}
                            onChangeValue={amountEntry.change}
                            {...usdUnitFieldProps(usd, usdEntryActive, amountEntry.resetDraft)}
                            equivalentText={amountEntry.equivalent}
                            showEquivalent={usd.usdMode}
                            onMax={() => fillShare(100)}
                            maxDisabled={maximumRao === null || noAmountFits}
                            active={amountFocused}
                            error={issue?.amount === true}
                            onFocusChange={setAmountFocused}
                            inputRef={amountInputRef}
                            testID="basket-amount"
                        />

                        <View>
                            <DetailsRow
                                first
                                label="You get"
                                value={returnText}
                                help="basket-cover"
                            />
                            <DetailsRow
                                label="Network fee"
                                value={
                                    feeState === 'ready'
                                        ? `≤ ${feeBreakdownValue(feeState, fee?.totalRao ?? null)}`
                                        : feeBreakdownValue(feeState, fee?.totalRao ?? null)
                                }
                                help="basket-fee"
                            />
                            <DetailsRow label="Paid out as" value="Root stake" help="basket" />
                        </View>

                        <InlineNotice
                            tone={notice.tone}
                            text={notice.text}
                            helpTopic={notice.helpTopic}
                            testID="basket-notice"
                        />

                        {tradeCapability === 'connect' || tradeCapability === 'reconnect' ? (
                            <ConnectWalletPrompt />
                        ) : slotTenant === 'chips' ? (
                            <AmountShares
                                ready={maximumRao !== null && !noAmountFits}
                                onFill={fillShare}
                                verb="Buy with"
                                height={swipeTrackHeight(fontScale)}
                                testIDPrefix="basket"
                            />
                        ) : slotTenant === 'fault' && issue !== null ? (
                            <AmountFaultPill
                                label={issue.label}
                                fontScale={fontScale}
                                onPress={slider.onBlockedPress}
                                accessibilityHint={slider.accessibilityHint}
                                testID="basket-issue"
                            />
                        ) : (
                            <SwipeToConfirm
                                testID="basket-confirm-slider"
                                onConfirm={handleBuy}
                                slideLabel={slider.slideLabel}
                                releaseLabel={slider.releaseLabel}
                                labelTone={slider.labelTone}
                                onBlockedPress={slider.onBlockedPress}
                                accessibilityHint={slider.accessibilityHint}
                                disabled={slider.disabled}
                                held={slider.held}
                                status={
                                    !busy
                                        ? 'idle'
                                        : submitStatus === 'signing'
                                          ? 'signing'
                                          : 'submitting'
                                }
                                statusLabel={statusLabel}
                                resetToken={`${reviewScope}:${reading}`}
                                colors={colors}
                            />
                        )}
                    </View>
                    {keypadShown && (
                        <View style={s.keypadArea}>
                            <NumericKeypad
                                onKey={amountEntry.applyKey}
                                onHoldClear={() => amountEntry.change('')}
                                testIDPrefix="basket"
                            />
                        </View>
                    )}
                </Pressable>
            </ScrollView>
        </ScreenWrapper>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        accountRow: {
            paddingTop: spacing.sm,
        },
        content: {
            flexGrow: 1,

            paddingTop: spacing.sm,
        },
        form: {
            gap: layout.sectionGap,
        },
        keypadArea: {
            flexGrow: 1,
            justifyContent: 'center',
            paddingVertical: layout.sectionGap,
        },
        headerRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.sm,
        },
        subtitle: {
            flexShrink: 1,
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.sm,
            color: colors.text.tertiary,
        },
    })
);
