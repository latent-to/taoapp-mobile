/** The same source guards size the form, freeze its calls and re-check its signature. */
import {
    collateralForPair,
    nominatorMinRaoFor,
    positionEffectiveAvailableRao,
    rootHoldActiveFor,
    type StakeLockSnapshot,
} from '@/src/lib/stake-locks';
import { valueHoldingPositions, type HoldingStake } from '@/src/lib/holdings-valuation';
import {
    buildBatchEntries,
    totalEligibleAlphaRao,
    type SweepGuard,
    type SwapBatchPlan,
    type SwapPositionCaps,
    type SwapPositionEntry,
} from './positions';
import type { SwapSnapshot } from './types';

export type SourceLockData = Extract<StakeLockSnapshot, { kind: 'data' }>;
export type LockAvailabilityStatus = 'off' | 'checking' | 'ready' | 'failed';
/** While the locks are being read: one word for the swap and the lock form. */
export const LOCKS_CHECKING_WORD = 'Checking locks…';
export const LOCK_READ_FAILED = {
    word: 'Locks unavailable',
    sentence: "Couldn't read the locks. Try again before signing.",
};
export const LOCK_REVIEW_MOVED = 'Stake or locked stake changed. Review again.';

/** Selection and exact figures needed to reproduce a frozen plan. No display amounts. */
export interface SwapLockPlan {
    readonly positions: readonly SwapPositionEntry[];
    readonly minStakeRao: bigint | null;
    readonly minEntryRao?: bigint;
    readonly onlyHotkey?: string;
    readonly excludeHotkey?: string;
    /**
     * The facts the chain's sweep of a small leftover is judged by, for an unstake: the
     * chain's minimum stake and the price floor the leg's limit guarantees. The factor is
     * read again at every check — a chain that raised it since the review changes the plan.
     */
    readonly sweep?: {
        /** The chain's minimum stake; null while it is unread — then no leftover is proven safe. */
        readonly minStakeRao: bigint | null;
        readonly priceFloorRao: bigint | null;
    };
}

/** The guard a frozen plan's facts make against a snapshot's factor; none without a sweep. */
export function sweepGuardFor(
    sweep: SwapLockPlan['sweep'],
    data: Pick<SourceLockData, 'nominatorMinFactor'>
): SweepGuard | undefined {
    if (!sweep) return undefined;
    // A factor of zero is the chain's own switch: nothing is swept, nothing to keep clear of.
    if (data.nominatorMinFactor <= 0n) return undefined;
    // An unread minimum proves nothing: any leftover might fall under it.
    if (sweep.minStakeRao === null) return { minRao: 1n, priceFloorRao: null };
    const minRao = nominatorMinRaoFor(sweep.minStakeRao, data.nominatorMinFactor);
    return minRao > 0n ? { minRao, priceFloorRao: sweep.priceFloorRao } : undefined;
}

export function sourceLockCaps(
    data: SourceLockData,
    positions: readonly SwapPositionEntry[],
    netuid: number,
    sameSubnetMove: boolean,
    minEntryRao?: bigint,
    sweepGuard?: SweepGuard
): SwapPositionCaps {
    return {
        perHotkeyCollateral: new Map(
            positions
                .filter(position => position.netuid === netuid)
                .map(position => [
                    position.hotkey,
                    netuid === 0 && rootHoldActiveFor(data.rootHold, position.hotkey)
                        ? position.alphaRao
                        : collateralForPair(data.collateral, netuid, position.hotkey),
                ])
        ),
        subnetHeadroomRao: sameSubnetMove
            ? undefined
            : (data.availability.get(netuid)?.availableRao ?? 0n),
        minEntryRao,
        sweepGuard,
    };
}

export function effectiveSourceAvailableRao(
    positions: readonly SwapPositionEntry[],
    caps: SwapPositionCaps
): bigint {
    let remaining = caps.subnetHeadroomRao ?? totalEligibleAlphaRao(positions);
    let total = 0n;
    for (const position of positions) {
        const take = positionEffectiveAvailableRao({
            stakeRao: position.alphaRao,
            collateralLockedRao: caps.perHotkeyCollateral?.get(position.hotkey) ?? 0n,
            subnetAvailableRao: remaining,
        });
        total += take;
        remaining -= take;
    }
    return total;
}

/**
 * The most a locked source can sell for the amount typed: the chain's available figure, or
 * less where the signed plan gives less than typed (a remainder kept above the sweep minimum,
 * a tail under the smallest call). The form holds the amount to this, so it never signs a
 * different amount than it quoted.
 */
export function planSellableRao(
    planTotalRao: bigint,
    typedRao: bigint,
    availableRao: bigint | null
): bigint | null {
    if (availableRao === null || planTotalRao >= typedRao) return availableRao;
    return planTotalRao < availableRao ? planTotalRao : availableRao;
}

/**
 * What a locked source can sell, from the one plan the signature uses.
 *  — `strictRao`: what the plan for the typed amount sells, never above the chain's figure —
 *    the review never freezes past it;
 *  — `limitRao`: the same, once the plan can be judged (no sweep guard — a move —, Root, or a
 *    quote that brings the leg's limit); before that the chain's figure, and the slider says
 *    the quote is on its way;
 *  — `mostRao`: the largest amount whose own plan sells all of it at today's limit, where the
 *    plan keeps some back (null when it is nothing or the chain's figure);
 *  — `fitRao`: where a tail under the smallest call fell away, the amount just under the typed
 *    one that sells whole. Only a dropped tail makes it: without one the plan fills greedily,
 *    so any request up to `mostRao` sells whole;
 *  — `maxRao`: what MAX puts in — the most, never zero.
 */
