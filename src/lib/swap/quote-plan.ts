/**
 * Which simulations a given route needs, decided before any network call is made.
 *
 * Root has no pool, so anything against it converts one-for-one and needs nothing from
 * the chain. A cross-subnet swap needs two calls, chained: alpha out of the source pool
 * into TAO, then that TAO into the destination pool.
 *
 * Keeping this a table rather than a branch inside the hook is what makes it testable —
 * the hook itself cannot be, since the repo has no React renderer in its test setup.
 */
import { RAO_PER_TAO } from './amount';
import type { SwapRoute } from './route';
import type { SpotPriceSource } from './spot-prices';
import { ROOT_NETUID } from './types';

export type QuotePlan =
    | { kind: 'unavailable' }
    /** Output equals input; no simulation, and no limit price to derive. */
    | { kind: 'identity' }
    /** At least one of the two legs is set. */
    | { kind: 'legs'; source: number | null; dest: number | null };

export function buildQuotePlan(route: SwapRoute | null): QuotePlan {
    if (route === null || route.selectedNetuid === null) return { kind: 'unavailable' };

    if (route.operation === 'stake') {
        return route.selectedNetuid === ROOT_NETUID
            ? { kind: 'identity' }
            : { kind: 'legs', source: null, dest: route.selectedNetuid };
    }

    if (route.operation === 'unstake') {
        return route.selectedNetuid === ROOT_NETUID
            ? { kind: 'identity' }
            : { kind: 'legs', source: route.selectedNetuid, dest: null };
    }

    if (route.destinationNetuid === null) return { kind: 'unavailable' };
    if (route.selectedNetuid === route.destinationNetuid) return { kind: 'identity' };

    const source = route.selectedNetuid === ROOT_NETUID ? null : route.selectedNetuid;
    const dest = route.destinationNetuid === ROOT_NETUID ? null : route.destinationNetuid;
    if (source === null && dest === null) return { kind: 'identity' };
    return { kind: 'legs', source, dest };
}

/** Price impact applies per leg, and only where a pool is actually traded against. */
export function quoteHasSourceImpact(plan: QuotePlan): boolean {
    return plan.kind === 'legs' && plan.source !== null;
}

export function quoteHasDestImpact(plan: QuotePlan): boolean {
    return plan.kind === 'legs' && plan.dest !== null;
}

/**
 * The spot price for each leg the plan actually trades against.
 *
 * Must be read from the plan, never from the route's fields: `stake` keeps its target
 * subnet in `selectedNetuid` and leaves `destinationNetuid` null, so pricing the buy leg
 * off `destinationNetuid` hands it a spot of 1 — the price of TAO against itself — and
 * every buy is measured, guarded and reversed against the wrong number.
 *
 * A `null` leg is the TAO side, which really is 1:1 — there is no pool on it.
 */
export function planLegPrices(
    plan: QuotePlan,
    prices: Readonly<Record<string, bigint>>
): { sourcePriceRao: bigint; destPriceRao: bigint } {
    // TAO rao per whole alpha; 0 where the leg has no price, which every caller refuses.
    const priceOf = (netuid: number | null): bigint => {
        if (netuid === null) return RAO_PER_TAO;
        const price = prices[String(netuid)];
        return price !== undefined && price > 0n ? price : 0n;
    };
    if (plan.kind !== 'legs') return { sourcePriceRao: RAO_PER_TAO, destPriceRao: RAO_PER_TAO };
    return { sourcePriceRao: priceOf(plan.source), destPriceRao: priceOf(plan.dest) };
}

/**
 * Whether every pool price this plan is measured against was read from the chain and is
 * still fresh. The limit price is built on those prices — the extension's correction
 * divides the simulated price by spot — so a spot from TAO.app or from an earlier read
 * does not merely shade the estimate: it moves the guard itself, and can let the trade
 * fill further from the pool's price than the slippage the user chose. The TAO side has
 * no pool, and Root's price is 1 by definition; both are always live.
 */
export function planPricesLive(
    plan: QuotePlan,
    sources: Readonly<Record<string, SpotPriceSource>>
): boolean {
    if (plan.kind !== 'legs') return true;
    return [plan.source, plan.dest].every(
        netuid => netuid === null || netuid === ROOT_NETUID || sources[String(netuid)] === 'live'
    );
}
