/**
 * The swap form's state, as a reducer over plain data.
 *
 * The controller in `src/contexts/SwapController.tsx` is a thin shell around this: there
 * is no React renderer in the test setup, so any decision made inside a component would
 * be untestable. Everything the form decides lives here.
 */
import { applySideSelection, defaultSides, sidesEqual, smartFlipSides } from './sides';
import { DEFAULT_SLIPPAGE_PERCENT } from './slippage';
import { DEFAULT_PROTECTED_MEV_MODE, type SwapMevMode } from './mev-mode';
import type { SwapEditedField, SwapPositionLike, SwapSide, SwapSides, SwapSnapshot } from './types';

export interface SwapState {
    source: SwapSide;
    dest: SwapSide;
    /** True when the form was opened with an explicit From, which reconciliation respects. */
    hadPrefill: boolean;
    amountInput: string;
    outputInput: string;
    lastEditedField: SwapEditedField;
    /** How far the price may move against the trade, in percent. */
    slippage: number;
    /** Which protection the trade will use. Resolved against the network by the caller. */
    mevMode: SwapMevMode;
    allowPartial: boolean;
    useRecommendedValidator: boolean;
    useAllPositions: boolean;
    /** Destination validator; empty means "same as source". */
    destHotkey: string;
    /** Chosen source position, when the account holds more than one. */
    sourceHotkey: string;
    snapshot: SwapSnapshot | null;
    /**
     * A fill asked for before what sizes it has landed: whose holding, and the share of it
     * (100 is everything — MAX or a swap opened on a whole holding — else a share chip's).
     * Any amount or route written first ends it.
     */
    fill: SwapFill | null;
}

export interface SwapFill {
    readonly account: string;
    readonly percent: number;
}

/** What a swap opens on: the sides, and the account whose whole holding starts the amount. */
export type SwapPrefill = Partial<SwapSides> & { fillMaxFor?: string };

export type SwapAction =
    | {
          type: 'reset';
          prefill?: SwapPrefill;
          slippage?: number;
          mevMode?: SwapMevMode;
      }
    | {
          type: 'setSide';
          which: 'source' | 'dest';
          side: SwapSide;
          /** The pay amount on screen, kept across the token change (see `carriedSourceAmount`). */
          amount: string;
      }
    | { type: 'flip'; positions: readonly SwapPositionLike[]; hasFreeTao: boolean }
    | { type: 'setSides'; sides: SwapSides }
    | { type: 'setAmount'; value: string }
    | { type: 'setOutputAmount'; value: string }
    | { type: 'setSlippage'; percent: number }
    | { type: 'setMevMode'; mode: SwapMevMode }
    | { type: 'setAllowPartial'; enabled: boolean }
    | { type: 'setUseRecommendedValidator'; enabled: boolean }
    | { type: 'setUseAllPositions'; enabled: boolean }
    | { type: 'setDestHotkey'; hotkey: string }
    | { type: 'setSourceHotkey'; hotkey: string }
    | { type: 'freezeSnapshot'; snapshot: SwapSnapshot }
    | { type: 'invalidateSnapshot' }
    | { type: 'dropFillMax' }
    /** A share asked for before what sizes it has landed: filled by the same path as MAX. */
    | { type: 'requestFill'; account: string; percent: number }
    | { type: 'fillMax'; account: string; source: SwapSide; value: string };

export function createInitialSwapState(
    prefill?: SwapPrefill,
    slippage: number = DEFAULT_SLIPPAGE_PERCENT,
    /**
     * Resolved by the caller, because only it knows the network and the account: which
     * modes exist here is not something the form can work out on its own.
     */
    mevMode: SwapMevMode = DEFAULT_PROTECTED_MEV_MODE
): SwapState {
    const defaults = defaultSides();
    return {
        source: prefill?.source ?? defaults.source,
        dest: prefill?.dest ?? defaults.dest,
        hadPrefill: Boolean(prefill?.source),
        amountInput: '',
        outputInput: '',
        lastEditedField: 'input',
        slippage,
        mevMode,
        allowPartial: false,
        useRecommendedValidator: true,
        // On by default at both levels: selling starts from everything the account
        // holds on the subnet, and narrowing to one position is the deliberate act.
        useAllPositions: true,
        destHotkey: '',
        sourceHotkey: '',
        snapshot: null,
        fill: prefill?.fillMaxFor ? { account: prefill.fillMaxFor, percent: 100 } : null,
    };
}

