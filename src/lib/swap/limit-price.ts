/**
 * Limit price: the on-chain guard that decides whether a trade executes at all.
 *
 * It cannot come from the spot price while the user is shown a number from a simulation:
 * on any amount large enough to move the pool those two disagree, and the chain rejects
 * the trade. These formulas are ported verbatim from the
 * browser extension: they start from the *effective* price the simulation reports and
 * apply a quadratic correction, `effPrice / spot`, which accounts for the fact that the
 * price keeps moving through the fill.
 *
 * The `Fallback` variants use spot alone and exist only for when a simulation fails.
 * They are weaker protection, not an equivalent.
 */
import { groupThousands } from '../group-thousands';
import type { HelpTopicId } from '../help-topics';
import { raoToTaoString } from './amount';
import {
    ONE,
    div,
    floorRao,
    isPositive,
    mul,
    percentFactor,
    ratioOfRao,
    type Ratio,
} from './rational';

/** What the chain expects when a route carries no price guard at all. */
export const LIMIT_PRICE_NONE = '0';

/**
 * Whether a computed limit price actually guards anything.
 *
 * The helpers below fall back to `LIMIT_PRICE_NONE` when the spot price is missing, and
 * that sentinel is a *string*, so a `!== null` check reads it as a real guard. On a sell
 * the chain takes `limit_price: 0` as "any price is acceptable" — the trade goes through
 * with no floor at all, on a route whose own capabilities say protection is required.
 */
export function hasPriceGuard(limitPriceRao: string | null): boolean {
    return limitPriceRao !== null && limitPriceRao !== LIMIT_PRICE_NONE;
}

/*
 * Every guard below is computed in exact fractions (./rational): the amounts arrive as rao,
 * the prices as TAO rao per whole alpha, the slippage as the exact decimal its number spells, and the one
 * rounding — down, to the rao the chain reads — happens once, at the end. The formulas are
 * the extension's, term for term; only float rounding between the steps is gone.
 */
const guardString = (limit: Ratio | null): string =>
    limit === null ? LIMIT_PRICE_NONE : floorRao(limit).toString();

/** A usable spot price — TAO rao per whole alpha — as the exact fraction it is, or null. */
function spotRatio(spotPriceRao: bigint): Ratio | null {
    return spotPriceRao > 0n ? ratioOfRao(spotPriceRao) : null;
}

/** `effPrice · (effPrice / spot) · factor`: the extension's quadratic correction. */
function corrected(effPrice: Ratio, spot: Ratio, factor: Ratio): Ratio | null {
    const ratio = div(effPrice, spot);
    return ratio === null ? null : mul(mul(effPrice, ratio), factor);
}

/**
 * TAO into alpha (a stake).
 * `effPrice` is TAO spent per alpha received; the guard sits above it, so a rising price
 * cancels the trade.
 */
export function calcLimitPriceStake(
    amountRao: bigint,
    alphaReceivedRao: bigint,
    spotPriceRao: bigint,
    slippagePercent: number
): string {
    const spot = spotRatio(spotPriceRao);
    const factor = percentFactor(slippagePercent, 1);
    if (!spot || !factor) return LIMIT_PRICE_NONE;
    const effPrice: Ratio = alphaReceivedRao > 0n ? { n: amountRao, d: alphaReceivedRao } : spot;
    return guardString(corrected(effPrice, spot, factor));
}

/**
 * Alpha into TAO (an unstake).
 * `effPrice` is TAO received per alpha spent; the guard sits below it, so a falling price
 * cancels the trade.
 */
export function calcLimitPriceUnstake(
    amountRao: bigint,
    taoReceivedRao: bigint,
    spotPriceRao: bigint,
    slippagePercent: number
): string {
    const spot = spotRatio(spotPriceRao);
    const factor = percentFactor(slippagePercent, -1);
    if (!spot || !factor) return LIMIT_PRICE_NONE;
    const effPrice: Ratio =
        amountRao > 0n && taoReceivedRao > 0n ? { n: taoReceivedRao, d: amountRao } : spot;
    return guardString(corrected(effPrice, spot, factor));
}

/**
 * Alpha into alpha (a cross-subnet swap).
 * The runtime compares destination alpha received against source alpha spent, so the
 * guard is expressed in that ratio and needs no spot correction.
 */
export function calcLimitPriceSwap(
    sourceAlphaRao: bigint,
    destAlphaReceivedRao: bigint,
    slippagePercent: number
): string {
    const factor = percentFactor(slippagePercent, -1);
    if (sourceAlphaRao <= 0n || !factor) return LIMIT_PRICE_NONE;
    return guardString(mul({ n: destAlphaReceivedRao, d: sourceAlphaRao }, factor));
}

/**
 * Root alpha into another subnet's alpha.
 *
 * Root has no pool, so the trade is one buy — but it is signed as `swap_stake_limit`,
 * and for a Root origin the runtime reads `limit_price` as origin-per-destination: it
 * reconstructs the destination pool's ceiling as `1e18 / limit_price`
 * (`get_max_amount_move`, the root→dynamic corner; pinned by the chain's own
 * `test_max_amount_move_stable_dynamic`). The guard to send is therefore the *inverse*
 * of the stake ceiling: `1 / (final price · (1 + slippage))`, destination alpha per TAO.
 * Sending the stake ceiling itself — what a plain buy sends to `add_stake_limit` — reads
 * back as a ceiling of `1/price`: thousands of τ per alpha, a guard that never fires.
 */
