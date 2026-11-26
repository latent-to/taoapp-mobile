import { LOCK_READ_FAILED, LOCKS_CHECKING_WORD, type LockAvailabilityStatus } from './source-locks';
/**
 * The single place that decides what the confirm slider says and whether it is live.
 *
 * Every reason the slider can be blocked is enumerated here, so a disabled slider always
 * has a stated cause rather than the user guessing. `quote_stale` and `quote_failed` keep
 * the control from staying live while the estimate shows a stale zero.
 */
import { WATCH_ONLY_WORD } from '@/src/lib/signing-slider';
import { OPERATION_UNAVAILABLE_HERE } from '@/src/backendless/wording';
import type { RelayGate } from './mev-mode';
import { STAKING_DISABLED_MESSAGE } from '@/src/lib/subtensor-dispatch-errors';
import { ACCOUNT_NEEDED_LABEL } from '@/src/lib/connect-wallet-prompt';
import { ROUTE_UNREAD_SENTENCE, type SlideWords } from '@/src/lib/route-words';
import type { IssueLine, SliderCause, SliderRemedy } from '@/src/lib/signing-slider';
import type { HelpTopicId } from '@/src/lib/help-topics';

export type SwapStakingStatus = 'ready' | 'checking' | 'disabled' | 'unavailable';

export type SwapCtaReason =
    | 'no_wallet'
    | 'view_only'
    /** A watched account whose route is still being proven: not watch-only yet. */
    | 'access_checking'
    /** A watched account whose route could not be read (offline): not watch-only. */
    | 'route_unread'
    | 'positions_loading'
    | 'positions_unavailable'
    | 'fee_unaffordable'
    | 'relay_checking'
    | 'relay_balance_unknown'
    | 'relay_unfunded'
    | 'staking_checking'
    | 'staking_disabled'
    | 'staking_unavailable'
    | 'locks_checking'
    | 'locks_unavailable'
    | 'no_destination'
    | 'same_token'
    | 'no_amount'
    | 'insufficient_balance'
    | 'below_min_stake'
    | 'dust_position'
    | 'no_destination_validator'
    | 'price_unavailable'
    | 'price_not_live'
    | 'operation_unavailable'
    | 'quote_loading'
    | 'quote_stale'
    | 'quote_failed'
    | 'fee_unknown'
    /** The fee is still being read for the figures as they are now. */
    | 'fee_loading'
    /** A Ledger cannot sign the direct shield's wrapper; the page's mode needs it. */
    | 'mode_unsupported'
    /** The direct shield with a wallet in another app: its wrapper cannot be signed in time. */
    | 'direct_needs_in_app'
    /** Signed through a route, which is still being read. */
    | 'route_loading'
    /** Signed through a route that refuses this swap; the label is its own reason. */
    | 'route_unavailable'
    | 'ready';

export interface SwapCtaState {
    label: string;
    disabled: boolean;
    reason: SwapCtaReason;
    /**
     * The typed amount is what is wrong — more than there is, less than the chain takes,
     * or more than the free TAO leaves room for beside the fee. Decided here, with the
     * block itself, so the form marks the amount exactly when the slider blames it.
     */
    amountAtFault: boolean;
}

/**
 * Where the trading account's holdings stand. Every figure the gate checks — free TAO,
 * positions, dust — comes from the same read, so nothing can be judged before it lands.
 */
export type SwapPositionsStatus = 'ready' | 'loading' | 'unavailable';

/**
 * Loading until this account's holdings arrive; unavailable once reading them has failed.
 * With no address — no account, or one whose wallet session is not connected — there is
 * nothing to read: the holdings are known, and they are none. Waiting for them would keep
 * the token pickers shut for good.
 */
export function resolvePositionsStatus(args: {
    ready: boolean;
    failed: boolean;
    /** The saved accounts have been read, and none gives an address to read. */
    noAddress?: boolean;
}): SwapPositionsStatus {
    if (args.ready || args.noAddress) return 'ready';
    return args.failed ? 'unavailable' : 'loading';
}

