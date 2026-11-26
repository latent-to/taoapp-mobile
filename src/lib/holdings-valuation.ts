/**
 * What an account's holdings are worth, one way for every screen that shows it: the wallet,
 * the position sheet, the watch and the swap form read the same figures from here.
 *
 * Everything is rao. A position is worth its alpha at the spot price, floored — a holding's
 * worth is a balance and never reads more than is held (AGENTS.md, the amount invariant). A
 * subnet's worth is its whole alpha at that price, floored once, exactly as the swap pickers
 * show it; a share of the wallet is an estimate and rounds to the nearest tenth of a percent.
 */
import { RAO_PER_TAO } from './swap/amount';
import { isDustPosition, type SwapPositionEntry } from './swap/positions';
import type { SpotPrices } from './swap/spot-prices';
import { ROOT_NETUID } from './swap/types';

/**
 * Display floor for when the chain's own threshold (`SubtensorModule.InitialMinStake`)
 * is not known yet or reads as zero: the dust rule never goes without a floor, so dust
 * cannot flash in while the constant loads and vanish a beat later.
 */
export const MIN_VISIBLE_STAKE_RAO = 2_000_000n;

/** The display threshold: the chain's own minimum, or the floor while it is unknown. */
function visibleStakeThresholdRao(minStakeRao: bigint | null): bigint {
    return minStakeRao !== null && minStakeRao > 0n ? minStakeRao : MIN_VISIBLE_STAKE_RAO;
}

/**
 * A holding too small to act on, by the same worth rule the swap uses (`isDustPosition`):
 * its TAO value is below the chain's minimum stake. Two deliberate differences for display:
 * the threshold always has a floor (see above), and the rule still never dismisses what it
 * cannot value — an unpriced holding is not a small one. Dust stays in every total and in
 * `positions`; it only leaves the rows a screen draws.
 */
export function isDustHolding(
    holding: { readonly alphaRao: bigint; readonly taoValueRao: bigint | null },
    minStakeRao: bigint | null
): boolean {
    return isDustPosition(holding, visibleStakeThresholdRao(minStakeRao));
}

/** Splits valued holdings into the rows a screen draws and the dust it keeps off them. */
export function splitDustHoldings<
    T extends { readonly alphaRao: bigint; readonly taoValueRao: bigint | null },
>(valued: readonly T[], minStakeRao: bigint | null): { visible: T[]; dust: T[] } {
    const visible: T[] = [];
    const dust: T[] = [];
    for (const item of valued) {
        (isDustHolding(item, minStakeRao) ? dust : visible).push(item);
    }
    return { visible, dust };
}

/**
 * The positions whose SUBNET is worth drawing: dust is judged on the subnet's whole
 * holding, exactly as the wallet rows judge it, so a subnet two half-dust positions add
 * up to is "held" everywhere at once — the wallet, the swap pickers and the sides. Any
 * unpriced position makes its subnet unjudgeable, and unjudgeable is kept.
 */
export function visibleSubnetPositions(
    positions: readonly SwapPositionEntry[],
    minStakeRao: bigint | null
): SwapPositionEntry[] {
    const bySubnet = new Map<number, { alphaRao: bigint; taoValueRao: bigint | null }>();
    for (const position of positions) {
        const held = bySubnet.get(position.netuid);
        bySubnet.set(
            position.netuid,
            held
                ? {
                      alphaRao: held.alphaRao + position.alphaRao,
                      taoValueRao:
                          held.taoValueRao === null || position.taoValueRao === null
                              ? null
                              : held.taoValueRao + position.taoValueRao,
                  }
                : { alphaRao: position.alphaRao, taoValueRao: position.taoValueRao }
        );
    }
    const dusty = new Set<number>();
    for (const [netuid, held] of bySubnet) {
        if (isDustHolding(held, minStakeRao)) dusty.add(netuid);
    }
    return positions.filter(position => !dusty.has(position.netuid));
}

/** One (netuid, hotkey) stake as the chain reports it. */
export interface HoldingStake {
    readonly netuid: number;
    readonly hotkey: string;
    readonly stakeRao: bigint;
}

/** TAO rao per whole alpha on a subnet, or undefined when there is no usable price. */
function subnetPriceRao(
    netuid: number,
    pricesRao: Readonly<Record<string, bigint>>
): bigint | undefined {
    if (netuid === ROOT_NETUID) return RAO_PER_TAO;
    const price = pricesRao[String(netuid)];
    return price !== undefined && price > 0n ? price : undefined;
}

/**
 * Every stake as a valued position, one for one and in the order given: no merging, no
 * filtering — the swap's batch planner and dust rule read these as they are. An unpriced
 * holding's worth is unknown (null), which is not the same as nothing.
 */
export function valueHoldingPositions(
    stakes: readonly HoldingStake[],
    pricesRao: Readonly<Record<string, bigint>>
): SwapPositionEntry[] {
    return stakes.map(stake => {
        const priceRao = subnetPriceRao(stake.netuid, pricesRao);
        return {
            netuid: stake.netuid,
            hotkey: stake.hotkey,
            alphaRao: stake.stakeRao,
            taoValueRao: priceRao === undefined ? null : (stake.stakeRao * priceRao) / RAO_PER_TAO,
        };
    });
}