export function calcLimitPriceSwapFromRoot(
    amountRao: bigint,
    alphaReceivedRao: bigint,
    spotPriceRao: bigint,
    slippagePercent: number
): string {
    const spot = spotRatio(spotPriceRao);
    const factor = percentFactor(slippagePercent, 1);
    if (!spot || !factor) return LIMIT_PRICE_NONE;
    const effPrice: Ratio = alphaReceivedRao > 0n ? { n: amountRao, d: alphaReceivedRao } : spot;
    const ceiling = corrected(effPrice, spot, factor);
    if (ceiling === null || !isPositive(ceiling)) return LIMIT_PRICE_NONE;
    return guardString(div(ONE, ceiling));
}

/** Spot-only guard for TAO into alpha, when the simulation could not be obtained. */
export function calcLimitPriceFallbackStake(spotPriceRao: bigint, slippagePercent: number): string {
    const spot = spotRatio(spotPriceRao);
    const factor = percentFactor(slippagePercent, 1);
    return spot && factor ? guardString(mul(spot, factor)) : LIMIT_PRICE_NONE;
}

/** Spot-only guard for alpha into TAO. */
export function calcLimitPriceFallbackUnstake(
    spotPriceRao: bigint,
    slippagePercent: number
): string {
    const spot = spotRatio(spotPriceRao);
    const factor = percentFactor(slippagePercent, -1);
    return spot && factor ? guardString(mul(spot, factor)) : LIMIT_PRICE_NONE;
}

/** Spot-only guard for alpha into alpha. */
export function calcLimitPriceFallbackSwap(
    sourcePriceRao: bigint,
    destPriceRao: bigint,
    slippagePercent: number
): string {
    const source = spotRatio(sourcePriceRao);
    const dest = spotRatio(destPriceRao);
    const factor = percentFactor(slippagePercent, -1);
    if (!source || !dest || !factor) return LIMIT_PRICE_NONE;
    const ratio = div(source, dest);
    return ratio === null ? LIMIT_PRICE_NONE : guardString(mul(ratio, factor));
}

/** One line of the details' protection card. */
export interface ProtectionRow {
    readonly key: 'slippage' | 'limit';
    readonly label: string;
    readonly value: string;
    /** The (!) of a trade that rides no guard: money is at risk, not a term to explain. */
    readonly warning?: HelpTopicId;
}

/**
 * The guard's rows, the live sheet's and the frozen review's alike: the limit price
 * first — a τ figure, clustered with the prices it stands under — then the slippage
 * percentage it was made from. One guard in its two forms, together. A route through
 * no pool has nothing to guard and no rows; a move with no guard available says so once.
 *
 * `settled`: the quote the limit is derived from has landed; before that a missing limit
 * is on its way ("…"), after it, it is unknown ("—").
 */
export function protectionRows(args: {
    priceProtection: 'required' | 'not_applicable' | 'unavailable';
    slippagePercent: number;
    limitPriceRao: string | null;
    /** What the limit is counted in, as the gear names it — "TAO/α", "β/α". */
    unit: string;
    settled: boolean;
}): ProtectionRow[] {
    if (args.priceProtection === 'not_applicable') return [];
    if (args.priceProtection === 'unavailable') {
        // Its own label, never a fake "Max slippage" value: on this route (a legacy
        // runtime's validator move) there is no slippage setting in force at all.
        return [
            {
                key: 'slippage',
                label: 'Price protection',
                value: 'None on this route',
                warning: 'swap-move-stake-risk',
            },
        ];
    }
    return [
        {
            key: 'limit',
            label: 'Limit price',
            value: hasPriceGuard(args.limitPriceRao)
                ? `${formatLimitPrice(args.limitPriceRao!)} ${args.unit}`
                : args.settled
                  ? '—'
                  : '…',
        },
        { key: 'slippage', label: 'Max slippage', value: `${args.slippagePercent}%` },
    ];
}

/**
 * Everything a quote's limit price was built from, kept with the quote so the same limit
 * can be recomputed at another slippage without another simulation: the pools the trade
 * crosses, what goes in and comes out as the chain simulated it, and the spot prices it
 * was measured against. The gear's figure moves with the finger from this; the trade signs
 * the limit computed from it at the slippage the finger lets go on — one formula, one
 * answer, whichever of the two asks.
 */
export interface LimitBasis {
    /** The pool sold into, or null for the TAO side. */
    readonly source: number | null;
    /** The pool bought from, or null for the TAO side. */
    readonly dest: number | null;
    /** A buy out of Root, signed as `swap_stake_limit`, whose Root corner reads inverted. */
    readonly swapFromRoot: boolean;
    readonly inputRao: bigint;
    readonly outputRao: bigint;
    readonly sourcePriceRao: bigint;
    readonly destPriceRao: bigint;
}

/** The limit price the chain is sent for this quote at `slippagePercent`. */
export function limitPriceAt(basis: LimitBasis, slippagePercent: number): string {
    const { inputRao, outputRao } = basis;
    if (basis.source !== null && basis.dest === null) {
        return calcLimitPriceUnstake(inputRao, outputRao, basis.sourcePriceRao, slippagePercent);
    }
    if (basis.source === null) {
        return basis.swapFromRoot
            ? calcLimitPriceSwapFromRoot(inputRao, outputRao, basis.destPriceRao, slippagePercent)
            : calcLimitPriceStake(inputRao, outputRao, basis.destPriceRao, slippagePercent);
    }
    return calcLimitPriceSwap(inputRao, outputRao, slippagePercent);
}

/** A limit price as the review and the gear write it: to six places, rounded down. */
export function formatLimitPrice(limitPriceRao: string): string {
    return groupThousands(raoToTaoString(BigInt(limitPriceRao), 6));
}
