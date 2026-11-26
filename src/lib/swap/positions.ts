/**
 * Which stake positions a sell or swap actually draws from.
 *
 * Everything here is explicit: the caller sees
 * which positions were picked, in what order, and the exact total that will be signed —
 * which is not always the amount that was typed.
 *
 * Amounts are exact rao throughout. A float alpha balance cannot express a full exit
 * without leaving a few rao of dust behind, which is the failure this module exists to
 * prevent.
 */
import { RAO_PER_TAO } from './amount';

export interface SwapPositionEntry {
    readonly netuid: number;
    readonly hotkey: string;
    /** Exact alpha held on this (netuid, hotkey) pair, in rao. */
    readonly alphaRao: bigint;
    /**
     * TAO value of the holding, used only for the dust threshold. Null when no price is
     * known — on a custom RPC, or before the first prices land. Not zero: zero is a value,
     * and reading it as one would condemn every position on the subnet as dust.
     */
    readonly taoValueRao: bigint | null;
}

export interface SwapBatchEntry {
    readonly hotkey: string;
    readonly amountRao: bigint;
    /** Decided at plan time; absent preserves legacy snapshot behaviour. */
    readonly fullExit?: boolean;
}

export interface SwapBatchPlan {
    readonly entries: readonly SwapBatchEntry[];
    /**
     * What will actually be sold. Equals the request unless a position had to be taken
     * whole to avoid stranding dust, or caps/floor drops reduce the executable total.
     */
    readonly actualTotalRao: bigint;
    /**
     * True when a dust remainder rounded the last take toward the whole position,
     * within both caps. A capped locked remainder may remain for the chain to sweep.
     * The review step shows the actual total, including any overshoot.
     */
    readonly roundedUpToAvoidDust: boolean;
}

/**
 * A holding the chain will not let the user act on: below the minimum stake, it can
 * neither be sold in part nor left behind usefully.
 */
export function isDustPosition(
    position: Pick<SwapPositionEntry, 'taoValueRao'>,
    minStakeRao: bigint | null
): boolean {
    if (minStakeRao === null) return false;
    // An unpriced holding is not a small one. Calling it dust would block the sale of every
    // position on a subnet whenever a price is missing, which is the whole of a custom
    // RPC and the first seconds of every other network.
    if (position.taoValueRao === null) return false;
    return position.taoValueRao < minStakeRao;
}

export function getEligiblePositions(
    positions: readonly SwapPositionEntry[],
    netuid: number | null,
    minStakeRao: bigint | null,
    excludeHotkey?: string
): SwapPositionEntry[] {
    if (netuid === null) return [];
    return positions.filter(
        position =>
            position.netuid === netuid &&
            position.alphaRao > 0n &&
            !isDustPosition(position, minStakeRao) &&
            (!excludeHotkey || position.hotkey !== excludeHotkey)
    );
}

export function totalEligibleAlphaRao(positions: readonly SwapPositionEntry[]): bigint {
    return positions.reduce((sum, position) => sum + position.alphaRao, 0n);
}

/** A request that covers everything available routes through the full-exit call instead. */
export function isFullExit(requestedRao: bigint, eligibleTotalRao: bigint): boolean {
    return eligibleTotalRao > 0n && requestedRao >= eligibleTotalRao;
}

/**
 * What the chain does with the part of a position an unstake leaves behind (`remove_stake*`,
 * `helpers.rs` `clear_small_nomination_if_required`): a leftover worth less than the
 * nominator minimum is sold off — and where part of it is locked it cannot be sold, so it is
 * erased, with the lock it carried and no TAO for it. A leftover is safe at zero or at the
 * minimum and above.
 */
export interface SweepGuard {
    /** The nominator minimum, in TAO rao. */
    readonly minRao: bigint;
    /**
     * The lowest price, TAO rao per whole alpha, the pool can stand at once the leg has sold:
     * the leg's own limit price, which the chain enforces (`get_max_amount_remove`), or 1 for
     * Root. Null when nothing guards the price — then no leftover can be proven safe.
     */
    readonly priceFloorRao: bigint | null;
}

/**
 * The least alpha a leftover may be so that it is worth the minimum at the floor price,
 * rounded up (a minimum typed back must clear it). Null: no leftover is provably safe.
 */
export function sweepKeepRao(guard: SweepGuard): bigint | null {
    if (guard.priceFloorRao === null || guard.priceFloorRao <= 0n) return null;
    return (guard.minRao * RAO_PER_TAO + guard.priceFloorRao - 1n) / guard.priceFloorRao;
}

export interface SwapPositionCaps {
    perHotkeyCollateral?: ReadonlyMap<string, bigint>;
    subnetHeadroomRao?: bigint;
    minEntryRao?: bigint;
    /** Set for an unstake; a swap or a move is never swept. */
    sweepGuard?: SweepGuard;
}

/**
 * Fill the requested amount across positions, smallest first, measured in TAO value.
 *
 * Smallest-first consolidates: the little holdings are closed completely and what remains
 * is one larger position, rather than every position being shaved and none of them tidy.
 * Within one subnet the alpha price is the same for every validator, so ordering by TAO
 * value and by alpha are the same ordering — TAO is used because the dust threshold is
 * expressed in TAO.
 *
 * If the final, partial position would be left below `minStakeRao`, it is taken whole
 * instead. That sells slightly more than requested, but the excess is always smaller than
 * the minimum stake. Caps always win: a capped locked leftover may be swept by the chain.
 */
