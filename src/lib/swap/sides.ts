/**
 * From/To side selection for the swap form.
 *
 * Ported from the browser extension's `stakeSides.ts`, minus the transfer, proxy and
 * multisig cases mobile does not have. Pure functions only — no React, no chain access.
 */
import {
    ROOT_NETUID,
    type SwapOperation,
    type SwapPositionLike,
    type SwapSide,
    type SwapSides,
} from './types';

export const FREE_TAO_SIDE: SwapSide = { kind: 'freeTao' };

/**
 * How the free, unstaked balance is named wherever it is listed as an asset — the Lite
 * wallet's holdings and the Swap token pickers both use this. "TAO" alone is the ticker
 * beside a figure; the asset itself has one name, so the two pickers cannot disagree.
 */
export const FREE_TAO_LABEL = 'Available TAO';

export function netuidSide(netuid: number): SwapSide {
    return { kind: 'netuid', netuid };
}

export function sidesEqual(a: SwapSide, b: SwapSide): boolean {
    if (a.kind !== b.kind) return false;
    if (a.kind === 'freeTao') return true;
    return a.netuid === (b as { kind: 'netuid'; netuid: number }).netuid;
}

/** The operation is a function of the pair; `null` means the pair is not a valid operation. */
export function deriveOperation(source: SwapSide, dest: SwapSide): SwapOperation | null {
    if (source.kind === 'freeTao' && dest.kind === 'netuid') return 'stake';
    if (source.kind === 'netuid' && dest.kind === 'freeTao') return 'unstake';
    if (source.kind === 'netuid' && dest.kind === 'netuid') return 'swap';
    return null;
}

export function getSourceNetuid(source: SwapSide): number | null {
    return source.kind === 'netuid' ? source.netuid : null;
}

export function getDestNetuid(dest: SwapSide): number | null {
    return dest.kind === 'netuid' ? dest.netuid : null;
}

/** The two ways into a position from anywhere it is shown: buy into it, or sell out of it. */
export type TradeDirection = 'buy' | 'sell';

/** What the two ways are called, on every button and swipe that offers them. */
export const TRADE_ACTION_LABELS: Record<TradeDirection, string> = { buy: 'Buy', sell: 'Sell' };

/**
 * The swap that buys into or sells out of a subnet: Available TAO on one side, the subnet on
 * the other. The one pair every Buy and Sell opens — the position sheet, the subnet page and
 * the wallet's swipes alike.
 */
export function tradeSides(netuid: number, direction: TradeDirection): SwapSides {
    return direction === 'buy'
        ? { source: FREE_TAO_SIDE, dest: netuidSide(netuid) }
        : { source: netuidSide(netuid), dest: FREE_TAO_SIDE };
}

/** Opening without a prefill, and the fallback when a prefilled side has nothing behind it. */
export function defaultSides(): SwapSides {
    return { source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) };
}

/**
 * Apply a token choice to one side.
 * Free TAO cannot sit on both sides, so choosing it displaces the other side with the
 * value being replaced. The same netuid on both sides is allowed — that is a validator
 * move (`moveStake`), not a mistake.
 */
export function applySideSelection(
    sides: SwapSides,
    which: 'source' | 'dest',
    next: SwapSide
): SwapSides {
    if (which === 'source' && sidesEqual(sides.source, next)) return sides;
    if (which === 'dest' && sidesEqual(sides.dest, next)) return sides;

    let { source, dest } = sides;
    if (which === 'source') {
        const displaced = source;
        source = next;
        if (sidesEqual(source, dest) && source.kind === 'freeTao') dest = displaced;
    } else {
        const displaced = dest;
        dest = next;
        if (sidesEqual(source, dest) && dest.kind === 'freeTao') source = displaced;
    }
    return { source, dest };
}

export function flipSides(source: SwapSide, dest: SwapSide): SwapSides {
    return { source: dest, dest: source };
}

function sideHasSourceLiquidity(
    side: SwapSide,
    positions: readonly SwapPositionLike[],
    hasFreeTao: boolean
): boolean {
    if (side.kind === 'freeTao') return hasFreeTao;
    return positions.some(position => position.netuid === side.netuid && position.stake > 0);
}

/**
 * Netuids the account holds, largest aggregated stake first.
 * Non-positive aggregates are dropped so every netuid returned here also passes
 * `sideHasSourceLiquidity` — otherwise the flip could propose a From it just rejected.
 */
function positionNetuidsByStakeDesc(positions: readonly SwapPositionLike[]): number[] {
    const byStake = new Map<number, number>();
    for (const position of positions) {
        byStake.set(position.netuid, (byStake.get(position.netuid) ?? 0) + position.stake);
    }
    return [...byStake.entries()]
        .filter(([, stake]) => stake > 0)
        .sort((a, b) => b[1] - a[1] || a[0] - b[0])
        .map(([netuid]) => netuid);
}

export function largestPositionNetuid(positions: readonly SwapPositionLike[]): number | null {
    return positionNetuidsByStakeDesc(positions)[0] ?? null;
}

function destForFlipCandidate(
    from: SwapSide,
    previousSource: SwapSide,
    previousDest: SwapSide
): SwapSide {
    let to = previousSource;
    if (sidesEqual(from, to) && from.kind === 'freeTao') {
        to = previousDest.kind === 'netuid' ? previousDest : netuidSide(ROOT_NETUID);
    }
    return to;
}

/**
 * Flip the two sides. A plain reverse often lands on a From the account cannot fund, so
 * fall back to the largest position (then free TAO) rather than leaving the form in a
 * state whose only outcome is an insufficient-balance error. Returns the current sides
 * unchanged when no viable flip exists.
 */
export function smartFlipSides(args: {
    source: SwapSide;
    dest: SwapSide;
    positions: readonly SwapPositionLike[];
    hasFreeTao: boolean;
}): SwapSides {
    const { source, dest, positions, hasFreeTao } = args;
    const naive = flipSides(source, dest);
    if (sideHasSourceLiquidity(naive.source, positions, hasFreeTao)) return naive;

    const candidates: SwapSide[] = positionNetuidsByStakeDesc(positions).map(netuidSide);
    if (hasFreeTao) candidates.push(FREE_TAO_SIDE);

    for (const from of candidates) {
        const to = destForFlipCandidate(from, source, dest);
        if (deriveOperation(from, to) === null) continue;
        if (sidesEqual(from, source) && sidesEqual(to, dest)) continue;
        return { source: from, dest: to };
    }

    return { source, dest };
}

/**
 * After the account's positions settle, drop a From the account cannot fund.
 *
 * A prefilled From is left alone: it came from a screen that named the subnet, and
 * positions can be empty or stale for a moment after a wallet switch. Returns `null`
 * when nothing should change.
 */
export function reconcileSidesAfterPositions(args: {
    source: SwapSide;
    dest: SwapSide;
    positions: readonly SwapPositionLike[];
    /** False until the first positions fetch for the current account settles. */
    positionsLoaded: boolean;
    /** True when the form was opened with an explicit From. */
    hadPrefill: boolean;
}): SwapSides | null {
    if (!args.positionsLoaded) return null;
    if (args.hadPrefill) return null;
    if (args.source.kind !== 'netuid') return null;
    const netuid = args.source.netuid;
    if (args.positions.some(position => position.netuid === netuid && position.stake > 0))
        return null;
    return defaultSides();
}