/**
 * What a switch of account starts the trade over on: the same sides, and "everything" only
 * until the account that asked has left the form. Coming back to it finds the sides alone, not
 * a whole holding in place of what was last on screen.
 */
export function prefillAfterAccountSwitch(
    prefill: SwapPrefill | undefined,
    leftAddress: string | null,
    alreadyLeft: boolean
): { prefill: SwapPrefill | undefined; askerLeft: boolean } {
    const askerLeft = alreadyLeft || prefill?.fillMaxFor === leftAddress;
    return {
        prefill: askerLeft && prefill ? { ...prefill, fillMaxFor: undefined } : prefill,
        askerLeft,
    };
}

/**
 * What an opening on everything does now.
 *
 * It waits for what sizes the amount: until the minimum stake lands, dust still counts as
 * funds, and the figure would drop under the field to "insufficient". "Everything" belongs to
 * the account that asked, not to whichever holds the form by then. That, a trade in the air
 * owning the form, and an empty source each end the request instead.
 */
export function resolveFillMax(input: {
    fillMaxFor: string | null;
    address: string | null;
    tradeInFlight: boolean;
    balanceLive: boolean;
    minStakeKnown: boolean;
    availableRao: bigint | null;
    lockAvailabilityStatus?: 'off' | 'checking' | 'ready' | 'failed';
}): 'none' | 'wait' | 'fill' | 'drop' {
    if (input.fillMaxFor === null) return 'none';
    if (input.fillMaxFor !== input.address || input.tradeInFlight) return 'drop';
    if (input.lockAvailabilityStatus === 'failed') return 'drop';
    if (
        !input.balanceLive ||
        !input.minStakeKnown ||
        input.lockAvailabilityStatus === 'checking' ||
        input.availableRao === null
    )
        return 'wait';
    return input.availableRao > 0n ? 'fill' : 'drop';
}

/**
 * Changing either side changes the route, which invalidates everything derived from it:
 * the computed side no longer means the same thing, and any frozen snapshot is stale.
 *
 * The pay amount is the caller's call. Picking a token keeps the one on screen — the user
 * is re-pointing a trade, not starting one — and the other side is computed afresh; it is
 * never cut down to fit the new pair. A reconciliation clears it; a flip has its own case,
 * where the amounts travel with their tokens.
 */
function afterRouteChange(state: SwapState, sides: SwapSides, amountInput = ''): SwapState {
    if (sides.source === state.source && sides.dest === state.dest) return state;
    return {
        ...state,
        source: sides.source,
        dest: sides.dest,
        amountInput,
        outputInput: '',
        lastEditedField: 'input',
        destHotkey: '',
        sourceHotkey: '',
        snapshot: null,
        fill: null,
    };
}

