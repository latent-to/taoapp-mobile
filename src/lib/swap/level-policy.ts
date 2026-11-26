/**
 * What a swap decides for itself at each control level.
 *
 * Advanced controls hands three choices to the user; Simple makes them: every eligible
 * position funds the sale, the stake lands on the network's recommended validator
 * (TAOApp on Finney's chain — elsewhere the user names it), and nothing fills partially. The
 * form keeps whatever was chosen in Advanced and Simple lays its own values over it, so
 * switching levels mid-trade neither leaks an Advanced choice into a Simple trade nor
 * erases it for the way back.
 *
 * Decided here rather than in the controller because there is no React renderer in the
 * test setup: what the level means has to be checkable on its own.
 */
import type { AppMode } from '../app-mode';
import type { SwapPositionEntry } from './positions';
import type { SwapOperation, SwapSides } from './types';
import type { RecommendedValidator } from './validators';

export interface SwapChoices {
    readonly useAllPositions: boolean;
    readonly useRecommendedValidator: boolean;
    readonly allowPartial: boolean;
}

export const SIMPLE_SWAP_CHOICES: SwapChoices = {
    useAllPositions: true,
    useRecommendedValidator: true,
    allowPartial: false,
};

/** The choices a trade actually runs on: the user's in Advanced, the policy's in Simple. */
export function resolveSwapChoices(mode: AppMode, chosen: SwapChoices): SwapChoices {
    return mode === 'pro' ? chosen : SIMPLE_SWAP_CHOICES;
}

/**
 * Whether Simple offers moving stake within subnet `netuid` at all.
 *
 * Simple moves a subnet's other positions onto the recommended validator (TAOApp on
 * Finney's chain), so the move exists only while some
 * other validator holds stake there. A position too small to trade still counts: the pair
 * is shown and the form says why it cannot go, rather than the subnet vanishing unexplained.
 */
export function simpleSameSubnetPairOffered(
    positions: readonly Pick<SwapPositionEntry, 'netuid' | 'hotkey' | 'alphaRao'>[],
    netuid: number,
    /** The recommended validator; null on another chain, where the user names one. */
    recommendedHotkey: string | null
): boolean {
    return positions.some(
        position =>
            position.netuid === netuid &&
            position.hotkey !== recommendedHotkey &&
            position.alphaRao > 0n
    );
}

/** Whether this level offers the pair on the form. Advanced offers every pair. */
export function swapPairOffered(
    mode: AppMode,
    sides: SwapSides,
    positions: readonly Pick<SwapPositionEntry, 'netuid' | 'hotkey' | 'alphaRao'>[],
    recommendedHotkey: string | null
): boolean {
    if (mode === 'pro') return true;
    if (sides.source.kind !== 'netuid' || sides.dest.kind !== 'netuid') return true;
    if (sides.source.netuid !== sides.dest.netuid) return true;
    return simpleSameSubnetPairOffered(positions, sides.source.netuid, recommendedHotkey);
}

/**
 * The subnet a token picker leaves out: the one that, picked, would make a pair this level
 * does not offer. Only Simple leaves anything out, and only the subnet on the other side.
 */
export function pickerHiddenNetuid(
    mode: AppMode,
    which: 'source' | 'dest',
    sides: SwapSides,
    positions: readonly Pick<SwapPositionEntry, 'netuid' | 'hotkey' | 'alphaRao'>[],
    recommendedHotkey: string | null
): number | null {
    if (mode === 'pro') return null;
    const other = which === 'dest' ? sides.source : sides.dest;
    if (other.kind !== 'netuid') return null;
    return simpleSameSubnetPairOffered(positions, other.netuid, recommendedHotkey)
        ? null
        : other.netuid;
}

/**
 * The validator a move within one subnet may not draw from. In Simple the move lands on
 * the recommended validator (TAOApp on Finney's chain), so a position there is never one
 * of its sources — only the stake held elsewhere moves. On another chain there is no
 * recommendation and nothing is excluded. Advanced leaves the choice of both ends to the
 * user.
 */
export function sameSubnetSourceExclusion(
    mode: AppMode,
    sameSubnet: boolean,
    recommendedHotkey: string | null
): string | undefined {
    return mode === 'lite' && sameSubnet ? (recommendedHotkey ?? undefined) : undefined;
}

/**
 * Whether the form shows the destination validator row. Where the choice is the user's,
 * or the recommendation has nothing to offer (a move off TAOApp), the row is there; a sale
 * to free TAO lands on no validator.
 *
 * On another chain there is no recommendation at all. Advanced still names a validator for any
 * trade that lands on one; Simple asks only where the trade cannot go without one — a
 * stake, or a move within one subnet. A swap across subnets keeps each position's own
 * validator, so asking there would read as a gap that is not one.
 */
export function destinationValidatorOffered(args: {
    mode: AppMode;
    useRecommendedValidator: boolean;
    recommended: RecommendedValidator;
    /** Null before the route is known. */
    operation: SwapOperation | null;
    sameSubnetMove: boolean;
}): boolean {
    if (args.operation === 'unstake') return false;
    if (!args.useRecommendedValidator) return true;
    if (args.recommended.status !== 'unavailable') return false;
    if (args.recommended.reason === 'no_recommendation') {
        return !simpleLeavesDestinationUnnamed({
            mode: args.mode,
            recommendedHotkey: null,
            operation: args.operation,
            sameSubnetMove: args.sameSubnetMove,
        });
    }
    return true;
}

/**
 * On another chain, Simple names no destination for a swap across subnets: each position keeps
 * its own validator. A validator picked in Advanced for such a trade is not carried into
 * Simple — the row that would show it is not there — and is back on the way to Advanced.
 */
export function simpleLeavesDestinationUnnamed(args: {
    mode: AppMode;
    /** The recommended validator; null on another chain. */
    recommendedHotkey: string | null;
    operation: SwapOperation | null;
    sameSubnetMove: boolean;
}): boolean {
    return (
        args.mode === 'lite' &&
        args.recommendedHotkey === null &&
        args.operation === 'swap' &&
        !args.sameSubnetMove
    );
}

/** What the trade's route and network make applicable, before the level has its say. */
export interface SwapGearApplicability {
    /** The route carries a price guard to set (`LimitPriceDescriptor.available`). */
    readonly slippage: boolean;
    readonly allowPartial: boolean;
    /** The trade lands on a validator: anything but a sale to free TAO. */
    readonly recommendedValidator: boolean;
    /** More than one position could fund it. */
    readonly allPositions: boolean;
    /** The network can encrypt, and the route crosses a pool worth shielding. */
    readonly mevShield: boolean;
    /** The shield is on and sent by a relay rather than directly. */
    readonly relay: boolean;
}

export type SwapGearControls = SwapGearApplicability;

const NO_GEAR_CONTROLS: SwapGearControls = {
    slippage: false,
    allowPartial: false,
    recommendedValidator: false,
    allPositions: false,
    mevShield: false,
    relay: false,
};

/**
 * What the gear offers. Simple sets the one thing it leaves to the user — how far the
 * price may move; Advanced adds every control the route honours. A control the route
 * cannot honour is not offered at all, rather than offered and ignored.
 */
export function swapGearControls(
    mode: AppMode,
    applicable: SwapGearApplicability
): SwapGearControls {
    if (mode === 'pro') return applicable;
    return { ...NO_GEAR_CONTROLS, slippage: applicable.slippage };
}

/** The gear is shown only when there is something behind it. */
export function gearHasControls(controls: SwapGearControls): boolean {
    return Object.values(controls).some(Boolean);
}
