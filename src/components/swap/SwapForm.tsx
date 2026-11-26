import { rootHoldActiveFor, subnetHeldParts } from '@/src/lib/stake-locks';
import { NO_FIGURE } from '@/src/lib/format-utils';
import {
    lockedBatchPlan,
    swapSellLimits,
    sweepGuardFor,
    type SwapLockPlan,
} from '@/src/lib/swap/source-locks';
import { tokenRaoCoveringTao } from '@/src/lib/swap/usd-mode';
import { formatRaoFixedUp, RAO_PER_TAO } from '@/src/lib/swap/amount';
import { getTransactionSigningProfile } from '@/src/lib/wallet-trade-capability';
import { settlingSentence } from '@/src/lib/pending-transactions';
import { useAccountBusy } from '@/src/hooks/usePendingJournal';
import { accountLabelOf } from '@/src/lib/account-label';
import { ledgerProgressLabel } from '@/src/types/ledger';
/**
 * The swap form itself — the whole feature, in one embeddable component.
 *
 * The host passes `active`: a form that is off screen must not keep quoting against
 * itself. Every choice made off the form — a token, a validator, a position, the gear's
 * settings — is a sheet over it, one at a time.
 */
import { groupThousands } from '@/src/lib/group-thousands';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    type TextInputInstance,
} from 'react-native';
import Animated, { SlideInLeft, SlideInRight } from 'react-native-reanimated';
import { BottomModal } from '@/src/components/BottomModal';
import { AppButton } from '@/src/components/ui/AppButton';
import { ConnectWalletPrompt } from '@/src/components/ConnectWalletPrompt';
import { RelayAccountList, RelayAccountSheetTitle } from '@/src/components/RelayAccountList';
import { SwapAmountCard } from '@/src/components/swap/SwapAmountCard';
import { AmountText } from '@/src/components/ui/AmountText';
import { NumericKeypad } from '@/src/components/ui/NumericKeypad';
import { SwapGearButton, SWAP_DETAILS_TRANSITION } from '@/src/components/swap/SwapGearButton';
import { useMinBuyRao } from '@/src/hooks/useMinBuyRao';
import { useOwnSpendable } from '@/src/hooks/useOwnSpendable';
import { AccentRingButton } from '@/src/components/ui/AccentRingButton';
import {
    SwapTransactionDetails,
    type SwapWarning,
} from '@/src/components/swap/SwapTransactionDetails';
import { SwapAdvancedPanel } from '@/src/components/swap/SwapAdvancedPanel';
import { SwapPositionPicker } from '@/src/components/swap/SwapPositionPicker';
import { SwapSidePicker } from '@/src/components/swap/SwapSidePicker';
import { SwapReviewSummary } from '@/src/components/swap/SwapReviewSummary';
import { SwapValidatorPicker } from '@/src/components/swap/SwapValidatorPicker';
import { SwipeToConfirm } from '@/src/components/SwipeToConfirm';
import { useAppMode } from '@/src/contexts/AppModeContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useValidatorNames } from '@/src/hooks/useValidatorNames';
import { useSwapController } from '@/src/contexts/SwapController';
import { usePendingTransactions } from '@/src/contexts/PendingTransactionsContext';
import { useRelayFunding } from '@/src/hooks/useRelayFunding';
import { useSwapFee } from '@/src/hooks/useSwapFee';
import { useSwapQuote } from '@/src/hooks/useSwapQuote';
import { useSwapStakingAvailability } from '@/src/hooks/useSwapStakingAvailability';
import {
    useSwapSubmit,
    type PendingSwapRecord,
    type SwapTxStatus,
} from '@/src/hooks/useSwapSubmit';
import type { PendingTransaction } from '@/src/lib/pending-transactions';
import { useWallet } from '@/src/hooks/useWallet';
import { isolateUnit, raoToTaoString } from '@/src/lib/swap/amount';
import { applyAmountKey, type AmountKey } from '@/src/lib/amount-input';
import {
    formatHoldingFigure,
    formatUsdAmount,
    holdingWorthText,
    fiatEstimateText,
    minimumStakeFill,
    sideUsdRate,
    usdPerTao,
    type UsdRate,
} from '@/src/lib/swap/usd-mode';
import { sidePriceRao, sideTaoRate } from '@/src/lib/swap/tao-worth';
import { formatFiatParts, type FiatMeta } from '@/src/lib/fiat-currencies';
import type { Ratio } from '@/src/lib/swap/rational';
import { useUsdAmountEntry } from '@/src/hooks/useUsdAmountEntry';
import {
    SWAP_READY_LABEL,
    SWAP_RELEASE_LABEL,
    getSwapCtaState,
    swapCtaIssue,
} from '@/src/lib/swap/cta';
import type { SliderRemedy } from '@/src/lib/signing-slider';
import { useSigningSlider } from '@/src/hooks/useSigningSlider';
import { carriedSourceAmount } from '@/src/lib/swap/draft';
import { editedAmount, resolveFillMax } from '@/src/lib/swap/reducer';
import { useSavantFootClearance } from '@/src/components/savant/savant-dock-state';
import { helpTopic, type HelpContent } from '@/src/lib/help-topics';
import { pickerHiddenNetuid } from '@/src/lib/swap/level-policy';
import { recommendedValidatorFor } from '@/src/backendless/availability';
import {
    formatLimitPrice,
    hasPriceGuard,
    limitPriceAt,
    protectionRows,
} from '@/src/lib/swap/limit-price';
import {
    applyRelayFunding,
    resolveRouteMevMode,
    isMevModeSupported,
} from '@/src/lib/swap/mev-mode';
import { describeRelaySelection } from '@/src/lib/swap/mev-selection';
import { traderFeeShareRao } from '@/src/lib/swap/fee';
import { swapCostRows } from '@/src/lib/swap/fee-costs';
import { buildSwapExecution, resolveValidatorName } from '@/src/lib/swap/execution';
import { useTransactionActivityFor } from '@/src/contexts/TransactionActivityContext';
import {
    attemptLine,
    inFlightAccessibilityLabel,
    transactionStepLabel,
} from '@/src/lib/transaction-copy';
import { isInAppSource } from '@/src/types/wallet';
import { resolveFeeBreakdownState } from '@/src/lib/fee-breakdown';
import {
    buildBatchEntries,
    ownMaxInputRao,
    isFullExit,
    shareOfRao,
} from '@/src/lib/swap/positions';
import { AmountShares } from '@/src/components/ui/AmountShares';
import {
    AmountFaultPill,
    resolveAmountSlot,
    useAmountFaultTextStyle,
} from '@/src/components/ui/AmountSlot';
import { buildQuotePlan, planPricesLive } from '@/src/lib/swap/quote-plan';
import { priceImpactRows, subnetSpotPrice, swapPriceRows } from '@/src/lib/swap/price-impact';
import {
    allowsPartialFill,
    buildSwapSnapshot,
    canFreezeSnapshot,
    isSnapshotStale,
    planSwapCalls,
    snapshotComparison,
    swapStandInCall,
    type SwapCallPlan,
    encodeSwapSnapshot,
} from '@/src/lib/swap/snapshot';
import { FREE_TAO_LABEL, getDestNetuid, getSourceNetuid } from '@/src/lib/swap/sides';
import { askSavantSubnet, swapAskSavantNetuid, type AskSavantSubnet } from '@/src/lib/ask-savant';
import { ROOT_NETUID, type SwapSide } from '@/src/lib/swap/types';
import {
    amountFigures,
    type ColorPalette,
    spacing,
    steppedBackOpacity,
    swipeTrackHeight,
    textStyles,
    typography,
    useTheme,
    sheetPushMs,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { shownValidators } from '@/src/lib/swap/hotkeys';
import { SubtensorContext } from '@/src/contexts/SubtensorContext';
import { buildMethodsForPlan, combineMethods } from '@/src/hooks/useSwapFee';
import { useSigningRoute } from '@/src/hooks/useSigningRoute';
import { RouteChooserSheet } from '@/src/components/proxy/RouteChooserSheet';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { useRouteDraft, walletByKey } from '@/src/hooks/useRouteDraft';
import { signingPick, useRouteUse } from '@/src/hooks/useRouteUse';
import { publicKeyOf } from '@/src/lib/proxy-relations';
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import type { RoutedEnvelopeRequest } from '@/src/lib/routed-signing';
import {
    SWAP_LATE_REFUSAL,
    routeWaitsSentence,
    routedRefusalWord,
    signingRouteModeOf,
    swapIntentSpendRao,
    routedSpendLimit,
    routeAmountWaits,
    swapLateFillsInPart,
    swapLateWord,
    swapRunsSafelyLate,
    routedRefusalOf,
    shortOnAccount,
    signingRouteKey,
    signsThroughRoute,
} from '@/src/lib/signing-route';
import { ROUTE_UNREAD_SENTENCE, routeSlideWords } from '@/src/lib/route-words';
import { routedFeeTotalRao } from '@/src/lib/swap/fee-costs';
import { routeCostRows } from '@/src/lib/route-cost-rows';
import { Icon } from '@/src/components/icons';
import { runWhenIdle } from '@/src/lib/when-idle';
import { useFontScale } from '@/src/hooks/useFontScale';

/** How long a recompute under a ready trade goes unannounced. */
const QUIET_RECOMPUTE_MS = 500;
const NO_ALPHA_PRICES: Readonly<Record<string, bigint>> = {};
/** The minimum's figure is a small line of text; its target reaches the 44pt a finger needs. */
const MIN_STAKE_HIT_SLOP = {
    top: spacing.md,
    bottom: spacing.md,
    left: spacing.sm,
    right: spacing.sm,
};

export type SwapInlineView =
    | 'form'
    | 'side-source'
    | 'side-dest'
    | 'advanced'
    | 'relay'
    | 'validator'
    | 'position'
    /** The route choice: its own sheet, as the gear's — no modal under it. */
    | 'route';

export interface SwapFormProps {
    /** False while the host is off screen: no quoting. */
    active: boolean;
    /** True while the host overlays and blocks the form. */
    blocked?: boolean;
    onRequestAccountSheet?: () => void;
    /** Opens the account switcher this host owns: the in-sheet panel, or the account sheet. */
    onSwitchAccount?: () => void;
    /** The app-wide money presentation, owned by the screen so its header stays in lockstep. */
    usdMode: boolean;
    usdHydrated: boolean;
    usdAvailable: boolean;
    taoUsdPrice: number;
    /** USD→currency as an exact fraction; 1/1 for USD, null with no usable rate. */
    fx: Ratio | null;
    fiat: FiatMeta;
    taoUsdFresh: boolean;
    onUsdDisplayActiveChange: (active: boolean) => void;
    /** The subnet the pair is about, for the Ask Savant bar beside the form. */
    onAskSavantSubnetChange: (subnet: AskSavantSubnet | null) => void;
    onUsdModeChange: (value: boolean) => void;
    onDone?: () => void;
}

export function SwapForm({
    active,
    blocked = false,
    onRequestAccountSheet,
    onSwitchAccount,
    usdMode,
    usdHydrated,
    usdAvailable,
    taoUsdPrice,
    fx,
    fiat,
    taoUsdFresh,
    onUsdDisplayActiveChange,
    onAskSavantSubnetChange,
    onUsdModeChange,
    onDone,
}: SwapFormProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    // Which face the form shows: its own affair. Hosted higher, every sheet
    // open/close round-tripped through the screen and re-rendered it whole.
    const [inlineView, setInlineView] = useState<SwapInlineView>('form');
    // Level, not host: both hosts serve both levels, and what the summary owes the reader
    // depends on whether the advanced values are Simple's policy or Advanced's choices.
    const { mode } = useAppMode();

    // The card being worked on: the one whose sheet is open, else the one whose field
    // was touched last. Nothing is worked on at rest, and nothing wears the ring.
    const [focusedCard, setFocusedCard] = useState<'source' | 'dest' | null>(null);
    const sourceInputRef = useRef<TextInputInstance>(null);
    const destInputRef = useRef<TextInputInstance>(null);

    const controller = useSwapController();
    const { generation: networkGeneration, profile } = useNetwork();
    const { address, activeWallet, wallets } = useWallet();
    const signingProfile: 'standard' | 'ledger' = getTransactionSigningProfile(activeWallet);
    const {
        record: recordPending,
        remove: removePending,
        settle: settlePending,
        notifyHandedOff,
    } = usePendingTransactions();
    const {
        state,
        dispatch,
        route,
        capabilities,
        subnets,
        alphaPricesRao,
        priceSources,
        chainAlphaPrices,
        positions,
        visiblePositions,
        minStakeRao,
        availableRao,
        amountRao,
        outputRao,
        slippagePercent,
        canSign,
        needsWalletConnection,
        operationAvailable,
        choices,
    } = controller;

    const staking = useSwapStakingAvailability({
        source: state.source,
        dest: state.dest,
        chainCall: capabilities?.chainCall ?? null,
        active,
        networkGeneration,
    });

    const quote = useSwapQuote({
        route,
        amountRao,
        outputRao,
        lastEditedField: state.lastEditedField,
        alphaPricesRao,
        slippagePercent,
        active,
    });

    /** Only worth offering "use all positions" when there is more than one to use. */
    const eligiblePositionCount = controller.eligibleSourcePositions.length;

    /**
     * The pickers sort by and gate on this account's holdings. Until those arrive the
     * choices stay shut: a sheet opened over the form in that window watches the whole
     * page redraw under it as the snapshot lands, and on iOS it can be lost off screen
     * while the form still believes it open.
     */
    const choicesPending = controller.positionsStatus === 'loading';
    /**
     * An amount is sized from the balance only once the chain has read it. Until then the
     * card may show the saved figure from the last visit, and MAX or a share of it would
     * put that figure in the field — where it stays when the live one lands, a sale of
     * "everything" that is no longer everything. Typing is never held: it sizes nothing.
     */
    const balanceLive = controller.positionsStatus === 'ready';

    /**
     * The validators the trade leaves and lands on, resolved by the controller *before*
     * the route was built from them. Resolved here, after the route, the review could name
     * a validator the signed call never goes to.
     */
    const effectiveDestHotkey = controller.destHotkey;
    const effectiveSourceHotkey = controller.sourceHotkey;

    /**
     * The amount the trade is actually for.
     *
     * Typing into the receive field leaves `amountInput` empty, so reading the source
     * field alone would report zero and disable the button on a filled-in form.
     * Everything downstream — the batch plan, the fee, the CTA, the snapshot — has to see
     * the computed input in that case, not the empty box it came from.
     */
    const effectiveAmountRao =
        state.lastEditedField === 'output' && quote.estimatedInputRao !== null
            ? quote.estimatedInputRao
            : amountRao;

    /**
     * The mode the route leaves the trade on. A Root leg has no pool to be front-run in, so
     * it is `off`. Whether a personal relay can pay is settled below, once the trade's
     * calls are known; `effectiveMevMode` is the result, and the only mode read after that.
     */
    const routeMevMode = resolveRouteMevMode(state.mevMode, capabilities?.canMovePrice ?? false);

    const sourceNetuid = route?.selectedNetuid ?? null;
    // Intent uses selected gross stake. Lock-adjusted MAX must never imply a gross exit;
    // each entry separately records whether its full-limit call is safe.
    const fullExit =
        route?.operation !== 'stake' &&
        isFullExit(effectiveAmountRao, controller.grossSelectedTotalRao);

    // The batch signs exactly what the form shows: the one position the pill names, all of
    // them only when the user asked for all. Filling across
    // every validator regardless of the choice would sell from the wrong one.
    const batchOnlyHotkey =
        choices.useAllPositions || effectiveSourceHotkey === '' ? undefined : effectiveSourceHotkey;

    const minEntryRao =
        sourceNetuid === null || minStakeRao === null
            ? undefined
            : (tokenRaoCoveringTao(
                  minStakeRao,
                  sourceNetuid === 0 ? RAO_PER_TAO : (alphaPricesRao[String(sourceNetuid)] ?? 0n),
                  0
              ) ?? undefined);
    const batchExcludeHotkey =
        route?.operation === 'swap' && route.selectedNetuid === route.destinationNetuid
            ? effectiveDestHotkey || undefined
            : undefined;
    // What the chain's sweep of a small leftover is judged by — an unstake only: the leg's
    // limit price is the lowest the pool can stand at once it has sold, and Root has no pool.
    const sweepFacts = useMemo<SwapLockPlan['sweep']>(
        () =>
            route?.operation !== 'unstake' || sourceNetuid === null
                ? undefined
                : {
                      minStakeRao,
                      priceFloorRao:
                          sourceNetuid === 0
                              ? RAO_PER_TAO
                              : hasPriceGuard(quote.limitPriceRao)
                                ? BigInt(quote.limitPriceRao!)
                                : null,
                  },
        [route?.operation, sourceNetuid, minStakeRao, quote.limitPriceRao]
    );
    const lockPlan = useMemo<SwapLockPlan | undefined>(
        () =>
            controller.sourceLockData
                ? {
                      positions: controller.eligibleSourcePositions.filter(
                          p => !batchOnlyHotkey || p.hotkey === batchOnlyHotkey
                      ),
                      minStakeRao,
                      minEntryRao,
                      onlyHotkey: batchOnlyHotkey,
                      excludeHotkey: batchExcludeHotkey,
                      sweep: sweepFacts,
                  }
                : undefined,
        [
            sweepFacts,
            controller.sourceLockData,
            controller.eligibleSourcePositions,
            minStakeRao,
            minEntryRao,
            batchOnlyHotkey,
            batchExcludeHotkey,
        ]
    );
    // The one plan of what a request signs: for the typed amount, and for MAX.
    const planFor = useCallback(
        (requestedRao: bigint) => {
            if (route === null || route.operation === 'stake' || sourceNetuid === null) {
                return { entries: [], actualTotalRao: requestedRao, roundedUpToAvoidDust: false };
            }
            const input = {
                positions,
                netuid: sourceNetuid,
                requestedRao,
                minStakeRao,
                // The destination of a same-subnet move is not a source for it: the batch is
                // atomic, and a self-move inside it makes the chain refuse the whole thing.
                excludeHotkey:
                    route.operation === 'swap' && route.selectedNetuid === route.destinationNetuid
                        ? effectiveDestHotkey || undefined
                        : undefined,
                onlyHotkey: batchOnlyHotkey,
            };
            return controller.sourceLockData
                ? lockedBatchPlan(
                      {
                          ...input,
                          caps: {
                              minEntryRao,
                              sweepGuard: sweepGuardFor(sweepFacts, controller.sourceLockData),
                          },
                      },
                      controller.sourceLockData,
                      route.operation === 'swap' && route.selectedNetuid === route.destinationNetuid
                  )
                : buildBatchEntries(input);
        },
        [
            route,
            sourceNetuid,
            positions,
            minStakeRao,
            batchOnlyHotkey,
            effectiveDestHotkey,
            controller.sourceLockData,
            minEntryRao,
            sweepFacts,
        ]
    );
    const batchPlan = useMemo(() => planFor(effectiveAmountRao), [planFor, effectiveAmountRao]);

    // Under a lock the signed plan can give less than was typed — a remainder kept above the
    // chain's sweep minimum, a tail under the smallest call. The form never signs a different
    // amount than it quoted: what the plan can sell is the limit the slider holds the amount to.
    // The sweep guard needs the leg's limit price; a move has no guard, Root no pool.
    const judged =
        sweepFacts === undefined ||
        sourceNetuid === 0 ||
        (quote.isCurrent && hasPriceGuard(quote.limitPriceRao));
    const sellLimits = useMemo(
        () =>
            lockPlan
                ? swapSellLimits({
                      judged,
                      typedRao: effectiveAmountRao,
                      smallestCallRao: minEntryRao,
                      availableRao,
                      planTotalFor: requested => planFor(requested).actualTotalRao,
                  })
                : {
                      strictRao: availableRao,
                      limitRao: availableRao,
                      mostRao: null,
                      fitRao: null,
                      maxRao: availableRao,
                  },
        [lockPlan, judged, effectiveAmountRao, minEntryRao, availableRao, planFor]
    );
    // What the chain keeps back on the source subnet and why: one answer with the position sheet.
    const sourceHeld =
        state.source.kind === 'netuid'
            ? subnetHeldParts(controller.sourceLockData, state.source.netuid)
            : null;
    const lockReviewBlocked =
        state.source.kind === 'netuid' &&
        controller.lockAvailabilityStatus !== 'off' &&
        (controller.lockAvailabilityStatus !== 'ready' ||
            sellLimits.strictRao === null ||
            effectiveAmountRao > sellLimits.strictRao ||
            batchPlan.entries.length === 0);

    /**
     * Everything a snapshot is made of except the fee and the quote key. Shared between
     * the provisional snapshot the fee is priced on and the frozen one the slider signs,
     * so the trade being priced and the trade being reviewed can never drift apart.
     */
    const tradeInput = useMemo(() => {
        if (route === null) return null;
        return {
            route,
            source: state.source,
            dest: state.dest,
            amountRao: effectiveAmountRao,
            actualTotalRao: batchPlan.actualTotalRao,
            outputRao: quote.estimatedOutputRao,
            limitPriceRao: quote.limitPriceRao,
            slippagePercent,
            allowPartial: choices.allowPartial,
            address: address ?? '',
            hotkey: effectiveSourceHotkey,
            destHotkey: effectiveDestHotkey,
            batchEntries: batchPlan.entries,
            lockPlan,
            fullExit,
        };
    }, [
        route,
        state.source,
        state.dest,
        choices.allowPartial,
        effectiveAmountRao,
        batchPlan,
        lockPlan,
        quote.estimatedOutputRao,
        quote.limitPriceRao,
        slippagePercent,
        address,
        effectiveSourceHotkey,
        effectiveDestHotkey,
        fullExit,
    ]);

    /**
     * A provisional snapshot: the fee depends on the shape of the trade, not its amounts —
     * and the calls do not depend on how they are sent, so they are planned before the
     * transport is settled and the transport can be settled on them.
     */
    const calls = useMemo<SwapCallPlan[]>(() => {
        if (tradeInput === null) return [];
        const provisional = buildSwapSnapshot({
            ...tradeInput,
            mevMode: 'off',
            feeRao: null,
            quoteKey: 'provisional',
        });
        return planSwapCalls(provisional, tradeInput.route);
    }, [tradeInput]);

    // A personal relay pays for the wrapper out of its own balance, which is checked for
    // this trade before anything is signed. Short, Simple sends the trade through the
    // TAOApp relay instead; Advanced stops and says so. Unreadable, both stop until re-read.
    const relayFunding = useRelayFunding({
        traderProfile: signingProfile,
        relayAddress:
            routeMevMode === 'personal' ? (controller.personalRelay?.address ?? null) : null,
        traderAddress: address ?? null,
        carries: { calls },
        active,
        networkGeneration,
    });
    const transport = applyRelayFunding({
        level: mode,
        mode: routeMevMode,
        support: controller.mevSupport,
        funding: relayFunding.funding,
    });
    /** The mode this trade executes in: what the fee, MAX, the CTA and the review all read. */
    const effectiveMevMode = transport.mode;
    const modeSupported = isMevModeSupported(effectiveMevMode, controller.mevSupport);

    const snapshotInput = useMemo(
        () =>
            tradeInput === null
                ? null
                : {
                      ...tradeInput,
                      mevMode: effectiveMevMode,
                      signingProfile,
                      walletId: activeWallet?.id,
                  },
        [tradeInput, effectiveMevMode, signingProfile, activeWallet?.id]
    );

    // A buy with no validator yet has no calls, and MAX still needs the fee: priced on the account
    // standing in for the validator. Only ever priced, never signed.
    const feeCalls = useMemo<SwapCallPlan[]>(() => {
        if (calls.length > 0 || tradeInput === null || !address) return calls;
        if (state.source.kind !== 'freeTao') return calls;
        const provisional = buildSwapSnapshot({
            ...tradeInput,
            destHotkey: address,
            mevMode: 'off',
            feeRao: null,
            quoteKey: 'provisional',
        });
        return planSwapCalls(provisional, tradeInput.route);
    }, [calls, tradeInput, address, state.source.kind]);
    const fee = useSwapFee({
        profile: signingProfile,
        wrapperAddress: controller.personalRelay?.address,
        calls: feeCalls,
        mevMode: effectiveMevMode,
        relay: profile.relay,
        address: address ?? null,
        active,
        networkGeneration,
        // One price for the envelope: the one the relay's balance was judged against.
        knownWrapperRao:
            relayFunding.funding.status === 'known' ? relayFunding.funding.wrapperFeeRao : null,
    });
    /** The fee for the trade on the form now; the last shape's figure is not this trade's. */
    const currentFeeRao = fee.isCurrent ? fee.feeRao : null;

    // What a signature that stopped for a busy account said, until the next reading takes over.
    const [heldAtSlide, setHeldAtSlide] = useState<{
        blocks: number | null;
        address: string | null;
    } | null>(null);
    // The busy reading below, asked again when a signature finds the account still waiting.
    const refreshHoldRef = useRef<() => void>(() => undefined);
    const pendingEntryOf = (record: PendingSwapRecord): PendingTransaction => ({
        ...(record.ledgerOrigin ? { ledgerOrigin: record.ledgerOrigin } : {}),
        // Signed by a route's leaf: shown under the account it acts for, and
        // judged by the route's own layers on resume.
        ...(record.route ? { route: record.route } : {}),
        id: record.extrinsicHash,
        kind: 'swap',
        address: record.address,
        extrinsicHash: record.extrinsicHash,
        wrapperHash: record.wrapperHash,
        shielded: record.shielded,
        signedValidity: record.signedValidity,
        bookedNonce: record.bookedNonce,
        blockNumberAtSubmit: record.blockNumberAtSubmit,
        snapshot: encodeSwapSnapshot(record.snapshot),
        summary: {
            operation: record.snapshot.operation,
            sourceLabel: sideName(record.snapshot.source),
            destLabel: sideName(record.snapshot.dest),
            amountRao: record.snapshot.actualTotalRao.toString(),
            amountUnit: sideUnit(record.snapshot.source),
            outputRao: record.snapshot.outputRao?.toString() ?? null,
        },
        submittedAt: Date.now(),
    });
    const submit = useSwapSubmit({
        personalRelay: controller.personalRelay,
        onAccountHeld: held => {
            setHeldAtSlide(held);
            refreshHoldRef.current();
        },
        onReviewMoved: controller.dropReview,
        onLockFiguresMoved: controller.bumpSourceLocks,
        // The journal entry is keyed by the extrinsic hash (see `onPending` below), so the
        // verdict can take back exactly the entry it announced.
        onSettled: async (extrinsicHash, scope, settlement) => {
            try {
                await (settlement
                    ? settlePending(extrinsicHash, settlement, scope)
                    : removePending(extrinsicHash, scope));
            } finally {
                // The trade moved the very stake the source figures were read from: read the
                // locks and the fresh positions again, or MAX and the next plan reuse
                // pre-trade figures and die on the pre-sign re-check — whatever the journal did.
                controller.bumpSourceLocks();
            }
        },
        onSent: record => notifyHandedOff(pendingEntryOf(record)),
        onSuccess: () => {
            controller.startOver();
            controller.bumpSourceLocks();
            onDone?.();
        },
        // Written before the bytes can leave: past that point the transaction outlives the
        // form and the app, so whatever happens next must still leave a trail.
        // The receipt a killed app still delivers waits for the hand-off (`onSent`).
        onPending: record => recordPending(pendingEntryOf(record), record.scope, { notify: false }),
    });

    /**
     * What a side is called. The two forms are deliberate, not decorative.
     *
     * `ticker` goes next to figures, where a short symbol reads best and Root must not
     * borrow TAO's — its token symbol is also "TAO", which would make the free balance and
     * stake on subnet zero look like one thing. `name` goes in the token picker and its
     * pill, where a subnet's symbol is a single often right-to-left glyph that identifies
     * nothing, and where free TAO has to use the same words the picker itself uses.
     */
    const sideText = useCallback(
        (side: SwapSide, form: 'ticker' | 'name') => {
            if (side.kind === 'freeTao') return form === 'ticker' ? 'TAO' : FREE_TAO_LABEL;
            // Root is stake counted in TAO: its name is Root, its unit is TAO — the
            // wallet shows the same position in τ.
            if (side.netuid === ROOT_NETUID) return form === 'ticker' ? 'TAO' : 'Root';
            const subnet = subnets.find(item => item.netuid === side.netuid);
            const preferred = form === 'ticker' ? subnet?.tokenSymbol : subnet?.subnetName;
            return preferred || `SN${side.netuid}`;
        },
        [subnets]
    );

    const sideName = useCallback((side: SwapSide) => sideText(side, 'name'), [sideText]);
    /** The symbol an amount is counted in: τ for free TAO and Root, else the subnet's own. */
    const sideUnit = useCallback(
        (side: SwapSide) => {
            const ticker = sideText(side, 'ticker');
            return ticker === 'TAO' ? 'τ' : ticker;
        },
        [sideText]
    );
    // The selected asset owns this label, even before a route/validator/amount is ready.
    const sidePrice = (side: SwapSide) => {
        if (side.kind === 'freeTao') return null;
        const price = subnetSpotPrice(side.netuid, alphaPricesRao, priceSources);
        const value = price?.value ?? `— ${isolateUnit('τ')}`;
        return {
            value: side.netuid === ROOT_NETUID ? value : `${value}/${isolateUnit(sideUnit(side))}`,
            live: price?.live,
        };
    };
    const sourceUsdRate = useMemo(
        () => sideUsdRate(state.source, alphaPricesRao, taoUsdPrice, fx),
        [state.source, alphaPricesRao, taoUsdPrice, fx]
    );
    const destUsdRate = useMemo(
        () => sideUsdRate(state.dest, alphaPricesRao, taoUsdPrice, fx),
        [state.dest, alphaPricesRao, taoUsdPrice, fx]
    );
    // The live sheet states every figure in τ (2026-10-27): the source's τ per token,
    // for the positions a sale draws from. A frozen review reads the spot it froze with.
    const sourceTaoRate = useMemo(
        () => sideTaoRate(state.source, alphaPricesRao),
        [state.source, alphaPricesRao]
    );
    const sourceUsdEntryRate = useMemo(
        () => sideUsdRate(state.source, chainAlphaPrices ?? NO_ALPHA_PRICES, taoUsdPrice, fx),
        [state.source, chainAlphaPrices, taoUsdPrice, fx]
    );
    // Display may use the network-scoped last-good price. Entry may not: a cached value
    // can explain holdings but never size a new signable amount.
    const usdDisplayActive =
        usdHydrated && usdMode && sourceUsdRate !== null && destUsdRate !== null;
    // Only "You pay" takes fiat: what is received is always counted in its own tokens.
    const usdEntryActive = usdDisplayActive && taoUsdFresh && sourceUsdEntryRate !== null;
    // The typed fiat outlives a moment without entry authority (a stale price, a stale
    // feed): it is shown again the moment that returns, and resolveUsdDraft already drops
    // it the moment the token amount it produced changes.
    useEffect(() => {
        onUsdDisplayActiveChange(usdDisplayActive);
    }, [onUsdDisplayActiveChange, usdDisplayActive]);
    const savantNetuid = swapAskSavantNetuid(
        getDestNetuid(state.dest),
        getSourceNetuid(state.source)
    );
    const savantSubnetName =
        savantNetuid === null
            ? null
            : (subnets.find(item => item.netuid === savantNetuid)?.subnetName ?? null);
    useEffect(() => {
        onAskSavantSubnetChange(askSavantSubnet(savantNetuid, savantSubnetName));
    }, [onAskSavantSubnetChange, savantNetuid, savantSubnetName]);

    /**
     * Price impact is per pool, and only where a pool is actually traded against.
     * A trade that crosses two subnets moves both, and hiding one of them would
     * understate what the swap costs. A route that touches no pool — anything against
     * Root — has no impact to report, so the row is absent rather than showing a dash.
     */
    const quotePlan = buildQuotePlan(route);
    // The live sheet's price and protection cards, from the builders the frozen review
    // uses too. Nothing to measure until there is an amount: a row that never resolves
    // reads as a figure that failed to load.
    const quoteSettled = quote.isCurrent && !quote.loading;
    const impactRows = useMemo(
        () =>
            effectiveAmountRao > 0n
                ? priceImpactRows({
                      plan: quotePlan,
                      source: quote.sourceImpact,
                      dest: quote.destImpact,
                      settled: quoteSettled,
                  })
                : [],
        [quotePlan, quote.sourceImpact, quote.destImpact, quoteSettled, effectiveAmountRao]
    );
    // The card's opening lines: each traded token's own price in τ, from the same spot
    // map the quote and the impact are measured against.
    const priceRows = useMemo(
        () =>
            swapPriceRows({
                plan: quotePlan,
                prices: alphaPricesRao,
                sources: priceSources,
                sourceName: sideName(state.source),
                destName: sideName(state.dest),
                sourceSymbol: sideUnit(state.source),
                destSymbol: sideUnit(state.dest),
            }),
        [quotePlan, alphaPricesRao, priceSources, sideName, sideUnit, state.source, state.dest]
    );
    // The gear's guard figure, moving with the finger: the very limit the trade would be
    // signed with at that slippage, from the quote's own basis. The basis outlives a
    // re-quote (the quote keeps its last answer while the next one runs), so letting go of
    // the slider does not flash a spot-based figure before the new quote lands.
    const limitBasis = quote.limitBasis;
    const guardAt = useCallback(
        (percent: number) => {
            if (limitBasis === null) return null;
            const limit = limitPriceAt(limitBasis, percent);
            return hasPriceGuard(limit) ? formatLimitPrice(limit) : null;
        },
        [limitBasis]
    );
    const guardRows = useMemo(
        () =>
            capabilities === null
                ? []
                : protectionRows({
                      priceProtection: capabilities.priceProtection,
                      slippagePercent,
                      limitPriceRao: quote.limitPriceRao,
                      unit: controller.limitPriceDescriptor.unitLabel,
                      settled: quoteSettled,
                  }),
        [
            capabilities,
            slippagePercent,
            quote.limitPriceRao,
            controller.limitPriceDescriptor.unitLabel,
            quoteSettled,
        ]
    );

    /**
     * What the trade needs saying out loud, carried by the details row's (!) and
     * spelled out in its sheet.
     */
    const warnings = useMemo(() => {
        const list: SwapWarning[] = [];
        if (batchPlan.roundedUpToAvoidDust) {
            list.push({
                key: 'full-exit',
                text: `Selling ${groupThousands(raoToTaoString(batchPlan.actualTotalRao, 6))} to close the position completely`,
                helpTopic: 'swap-full-exit',
            });
        }
        // A route with no price guard says so once, in both sheets: the Protection row's (!).
        return list;
    }, [batchPlan.roundedUpToAvoidDust, batchPlan.actualTotalRao]);

    /**
     * A fact sounds once in the sheet. Under a frozen review the summary already carries the
     * full exit (the amount's (?)) — so that warning stands down rather than echo below.
     */
    const sheetWarningsBase = useMemo(() => {
        if (state.snapshot === null) return warnings;
        return warnings.filter(warning => warning.key !== 'full-exit');
    }, [warnings, state.snapshot]);

    /**
     * What the account holds on a given side, in that side's own unit.
     *
     * On the side being sold this is what the sale can actually draw from — the chosen
     * position, not every validator on the subnet. Summing the subnet would show a balance
     * larger than MAX fills and the CTA allows, so an amount typed to match the row would
     * be refused.
     */
    const balanceRaoForSide = useCallback(
        (side: SwapSide): bigint => {
            if (side.kind === 'freeTao') return controller.freeTaoRao;
            const held = positions
                .filter(position => position.netuid === side.netuid)
                .reduce((sum, position) => sum + position.alphaRao, 0n);
            // The source side shows what the sale can draw on — unless that is nothing and
            // the account does hold something, where a zero would contradict the portfolio
            // and say nothing about why. The slider explains that case in words.
            if (
                side === state.source &&
                availableRao !== null &&
                (availableRao > 0n || controller.lockAvailabilityStatus === 'ready')
            )
                return availableRao;
            return held;
        },
        [
            controller.freeTaoRao,
            positions,
            state.source,
            availableRao,
            controller.lockAvailabilityStatus,
        ]
    );
    // The small figure speaks the card's own unit: fiat under a fiat figure, tokens
    // under tokens. Read straight from rao and rounded DOWN either way — it is a limit, and
    // typing back what is shown must never ask for more than there is.
    const formatCardAmount = useCallback(
        (side: SwapSide, rao: bigint, usdRate: UsdRate | null) =>
            formatHoldingFigure(rao, sideUnit(side), usdRate, fiat),
        [sideUnit, fiat]
    );
    const heldRaoOnSide = useCallback(
        (side: SwapSide) =>
            side.kind === 'freeTao'
                ? controller.freeTaoRao
                : positions
                      .filter(position => position.netuid === side.netuid)
                      .reduce((sum, position) => sum + position.alphaRao, 0n),
        [controller.freeTaoRao, positions]
    );

    // Both pickers' second line: a holding's worth in the page's money, from rao and the
    // trade's own spot — fiat while the page speaks fiat, τ otherwise.
    const holdingWorth = useCallback(
        (side: SwapSide, rao: bigint) =>
            holdingWorthText({
                side,
                rao,
                usdRate: usdDisplayActive
                    ? sideUsdRate(side, alphaPricesRao, taoUsdPrice, fx)
                    : null,
                fiat,
                priceRao: side.kind === 'netuid' ? alphaPricesRao[String(side.netuid)] : undefined,
            }),
        [usdDisplayActive, alphaPricesRao, taoUsdPrice, fx, fiat]
    );
    const spotPriceRaoFor = useCallback(
        (netuid: number) => alphaPricesRao[String(netuid)],
        [alphaPricesRao]
    );

    const stakeRaoForNetuid = useCallback(
        // What the picker calls "held": dust stays off the shelf (the full list still
        // feeds batches and the dust CTA, which must explain a dust-only source).
        (netuid: number) =>
            visiblePositions
                .filter(position => position.netuid === netuid)
                .reduce((sum, position) => sum + position.alphaRao, 0n),
        [visiblePositions]
    );

    /** Holds a position on this subnet, but every part of it is untradeable dust. */
    const sourceHasOnlyDust =
        route !== null &&
        route.operation !== 'stake' &&
        sourceNetuid !== null &&
        controller.eligibleSourcePositions.length === 0 &&
        positions.some(position => position.netuid === sourceNetuid && position.alphaRao > 0n);

    // ── Signing through a route ──
    // The frozen trade's own calls are what a route is planned for: the review and the route
    // describe one trade, and only a plan current for it is ever signed.
    const subtensor = useContext(SubtensorContext);
    // The ceiling of MAX and of the amount check when the account's own key signs.
    const ownSpendable = useOwnSpendable({
        active,
        address: address ?? null,
        networkGeneration,
        freeRao: controller.freeTaoRao,
        subtensor,
    });
    const ownSpendableRao = ownSpendable.spendableRao;
    const ownSpendFailed = ownSpendable.failed;
    const signingRouteOffered = controller.signingRouteOffered;
    const frozenCalls = useMemo<SwapCallPlan[]>(
        () => (state.snapshot ? planSwapCalls(state.snapshot, state.snapshot.route) : []),
        [state.snapshot]
    );
    // Before a trade is typed, a stake of nothing on the subnet it lands on stands in for it,
    // as Send's transfer of nothing does: the route is read and its costs counted, so the
    // shares know what the account pays besides the trade. Only free TAO is shared out of a
    // balance that pays too; the validator not chosen yet, the account stands in for it.
    const standInCalls = useMemo<SwapCallPlan[]>(
        () =>
            state.snapshot === null &&
            state.source.kind === 'freeTao' &&
            route?.operation === 'stake' &&
            route.selectedNetuid !== null &&
            address
                ? [
                      swapStandInCall({
                          chainCall: capabilities?.chainCall,
                          hotkey: effectiveDestHotkey || address,
                          netuid: route.selectedNetuid,
                          allowPartial: choices.allowPartial,
                      }),
                  ]
                : [],
        [
            state.snapshot,
            state.source.kind,
            route,
            address,
            effectiveDestHotkey,
            capabilities?.chainCall,
            choices.allowPartial,
        ]
    );
    const routeCalls = frozenCalls.length > 0 ? frozenCalls : standInCalls;
    // The frozen trade's call; its marked repeat, when the multisig already holds one just
    // like it, is the hook's.
    const routeIntent = useMemo(() => {
        if (!signingRouteOffered || !subtensor || routeCalls.length === 0) return null;
        return combineMethods(buildMethodsForPlan(routeCalls, subtensor), subtensor);
    }, [signingRouteOffered, subtensor, routeCalls]);
    // From the same rao the calls encode (Amount Invariant).
    const routeSpendRao = useMemo(() => swapIntentSpendRao(routeCalls), [routeCalls]);
    // The shield the trade was reviewed with, asked of the route's own leaf.
    const frozenMev = state.snapshot?.mevMode ?? 'off';
    const frozenRelay = state.snapshot?.personalRelay?.address ?? null;
    const routeEnvelope = useMemo<RoutedEnvelopeRequest | undefined>(
        () =>
            frozenMev === 'off'
                ? undefined
                : frozenMev === 'personal' && frozenRelay
                  ? { kind: 'personal', relay: frozenRelay }
                  : { kind: 'direct' },
        [frozenMev, frozenRelay]
    );
    const lateRefusal = useCallback(
        (candidate: ResolvedRoute) => {
            const waits = signingRouteModeOf(candidate);
            const safe = routeCalls.length === 0 || swapRunsSafelyLate(routeCalls);
            return (waits === 'collect' || waits === 'announce') && !safe
                ? SWAP_LATE_REFUSAL
                : null;
        },
        [routeCalls]
    );
    const labelOf = useMemo(() => accountLabelOf(wallets), [wallets]);
    const signingRoute = useSigningRoute({
        account: activeWallet ?? null,
        intent: routeIntent,
        intentSpendRao: routeSpendRao,
        envelope: routeEnvelope,
        enabled: active && signingRouteOffered,
        refuse: lateRefusal,
        verb: 'swap',
        labelOf,
    });
    const proxyMarks = useProxyMarks();
    const walletOf = useMemo(() => walletByKey(wallets), [wallets]);
    const routeUse = useRouteUse(activeWallet?.address ?? null);
    const routeDraft = useRouteDraft({
        host: 'signing',
        fold: signingRoute.fold,
        routes: signingRoute.routes,
        stored: signingRoute.stored,
        chosen:
            signingRoute.chosenPrefix ??
            (signingRoute.defaultLive ? (signingRoute.stored?.prefix ?? null) : null),
        picked: signingRoute.chosenPrefix,
        repeat: signingRoute.repeatHops,
        refuse: lateRefusal,
        verb: 'swap',
        labelOf,
        thresholdOf: signingRoute.thresholdOf,
        accountKindOf: signingRoute.accountKindOf,
        openToken: inlineView === 'route',
        open: !blocked && inlineView === 'route',
    });
    const signsByRoute = signsThroughRoute(
        signingRouteOffered,
        controller.tradeCapability === 'routed',
        signingRoute.selectedKey
    );
    // Signed: only the plan current for this very trade, and one the swap allows. Shown:
    // that one, or the last one while the next is read, so nothing blinks on a requote.
    const plannedRoute = signsByRoute && signingRoute.result?.ok ? signingRoute.result.plan : null;
    // The route the plan stood on, signed or refused: a route the swap may not take is said
    // as such, before whatever else the chain said of it.
    const routeLate =
        signsByRoute && signingRoute.takenRoute ? lateRefusal(signingRoute.takenRoute) : null;
    const routedPlan = plannedRoute && routeLate === null ? plannedRoute : null;
    const shownRoute = signsByRoute && signingRoute.shown?.ok ? signingRoute.shown.plan : null;
    const shownPlan = shownRoute && lateRefusal(shownRoute.route) === null ? shownRoute : null;
    const amountWaits =
        state.snapshot !== null &&
        routeSpendRao === effectiveAmountRao &&
        routeAmountWaits(routedPlan);
    const routedRefusal = signsByRoute ? routedRefusalOf(signingRoute.result) : null;
    const targetKey = address ? publicKeyOf(address) : null;
    // What the shares and MAX of free TAO come to through a route: Send's rule, one source.
    const routedLimit = routedSpendLimit({
        plan: shownPlan,
        refusal: routedRefusal,
        target: targetKey,
        spendableRao: controller.freeTaoRao,
    });
    // A trade of this account — or of the relay that pays beside it — whose outcome is not known
    // yet holds the slider shut ahead of the slide, as the signature itself refuses it.
    const relayBeside =
        (signsByRoute
            ? shownPlan?.envelope?.kind === 'personal'
            : effectiveMevMode === 'personal') &&
        controller.personalRelay &&
        controller.personalRelay.address !== (signsByRoute ? shownPlan?.leaf.address : address)
            ? controller.personalRelay.address
            : null;
    const accountHold = useAccountBusy({
        targets: address ? [address, ...(relayBeside ? [relayBeside] : [])] : [],
        leaf: signsByRoute ? (shownPlan?.leaf.address ?? null) : null,
    });
    useEffect(() => setHeldAtSlide(null), [accountHold.answered, address, networkGeneration]);
    // A trade's own entry tells the reading when it is written and when its verdict removes
    // it; a refusal for a busy account asks again at once.
    refreshHoldRef.current = accountHold.refresh;
    const held = submit.isSubmitting
        ? null
        : (heldAtSlide ?? (accountHold.known && accountHold.busy ? accountHold : null));
    // Its own trade that left and never came back with an answer, or the account's last one:
    // either way the chain has not said yet, and the slider says so.
    const waitsForChain = held !== null || submit.unresolved;
    // Another route picked, or another network, is another trade: the last attempt's word goes
    // — but not an outcome not known yet, which stays, shut, until its review goes.
    const routePick =
        signingRoute.chosenHops === null ? '-' : signingRouteKey(signingRoute.chosenHops);
    const dropError = submit.dropError;
    const reviewOf = useRef(`${routePick}|${networkGeneration}`);
    useEffect(() => {
        const next = `${routePick}|${networkGeneration}`;
        if (reviewOf.current === next) return;
        reviewOf.current = next;
        dropError();
    }, [routePick, networkGeneration, dropError]);
    const routeTargetShort = shortOnAccount(routedRefusal, targetKey);
    const refusedRoutes =
        signingRoute.result && !signingRoute.result.ok ? signingRoute.result.routes : undefined;
    // The route's refusal is said by the slider, in its word: never a notice beside it.
    const routeIssue =
        routeLate !== null
            ? swapLateWord(routeCalls)
            : routedRefusal
              ? routedRefusalWord(routedRefusal, labelOf, refusedRoutes)
              : signsByRoute && signingRoute.failed
                ? ROUTE_UNREAD_SENTENCE
                : null;
    // What the account it acts for pays besides the trade itself: nothing, unless it pays its
    // proxy's fee (consent) or a deposit.
    const routedTargetFeeRao =
        routedPlan && targetKey
            ? (routedPlan.costs.byAccount.get(targetKey)?.currentNonAmountNeed ?? 0n)
            : null;
    // A route that waits signs a first step, not the swap: the slider says which.
    const slideWords = routeSlideWords(
        signsByRoute ? (routedPlan ?? shownPlan)?.route.stages[0].kind : null,
        { slide: SWAP_READY_LABEL, release: SWAP_RELEASE_LABEL }
    );
    const routedMevMode = shownPlan ? (shownPlan.envelope?.kind ?? 'off') : null;
    // Through a route the review states the plan's figures, or none while there is none —
    // never the ones priced for the account signing for itself. In τ alone, as the sheet
    // states every figure.
    // How the route signs and why the slider asks for a signer are said in the sheet, never
    // between its row and the slider (that place keeps only what may cost money).
    const routeSheetWarnings = useMemo(() => {
        const said: SwapWarning[] = [];
        if (signingRoute.face.kind === 'choose' && signingRoute.face.reason !== null) {
            said.push({
                key: 'route-default',
                text: signingRoute.face.reason,
                helpTopic: 'route-remember',
                tone: 'info',
            });
        }
        const waits = signsByRoute && shownPlan ? routeWaitsSentence(shownPlan.route) : null;
        if (waits)
            said.push({ key: 'route-waits', text: waits, helpTopic: 'route-waits', tone: 'info' });
        if (shownPlan && frozenMev !== 'off' && shownPlan.envelope === null) {
            said.push({
                key: 'route-unshielded',
                text: 'Sent without MEV Shield on this route.',
                helpTopic: 'swap-route-mev',
                tone: 'info',
            });
        }
        const amountFunding = routedPlan
            ? routeCostRows({
                  lines: routedPlan.costs.lines,
                  warnings: routedPlan.costs.warnings,
                  stages: routedPlan.route.stages.map(stage => stage.kind),
                  labelOf,
                  withAmount: true,
              }).find(row => row.kind === 'amount' && row.warning)
            : null;
        if (amountFunding?.note && amountFunding.warning) {
            said.push({
                key: 'run-funds-short',
                text: amountFunding.note,
                helpTopic: amountFunding.warning,
                tone: 'warning',
            });
        }
        return [...said, ...sheetWarningsBase];
    }, [
        sheetWarningsBase,
        signsByRoute,
        shownPlan,
        routedPlan,
        labelOf,
        signingRoute.face,
        frozenMev,
    ]);

    const routedFees = useMemo(
        () =>
            shownPlan
                ? {
                      // Fees, deposits and refunds in one card, its total framed by
                      // the card itself, from the fees alone.
                      feeRows: routeCostRows({
                          lines: shownPlan.costs.lines,
                          warnings: routedPlan?.costs.warnings ?? [],
                          stages: shownPlan.route.stages.map(stage => stage.kind),
                          labelOf,
                          networkHelp: 'swap-network-fee',
                      }),
                      feeTotalRao: routedFeeTotalRao(shownPlan.costs.lines),
                      mevMode: shownPlan.envelope?.kind ?? ('off' as const),
                  }
                : {
                      feeRows: [],
                      feeTotalRao: null,
                      mevMode: null,
                      loading: signingRoute.loading,
                  },
        [shownPlan, routedPlan, labelOf, signingRoute.loading]
    );

    // The minimum the amount falls short of, in the page's money: rounded up in fiat, so
    // the figure shown, typed or tapped, clears it.
    const taoFiatRate = useMemo(() => usdPerTao(taoUsdPrice, fx), [taoUsdPrice, fx]);
    // A TAO buy into a subnet must also clear the pool's fee on the minimum: the check, the shown
    // figure and the tap all read this, and the dust rule keeps the chain's bare minimum.
    const poolNetuid =
        state.source.kind === 'freeTao' && state.dest.kind === 'netuid' && state.dest.netuid !== 0
            ? state.dest.netuid
            : null;
    const minBuy = useMinBuyRao({ poolNetuid, minStakeRao, networkGeneration, subtensor });
    const tradeMinimumRao = minBuy.minimumRao;
    const minStakeUsd = useMemo(
        () =>
            tradeMinimumRao !== null && usdMode && taoFiatRate !== null
                ? formatUsdAmount(
                      raoToTaoString(tradeMinimumRao),
                      taoFiatRate,
                      'up',
                      fiat.minorUnits
                  )
                : null,
        [tradeMinimumRao, usdMode, taoFiatRate, fiat]
    );
    const minStakeText =
        tradeMinimumRao === null
            ? null
            : minStakeUsd !== null
              ? formatFiatParts(groupThousands(minStakeUsd), fiat)
              : `${groupThousands(raoToTaoString(tradeMinimumRao))} τ`;
    // What the slider offers instead when the plan sells less than typed: the exact most where
    // a lock or a bond keeps some back, else the amount that sells whole where only a tail
    // under the smallest call fell away. Either way the line names the very figure a tap
    // fills, in the source's unit — never a minimum it does not fill.
    const planOffer =
        sellLimits.mostRao !== null && effectiveAmountRao > sellLimits.mostRao
            ? {
                  rao: sellLimits.mostRao,
                  text: `At most ${groupThousands(raoToTaoString(sellLimits.mostRao))} ${sideUnit(state.source)}`,
              }
            : sellLimits.fitRao !== null &&
                availableRao !== null &&
                sellLimits.limitRao !== null &&
                effectiveAmountRao <= availableRao &&
                effectiveAmountRao > sellLimits.limitRao
              ? {
                    rao: sellLimits.fitRao,
                    text: `Sells in full · ${groupThousands(raoToTaoString(sellLimits.fitRao))} ${sideUnit(state.source)}`,
                }
              : null;
    const planLimitText = planOffer?.text ?? null;
    const cta = getSwapCtaState({
        canSign,
        signBlockedBy: controller.signBlockedBy,
        // One that acts through others has no route on this network, not no key (§7.8).
        noAccessLabel: controller.noAccessLabel,
        feePayerRao: controller.freeTaoRao,
        spendableRao: signsByRoute ? undefined : ownSpendableRao,
        spendableFailed: ownSpendFailed,
        hasRoute: route !== null,
        stakingStatus: staking.status,
        stakingDisabledNetuid: staking.disabledNetuid,
        positionsStatus: controller.positionsStatus,
        // The same subnet on both sides is a valid pair, but resolves to no call until a
        // different destination validator is named — say that instead of "select a token".
        // A pair this level does not offer is no call either, whatever the chain would take.
        routeExecutable: capabilities?.chainCall != null && controller.pairOffered,
        amountRao: effectiveAmountRao,
        availableRao: sellLimits.limitRao,
        planLimitText,
        // Only where something is held: a dropped tail is not a lock.
        heldCause: sourceHeld !== null && sourceHeld.heldRao > 0n ? sourceHeld.cause : undefined,
        lockAvailabilityStatus: controller.lockAvailabilityStatus,
        grossAvailableRao: controller.grossSelectedTotalRao,
        rootHoldActive:
            sourceNetuid === 0 &&
            !!lockPlan?.positions.some(p =>
                rootHoldActiveFor(controller.sourceLockData?.rootHold ?? null, p.hotkey)
            ),
        amountWaits,
        // Free TAO is already TAO; alpha is worth whatever the current quote says. A stale
        // quote's figure is not used: it would judge a different amount. A lock plan that sells
        // nothing is under the minimum only once it was judged with a price; before that its
        // emptiness is the missing price's, and the quote is waited for.
        amountTaoValueRao:
            state.source.kind === 'freeTao'
                ? effectiveAmountRao
                : lockPlan && judged && batchPlan.entries.length === 0
                  ? 0n
                  : quote.isCurrent
                    ? quote.taoLegRao
                    : null,
        minStakeRao: tradeMinimumRao ?? minStakeRao,
        minBuyUnread: poolNetuid !== null && tradeMinimumRao === null,
        minBuyFailed: minBuy.failed,
        // The account holds something here, but all of it is below the chain minimum.
        // Reporting "insufficient balance" for that would be misleading.
        sourceIsDust: sourceHasOnlyDust,
        sourceIsFreeTao: state.source.kind === 'freeTao',
        destinationValidatorRequired: controller.destinationValidatorRequired,
        // A route that supports a limit price must actually have one. The sentinel `'0'` is
        // not a guard — signing it sells with no floor.
        priceAvailable: capabilities?.supportsLimitPrice
            ? hasPriceGuard(quote.limitPriceRao)
            : true,
        priceLive: capabilities?.supportsLimitPrice
            ? planPricesLive(quotePlan, priceSources)
            : true,
        operationAvailable: operationAvailable && modeSupported,
        quoteLoading: quote.loading,
        quoteCurrent: quote.isCurrent,
        quoteFailed: quote.failed,
        // Through a route its plan prices and checks every account's share; the account it
        // acts for is held only to what it pays itself.
        feeRao: signsByRoute ? routedTargetFeeRao : currentFeeRao,
        // A fee not read for these figures yet, or being read for them now, is on its way,
        // not missing.
        feeLoading: !signsByRoute && (fee.loading || !fee.isCurrent),
        modeUnsupported: !modeSupported,
        // A direct shield's wrapper is openable in exactly one block, and a signer that
        // round-trips to another app cannot make that window: either relay signs it in time.
        directNeedsInApp:
            effectiveMevMode === 'direct' &&
            !signsByRoute &&
            activeWallet !== null &&
            !isInAppSource(activeWallet.source),
        minStakeText,
        // Only personal mode splits the bill across two accounts.
        relayFeeRao: !signsByRoute && effectiveMevMode === 'personal' ? fee.wrapperFeeRao : null,
        relayGate: signsByRoute ? 'none' : transport.gate,
        ...(signsByRoute
            ? {
                  signingRoute: routedPlan
                      ? {
                            status: 'ready' as const,
                            words: slideWords,
                        }
                      : routeIssue !== null
                        ? {
                              status: 'refused' as const,
                              label: routeIssue,
                              amountAtFault: routeTargetShort,
                          }
                        : { status: 'loading' as const },
              }
            : signingRoute.settling
              ? // What signs is not settled: the remembered route is still being read.
                { signingRoute: { status: 'loading' as const } }
              : {}),
    });
    const minStakeShort = cta.reason === 'below_min_stake' && minStakeText !== null;
    const ctaLabel = cta.label;

    // The amount is marked wrong when the slider blames it, and stays marked while the
    // figures that judge it are being redone for the next keystroke — otherwise the ring
    // would blink off and on with every digit. Any settled answer, another blocker
    // included, is taken at once.
    const recomputing =
        cta.reason === 'quote_loading' ||
        cta.reason === 'quote_stale' ||
        // The route read again for a refrozen trade: as quick as a requote, and held alike.
        (cta.reason === 'route_loading' && shownPlan !== null) ||
        cta.reason === 'fee_loading' ||
        // Figures in, the review not frozen from them yet: the render before the freeze.
        (!cta.disabled && state.snapshot === null);
    const amountErrorShown = useRef(false);
    amountErrorShown.current = cta.amountAtFault || (recomputing && amountErrorShown.current);
    const amountError = amountErrorShown.current;

    const quoteKey = String(quote.estimatedOutputRao ?? '');

    // A finger on the slider holds the whole review still: the prices are not re-read and
    // the trade is not refrozen, so what is let go of is what was slid on. Both are picked
    // up again the moment it lifts — the controller runs a refresh it had to skip.
    const [confirming, setConfirming] = useState(false);
    const { holdPriceUpdates } = controller;
    const handleHoldChange = useCallback(
        (holding: boolean) => {
            setConfirming(holding);
            holdPriceUpdates(holding);
        },
        [holdPriceUpdates]
    );
    // A page that goes while a finger is still on the slider must not leave the prices
    // held: the control's own release never arrives once it is gone.
    useEffect(() => () => holdPriceUpdates(false), [holdPriceUpdates]);

    /**
     * The review is a state, not a step. The moment the trade is quotable it is frozen
     * and shown; any drift — an edit, a moved quote, a switched account — refreezes it,
     * so the slider only ever signs what is on screen. Staleness is checked, not just
     * quote currency, so a requote finishing after review cannot re-arm the control on an
     * outdated snapshot.
     */
    // A swap already in the air for this account that this form did not start — from an
    // earlier visit, or before a restart — shows its progress at the top and holds the
    // slider: a second trade could take the nonce it holds. A swap this form started
    // reports on its own slider, step by step.
    const inFlight = useTransactionActivityFor('swap', address);
    const heldByFlight = inFlight !== null && !submit.isSubmitting;
    // Over a flight the form names the signed trade's validators (`shownValidators`): the
    // flight's own snapshot, and only once the form holds it — its sides, amount and review
    // are then that trade's, so every figure beside them is too. A flight carrying no
    // snapshot, or one the form has not restored (a reset after an account switch), shows
    // the form as it stands rather than one trade's figures over another's sides.
    const flightTrade = inFlight?.snapshot;
    const signedTrade =
        heldByFlight &&
        flightTrade !== undefined &&
        flightTrade.address === address &&
        state.snapshot === flightTrade
            ? flightTrade
            : null;
    const {
        sourceHotkey: shownSourceHotkey,
        destHotkey: shownDestHotkey,
        sourceShown: sourceValidatorShown,
        destShown: destValidatorShown,
    } = shownValidators({
        signed: signedTrade,
        sourceHotkey: effectiveSourceHotkey,
        destHotkey: effectiveDestHotkey,
        // Several positions to draw from, and not all of them: which one is the user's.
        sourceOffered: eligiblePositionCount > 1 && !choices.useAllPositions,
        destOffered: controller.destinationValidatorOffered,
    });
    useEffect(() => {
        if (snapshotInput === null) return;
        // Not under the finger: a review refrozen mid-gesture is a different trade than
        // the one being confirmed, and the control would void the gesture over it.
        if (confirming) return;
        // Not over a flight: its review is the trade that was signed, and the details row
        // shows it for as long as the trade is in the air. A fresh quote moves every block;
        // refrozen from it, the row would describe a trade nobody sent.
        if (heldByFlight) return;
        const freezable = canFreezeSnapshot({
            quoteCurrent: quote.isCurrent,
            quoteFailed: quote.failed,
            quoteLoading: quote.loading,
            feeRao: fee.feeRao,
            feeCurrent: fee.isCurrent,
            amountRao: effectiveAmountRao,
        });
        if (!freezable || !modeSupported || calls.length === 0 || lockReviewBlocked) return;
        // Compare normalised against normalised: the builder rewrites what it records
        // (MEV off on Root, partial fill off on a full exit), so raw form state held
        // against a built snapshot would read as stale forever and refreeze in a loop.
        const next = buildSwapSnapshot({
            ...snapshotInput,
            feeRao: fee.feeRao,
            feeComponents: fee.components,
            feeKey: fee.key,
            relay: profile.relay,
            personalRelay: controller.personalRelay,
            quoteKey,
            limitPriceUnit: controller.limitPriceDescriptor.unitLabel,
            sourceImpact: quote.sourceImpact,
            destImpact: quote.destImpact,
            priceRows,
            sourcePriceRao: sidePriceRao(state.source, alphaPricesRao),
            destPriceRao: sidePriceRao(state.dest, alphaPricesRao),
        });
        if (state.snapshot !== null && !isSnapshotStale(state.snapshot, snapshotComparison(next))) {
            return;
        }
        dispatch({ type: 'freezeSnapshot', snapshot: next });
    }, [
        snapshotInput,
        lockReviewBlocked,
        state.snapshot,
        quote.isCurrent,
        quote.failed,
        quote.loading,
        fee.feeRao,
        fee.isCurrent,
        fee.components,
        calls.length,
        fee.key,
        profile.relay,
        controller.personalRelay,
        controller.limitPriceDescriptor.unitLabel,
        quote.sourceImpact,
        quote.destImpact,
        priceRows,
        state.source,
        state.dest,
        alphaPricesRao,
        effectiveAmountRao,
        quoteKey,
        confirming,
        heldByFlight,
        dispatch,
    ]);

    // The parts of the fee on the form now, named, and what the trade is — for the costs
    // row's explanation. The review builds the same two from its frozen snapshot.
    const traderName = activeWallet?.label ?? 'This account';
    const liveFeeCosts = useMemo(
        () =>
            swapCostRows(fee.isCurrent ? fee.components : [], {
                trader: traderName,
                relayAccount: controller.personalRelay?.label ?? null,
            }),
        [fee.isCurrent, fee.components, traderName, controller.personalRelay]
    );
    // The validators' network identity names, shared by the live sheet and the review, so a
    // validator reads the same before signing and after (`useValidatorNames`).
    // The validators the form can name: the source positions and the destination — from
    // the backend's directory, or read from the chain where there is none.
    const nameHotkeys = [
        ...new Set(
            [
                ...controller.eligibleSourcePositions.map(position => position.hotkey),
                controller.destHotkey,
                // A signed trade's own, which the form may not resolve to now.
                signedTrade?.hotkey,
                signedTrade?.destHotkey,
            ].filter((hotkey): hotkey is string => typeof hotkey === 'string' && hotkey !== '')
        ),
    ];
    const validatorNames = useValidatorNames(nameHotkeys);

    // What the trade does with the stake and how it travels.
    //
    // Once there is a frozen review, it is the trade — the sheet and the review read the
    // same one through the same builder, so the two can never describe it differently.
    // Before that the form answers for itself, by the rules the snapshot would apply.
    const liveExecution = useMemo(() => {
        const frozen = state.snapshot;
        return buildSwapExecution({
            batchEntries: frozen?.batchEntries ?? snapshotInput?.batchEntries ?? [],
            destHotkey: frozen?.destHotkey ?? snapshotInput?.destHotkey ?? '',
            allowPartial:
                frozen?.allowPartial ??
                allowsPartialFill({
                    supportsAllowPartial: capabilities?.supportsAllowPartial ?? false,
                    fullExit,
                    chosen: choices.allowPartial,
                }),
            // Through a route, the way its plan sends it.
            mevMode: routedMevMode ?? frozen?.mevMode ?? effectiveMevMode,
            relayAccountName: controller.personalRelay?.label ?? null,
            names: validatorNames,
        });
    }, [
        state.snapshot,
        snapshotInput,
        capabilities?.supportsAllowPartial,
        fullExit,
        choices.allowPartial,
        effectiveMevMode,
        routedMevMode,
        controller.personalRelay,
        validatorNames,
    ]);

    const reviewRelayWalletId = state.snapshot?.personalRelay?.walletId ?? null;
    const reviewPayerNames = useMemo(
        () => ({
            trader: traderName,
            relayAccount: wallets.find(wallet => wallet.id === reviewRelayWalletId)?.label ?? null,
        }),
        [traderName, wallets, reviewRelayWalletId]
    );

    const handleFlip = useCallback(() => {
        dispatch({
            type: 'flip',
            // A flip may only land on a side the account can actually stand on: dust-free.
            positions: visiblePositions.map(p => ({ netuid: p.netuid, stake: Number(p.alphaRao) })),
            hasFreeTao: controller.freeTaoRao > 0n,
        });
        // The selection trades places with the amounts: the side being worked on is a
        // side of the TRADE, and the flip just moved it to the other card. Real focus
        // moves — the ring and the pad's routing follow through onFocusChange. After
        // the commit rather than inside the same tick as the dispatch, so the focus
        // lands on the tree the flip has already redrawn.
        const held = focusedCard;
        if (held !== null) {
            requestAnimationFrame(() => {
                (held === 'source' ? destInputRef : sourceInputRef).current?.focus();
            });
        }
    }, [dispatch, visiblePositions, controller.freeTaoRao, focusedCard]);

    // What the trade can spend, once the balance is read. Reserve only what this account pays:
    // through a route, what the route counts (`routedSpendLimit`); signing itself, its fee — in
    // personal mode the wrapper is the relay account's bill, and holding it back would withhold
    // TAO the trader can spend.
    const sourceMaxRao = useCallback((): bigint | null => {
        if (
            !balanceLive ||
            (controller.lockAvailabilityStatus !== 'ready' &&
                controller.lockAvailabilityStatus !== 'off')
        )
            return null;
        if (availableRao === null) return null;
        return state.source.kind !== 'freeTao'
            ? sellLimits.maxRao
            : signsByRoute
              ? routedLimit.maxRao
              : ownMaxInputRao(
                    ownSpendableRao,
                    traderFeeShareRao(
                        { feeRao: currentFeeRao, wrapperFeeRao: fee.wrapperFeeRao },
                        effectiveMevMode
                    )
                );
    }, [
        ownSpendableRao,
        balanceLive,
        controller.lockAvailabilityStatus,
        state.source.kind,
        signsByRoute,
        routedLimit.maxRao,
        effectiveMevMode,
        availableRao,
        currentFeeRao,
        fee,
        sellLimits.maxRao,
    ]);
    // What a tap on MAX or a share does, decided once: fills a share of the figure; with a live
    // balance and no figure while the locks are still being read, waits on the same request an
    // opening on everything does and is filled the same way; otherwise nothing, and the controls rest.
    const sourceMax = sourceMaxRao();
    const fillWaitsFor =
        balanceLive && sourceMax === null && controller.lockAvailabilityStatus === 'checking'
            ? address
            : null;
    const sourceFillable = sourceMax !== null || fillWaitsFor !== null;
    // A hidden form prices no fee, so own free TAO has no figure there; MAX keeps its look rather
    // than fade out of sight, where the fade would stay on return.
    const maxRestsUnseen =
        !active &&
        balanceLive &&
        !signsByRoute &&
        state.source.kind === 'freeTao' &&
        (ownSpendableRao === null || currentFeeRao === null);
    const maxDisabled = !sourceFillable && !maxRestsUnseen;
    // A share of it, typed into "You pay": only the paying side has a balance to take a share
    // of. 100 is MAX.
    const fillSource = useCallback(
        (percent: number) => {
            if (sourceMax !== null)
                dispatch({
                    type: 'setAmount',
                    value: raoToTaoString(shareOfRao(sourceMax, percent)),
                });
            else if (fillWaitsFor !== null)
                dispatch({ type: 'requestFill', account: fillWaitsFor, percent });
        },
        [sourceMax, fillWaitsFor, dispatch]
    );
    const handleMax = useCallback(() => fillSource(100), [fillSource]);

    // A request to open on everything: the same fill as MAX, once what sizes it has landed.
    const fillMaxStep = resolveFillMax({
        fillMaxFor: state.fill?.account ?? null,
        address,
        tradeInFlight: inFlight !== null,
        balanceLive,
        minStakeKnown: minStakeRao !== null,
        lockAvailabilityStatus: controller.lockAvailabilityStatus,
        availableRao,
    });
    const { fill, source: fillSide } = state;
    useEffect(() => {
        if (fillMaxStep === 'drop') dispatch({ type: 'dropFillMax' });
        if (fillMaxStep !== 'fill' || fill === null) return;
        const max = sourceMaxRao();
        if (max === null) return;
        dispatch({
            type: 'fillMax',
            account: fill.account,
            source: fillSide,
            value: raoToTaoString(shareOfRao(max, fill.percent)),
        });
    }, [fillMaxStep, fill, fillSide, sourceMaxRao, dispatch]);

    const handleConfirm = useCallback(() => {
        if (state.snapshot === null || staking.status !== 'ready' || !active || cta.disabled)
            return;
        // Through a route only the plan current for this very trade is signed.
        if (signsByRoute && (routedPlan === null || signingRoute.intent === null)) return;
        const routed =
            signsByRoute && routedPlan && signingRoute.intent
                ? {
                      plan: routedPlan,
                      intent: signingRoute.intent,
                      intentSpendRao: routeSpendRao,
                      ...(routeEnvelope ? { envelope: routeEnvelope } : {}),
                      labelOf,
                  }
                : undefined;
        // Rebuilt from the snapshot and its own route, never from live state: the
        // portfolio refreshes on a timer and a validator can resolve a moment later,
        // either of which would otherwise rewrite the trade under an approved review.
        void submit.submit(
            state.snapshot,
            planSwapCalls(state.snapshot, state.snapshot.route),
            {
                kind: 'swap',
                amount: {
                    rao: state.snapshot.actualTotalRao,
                    unit: sideUnit(state.snapshot.source),
                },
                from: sideName(state.snapshot.source),
                to: sideName(state.snapshot.dest),
            },
            routed
        );
    }, [
        state.snapshot,
        cta.disabled,
        staking.status,
        active,
        submit,
        sideName,
        sideUnit,
        signsByRoute,
        routedPlan,
        routeSpendRao,
        routeEnvelope,
        labelOf,
        signingRouteOffered,
        signingRoute,
    ]);

    // The slider can be slid: the one reading its `disabled` and its place above the
    // keyboard both take, so it never rises there blocked. `unresolved`: the trade left
    // the device and never came back with an answer. Signing the same review again could
    // put a second copy of it on the chain, so the control stays shut until something
    // changes.
    /**
     * The whole page steps back while this account's swap is in the air — the form's own
     * send included. Everything under the account row goes quiet except the two things
     * still worth touching: the details row, which shows the frozen review, and the
     * slider, which carries the flight's step. The account row above the form stays live
     * on purpose — another account is not held by this account's trade.
     */
    const flightBlocked = inFlight !== null;

    // A flight found on arrival redraws the trade it belongs to: the same three writes a
    // user's own hands would make, so every existing rule — frozen review, held slider,
    // the details sheet — applies unchanged. Once, per flight, and only with its snapshot.
    const restoredFlight = useRef(false);
    useEffect(() => {
        if (!heldByFlight || restoredFlight.current) return;
        const flightSnapshot = inFlight?.snapshot;
        if (!flightSnapshot || flightSnapshot.address !== address) return;
        restoredFlight.current = true;
        dispatch({
            type: 'setSides',
            sides: { source: flightSnapshot.source, dest: flightSnapshot.dest },
        });
        dispatch({ type: 'setAmount', value: raoToTaoString(flightSnapshot.amountRao) });
        // The validators too: the sides alone fall back to the default position, and the
        // pills would name one the flight never drew from.
        if (flightSnapshot.source.kind === 'netuid') {
            if (flightSnapshot.batchEntries.length > 1) {
                dispatch({ type: 'setUseAllPositions', enabled: true });
            } else if (flightSnapshot.hotkey) {
                dispatch({ type: 'setSourceHotkey', hotkey: flightSnapshot.hotkey });
            }
        }
        // The destination it signed, always: where the recommendation names one for these
        // sides, a hand-picked one is not read (`resolveSwapHotkeys`); where it names none —
        // on another chain, or a move off TAOApp — this is the only record of it.
        if (flightSnapshot.destHotkey) {
            dispatch({ type: 'setDestHotkey', hotkey: flightSnapshot.destHotkey });
        }
        dispatch({ type: 'freezeSnapshot', snapshot: flightSnapshot });
    }, [heldByFlight, inFlight, address, dispatch]);
    // Another account's form must not wear this one's flight: the slider's own-submit
    // status is form-level, not account-level, and without this a switch mid-flight kept
    // showing the old account's steps as if the new one were busy. The flight itself is
    // untouched — the registry follows it, and switching back finds it there.
    useEffect(() => {
        if (!active) submit.cancelLedger();
    }, [active, submit.cancelLedger]);
    const submitReset = submit.reset;
    const submitAddressRef = useRef(address);
    useEffect(() => {
        if (submitAddressRef.current === address) return;
        submitAddressRef.current = address;
        submitReset();
    }, [address, submitReset]);

    // The verdict ends the flight, and a review restored for it must not outlive it: left
    // standing it would be a signable copy of a trade the chain has already answered.
    useEffect(() => {
        if (inFlight === null && restoredFlight.current) {
            restoredFlight.current = false;
            controller.startOver();
        }
    }, [inFlight, controller]);
    const sliderLive = !(
        cta.disabled ||
        state.snapshot === null ||
        waitsForChain ||
        !accountHold.known ||
        heldByFlight
    );

    // What the slider said the last time the figures were settled. A recompute — a digit,
    // a token change, the half-minute price refresh — does not change it: the strip over
    // the keyboard keeps its mode, and a ready slider keeps its dress, gesture held, for a
    // moment. Only a recompute that runs long is announced ("Updating…"): the quick ones
    // are over before a word could be read.
    const settledLive = useRef(false);
    if (!recomputing) settledLive.current = sliderLive;
    const [recomputeSlow, setRecomputeSlow] = useState(false);
    useEffect(() => {
        if (!recomputing) return;
        const timer = setTimeout(() => setRecomputeSlow(true), QUIET_RECOMPUTE_MS);
        return () => {
            clearTimeout(timer);
            setRecomputeSlow(false);
        };
    }, [recomputing]);
    const sliderHeld = recomputing && settledLive.current && !recomputeSlow;

    // The slider's face, by the one rule every signing slider follows (`signingSlider`).
    const ctaRemedy: SliderRemedy | undefined =
        (cta.reason === 'view_only' || cta.reason === 'route_unread') && onSwitchAccount
            ? { press: onSwitchAccount, hint: 'Opens the account switcher' }
            : cta.reason === 'locks_unavailable'
              ? { press: controller.retrySourceLocks, hint: 'Reads the locks again' }
              : cta.reason === 'insufficient_balance' && planOffer !== null
                ? {
                      press: () =>
                          dispatch({ type: 'setAmount', value: raoToTaoString(planOffer.rao) }),
                      hint: 'Fills the nearest amount that can be sold',
                  }
                : cta.reason === 'staking_unavailable'
                  ? { press: staking.retry, hint: 'Checks staking availability again' }
                  : routeLate !== null && swapLateFillsInPart(routeCalls)
                    ? { press: () => setInlineView('advanced'), hint: 'Opens the swap settings' }
                    : cta.reason === 'route_unavailable' && signingRoute.retryable
                      ? { press: signingRoute.retry, hint: 'Reads the route again' }
                      : cta.reason === 'relay_balance_unknown'
                        ? { press: relayFunding.recheck, hint: 'Checks the relay account again' }
                        : cta.reason === 'direct_needs_in_app'
                          ? {
                                press: () => setInlineView('advanced'),
                                hint: 'Opens the swap settings',
                            }
                          : cta.reason === 'positions_unavailable' && ownSpendFailed && balanceLive
                            ? { press: ownSpendable.retry, hint: 'Reads the balance again' }
                            : cta.reason === 'positions_unavailable' && minBuy.failed
                              ? { press: minBuy.retry, hint: 'Reads the minimum again' }
                              : cta.reason === 'fee_unknown'
                                ? { press: fee.retry, hint: 'Prices the fee again' }
                                : undefined;
    const slider = useSigningSlider({
        flight: heldByFlight ? { word: 'Swap in progress' } : null,
        chainWait:
            held !== null && !heldByFlight
                ? {
                      sentence: settlingSentence(
                          held.blocks,
                          held.address ? labelOf(held.address) : 'this account'
                      ),
                  }
                : null,
        // The review not frozen yet, the account's busy check not answered.
        gate: !accountHold.known || (state.snapshot === null && !sliderHeld && !cta.disabled),
        issue: swapCtaIssue(cta, ctaRemedy),
        attempt:
            submit.error === null
                ? null
                : attemptLine(
                      submit.unresolved ? 'unconfirmed' : 'failed',
                      submit.errorWord ?? 'Swap failed',
                      submit.error,
                      // Which account the fee came out of is the one thing the sentence
                      // cannot say without naming accounts mid-sentence.
                      submit.feeWasSpent ? 'swap-fee-payer' : undefined
                  ),
        ready: slideWords,
        quietHold: sliderHeld,
        strip: true,
    });
    // The slider's one sentence leads the sheet: an outcome not known yet, a failure, an
    // account held, a blocker the word cannot say alone.
    const sheetWarnings = useMemo<SwapWarning[]>(
        () =>
            slider.sentence
                ? [
                      {
                          key: 'slider',
                          text: slider.sentence.text,
                          ...(slider.sentence.helpTopic
                              ? { helpTopic: slider.sentence.helpTopic }
                              : {}),
                          tone: slider.sentence.tone,
                      },
                      ...routeSheetWarnings,
                  ]
                : routeSheetWarnings,
        [slider.sentence, routeSheetWarnings]
    );

    // The page opens on the one thing it is for: the amount. The source field takes the
    // ring as the tab arrives, so the pad's first key lands where a trade starts. Every
    // account gets it, a watch-only one included: the page prices a trade for anyone,
    // and a rule with no exception is the one a hand learns.
    //
    // Once per visit, and only once the tab is really here: each visit mounts a fresh
    // form, but it mounts while the tab being left is still on screen. After the tab's
    // own transition, so the ring does not flash on a page still sliding in.
    const autoFocused = useRef(false);
    useEffect(() => {
        if (autoFocused.current) return;
        if (!active || inlineView !== 'form') return;
        // Not while this account's swap is in the air: the field is inert then. The flag
        // stays unset, so the verdict hands the fresh form its focus — the rule stays
        // "always".
        if (flightBlocked) return;
        autoFocused.current = true;
        const task = runWhenIdle(() => {
            sourceInputRef.current?.focus();
        });
        return () => task.cancel();
    }, [active, inlineView, flightBlocked]);
    const cardFocus = (card: 'source' | 'dest') => (focused: boolean) =>
        setFocusedCard(current => (focused ? card : current === card ? null : current));
    const activeCard =
        inlineView === 'side-source' || inlineView === 'position'
            ? 'source'
            : inlineView === 'side-dest' || inlineView === 'validator'
              ? 'dest'
              : focusedCard;

    // The amount fields keep the system keyboard down and are typed on the page's own
    // pad below the form — ordinary layout, so it never covers the tab bar, never races
    // a sheet for the first responder, and is always in the accessibility tree. No
    // field on this page raises a real keyboard: the pickers' search fields live in
    // sheets. The pad is the page's own and stays under every sheet (2026-10-31):
    // a sheet is a window over the page, so nothing on the page moves as one opens or
    // closes. Only a flight holds the whole page, the pad included.
    const keypadShown = !flightBlocked;

    // Under the keys, the room every page leaves the Ask Savant glyph floating over its foot
    // (one reading for all of them): a gutter, plus the glyph's reach while it is there.
    const footClearance = useSavantFootClearance();

    // One slot above the pad, one tenant at a time: the shares while there is nothing
    // typed, the slider once there is, the fault pill while the typed amount itself is
    // wrong. Judged on the raw input, never on a derived quote string — the slot must
    // not change hands because a computation landed.
    const fontScale = useFontScale();
    const entered = editedAmount(state) !== '';
    // The pill wears the fault's own words. During the recompute a keystroke triggers,
    // cta.label reads as progress ("Getting quote…"), and a red pill saying that would
    // lie — so the last fault's words are held, the way amountError itself is latched.
    const faultLabel = useRef('');
    // Whether the held fault is the minimum, which the pill offers to fill.
    const faultIsMinimum = useRef(false);
    if (cta.amountAtFault) {
        faultLabel.current = ctaLabel;
        faultIsMinimum.current = minStakeShort;
    }
    // A blocker cured elsewhere takes the slot from the slider and the shares alike — before
    // any amount is typed too, rather than stay hidden behind the chips. A staking check still
    // running is a wait, not a blocker: it is read again on every visit, and the shares keep
    // their place through it; once an amount is typed the slider says it.
    const slotTenant =
        waitsForChain && !heldByFlight
            ? 'slider'
            : resolveAmountSlot({
                  busy: flightBlocked || confirming,
                  amountAtFault: amountError || slider.stripLine !== null,
                  entered,
              });
    const faultTextStyle = useAmountFaultTextStyle();

    // A failure belongs to the trade that produced it. Dropping the frozen snapshot is
    // exactly the moment the form moved on, so keeping the message past it would put a
    // stale "it did not happen" next to a different trade.
    useEffect(() => {
        if (state.snapshot === null) submit.clearError();
    }, [state.snapshot, submit.clearError]);

    // Currency presentation means the settings sheet always has one real choice. Its
    // execution controls still follow the route: a full exit carries no partial-fill field,
    // so that switch is omitted even though the sheet itself remains available.
    const gear = useMemo(
        () => ({ ...controller.gear, allowPartial: controller.gear.allowPartial && !fullExit }),
        [controller.gear, fullExit]
    );
    useEffect(() => {
        if (inlineView === 'relay' && !gear.relay) setInlineView('advanced');
    }, [inlineView, gear, setInlineView]);
    useEffect(() => {
        if (blocked && inlineView !== 'form') setInlineView('form');
    }, [blocked, inlineView]);

    // An account switch started the trade over; a picker left open for the old account's
    // trade goes with it, back to the form the new trade starts on.
    // A new draft (a fresh visit, or an account switch): the form's own carry-over
    // falls with it. The refs fall in the render phase, before the effects that read
    // them run — the auto-focus effect must see the cleared flag in this very commit.
    const { draftEpoch } = controller;
    const seenDraftEpoch = useRef(draftEpoch);
    if (seenDraftEpoch.current !== draftEpoch) {
        seenDraftEpoch.current = draftEpoch;
        autoFocused.current = false;
        faultLabel.current = '';
        faultIsMinimum.current = false;
    }
    useEffect(() => {
        // On mount every one of these is already at its resting value; on a draft
        // change they put the face, the ring, the gesture and the send state back.
        setInlineView('form');
        setFocusedCard(null);
        submitReset();
        handleHoldChange(false);
    }, [draftEpoch, submitReset, handleHoldChange]);

    // Native strings remain the reducer's and quote's sole amount language. Fiat strings
    // are a presentation draft over them; they never enter the signed domain.
    // Over a flight the trade it receives is the signed one's, not a quote taken since.
    const shownOutputRao = signedTrade !== null ? signedTrade.outputRao : quote.estimatedOutputRao;
    const outputDisplay = shownOutputRao === null ? '' : raoToTaoString(shownOutputRao);
    const inputDisplay =
        state.lastEditedField === 'output' && quote.estimatedInputRao !== null
            ? raoToTaoString(quote.estimatedInputRao)
            : state.amountInput;
    const destDisplay = state.lastEditedField === 'output' ? state.outputInput : outputDisplay;
    // "You pay" takes the token or fiat: the amount stays the reducer's own string, and
    // typed fiat is a draft over it (see useUsdAmountEntry).
    const setSourceAmount = useCallback(
        (value: string) => dispatch({ type: 'setAmount', value }),
        [dispatch]
    );
    const sourceEntry = useUsdAmountEntry({
        tokenValue: inputDisplay,
        setTokenValue: setSourceAmount,
        side: state.source,
        tokenUnit: sideUnit(state.source),
        displayRate: sourceUsdRate,
        entryRate: sourceUsdEntryRate,
        displayActive: usdDisplayActive,
        entryActive: usdEntryActive,
        fiat,
    });
    const {
        value: sourceCardValue,
        equivalent: sourceEquivalent,
        applyKey: applySourceKey,
        fill: fillSourceEntry,
        resetDraft: resetSourceDraft,
    } = sourceEntry;
    const destEquivalent =
        destDisplay === '' || !usdDisplayActive
            ? null
            : fiatEstimateText(destDisplay, destUsdRate, fiat);

    // The small figures. "You pay" says what the trade can draw — the whole, or the part of
    // the stake here it may take, with the whole beside it and why behind a hint; when it can
    // draw nothing it falls back to the stake held. "You receive" says what is already there.
    const sourceHeldRao = heldRaoOnSide(state.source);
    const sourceFigureRate = usdEntryActive ? sourceUsdRate : null;
    const sourceDraws =
        state.source.kind === 'freeTao' ||
        controller.lockAvailabilityStatus === 'ready' ||
        (availableRao !== null && availableRao > 0n);
    const sourceIsPart =
        state.source.kind === 'netuid' &&
        availableRao !== null &&
        (availableRao > 0n || controller.lockAvailabilityStatus === 'ready') &&
        availableRao < sourceHeldRao;
    // The small figure wears a mark instead of a word — the line shares half the card with
    // the figure, a hint and MAX — and the same mark in both cards, so a flipped pair keeps
    // it: the wallet for free TAO, positions for stake (as "All positions" in the validator
    // list). The word stays for assistive tech.
    const balanceIconFor = (side: SwapSide) =>
        side.kind === 'freeTao' ? ('wallet' as const) : ('positions' as const);
    const sourceBalanceLabel =
        state.source.kind === 'freeTao' ? 'Available' : sourceDraws ? 'Available stake' : 'Staked';
    // While the locks are read the figure keeps its place under a skeleton, as every figure
    // being recomputed does; a failed read shows no figure (the slider says why, with Retry).
    const sourceBalanceHeld =
        availableRao === null && controller.lockAvailabilityStatus === 'checking';
    const sourceBalanceText =
        availableRao === null && !sourceBalanceHeld
            ? NO_FIGURE
            : formatCardAmount(state.source, balanceRaoForSide(state.source), sourceFigureRate);
    const lockedRao = sourceHeld?.heldRao ?? 0n;
    const heldLabel = sourceHeld?.label ?? 'Locked';
    const lockedText =
        sourceFigureRate === null
            ? `${formatRaoFixedUp(lockedRao, 6)} ${sideUnit(state.source)}`
            : formatFiatParts(
                  groupThousands(
                      formatUsdAmount(
                          raoToTaoString(lockedRao),
                          sourceFigureRate,
                          'up',
                          fiat.minorUnits
                      ) ?? ''
                  ),
                  fiat
              );
    const sourceBalanceHelp = useMemo<HelpContent | null>(
        () =>
            sourceIsPart || lockedRao > 0n
                ? {
                      ...helpTopic('swap-available-stake'),
                      rows: [
                          { label: 'Available to swap', value: sourceBalanceText },
                          ...(lockedRao > 0n ? [{ label: heldLabel, value: lockedText }] : []),
                          {
                              label: 'Staked on this subnet',
                              value: formatCardAmount(
                                  state.source,
                                  sourceHeldRao,
                                  sourceFigureRate
                              ),
                          },
                      ],
                  }
                : null,
        [
            sourceIsPart,
            lockedRao,
            heldLabel,
            lockedText,
            sourceBalanceText,
            formatCardAmount,
            state.source,
            sourceHeldRao,
            sourceFigureRate,
        ]
    );
    const destBalanceLabel = state.dest.kind === 'freeTao' ? 'Balance' : 'Staked';
    const destBalanceText = formatCardAmount(state.dest, balanceRaoForSide(state.dest), null);

    // Both cards take their text through one gate each, and the gate's first rule is the
    // invariant's: a keystroke that leaves the card reading as it did — a second point, a
    // digit past the last decimal — changes nothing. Written anyway, it would still move
    // the trade: the write names the card that was edited, and which card leads decides
    // whether the other is derived from the chain's answer or from spot.
    const changeSourceAmount = sourceEntry.change;
    const changeDestAmount = useCallback(
        (displayedValue: string) => {
            if (displayedValue === destDisplay) return;
            dispatch({ type: 'setOutputAmount', value: displayedValue });
        },
        [destDisplay, dispatch]
    );

    // The minimum, put in the amount — in rao, whatever the page shows. Free TAO is TAO:
    // exactly the minimum; in fiat the field wears the pill's own figure over it, so
    // field and pill agree while the amount stays the minimum to the rao. Alpha is sold
    // for TAO, which lands a little under spot: the fewest rao whose worth covers the
    // minimum plus the trade's own slippage tolerance, so it does not fall straight back.
    const fillMinimumStake = useCallback(() => {
        if (tradeMinimumRao === null) return;
        const fill = minimumStakeFill({
            source: state.source,
            minStakeRao: tradeMinimumRao,
            priceRao:
                state.source.kind === 'netuid'
                    ? alphaPricesRao[String(state.source.netuid)]
                    : undefined,
            slippagePercent: state.slippage,
            usdFigure: usdEntryActive ? minStakeUsd : null,
        });
        if (fill === null) return;
        fillSourceEntry(fill.tokenValue, fill.usdValue);
    }, [
        tradeMinimumRao,
        state.source,
        state.slippage,
        usdEntryActive,
        minStakeUsd,
        alphaPricesRao,
        fillSourceEntry,
    ]);

    // The pad's keys land in the card wearing the ring — the source until a hand says
    // otherwise — and edit exactly the text that card shows, the same string the system
    // keyboard used to hand onChangeText.
    const handleKeypadKey = useCallback(
        (key: AmountKey) => {
            if (focusedCard === 'dest') {
                changeDestAmount(applyAmountKey(destDisplay, key));
                return;
            }
            applySourceKey(key);
        },
        [focusedCard, destDisplay, applySourceKey, changeDestAmount]
    );
    // A hold on backspace that outlasted its repeats: whatever is left goes at once.
    const handleKeypadHoldClear = useCallback(() => {
        if (focusedCard === 'dest') changeDestAmount('');
        else changeSourceAmount('');
    }, [focusedCard, changeSourceAmount, changeDestAmount]);

    const changeUsdMode = useCallback(
        (value: boolean) => {
            resetSourceDraft();
            onUsdModeChange(value);
        },
        [onUsdModeChange, resetSourceDraft]
    );

    // Whether the settings are arriving back from the relay list, which is the only time
    // they slide in; on the sheet's own opening they simply are there.
    const cameBackFromRelay = useRef(false);
    const previousInlineView = useRef(inlineView);
    if (previousInlineView.current !== inlineView) {
        cameBackFromRelay.current =
            previousInlineView.current === 'relay' && inlineView === 'advanced';
        previousInlineView.current = inlineView;
    }

    // The side a token sheet serves outlives its opening, so the list does not flip to the
    // other side's while the sheet slides away.
    const pickerSide = useRef<'source' | 'dest'>('source');
    if (inlineView === 'side-source') pickerSide.current = 'source';
    if (inlineView === 'side-dest') pickerSide.current = 'dest';
    const which = pickerSide.current;

    const sidePicker = (
        <SwapSidePicker
            visible={!blocked && (inlineView === 'side-source' || inlineView === 'side-dest')}
            onClose={() => setInlineView('form')}
            subnets={subnets}
            selected={which === 'source' ? state.source : state.dest}
            hiddenNetuid={pickerHiddenNetuid(
                mode,
                which,
                { source: state.source, dest: state.dest },
                positions,
                recommendedValidatorFor(profile)
            )}
            freeTaoRao={controller.freeTaoRao}
            getStakeRaoForNetuid={stakeRaoForNetuid}
            holdingWorth={holdingWorth}
            priceRaoFor={spotPriceRaoFor}
            onSelect={side => {
                dispatch({
                    type: 'setSide',
                    which,
                    side,
                    amount: carriedSourceAmount({
                        lastEditedField: state.lastEditedField,
                        amountInput: state.amountInput,
                        estimatedInputRao: quote.estimatedInputRao,
                    }),
                });
                setInlineView('form');
            }}
        />
    );

    const advancedPanel = (
        <SwapAdvancedPanel
            usdMode={usdMode}
            usdAvailable={usdAvailable}
            fiatCode={fiat.code}
            onUsdModeChange={changeUsdMode}
            slippage={state.slippage}
            onSlippageChange={controller.setSlippage}
            descriptor={controller.limitPriceDescriptor}
            guardAt={guardAt}
            controls={gear}
            allowPartial={choices.allowPartial}
            onAllowPartialChange={enabled => dispatch({ type: 'setAllowPartial', enabled })}
            useRecommendedValidator={choices.useRecommendedValidator}
            onUseRecommendedValidatorChange={controller.setUseRecommendedValidator}
            useAllPositions={choices.useAllPositions}
            onUseAllPositionsChange={enabled => dispatch({ type: 'setUseAllPositions', enabled })}
            mevShieldEnabled={controller.mevShieldEnabled}
            onMevShieldChange={controller.setMevShieldEnabled}
            relayEnabled={controller.relayEnabled}
            onRelayChange={controller.setRelayEnabled}
            relay={
                controller.relaySelection.kind === 'account' && controller.personalRelay
                    ? {
                          label: controller.personalRelay.label,
                          address: controller.personalRelay.address,
                          isTaoApp: false,
                          wallet: wallets.find(
                              wallet => wallet.id === controller.personalRelay?.walletId
                          ),
                      }
                    : controller.relaySelection.kind === 'taoapp'
                      ? {
                            label: describeRelaySelection(controller.relaySelection),
                            address: '',
                            caption: 'Encrypted delivery',
                            isTaoApp: true,
                        }
                      : {
                            label: describeRelaySelection(controller.relaySelection),
                            address: '',
                            caption: 'Choose a relay account',
                            isTaoApp: false,
                        }
            }
            onOpenRelay={() => setInlineView('relay')}
        />
    );

    // The gear's sheet: the trade's settings over the form they configure, and under
    // them the price impact of the pair as it stands. The relay choice is a view of
    // the same sheet — choosing returns to the settings.
    const gearSheet = (
        <BottomModal
            visible={!blocked && (inlineView === 'advanced' || inlineView === 'relay')}
            onClose={() => setInlineView('form')}
            // The relay list's way back — a rightward swipe, or Android's back — is the
            // sheet's own; from the settings themselves it has nowhere to go.
            onInternalBack={() => {
                if (inlineView !== 'relay') return false;
                setInlineView('advanced');
                return true;
            }}
            keyboardAvoiding
            title={
                inlineView === 'relay' ? (
                    // The one relay title both hosts share; here it also walks back to
                    // the settings — the sheet's own close would drop them entirely.
                    <RelayAccountSheetTitle
                        onBack={() => setInlineView('advanced')}
                        backTestID="swap-relay-back"
                    />
                ) : (
                    'Swap settings'
                )
            }
        >
            {/* A push inside the one sheet: the relay list slides in from the right, and
             * the way back slides the settings in from the left. Only the arriving view
             * moves — an outgoing one kept for its exit would stack under it mid-slide.
             * The system's reduce-motion setting turns both off. */}
            {inlineView === 'relay' ? (
                <Animated.View key="relay" entering={SlideInRight.duration(sheetPushMs)}>
                    <RelayAccountList onChosen={() => setInlineView('advanced')} />
                </Animated.View>
            ) : (
                <Animated.View
                    key="settings"
                    entering={
                        cameBackFromRelay.current ? SlideInLeft.duration(sheetPushMs) : undefined
                    }
                >
                    {advancedPanel}
                </Animated.View>
            )}
        </BottomModal>
    );

    // No route through another account left to choose: the choice gives way to the form.
    useEffect(() => {
        if (inlineView === 'route' && (!signingRouteOffered || targetKey === null)) {
            setInlineView('form');
        }
    }, [inlineView, signingRouteOffered, targetKey, setInlineView]);

    // The route choice as an inline sheet of the tab, as the gear is; the keypad stays
    // on the page under it, as under every sheet (`keypadShown`).
    const routeSheet =
        targetKey !== null ? (
            <RouteChooserSheet
                visible={!blocked && inlineView === 'route'}
                onClose={() => setInlineView('form')}
                draft={routeDraft}
                target={targetKey}
                labelOf={labelOf}
                walletOf={walletOf}
                proxyMarkOf={proxyMarks}
                onUse={result => routeUse(result, signingPick(signingRoute))}
                onRetry={signingRoute.retry}
                failed={signingRoute.failed}
                disabled={submit.isSubmitting}
                testID="swap-route-choice"
            />
        ) : null;

    const validatorPicker = (
        <SwapValidatorPicker
            visible={!blocked && inlineView === 'validator'}
            onClose={() => setInlineView('form')}
            unit={sideUnit(state.dest)}
            netuid={
                route?.operation === 'stake'
                    ? route.selectedNetuid
                    : (route?.destinationNetuid ?? null)
            }
            selectedHotkey={effectiveDestHotkey}
            excludeHotkey={
                // A same-subnet move has to land on a different validator than it
                // left — the one it really leaves, tapped or the only one there.
                route?.operation === 'swap' && route.selectedNetuid === route.destinationNetuid
                    ? effectiveSourceHotkey
                    : undefined
            }
            onSelect={hotkey => {
                controller.selectValidator(hotkey);
                setInlineView('form');
            }}
        />
    );

    const positionPicker = (
        <SwapPositionPicker
            visible={!blocked && inlineView === 'position'}
            onClose={() => setInlineView('form')}
            positions={controller.eligibleSourcePositions}
            unit={sideUnit(state.source)}
            worth={rao => holdingWorth(state.source, rao)}
            names={validatorNames}
            selectedHotkey={state.sourceHotkey}
            useAllPositions={choices.useAllPositions}
            onSelect={hotkey => {
                dispatch({ type: 'setSourceHotkey', hotkey });
                setInlineView('form');
            }}
            onSelectAll={() => {
                dispatch({ type: 'setUseAllPositions', enabled: true });
                setInlineView('form');
            }}
        />
    );

    return (
        <View style={s.host}>
            {/* The page scrolls only when it is taller than the screen. The pad sits
             * below the scroll, pinned: layout, not a window over the page, so the
             * form above stays reachable and the tab bar stays clear. */}
            <ScrollView
                style={s.scroll}
                contentContainerStyle={s.container}
                keyboardShouldPersistTaps="handled"
                alwaysBounceVertical={false}
                showsVerticalScrollIndicator={false}
            >
                {/* Dimmed and untouchable while the swap is in the air: the figures stay
                 * legible — they are the trade being carried — but nothing here can start a
                 * second one. Hidden from the screen reader wholesale, which otherwise walks
                 * dead controls; the slider below announces the flight instead. */}
                <View
                    pointerEvents={flightBlocked ? 'none' : 'auto'}
                    style={s.flightZone}
                    importantForAccessibility={flightBlocked ? 'no-hide-descendants' : 'auto'}
                >
                    <SwapAmountCard
                        label="You pay"
                        price={sidePrice(state.source)}
                        value={sourceCardValue}
                        onChangeValue={changeSourceAmount}
                        token={{
                            side: state.source,
                            label: sideName(state.source),
                            onPress: () => setInlineView('side-source'),
                            testID: 'swap-side-pill-source',
                        }}
                        unit={usdEntryActive ? fiat.symbol : sideUnit(state.source)}
                        unitName={usdEntryActive ? fiat.name : undefined}
                        maxDecimals={usdEntryActive ? fiat.minorUnits : undefined}
                        onPressUnit={() => changeUsdMode(!usdMode)}
                        unitDisabled={!usdAvailable}
                        // The unit is the currency switch: it points itself out each time
                        // the page comes back into view.
                        unitHint={usdAvailable && active}
                        unitAccessibilityLabel={
                            usdMode ? 'Switch amounts to tokens' : `Switch amounts to ${fiat.name}`
                        }
                        equivalentText={sourceEquivalent}
                        showEquivalent={usdMode}
                        balanceLabel={sourceBalanceLabel}
                        balanceIcon={balanceIconFor(state.source)}
                        balanceText={sourceBalanceText}
                        balanceHeld={sourceBalanceHeld}
                        balanceHelp={sourceBalanceHelp}
                        onMax={handleMax}
                        maxDisabled={maxDisabled}
                        computing={state.lastEditedField === 'output' && quote.loading}
                        testID="swap-amount-source"
                        active={activeCard === 'source'}
                        error={amountError}
                        onFocusChange={cardFocus('source')}
                        inputRef={sourceInputRef}
                        choicesPending={choicesPending}
                        validator={
                            // See `shownValidators`: the form's own rule, or the signed trade's.
                            sourceValidatorShown
                                ? {
                                      label: 'From validator',
                                      hotkey: shownSourceHotkey,
                                      // Never empty here: drawing from one of several, the
                                      // resolver always names which, and a signed trade is
                                      // said only when it names one.
                                      name: resolveValidatorName(shownSourceHotkey, validatorNames),
                                      onPress: () => setInlineView('position'),
                                      testID: 'swap-source-position-row',
                                  }
                                : undefined
                        }
                    />

                    {/* The flip wears the folded Ask Savant button's dress and stands astride the
                     * two cards it exchanges — half on each, the way it acts on both. */}
                    <View style={[s.flipRow, flightBlocked && s.flightChrome]}>
                        <AccentRingButton
                            onPress={handleFlip}
                            accessibilityLabel="Swap direction"
                            testID="swap-direction-button"
                        >
                            <Icon name="flip" role="control" color={colors.text.primary} />
                        </AccentRingButton>
                    </View>

                    <SwapAmountCard
                        label="You receive"
                        price={sidePrice(state.dest)}
                        value={destDisplay}
                        onChangeValue={changeDestAmount}
                        token={{
                            side: state.dest,
                            label: sideName(state.dest),
                            onPress: () => setInlineView('side-dest'),
                            testID: 'swap-side-pill-dest',
                        }}
                        unit={sideUnit(state.dest)}
                        equivalentText={destEquivalent}
                        showEquivalent={usdMode}
                        balanceLabel={destBalanceLabel}
                        balanceIcon={balanceIconFor(state.dest)}
                        balanceText={destBalanceText}
                        computing={state.lastEditedField === 'input' && quote.loading}
                        testID="swap-amount-dest"
                        active={activeCard === 'dest'}
                        onFocusChange={cardFocus('dest')}
                        inputRef={destInputRef}
                        choicesPending={choicesPending}
                        validator={
                            // When the form asks for it (`destinationValidatorOffered`), or a
                            // signed trade landed elsewhere than the form would name.
                            destValidatorShown
                                ? {
                                      label: 'To validator',
                                      hotkey: shownDestHotkey,
                                      name: shownDestHotkey
                                          ? resolveValidatorName(shownDestHotkey, validatorNames)
                                          : 'Choose a validator',
                                      onPress: () => setInlineView('validator'),
                                      testID: 'swap-dest-validator-row',
                                  }
                                : undefined
                        }
                    />

                    {gearSheet}
                    {routeSheet}
                    {sidePicker}
                    {validatorPicker}
                    {positionPicker}

                    {/* The one row for the whole trade, review or not. Frozen, it carries the
                     * snapshot's own fee and its sheet shows the binding summary; live, the
                     * estimate and the sheet's rows. */}
                    {/* The trade and its settings side by side: what it costs and how it travels,
                     * then the gear for app-wide currency and any route-specific controls. */}
                </View>

                <View style={s.detailsRow}>
                    <Animated.View style={s.detailsMain} layout={SWAP_DETAILS_TRANSITION}>
                        <SwapTransactionDetails
                            priceWarning={(state.snapshot?.priceRows ?? priceRows).some(
                                row => row.live === false
                            )}
                            blocked={blocked}
                            highlighted={flightBlocked}
                            source={state.source}
                            dest={state.dest}
                            sourceName={sideName(state.source)}
                            destName={sideName(state.dest)}
                            state={
                                signsByRoute
                                    ? shownPlan
                                        ? 'ready'
                                        : signingRoute.loading
                                          ? 'loading'
                                          : state.snapshot === null
                                            ? 'idle'
                                            : 'error'
                                    : state.snapshot !== null
                                      ? 'ready'
                                      : resolveFeeBreakdownState({
                                            applicable:
                                                capabilities?.chainCall != null &&
                                                effectiveAmountRao > 0n,
                                            loading: fee.loading || !fee.isCurrent,
                                            totalRao: currentFeeRao,
                                        })
                            }
                            totalRao={
                                signsByRoute
                                    ? (routedFees?.feeTotalRao ?? null)
                                    : state.snapshot !== null
                                      ? state.snapshot.feeRao
                                      : currentFeeRao
                            }
                            costs={signsByRoute ? (routedFees?.feeRows ?? []) : liveFeeCosts}
                            execution={liveExecution}
                            sourceTaoRate={sourceTaoRate}
                            sourceUnit={sideUnit(state.source)}
                            showValidators={mode === 'pro'}
                            impact={impactRows}
                            protection={guardRows}
                            prices={state.snapshot !== null ? [] : priceRows}
                            mevHelp={
                                signsByRoute
                                    ? 'swap-route-mev'
                                    : mode === 'pro'
                                      ? undefined
                                      : 'swap-mev-in-settings'
                            }
                            onRetry={
                                signsByRoute
                                    ? signingRoute.retryable
                                        ? signingRoute.retry
                                        : undefined
                                    : fee.retry
                            }
                            warnings={sheetWarnings}
                            review={
                                state.snapshot !== null ? (
                                    <SwapReviewSummary
                                        snapshot={state.snapshot}
                                        sourceName={sideName(state.source)}
                                        destName={sideName(state.dest)}
                                        sourceUnit={sideUnit(state.source)}
                                        destUnit={sideUnit(state.dest)}
                                        variant={mode === 'pro' ? 'full' : 'compact'}
                                        payerNames={reviewPayerNames}
                                        validatorNames={validatorNames}
                                        routed={signsByRoute ? routedFees : null}
                                    />
                                ) : undefined
                            }
                            testID="swap-transaction-details"
                        />
                    </Animated.View>
                    {!flightBlocked && (
                        <SwapGearButton
                            slippagePercent={
                                gear.slippage
                                    ? (state.snapshot?.slippagePercent ?? slippagePercent)
                                    : undefined
                            }
                            open={inlineView === 'advanced' || inlineView === 'relay'}
                            onToggle={() =>
                                setInlineView(inlineView === 'form' ? 'advanced' : 'form')
                            }
                            testID="swap-tab-advanced-gear"
                        />
                    )}
                </View>

                {/* Only when there is one: an empty block here would still take the page's
                 * gap, and the page would no longer fit the screen. */}
                {signingRouteOffered &&
                    targetKey !== null &&
                    !flightBlocked &&
                    signingRoute.repeatable && (
                        <AppButton
                            variant="neutral"
                            label="Open a second one"
                            disabled={submit.isSubmitting}
                            onPress={signingRoute.repeat}
                            testID="swap-route-repeat"
                        />
                    )}

                {/* The page's foot: the slot and the keys sit pressed to the tab bar,
                 * the way a dial pad does, and any slack the screen has opens between
                 * the form and them — not under them. */}
                {/* Under the keys, the room every page leaves the floating glyph — a gutter
                 * alone while Savant rests as a field or is off. */}
                <View style={[s.foot, { paddingBottom: footClearance }]}>
                    {needsWalletConnection ? (
                        <ConnectWalletPrompt onRequestAccountSheet={onRequestAccountSheet} />
                    ) : slotTenant === 'slider' &&
                      (signingRoute.face.kind === 'choose' ||
                          signingRoute.face.kind === 'unavailable') ? (
                        // The slider IS the button while there is no live chosen route
                        // choosing arms it.
                        <View style={s.faceBlock}>
                            <AppButton
                                label={
                                    signingRoute.face.kind === 'choose'
                                        ? 'Choose signer'
                                        : 'Routes unavailable'
                                }
                                variant={signingRoute.face.kind === 'choose' ? 'accent' : 'neutral'}
                                onPress={() => setInlineView('route')}
                                disabled={submit.isSubmitting}
                                testID="swap-route-face"
                            />
                        </View>
                    ) : slotTenant === 'slider' ? (
                        // The review is not a separate step: the summary above and this gesture
                        // are the whole confirmation. While the trade is not quotable the slider
                        // is blocked and its label says why — a watch-only account included, whose
                        // one state-with-a-remedy-elsewhere also answers a tap: it opens the
                        // account switcher. Switching is safe mid-form — the controller starts
                        // the trade over on the address change.
                        <SwipeToConfirm
                            testID="swap-confirm-slider"
                            slideLabel={slider.slideLabel}
                            releaseLabel={slider.releaseLabel}
                            labelTone={slider.labelTone}
                            onBlockedPress={slider.onBlockedPress}
                            accessibilityHint={slider.accessibilityHint}
                            disabled={slider.disabled}
                            held={slider.held}
                            onConfirm={handleConfirm}
                            // Every refreeze re-arms the gesture: takenAt changes with each
                            // freeze, including ones where the visible figures stayed equal.
                            // …and so does another route, or the trade's marked repeat.
                            resetToken={`${state.snapshot?.takenAt ?? 'idle'}:${signingRoute.selectedKey ?? ''}:${signingRoute.intent === routeIntent ? '' : 'repeat'}`}
                            onHoldChange={handleHoldChange}
                            trailingAction={
                                signingRoute.face.kind === 'slider' && signingRoute.face.icon
                                    ? {
                                          onPress: () => setInlineView('route'),
                                          accessibilityLabel: 'Change signer',
                                          disabled: submit.isSubmitting,
                                          testID: 'swap-route-pen',
                                      }
                                    : undefined
                            }
                            status={
                                sliderStatus(submit.status) !== 'idle'
                                    ? sliderStatus(submit.status)
                                    : heldByFlight
                                      ? inFlight?.step === 'signing' ||
                                        inFlight?.step === 'signing_wrapper'
                                          ? 'signing'
                                          : 'submitting'
                                      : 'idle'
                            }
                            statusAccessibilityLabel={
                                heldByFlight && inFlight?.summary
                                    ? inFlightAccessibilityLabel(
                                          'swap',
                                          inFlight.summary,
                                          inFlight.step,
                                          activeWallet !== null &&
                                              isInAppSource(activeWallet.source)
                                      )
                                    : undefined
                            }
                            statusLabel={
                                ledgerProgressLabel(
                                    submit.leafProgress ?? submit.ledgerProgress,
                                    submit.status
                                ) ??
                                transactionStepLabel(
                                    submit.status === 'idle' ||
                                        submit.status === 'failed' ||
                                        submit.status === 'validating'
                                        ? heldByFlight
                                            ? inFlight?.step
                                            : undefined
                                        : submit.status,
                                    // Through a route the leaf signs: its key decides the words.
                                    routedPlan
                                        ? isInAppSource(routedPlan.leaf.source)
                                        : activeWallet !== null &&
                                              isInAppSource(activeWallet.source)
                                )
                            }
                            colors={colors}
                        />
                    ) : slotTenant === 'fault' ? (
                        <AmountFaultPill
                            label={slider.stripLine?.word ?? faultLabel.current}
                            fontScale={fontScale}
                            testID="swap-shares-fault"
                            onPress={slider.stripLine?.remedy?.press}
                            accessibilityHint={slider.stripLine?.remedy?.hint}
                        >
                            {faultIsMinimum.current &&
                            minStakeText !== null &&
                            (slider.stripLine === null || cta.reason === 'below_min_stake') ? (
                                // The minimum names itself and is the cure: its figure, in
                                // the accent, fills the amount with it.
                                <View style={s.faultRow}>
                                    <Text style={faultTextStyle} maxFontSizeMultiplier={1.2}>
                                        Minimum stake ·{' '}
                                    </Text>
                                    <TouchableOpacity
                                        onPress={fillMinimumStake}
                                        hitSlop={MIN_STAKE_HIT_SLOP}
                                        accessibilityRole="button"
                                        accessibilityLabel={`Use the minimum stake, ${minStakeText}`}
                                        testID="swap-fill-minimum"
                                    >
                                        <AmountText
                                            style={s.faultAmount}
                                            maxFontSizeMultiplier={1.2}
                                        >
                                            {minStakeText}
                                        </AmountText>
                                    </TouchableOpacity>
                                </View>
                            ) : undefined}
                        </AmountFaultPill>
                    ) : (
                        /* Nothing typed yet: the shares offer the first move. One tap fills
                         * the amount, and the slot hands the place to the slider. */
                        <AmountShares
                            // Through a route, once its costs are read: shares sized before
                            // them would be the direct fee's, which the route may not charge.
                            ready={
                                !maxDisabled &&
                                !(
                                    signsByRoute &&
                                    state.source.kind === 'freeTao' &&
                                    signingRoute.settling
                                )
                            }
                            onFill={percent => {
                                fillSource(percent);
                                // From "You receive", the typing follows the figure the
                                // chip just set.
                                if (focusedCard === 'dest') sourceInputRef.current?.focus();
                            }}
                            verb="Pay"
                            height={swipeTrackHeight(fontScale)}
                            testIDPrefix="swap"
                        />
                    )}
                    {/* The pad, the page's own last block — in the flow, never over it. */}
                    {keypadShown && (
                        <View style={s.keypadDock}>
                            <NumericKeypad
                                onKey={handleKeypadKey}
                                onHoldClear={handleKeypadHoldClear}
                                testIDPrefix="swap"
                            />
                        </View>
                    )}
                </View>
            </ScrollView>
        </View>
    );
}

/**
 * What the slider is doing, for every status the submission can be in.
 *
 * Exhaustive on purpose: with a fallthrough, an unmapped status would leave the control
 * reading "Swapping…" forever with no type error to say so. A new status has to be placed
 * here before it compiles.
 */
function sliderStatus(status: SwapTxStatus): 'idle' | 'signing' | 'submitting' {
    switch (status) {
        case 'idle':
        case 'failed':
            return 'idle';
        // Personal mode signs twice: the trade, then the courier that carries it. Both
        // are waits on the wallet, not on the network.
        case 'signing':
        case 'signing_wrapper':
            return 'signing';
        case 'validating':
        case 'submitting':
        case 'relay_encrypting':
        case 'relay_submitting':
        case 'accepted':
        case 'verifying':
            return 'submitting';
    }
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        host: {
            flex: 1,
        },
        scroll: {
            flex: 1,
        },
        container: {
            gap: spacing.sm,
            // Fill the viewport, so the foot below can take the screen's bottom edge
            // when the page is shorter than the screen.
            flexGrow: 1,
            paddingBottom: spacing.sm,
        },
        // Pressed to the tab bar; the screen's slack opens above, never below.
        faceBlock: {
            gap: spacing.sm,
        },
        foot: {
            marginTop: 'auto',
            gap: spacing.sm,
        },
        // The details row and the gear: one height, set by the row.
        detailsRow: {
            flexDirection: 'row',
            alignItems: 'stretch',
            gap: spacing.xs,
        },
        detailsMain: {
            flex: 1,
        },
        // The pinned pad and what rides over its keys, spaced as the page is.
        keypadDock: {
            gap: spacing.sm,
            paddingTop: spacing.sm,
        },
        // Wrapping the cards must not cost them the page's rhythm: the zone spaces its
        // children exactly as the container spaced them when they were its own.
        flightZone: {
            gap: spacing.sm,
        },
        // Controls step back; the figures do not. Dimming the whole zone took the light
        // theme's trade below reading (2.2:1) — so only what *acts* wears the veil, and
        // what *states* keeps full ink in a quieter colour (the cards handle their own).
        flightChrome: {
            opacity: steppedBackOpacity,
        },
        faultRow: {
            flexDirection: 'row',
            alignItems: 'center',
        },
        // The one tappable figure in the pill: the accent says it acts.
        faultAmount: {
            ...textStyles(colors).label,
            ...amountFigures,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.accent.primary,
        },
        // Over the container's own gaps and a step onto each card, drawn above both.
        // lg against the container's sm gap: the disc bites 12pt into each card, so the
        // pair reads as one instrument with the flip pinned through both.
        flipRow: {
            alignItems: 'center',
            marginVertical: -spacing.lg,
            zIndex: 1,
        },
    })
);