export function swapSellLimits(input: {
    judged: boolean;
    typedRao: bigint;
    /** The smallest call the chain takes: an amount under it is the minimum's to word. */
    smallestCallRao?: bigint;
    availableRao: bigint | null;
    planTotalFor: (requestedRao: bigint) => bigint;
}): {
    strictRao: bigint | null;
    limitRao: bigint | null;
    mostRao: bigint | null;
    fitRao: bigint | null;
    maxRao: bigint | null;
} {
    const { availableRao, typedRao, planTotalFor } = input;
    if (availableRao === null) {
        return { strictRao: null, limitRao: null, mostRao: null, fitRao: null, maxRao: null };
    }
    const strictRao = planSellableRao(planTotalFor(typedRao), typedRao, availableRao);
    // Under the smallest call the plan sells nothing, and that is the minimum's fault, not the
    // stake's: the slider's own minimum check says it.
    const underMinimum =
        input.smallestCallRao !== undefined && typedRao > 0n && typedRao < input.smallestCallRao;
    if (!input.judged || underMinimum) {
        return {
            strictRao,
            limitRao: availableRao,
            mostRao: null,
            fitRao: null,
            maxRao: availableRao,
        };
    }
    // A smaller request can make the plan give less again (a tail falls under the smallest
    // call): walk down to the amount it sells whole. Each step is strictly smaller.
    const sellsWhole = (from: bigint) => {
        let amount = from;
        for (let step = 0; step < 8; step += 1) {
            const total = planTotalFor(amount);
            if (total >= amount) break;
            amount = total;
        }
        return amount;
    };
    const most = sellsWhole(availableRao);
    const fit =
        input.smallestCallRao !== undefined && strictRao !== null && strictRao < typedRao
            ? sellsWhole(typedRao < availableRao ? typedRao : availableRao)
            : 0n;
    return {
        strictRao,
        limitRao: strictRao,
        mostRao: most > 0n && most < availableRao ? most : null,
        fitRao: fit > 0n ? fit : null,
        maxRao: most > 0n ? most : availableRao,
    };
}

/** Full-limit reads live gross stake, so eligibility spends gross headroom sequentially. */
export function lockedBatchPlan(
    args: Parameters<typeof buildBatchEntries>[0],
    data: SourceLockData,
    sameSubnetMove: boolean
): SwapBatchPlan {
    const caps = sourceLockCaps(
        data,
        args.positions,
        args.netuid,
        sameSubnetMove,
        args.caps?.minEntryRao,
        args.caps?.sweepGuard
    );
    const plan = buildBatchEntries({ ...args, caps });
    let grossRunning = 0n;
    const available = data.availability.get(args.netuid)?.availableRao ?? 0n;
    return {
        ...plan,
        entries: plan.entries.map(entry => {
            const gross = args.positions.find(
                p => p.netuid === args.netuid && p.hotkey === entry.hotkey
            )!.alphaRao;
            grossRunning += gross;
            return {
                ...entry,
                fullExit:
                    !sameSubnetMove &&
                    entry.amountRao === gross &&
                    collateralForPair(data.collateral, args.netuid, entry.hotkey) === 0n &&
                    grossRunning <= available,
            };
        }),
    };
}

export interface SwapLockReader {
    getStakeInfoStrict(owner: string): Promise<HoldingStake[]>;
    getStakeLockSnapshot(
        owner: string,
        pairs: { netuid: number; hotkey: string }[]
    ): Promise<StakeLockSnapshot>;
}

/** Throws on any failed read. Unsupported/free sources make no reads. */
export async function recheckLockFigures(
    snapshot: SwapSnapshot,
    reader: SwapLockReader
): Promise<boolean> {
    if (snapshot.source.kind === 'freeTao' || !snapshot.lockPlan) return true;
    const netuid = snapshot.source.netuid;
    const frozen = snapshot.lockPlan;
    const stakes = await reader.getStakeInfoStrict(snapshot.address);
    const data = await reader.getStakeLockSnapshot(
        snapshot.address,
        stakes.filter(p => p.netuid === netuid)
    );
    // A feature that vanished after freezing is a changed review, never permission.
    if (data.kind === 'unsupported') return false;
    const prices = snapshot.sourcePriceRao == null ? {} : { [netuid]: snapshot.sourcePriceRao };
    const positionsFresh = valueHoldingPositions(stakes, prices);
    // The frozen selection is the contract: every frozen position must still stand, at its
    // frozen size (totals alone miss migrations hidden by an unchanged cap). The selection
    // itself is NOT re-derived here — the form's eligibility filters carry policy the plan
    // does not record (e.g. the recommended-validator exclusion), and a position that newly
    // became eligible endangers nothing: signing the frozen entries stays chain-valid.
    for (const old of frozen.positions) {
        const now = positionsFresh.find(p => p.netuid === netuid && p.hotkey === old.hotkey);
        if (!now || now.alphaRao !== old.alphaRao) return false;
    }
    const plan = lockedBatchPlan(
        {
            positions: [...frozen.positions],
            netuid,
            requestedRao: snapshot.amountRao,
            minStakeRao: frozen.minStakeRao,
            onlyHotkey: frozen.onlyHotkey,
            excludeHotkey: frozen.excludeHotkey,
            caps: {
                minEntryRao: frozen.minEntryRao,
                sweepGuard: sweepGuardFor(frozen.sweep, data),
            },
        },
        data,
        snapshot.dest.kind === 'netuid' && snapshot.dest.netuid === netuid
    );
    return (
        plan.actualTotalRao === snapshot.actualTotalRao &&
        plan.entries.length === snapshot.batchEntries.length &&
        plan.entries.every((entry, i) => {
            const old = snapshot.batchEntries[i];
            return (
                entry.hotkey === old.hotkey &&
                entry.amountRao === old.amountRao &&
                entry.fullExit === old.fullExit
            );
        })
    );
}