/** A subnet's holding across every validator it is staked with. */
export interface HoldingSubnet {
    readonly netuid: number;
    readonly alphaRao: bigint;
    /** Null when the subnet has no price. */
    readonly taoValueRao: bigint | null;
    /** Percent of the wallet to one decimal ("12.3"), or null without an honest total. */
    readonly share: string | null;
    readonly positions: readonly SwapPositionEntry[];
}

export interface HoldingsValuation {
    /** Every stake valued, in the order given — dust included. */
    readonly positions: readonly SwapPositionEntry[];
    /** One row per subnet worth drawing, in the order each first appears. */
    readonly subnets: readonly HoldingSubnet[];
    /** Subnets held but too small to draw (see `isDustHolding`); counted in every total. */
    readonly dustSubnets: readonly HoldingSubnet[];
    readonly freeTaoShare: string | null;
    /**
     * The root baskets as a holding: what claiming them would pay. Null while they could
     * not be read — and then, like an unpriced holding, there is no honest total.
     */
    readonly basket: { readonly valueRao: bigint; readonly share: string | null } | null;
    /** Free TAO plus every holding with a price, the baskets included when read. */
    readonly knownRao: bigint;
    /**
     * The whole wallet, or null while any holding has no price — dust included: an
     * unpriced crumb nulls the total exactly as any unpriced holding always has.
     */
    readonly totalRao: bigint | null;
    /**
     * When the prices behind the valuation were read: the oldest source actually used. The
     * wallet's own read time when no alpha needed a price (free TAO and Root only).
     * Dust participates: its price is a source like any other.
     */
    readonly pricesObservedAt: number | null;
}

/** A part of a whole as a percent to the nearest tenth, or null when there is no whole. */
function sharePercent(part: bigint, whole: bigint | null): string | null {
    if (whole === null || whole <= 0n) return null;
    const tenths = (part * 2000n + whole) / (2n * whole);
    return `${tenths / 10n}.${tenths % 10n}`;
}

export function valueHoldings(input: {
    readonly unstakedRao: bigint;
    readonly stakes: readonly HoldingStake[];
    /** What the root baskets would pay on a claim; null when they could not be read. */
    readonly basketRao: bigint | null;
    readonly spot: SpotPrices;
    /** The chain's minimum stake; null falls back to `MIN_VISIBLE_STAKE_RAO` for display. */
    readonly minStakeRao: bigint | null;
    readonly chainPricesObservedAt: number | null;
    readonly screenerObservedAt: number | null;
    readonly walletObservedAt: number | null;
}): HoldingsValuation {
    const positions = valueHoldingPositions(input.stakes, input.spot.rao);

    const bySubnet = new Map<number, SwapPositionEntry[]>();
    for (const position of positions) {
        const group = bySubnet.get(position.netuid);
        if (group) group.push(position);
        else bySubnet.set(position.netuid, [position]);
    }

    let knownRao = input.unstakedRao + (input.basketRao ?? 0n);
    // Unread baskets are a holding of unknown worth: no total, exactly as for an unpriced one.
    let unpriced = input.basketRao === null;
    let pricesObservedAt: number | null | undefined;
    const rows: Omit<HoldingSubnet, 'share'>[] = [];
    for (const [netuid, group] of bySubnet) {
        const alphaRao = group.reduce((sum, position) => sum + position.alphaRao, 0n);
        const priceRao = subnetPriceRao(netuid, input.spot.rao);
        const taoValueRao = priceRao === undefined ? null : (alphaRao * priceRao) / RAO_PER_TAO;
        // Nothing held needs no price: only alpha that is there and unpriced leaves no total.
        if (taoValueRao !== null) knownRao += taoValueRao;
        else if (alphaRao > 0n) unpriced = true;
        // Root is one for one by definition: no price was read for it.
        if (netuid !== ROOT_NETUID && priceRao !== undefined && alphaRao > 0n) {
            const source = input.spot.source[String(netuid)];
            // A price of unknown origin has no known read time.
            const observedAt =
                source === 'backend'
                    ? input.screenerObservedAt
                    : source === 'live' || source === 'previous'
                      ? input.chainPricesObservedAt
                      : null;
            pricesObservedAt =
                pricesObservedAt === null || observedAt === null
                    ? null
                    : pricesObservedAt === undefined
                      ? observedAt
                      : Math.min(pricesObservedAt, observedAt);
        }
        rows.push({ netuid, alphaRao, taoValueRao, positions: group });
    }

    const totalRao = unpriced ? null : knownRao;
    // Dust is classified on the subnet's whole holding; the totals above already counted
    // it, so the sum of the drawn rows' shares may undershoot 100% by the dust's worth.
    const { visible, dust } = splitDustHoldings(
        rows.map(row => ({
            ...row,
            share: row.taoValueRao === null ? null : sharePercent(row.taoValueRao, totalRao),
        })),
        input.minStakeRao
    );
    return {
        positions,
        subnets: visible,
        dustSubnets: dust,
        freeTaoShare: sharePercent(input.unstakedRao, totalRao),
        basket:
            input.basketRao === null
                ? null
                : { valueRao: input.basketRao, share: sharePercent(input.basketRao, totalRao) },
        knownRao,
        totalRao,
        pricesObservedAt:
            pricesObservedAt === undefined ? input.walletObservedAt : pricesObservedAt,
    };
}