export interface SwapCtaInput {
    /** The account can sign — not watch-only, not a disconnected session. */
    canSign: boolean;
    /** Why it cannot, when it cannot: these need different words and different actions. */
    /**
     * `checking`: a watched account whose route is still being proven; `route_unread`: its
     * read failed with no answer yet.
     */
    signBlockedBy?: 'view_only' | 'connect' | 'checking' | 'route_unread';
    /** What a `view_only` account that acts through others says instead (§7.8). */
    noAccessLabel?: string | null;
    /** Free TAO, which pays the fee whatever side is being sold. */
    feePayerRao: bigint;
    /** A buy into a pool whose fee on the minimum is not read yet, or could not be. */
    minBuyUnread?: boolean;
    minBuyFailed?: boolean;
    /** What the signer's own key can spend, when read: free less what must stay. */
    spendableRao?: bigint | null;
    spendableFailed?: boolean;
    /** Both sides resolve to an operation. */
    hasRoute: boolean;
    /** Live result for the selected subnets; independent of amounts and quotes. */
    stakingStatus: SwapStakingStatus;
    /** The selected subnet whose current read denied staking; source wins if both deny. */
    stakingDisabledNetuid: number | null;
    /** Whether the trading account's holdings are known yet. */
    positionsStatus: SwapPositionsStatus;
    /**
     * That operation resolves to an actual chain call. The same subnet on both sides is a
     * valid pair (it is how a validator move is expressed) but resolves to nothing until a
     * different destination validator is named.
     */
    routeExecutable: boolean;
    amountRao: bigint;
    availableRao: bigint | null;
    lockAvailabilityStatus?: LockAvailabilityStatus;
    grossAvailableRao?: bigint;
    /** "At most X": the signed plan under a lock gives less than the chain's available figure. */
    planLimitText?: string | null;
    /** What keeps the stake back — a lock, collateral or both — in the slider's words. */
    heldCause?: string;
    rootHoldActive?: boolean;
    /** Current accepted route prepares this exact free-TAO amount for later execution. */
    amountWaits?: boolean;
    /**
     * The amount in TAO terms: the amount itself when free TAO is being spent, the TAO
     * leg of the quote when alpha is. Null until a current quote has priced it. The chain
     * minimum is a TAO figure and is held against this, never against an alpha count.
     */
    amountTaoValueRao: bigint | null;
    /** Chain minimum stake, in TAO; null when it could not be read. */
    minStakeRao: bigint | null;
    /** The chosen source position is below the chain minimum. */
    sourceIsDust: boolean;
    /**
     * The trade has to land on a validator and none is named: a stake with the
     * recommendation off and nothing picked, or a move within one subnet whose only
     * recommendation is the validator it is leaving. Without this the form would arm on a
     * plan of zero calls and the slide would do nothing.
     */
    destinationValidatorRequired: boolean;
    /** The sale is paid out of free TAO — the same balance the fee comes from. */
    sourceIsFreeTao: boolean;
    /**
     * A price is needed to build the limit price for this route. The limit comes with the
     * quote: its absence is a refusal only once the quote for the form as it is has landed.
     */
    priceAvailable: boolean;
    /**
     * The prices that limit is built on are the pool's own, read live from the chain.
     * True where the route signs no limit: there is nothing for a stale price to move.
     */
    priceLive: boolean;
    /** The active network offers this operation at all. */
    operationAvailable: boolean;
    quoteLoading: boolean;
    /** The quote matches the current form. */
    quoteCurrent: boolean;
    quoteFailed: boolean;
    /** Null means the fee could not be established. This is the whole cost of the trade. */
    feeRao: bigint | null;
    /** A null fee is still being read for the figures as they are: a wait, not a failure. */
    feeLoading?: boolean;
    /** The account cannot sign in the page's MEV mode (a Ledger and the direct shield). */
    modeUnsupported?: boolean;
    /** The direct shield is chosen and the account signs in another app. */
    directNeedsInApp?: boolean;
    /** The chain minimum, written in the page's money; the short amount names it. */
    minStakeText?: string | null;
    /**
     * The share of it a personal relay account pays.
     *
     * Null when no separate account is involved. Kept apart from `feeRao` because the two
     * are drawn from different balances: charging the whole fee against the trader would
     * block trades they can afford.
     */
    relayFeeRao: bigint | null;
    /**
     * Whether the personal relay can pay its share, as `applyRelayFunding` found. The inner
     * trade is signed before the wrapper is built, so a relay that cannot pay has to stop
     * the trade here rather than be discovered between the two signatures.
     */
    relayGate: RelayGate;
    /**
     * Signed through a route: its plan is the fee — `feeRao` is then the target's own
     * share of it — and the slider says what the route signs first (`routeSlideWords`).
     */
    signingRoute?:
        | { readonly status: 'loading' }
        | { readonly status: 'refused'; readonly label: string; readonly amountAtFault: boolean }
        | { readonly status: 'ready'; readonly words: SlideWords };
}