export function swapReducer(state: SwapState, action: SwapAction): SwapState {
    switch (action.type) {
        case 'reset':
            // A new trade keeps the slippage preference.
            return createInitialSwapState(
                action.prefill,
                action.slippage ?? state.slippage,
                action.mevMode ?? state.mevMode
            );

        case 'setSide': {
            const sides = applySideSelection(
                { source: state.source, dest: state.dest },
                action.which,
                action.side
            );
            // Available TAO picked for the receiving side pushes the old receiving token
            // over to the paying side — a flip the user did not ask for by name. The figure
            // on screen was in the old paying unit, so like a flip it does not carry over.
            const sourceMovedOnItsOwn =
                action.which === 'dest' && !sidesEqual(sides.source, state.source);
            return afterRouteChange(state, sides, sourceMovedOnItsOwn ? '' : action.amount);
        }

        case 'setSides':
            return afterRouteChange(state, action.sides);

        case 'flip': {
            // The amounts travel with their tokens — what was to be received is now what
            // is paid — and the field the user typed in stays the authoritative one on
            // its new side, so the quote recomputes the other. The web swap and the
            // extension both flip this way; only the pair's own derivations reset.
            const sides = smartFlipSides({
                source: state.source,
                dest: state.dest,
                positions: action.positions,
                hasFreeTao: action.hasFreeTao,
            });
            // By value, not by reference: a same-subnet pair flips into an equal pair of
            // fresh objects, and treating that as a change would swap the amounts and
            // drop the chosen validator under an unchanged screen.
            if (sidesEqual(sides.source, state.source) && sidesEqual(sides.dest, state.dest)) {
                return state;
            }
            return {
                ...state,
                source: sides.source,
                dest: sides.dest,
                amountInput: state.outputInput,
                outputInput: state.amountInput,
                lastEditedField: state.lastEditedField === 'input' ? 'output' : 'input',
                destHotkey: '',
                sourceHotkey: '',
                snapshot: null,
                fill: null,
            };
        }

        // One field is typed in, the other is computed from it — so the figure the other
        // field held answered a question that is no longer being asked, and it goes. Kept,
        // it comes back the moment the computation has nothing to show: emptying the
        // receive field would leave the old pay amount standing, and the trade would still
        // be for it. The same rule the carried amount already follows on a token change.
        case 'setAmount':
            return {
                ...state,
                amountInput: action.value,
                outputInput: '',
                lastEditedField: 'input',
                snapshot: null,
                fill: null,
            };

        case 'setOutputAmount':
            return {
                ...state,
                amountInput: '',
                outputInput: action.value,
                lastEditedField: 'output',
                snapshot: null,
                fill: null,
            };

        case 'setSlippage':
            return { ...state, slippage: action.percent, snapshot: null };

        case 'setMevMode':
            // Same as any other term of the trade: changing it invalidates the review.
            return { ...state, mevMode: action.mode, snapshot: null };

        case 'setAllowPartial':
            return { ...state, allowPartial: action.enabled, snapshot: null };

        case 'setUseRecommendedValidator':
            // Turning the preference back on drops any hand-picked destination validator.
            return {
                ...state,
                useRecommendedValidator: action.enabled,
                destHotkey: action.enabled ? '' : state.destHotkey,
                snapshot: null,
            };

        case 'setUseAllPositions':
            // Draining every position and naming one are mutually exclusive.
            return {
                ...state,
                useAllPositions: action.enabled,
                sourceHotkey: action.enabled ? '' : state.sourceHotkey,
                snapshot: null,
            };

        case 'setDestHotkey':
            return { ...state, destHotkey: action.hotkey, snapshot: null };

        case 'setSourceHotkey':
            return { ...state, sourceHotkey: action.hotkey, snapshot: null };

        case 'freezeSnapshot':
            return { ...state, snapshot: action.snapshot };

        case 'invalidateSnapshot':
            return state.snapshot === null ? state : { ...state, snapshot: null };

        case 'dropFillMax':
            return { ...state, fill: null };

        case 'requestFill':
            return { ...state, fill: { account: action.account, percent: action.percent } };

        // Sized from one render, applied to whatever state stands by now: only the request it
        // was sized for may take it. Anything since (a reset, another request, a side) stands.
        case 'fillMax':
            if (state.fill?.account !== action.account) return state;
            if (!sidesEqual(state.source, action.source)) return state;
            return swapReducer(state, { type: 'setAmount', value: action.value });
    }
}

/** The value shown in the field the user is not currently editing. */
export function editedAmount(state: SwapState): string {
    return state.lastEditedField === 'input' ? state.amountInput : state.outputInput;
}