export function buildBatchEntries(args: {
    positions: readonly SwapPositionEntry[];
    netuid: number;
    requestedRao: bigint;
    minStakeRao: bigint | null;
    excludeHotkey?: string;
    /**
     * Draw from this one position only. Set when the user picked a position in the form;
     * without it the batch fills smallest-first across every eligible validator, which is
     * the "use all positions" behaviour and must never be applied to a chosen position.
     */
    onlyHotkey?: string;
    caps?: SwapPositionCaps;
}): SwapBatchPlan {
    const eligible = getEligiblePositions(
        args.positions,
        args.netuid,
        args.minStakeRao,
        args.excludeHotkey
    )
        .filter(position => args.onlyHotkey === undefined || position.hotkey === args.onlyHotkey)
        .sort((a, b) => {
            // Smallest first, by what each holding is worth. With no price to compare —
            // the same subnet, so the same unit — the alpha count is the honest stand-in.
            const left = a.taoValueRao ?? a.alphaRao;
            const right = b.taoValueRao ?? b.alphaRao;
            if (left === right) return a.hotkey < b.hotkey ? -1 : a.hotkey > b.hotkey ? 1 : 0;
            return left < right ? -1 : 1;
        });

    const empty: SwapBatchPlan = { entries: [], actualTotalRao: 0n, roundedUpToAvoidDust: false };
    if (eligible.length === 0 || args.requestedRao <= 0n) return empty;

    const total = totalEligibleAlphaRao(eligible);
    if (!args.caps && args.requestedRao >= total) {
        return {
            entries: eligible.map(position => ({
                hotkey: position.hotkey,
                amountRao: position.alphaRao,
            })),
            actualTotalRao: total,
            roundedUpToAvoidDust: false,
        };
    }

    const entries: SwapBatchEntry[] = [];
    let remaining = args.requestedRao;
    let roundedUpToAvoidDust = false;

    let headroom = args.caps?.subnetHeadroomRao ?? total;
    const capFor = (position: SwapPositionEntry) => {
        const collateral = args.caps?.perHotkeyCollateral?.get(position.hotkey) ?? 0n;
        return position.alphaRao > collateral ? position.alphaRao - collateral : 0n;
    };
    // A leftover the cap forces — part of the position is locked or bonded and cannot leave —
    // must clear the sweep, or the chain erases it with its lock. Where the position can go
    // whole, the chain sells the remainder and pays for it: no loss. One limit for the first
    // take and for any tail topped up into it later.
    const guard = args.caps?.sweepGuard;
    const keep = guard ? sweepKeepRao(guard) : null;
    const guardedCap = (position: SwapPositionEntry, cap: bigint) => {
        if (!guard || cap >= position.alphaRao) return cap;
        const safe = keep === null ? 0n : position.alphaRao > keep ? position.alphaRao - keep : 0n;
        return cap < safe ? cap : safe;
    };
    for (const position of eligible) {
        if (remaining <= 0n || headroom <= 0n) break;
        const positionCap = capFor(position);
        const cap = positionCap < headroom ? positionCap : headroom;
        let take = remaining < cap ? remaining : cap;
        if (take <= 0n) continue;
        const requestedTake = take;
        const leftover = position.alphaRao - take;
        if (
            args.minStakeRao !== null &&
            leftover > 0n &&
            leftoverBelowMinimum(position, leftover, args.minStakeRao)
        ) {
            take = cap;
        }
        const safeCap = guardedCap(position, cap);
        if (take > safeCap) take = safeCap;
        if (take <= 0n) continue;
        const roundedThisEntry = take > requestedTake;
        const floor = args.caps?.minEntryRao ?? 0n;
        // No sub-minimum partial call may reach the chain. Every earlier entry already
        // stands at its own limit, so the tail has nowhere to go: it is dropped.
        if (take < floor && take !== position.alphaRao) continue;
        entries.push({ hotkey: position.hotkey, amountRao: take });
        roundedUpToAvoidDust ||= roundedThisEntry;
        remaining -= take;
        headroom -= take;
    }

    return {
        entries,
        actualTotalRao: entries.reduce((sum, entry) => sum + entry.amountRao, 0n),
        roundedUpToAvoidDust,
    };
}

/**
 * The dust threshold is denominated in TAO, so the leftover alpha is valued at the
 * position's own rate rather than at a price this module would have to be told about.
 */
function leftoverBelowMinimum(
    position: SwapPositionEntry,
    leftoverAlphaRao: bigint,
    minStakeRao: bigint
): boolean {
    if (position.alphaRao <= 0n) return false;
    // No price, no way to value the leftover. Rounding a partial sale up to a whole
    // position on a guess sells more than was asked for, so the guess is not made.
    if (position.taoValueRao === null) return false;
    const leftoverTaoValue = (position.taoValueRao * leftoverAlphaRao) / position.alphaRao;
    return leftoverTaoValue < minStakeRao;
}

/**
 * The most the account can put into a trade: its balance, less the exact network fee.
 * Returns zero rather than a negative when the fee exceeds the balance.
 */
export function computeMaxInputRao(balanceRao: bigint, feeRao: bigint | null): bigint {
    const fee = feeRao ?? 0n;
    return balanceRao > fee ? balanceRao - fee : 0n;
}

/** The most the own key can put in: nothing to size from until what it can spend and its fee are read. */
export function ownMaxInputRao(spendableRao: bigint | null, feeRao: bigint | null): bigint | null {
    return spendableRao === null || feeRao === null
        ? null
        : computeMaxInputRao(spendableRao, feeRao);
}

/** A whole-number percent of an amount, rounded down: a share never exceeds its whole. */
export function shareOfRao(rao: bigint, percent: number): bigint {
    return (rao * BigInt(percent)) / 100n;
}