/** A Ledger and the direct shield: its wrapper cannot be signed on the device. */
export const LEDGER_DIRECT_SHIELD_WORD = 'No Direct Shield on Ledger';

/** What the slider says when it can be slid. */
export const SWAP_READY_LABEL = 'Slide to swap';
/** What it says once the thumb is far enough that letting go signs. */
export const SWAP_RELEASE_LABEL = 'Release to swap';

const LABELS: Record<SwapCtaReason, string> = {
    no_wallet: ACCOUNT_NEEDED_LABEL,
    view_only: WATCH_ONLY_WORD,
    access_checking: 'Checking access…',
    route_unread: ROUTE_UNREAD_SENTENCE,
    positions_loading: 'Loading balances…',
    positions_unavailable: 'Balances unavailable',
    fee_unaffordable: 'Not enough TAO for the fee',
    relay_checking: 'Checking relay account…',
    relay_balance_unknown: "Couldn't check relay",
    relay_unfunded: "Relay can't pay fee",
    staking_checking: 'Checking staking…',
    staking_disabled: STAKING_DISABLED_MESSAGE,
    staking_unavailable: "Couldn't check staking",
    locks_checking: LOCKS_CHECKING_WORD,
    locks_unavailable: LOCK_READ_FAILED.word,
    no_destination: 'Select a token',
    same_token: 'Select a different token',
    no_amount: 'Enter an amount',
    insufficient_balance: 'Insufficient balance',
    below_min_stake: 'Amount below minimum stake',
    dust_position: 'Position below minimum',
    no_destination_validator: 'Choose a validator',
    price_unavailable: 'Price unavailable',
    price_not_live: 'Waiting for live price…',
    operation_unavailable: OPERATION_UNAVAILABLE_HERE,
    quote_loading: 'Getting quote…',
    quote_stale: 'Updating…',
    quote_failed: 'Quote unavailable',
    fee_unknown: 'Fee unavailable',
    fee_loading: 'Estimating fee…',
    mode_unsupported: LEDGER_DIRECT_SHIELD_WORD,
    direct_needs_in_app: 'Needs a relay',
    route_loading: 'Finding the route…',
    route_unavailable: 'Route unavailable',
    ready: SWAP_READY_LABEL,
};

/**
 * What each reason is to the slider (`signingSlider`): something that blocks the slide, a wait
 * that passes by itself, or what is still to be done. Decided here, beside its words, never in
 * the form.
 */
export const SWAP_CTA_CAUSE: Record<Exclude<SwapCtaReason, 'ready'>, SliderCause> = {
    no_wallet: 'todo',
    view_only: 'blocker',
    access_checking: 'wait',
    route_unread: 'blocker',
    positions_loading: 'wait',
    positions_unavailable: 'blocker',
    fee_unaffordable: 'blocker',
    relay_checking: 'wait',
    relay_balance_unknown: 'blocker',
    relay_unfunded: 'blocker',
    staking_checking: 'wait',
    staking_disabled: 'blocker',
    staking_unavailable: 'blocker',
    locks_checking: 'wait',
    locks_unavailable: 'blocker',
    no_destination: 'todo',
    same_token: 'todo',
    no_amount: 'todo',
    insufficient_balance: 'blocker',
    below_min_stake: 'blocker',
    dust_position: 'blocker',
    no_destination_validator: 'todo',
    price_unavailable: 'blocker',
    price_not_live: 'wait',
    operation_unavailable: 'blocker',
    quote_loading: 'wait',
    quote_stale: 'wait',
    quote_failed: 'blocker',
    fee_unknown: 'blocker',
    fee_loading: 'wait',
    mode_unsupported: 'blocker',
    direct_needs_in_app: 'blocker',
    route_loading: 'wait',
    route_unavailable: 'blocker',
};

