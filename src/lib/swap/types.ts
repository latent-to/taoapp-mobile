import type { SwapLockPlan } from './source-locks';
import type { SwapBatchEntry } from './positions';
import type { TaoNetworkRelay } from '@/src/config/tao-network';
import type { SwapFeeComponent } from './fee';
import type { SwapMevMode } from './mev-mode';
import type { PriceImpact, SwapPriceRow } from './price-impact';
import type { SwapRoute } from './route';
/**
 * Core swap domain types.
 *
 * The form has two sides and the operation is *derived* from the pair, never stored:
 * free TAO into a subnet is a stake, a subnet back into free TAO is an unstake, and one
 * subnet into another is a swap. There is deliberately no `'buy' | 'sell'` anywhere in
 * this layer — that vocabulary could not express a subnet-to-subnet move.
 */

/** Root network. It has no AMM pool: conversion is 1:1 and no limit price applies. */
export const ROOT_NETUID = 0;

/**
 * One side of the form. `freeTao` is the liquid, unstaked balance — deliberately a
 * different thing from stake held on Root (netuid 0), which is an ordinary netuid side.
 */
export type SwapSide = { kind: 'freeTao' } | { kind: 'netuid'; netuid: number };

export type SwapOperation = 'stake' | 'unstake' | 'swap';

export type SwapChainCall =
    | 'addStake'
    | 'addStakeLimit'
    | 'removeStake'
    | 'removeStakeLimit'
    | 'removeStakeFullLimit'
    | 'swapStakeLimit'
    | 'moveStake'
    | 'moveStakeLimit';

/** Minimal shape of a stake position, structurally satisfied by `StakeInfo`. */
export interface SwapPositionLike {
    readonly netuid: number;
    readonly stake: number;
}

export interface SwapSides {
    readonly source: SwapSide;
    readonly dest: SwapSide;
}

/** Which amount field the user typed in last; the other one is computed. */
export type SwapEditedField = 'input' | 'output';

/**
 * What the second CTA press signs. Frozen from a current quote and never re-read from
 * live state, so the signed operation is the one that was reviewed.
 */
export interface SwapSnapshot {
    readonly signingProfile?: 'standard' | 'ledger';
    readonly walletId?: string;
    readonly operation: SwapOperation;
    /**
     * The route as it was when the trade was reviewed.
     *
     * Calls rebuilt from the *live* route at signing would let a validator resolving a
     * moment later turn the reviewed `swapStakeLimit` into a `moveStake` between the slide
     * starting and the extrinsic being built. What was reviewed is what is signed, and
     * that means the route travels with the rest of it.
     */
    readonly route: SwapRoute;
    readonly source: SwapSide;
    readonly dest: SwapSide;
    readonly amountRao: bigint;
    /** May exceed `amountRao` when a position was taken whole to avoid dust. */
    readonly actualTotalRao: bigint;
    readonly outputRao: bigint | null;
    readonly limitPriceRao: string;
    /** What the limit is counted in — "τ/α", "β/α" — as the gear names it. */
    readonly limitPriceUnit: string;
    readonly slippagePercent: number;
    /**
     * How far each pool moved the price for this quote, as it was when frozen. Shown, not
     * signed: a refreshed spot price moves these without changing the trade, so they take
     * no part in deciding whether the review is stale.
     */
    readonly sourceImpact: PriceImpact | null;
    readonly destImpact: PriceImpact | null;
    /** The traded tokens' τ prices as shown when the trade froze; [] from older journals. */
    readonly priceRows?: readonly SwapPriceRow[];
    /**
     * Each alpha side's spot, τ rao per whole token, as read when the trade froze: the review
     * states its amounts in τ at these, so a later tick moves no figure of a frozen trade.
     * Null for a τ side or an unread price; absent from older journals.
     */
    readonly sourcePriceRao?: bigint | null;
    readonly destPriceRao?: bigint | null;
    readonly allowPartial: boolean;
    readonly mevMode: SwapMevMode;
    /**
     * Whose trade this is.
     *
     * The account is not decoration: it decides whose balance pays and whose stake moves.
     * Without it here, switching accounts after freezing a review would leave the review on
     * screen and the button live, and the next press would sign the reviewed trade with
     * somebody else's money.
     */
    readonly address: string;
    readonly hotkey: string;
    readonly destHotkey: string;
    readonly batchEntries: readonly SwapBatchEntry[];
    readonly lockPlan?: SwapLockPlan;
    /** Whether this closes the position entirely; decides the full-exit call. */
    readonly fullExit: boolean;
    readonly feeRao: bigint | null;
    /** What `feeRao` is made of and who pays each part, as priced for this very trade. */
    readonly feeComponents: readonly SwapFeeComponent[];
    /** The shape of trade the fee was priced for (`useSwapFee`'s key). */
    readonly feeKey: string;
    /**
     * Who sends it, fixed with the rest of the review: the TAOApp relay on its terms of the
     * moment (in `external`), or the user's own relay account (in `personal`). Signing uses
     * these, never the live settings — a relay swapped or repriced after the review is a
     * different trade, and gets a review of its own.
     */
    readonly relay: TaoNetworkRelay | null;
    readonly personalRelay: SwapPersonalRelay | null;
    /** Identity of the quote this was frozen from; a changed form invalidates it. */
    readonly quoteKey: string;
    readonly takenAt: number;
}

/** The user's own account that signs the envelope: by wallet id, which the signer needs. */
export interface SwapPersonalRelay {
    readonly walletId: string;
    readonly address: string;
}
