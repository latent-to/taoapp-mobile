/**
 * Which chain call a pair of sides resolves to, and what that call supports.
 *
 * Ported from the extension's `staking-transaction-routes.ts`, narrowed to the routes
 * mobile can execute: no `transferStake`, no proxy, no relay fee compensation.
 *
 * The one rule worth restating: Root (netuid 0) has no AMM pool, so routes that touch it
 * on the priced side carry no limit price and cannot move a price.
 */
import { deriveOperation, getDestNetuid, getSourceNetuid } from './sides';
import { ROOT_NETUID, type SwapChainCall, type SwapOperation, type SwapSide } from './types';

export interface SwapRoute {
    operation: SwapOperation;
    selectedNetuid: number | null;
    destinationNetuid: number | null;
    /** Exiting the whole position, or draining several positions at once. */
    unstakeAll: boolean;
    allPositions: boolean;
    /** A destination validator different from the source one forces a stake move. */
    usesMoveStake: boolean;
    /**
     * This runtime carries `move_stake_limit` (Finney does), so a cross-subnet move
     * trades under the same ratio guard as `swap_stake_limit`. False routes the move
     * through the bare, unguarded `move_stake` — the pre-149 world.
     */
    protectedMoves: boolean;
}

export interface SwapRouteCapabilities {
    chainCall: SwapChainCall | null;
    supportsLimitPrice: boolean;
    supportsAllowPartial: boolean;
    /** The call trades against an AMM pool, so MEV protection is meaningful. */
    canMovePrice: boolean;
    /**
     * `unavailable` is the case the user must be warned about: a trade that crosses a pool
     * with no price guard. A route that touches no pool has nothing to guard.
     */
    priceProtection: 'required' | 'not_applicable' | 'unavailable';
}

/**
 * A different destination validator means `moveStake`, which carries no limit price —
 * unprotected where it crosses subnets, and with nothing to protect within one.
 */
export function isMoveStakeRoute(
    operation: SwapOperation,
    hotkey: string,
    destHotkey: string
): boolean {
    if (operation !== 'swap') return false;
    const destination = destHotkey.trim();
    if (!destination) return false;
    const source = hotkey.trim();
    return !source || destination !== source;
}

export function buildSwapRoute(args: {
    source: SwapSide;
    dest: SwapSide;
    hotkey?: string;
    destHotkey?: string;
    unstakeAll?: boolean;
    allPositions?: boolean;
    /** The runtime has `move_stake_limit`; defaults closed, the legacy unguarded world. */
    moveStakeLimitAvailable?: boolean;
}): SwapRoute | null {
    const operation = deriveOperation(args.source, args.dest);
    if (operation === null) return null;

    return {
        operation,
        selectedNetuid:
            operation === 'stake' ? getDestNetuid(args.dest) : getSourceNetuid(args.source),
        destinationNetuid: operation === 'swap' ? getDestNetuid(args.dest) : null,
        unstakeAll: operation === 'unstake' ? Boolean(args.unstakeAll) : false,
        allPositions: operation === 'stake' ? false : Boolean(args.allPositions),
        usesMoveStake: isMoveStakeRoute(operation, args.hotkey ?? '', args.destHotkey ?? ''),
        protectedMoves: Boolean(args.moveStakeLimitAvailable),
    };
}

function resolveChainCall(route: SwapRoute): SwapChainCall | null {
    if (route.selectedNetuid === null) return null;

    if (route.operation === 'stake') {
        return route.selectedNetuid === ROOT_NETUID ? 'addStake' : 'addStakeLimit';
    }

    if (route.operation === 'unstake') {
        if (route.selectedNetuid === ROOT_NETUID) return 'removeStake';
        return route.unstakeAll || route.allPositions ? 'removeStakeFullLimit' : 'removeStakeLimit';
    }

    if (route.usesMoveStake) {
        // Within one subnet the move crosses no pool, so the bare call is the whole
        // story. Across subnets it trades both pools, and a runtime with call 149
        // guards that trade exactly as swap_stake_limit does.
        const crossesSubnets =
            route.destinationNetuid !== null && route.destinationNetuid !== route.selectedNetuid;
        return crossesSubnets && route.protectedMoves ? 'moveStakeLimit' : 'moveStake';
    }
    if (route.destinationNetuid === null) return null;
    return route.selectedNetuid === route.destinationNetuid ? null : 'swapStakeLimit';
}

/** True when the route trades against an AMM pool and can therefore move a price. */
function routeCanMovePrice(route: SwapRoute): boolean {
    if (route.selectedNetuid === null) return false;
    if (route.operation === 'stake' || route.operation === 'unstake') {
        return route.selectedNetuid !== ROOT_NETUID;
    }
    if (route.destinationNetuid === null) return false;
    return route.selectedNetuid !== route.destinationNetuid;
}

export function getSwapRouteCapabilities(route: SwapRoute): SwapRouteCapabilities {
    const chainCall = resolveChainCall(route);
    const supportsLimitPrice =
        chainCall === 'addStakeLimit' ||
        chainCall === 'removeStakeLimit' ||
        chainCall === 'removeStakeFullLimit' ||
        chainCall === 'swapStakeLimit' ||
        chainCall === 'moveStakeLimit';
    const supportsAllowPartial =
        chainCall === 'addStakeLimit' ||
        chainCall === 'removeStakeLimit' ||
        chainCall === 'swapStakeLimit' ||
        chainCall === 'moveStakeLimit';
    const canMovePrice = routeCanMovePrice(route);

    return {
        chainCall,
        supportsLimitPrice,
        supportsAllowPartial,
        canMovePrice,
        // A move within one subnet stays in the same pool and trades against nothing, so
        // there is no price for a guard to hold and nothing to warn about.
        priceProtection: supportsLimitPrice
            ? 'required'
            : chainCall === 'moveStake' && canMovePrice
              ? 'unavailable'
              : 'not_applicable',
    };
}

export function routeSupportsLimitPrice(route: SwapRoute): boolean {
    return getSwapRouteCapabilities(route).supportsLimitPrice;
}