/** What a reason's word cannot say alone: one line, the why behind its (?). */
const SWAP_CTA_SENTENCE: Partial<
    Record<SwapCtaReason, { readonly sentence: string; readonly helpTopic: HelpTopicId }>
> = {
    direct_needs_in_app: {
        sentence: "An external wallet can't sign the shield wrapper in time. Turn on a relay.",
        helpTopic: 'swap-mev-shield',
    },
};

/**
 * The slider's issue for a cta: null when it is ready. A route's refusal is the route's
 * (said on the slider, whose signer button cures it) unless the amount is at fault.
 */
export function swapCtaIssue(cta: SwapCtaState, remedy?: SliderRemedy): IssueLine | null {
    if (cta.reason === 'ready') return null;
    const said = SWAP_CTA_SENTENCE[cta.reason];
    return {
        word: cta.label,
        cause: SWAP_CTA_CAUSE[cta.reason],
        ...(said ?? {}),
        ...(cta.reason === 'route_unavailable' && !cta.amountAtFault ? { route: true } : {}),
        ...(remedy ? { remedy } : {}),
    };
}

function state(reason: SwapCtaReason, disabled: boolean, amountAtFault = false): SwapCtaState {
    return { label: LABELS[reason], disabled, reason, amountAtFault };
}

/**
 * Order matters: the first unmet condition is the one the user is told about, and it is
 * the one nearest to what they can act on.
 */
export function getSwapCtaState(input: SwapCtaInput): SwapCtaState {
    if (!input.canSign) {
        if (input.signBlockedBy === 'view_only') {
            const watched = state('view_only', true);
            return input.noAccessLabel ? { ...watched, label: input.noAccessLabel } : watched;
        }
        if (input.signBlockedBy === 'checking') return state('access_checking', true);
        if (input.signBlockedBy === 'route_unread') return state('route_unread', true);
        return state('no_wallet', true);
    }
    if (input.modeUnsupported) return state('mode_unsupported', true);
    if (input.stakingStatus === 'disabled') {
        return {
            ...state('staking_disabled', true),
            label:
                input.stakingDisabledNetuid === null
                    ? STAKING_DISABLED_MESSAGE
                    : `${STAKING_DISABLED_MESSAGE} in SN ${input.stakingDisabledNetuid}`,
        };
    }
    if (input.stakingStatus === 'unavailable') return state('staking_unavailable', true);
    if (input.stakingStatus === 'checking') return state('staking_checking', true);
    if (!input.hasRoute) return state('no_destination', true);
    // After the destination: with no token chosen yet, "Select a token" is the word, not
    // the lock read's weather.
    if (!input.sourceIsFreeTao && !input.amountWaits) {
        if (input.lockAvailabilityStatus === 'checking') return state('locks_checking', true);
        if (input.lockAvailabilityStatus === 'failed') return state('locks_unavailable', true);
    }
    // Before anything that reads a balance or a position: until this account's holdings
    // land, "insufficient" or "below minimum" would be said about figures not yet known.
    if (input.positionsStatus === 'loading') return state('positions_loading', true);
    if (input.positionsStatus === 'unavailable') return state('positions_unavailable', true);
    // Before the executable check: a same-subnet move with no destination validator has
    // no call yet, and "select a different token" is the wrong thing to say about it.
    if (input.destinationValidatorRequired) return state('no_destination_validator', true);
    if (!input.routeExecutable) return state('same_token', true);
    if (!input.operationAvailable) return state('operation_unavailable', true);
    if (input.sourceIsDust) return state('dust_position', true);
    if (input.sourceIsFreeTao && input.spendableRao === null) {
        return state(input.spendableFailed ? 'positions_unavailable' : 'positions_loading', true);
    }
    if (input.amountRao <= 0n) return state('no_amount', true);
    const amountWaits =
        input.sourceIsFreeTao &&
        input.signingRoute?.status === 'ready' &&
        input.amountWaits === true;
    if (!amountWaits && input.availableRao !== null && input.amountRao > input.availableRao) {
        const short = state('insufficient_balance', true, true);
        return input.lockAvailabilityStatus === 'ready' &&
            input.grossAvailableRao !== undefined &&
            input.availableRao < input.grossAvailableRao
            ? {
                  ...short,
                  label: input.rootHoldActive
                      ? 'Root stake is still held'
                      : (input.planLimitText ?? input.heldCause ?? short.label),
              }
            : short;
    }
    // Below the bare minimum the buy is short whatever the fee; above it, nothing can be told yet.
    if (
        input.minBuyUnread &&
        !(input.minStakeRao !== null && input.amountRao < input.minStakeRao)
    ) {
        return state(input.minBuyFailed ? 'positions_unavailable' : 'positions_loading', true);
    }
    // Compared in TAO on both sides. Holding an alpha count against the TAO minimum would
    // let a cheap alpha through to be refused by the chain, and block a dear one for nothing.
    if (
        input.minStakeRao !== null &&
        input.amountTaoValueRao !== null &&
        input.amountTaoValueRao < input.minStakeRao
    ) {
        const short = state('below_min_stake', true, true);
        return input.minStakeText
            ? { ...short, label: `Minimum stake · ${input.minStakeText}` }
            : short;
    }
    // The limit comes with the quote. Until the quote for these figures has landed, a
    // missing limit is that quote on its way; only a landed quote without one is a refusal.
    if (!input.priceAvailable) {
        const quoteOnItsWay = input.quoteLoading || !input.quoteCurrent;
        return state(quoteOnItsWay ? 'quote_loading' : 'price_unavailable', true);
    }
    // The guard is only as good as the price under it: built on anything but the pool's
    // live price, it could let the trade fill past the slippage that was chosen.
    if (!input.priceLive) return state('price_not_live', true);
    if (input.quoteFailed) return state('quote_failed', true);
    if (input.quoteLoading) return state('quote_loading', true);
    if (!input.quoteCurrent) return state('quote_stale', true);
    const route = input.signingRoute;
    if (route?.status === 'loading') return state('route_loading', true);
    if (route?.status === 'refused') {
        return { ...state('route_unavailable', true, route.amountAtFault), label: route.label };
    }
    if (input.feeRao === null) return state(input.feeLoading ? 'fee_loading' : 'fee_unknown', true);
    // Load-bearing lock safety: allowing alpha fees can shrink locked positions before dispatch.
    // The fee is always paid in free TAO, even when the thing being sold is alpha. A sell
    // from an account with no spare TAO would pass every other check and fail at dispatch.
    const signerShare = input.feeRao - (input.relayFeeRao ?? 0n);
    if (signerShare > input.feePayerRao) return state('fee_unaffordable', true);
    if (
        input.sourceIsFreeTao &&
        input.spendableRao !== undefined &&
        input.spendableRao !== null &&
        input.amountRao > input.spendableRao
    ) {
        return state('insufficient_balance', true, true);
    }
    // A stake spends free TAO and pays its fee from the same free TAO. Checking the amount
    // and the fee each against the balance would let "stake everything I have" through: both
    // fit alone, together they do not, and the chain takes the fee before it refuses. Here,
    // unlike the line above, a smaller amount is the cure — so the amount is at fault.
    if (
        !amountWaits &&
        input.sourceIsFreeTao &&
        input.amountRao + signerShare > (input.spendableRao ?? input.feePayerRao)
    ) {
        return state('fee_unaffordable', true, true);
    }
    // The inner trade is already signed by the time the wrapper is built, so a relay account
    // that cannot pay — or whose balance is not known — is caught here, not halfway through.
    if (input.relayGate !== 'none') return state(input.relayGate, true);
    if (input.directNeedsInApp) return state('direct_needs_in_app', true);

    if (route?.status === 'ready') return { ...state('ready', false), label: route.words.slide };
    return state('ready', false);
}
