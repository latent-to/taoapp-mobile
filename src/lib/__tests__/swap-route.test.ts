import { buildSwapRoute, getSwapRouteCapabilities, isMoveStakeRoute } from '../swap/route';
import { FREE_TAO_SIDE, netuidSide } from '../swap/sides';
import { ROOT_NETUID } from '../swap/types';

const HOTKEY_A = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
const HOTKEY_B = '5GTZtW11111111111111111111111111111111111111pkuX';

const callFor = (args: Parameters<typeof buildSwapRoute>[0]) => {
    const route = buildSwapRoute(args);
    return route === null ? null : getSwapRouteCapabilities(route).chainCall;
};

describe('chain call selection', () => {
    it('stakes into Root without a limit price', () => {
        expect(callFor({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) })).toBe('addStake');
    });

    it('stakes into a subnet with a limit price', () => {
        expect(callFor({ source: FREE_TAO_SIDE, dest: netuidSide(5) })).toBe('addStakeLimit');
    });

    it('unstakes Root without a limit price', () => {
        expect(callFor({ source: netuidSide(ROOT_NETUID), dest: FREE_TAO_SIDE })).toBe(
            'removeStake'
        );
    });

    it('unstakes part of a subnet position with a limit price', () => {
        expect(callFor({ source: netuidSide(5), dest: FREE_TAO_SIDE })).toBe('removeStakeLimit');
    });

    it('exits a subnet position in full through the full-limit call', () => {
        expect(callFor({ source: netuidSide(5), dest: FREE_TAO_SIDE, unstakeAll: true })).toBe(
            'removeStakeFullLimit'
        );
    });

    it('drains every position through the full-limit call as well', () => {
        expect(callFor({ source: netuidSide(5), dest: FREE_TAO_SIDE, allPositions: true })).toBe(
            'removeStakeFullLimit'
        );
    });

    it('swaps between subnets on the same validator', () => {
        expect(callFor({ source: netuidSide(5), dest: netuidSide(9) })).toBe('swapStakeLimit');
    });

    it('moves stake when the destination validator differs', () => {
        expect(
            callFor({
                source: netuidSide(5),
                dest: netuidSide(9),
                hotkey: HOTKEY_A,
                destHotkey: HOTKEY_B,
            })
        ).toBe('moveStake');
    });

    it('moves stake for a same-subnet validator change', () => {
        expect(
            callFor({
                source: netuidSide(5),
                dest: netuidSide(5),
                hotkey: HOTKEY_A,
                destHotkey: HOTKEY_B,
            })
        ).toBe('moveStake');
    });

    it('has no call for the same subnet on the same validator', () => {
        expect(callFor({ source: netuidSide(5), dest: netuidSide(5) })).toBeNull();
    });

    it('has no route for free TAO on both sides', () => {
        expect(buildSwapRoute({ source: FREE_TAO_SIDE, dest: FREE_TAO_SIDE })).toBeNull();
    });
});

describe('limit price and allow partial', () => {
    const capabilitiesFor = (args: Parameters<typeof buildSwapRoute>[0]) =>
        getSwapRouteCapabilities(buildSwapRoute(args)!);

    it('offers neither on Root, which has no pool', () => {
        const stake = capabilitiesFor({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) });
        expect(stake.supportsLimitPrice).toBe(false);
        expect(stake.supportsAllowPartial).toBe(false);
        expect(stake.priceProtection).toBe('not_applicable');
    });

    it('offers both on a subnet stake', () => {
        const stake = capabilitiesFor({ source: FREE_TAO_SIDE, dest: netuidSide(5) });
        expect(stake.supportsLimitPrice).toBe(true);
        expect(stake.supportsAllowPartial).toBe(true);
        expect(stake.priceProtection).toBe('required');
    });

    it('offers a limit price but no partial fill on a full exit', () => {
        const exit = capabilitiesFor({
            source: netuidSide(5),
            dest: FREE_TAO_SIDE,
            unstakeAll: true,
        });
        expect(exit.supportsLimitPrice).toBe(true);
        expect(exit.supportsAllowPartial).toBe(false);
    });

    it('marks a validator move across subnets as having no price protection at all', () => {
        const move = capabilitiesFor({
            source: netuidSide(5),
            dest: netuidSide(9),
            hotkey: HOTKEY_A,
            destHotkey: HOTKEY_B,
        });
        expect(move.supportsLimitPrice).toBe(false);
        expect(move.priceProtection).toBe('unavailable');
    });

    it('has nothing to protect on a validator move within one subnet, which crosses no pool', () => {
        const move = capabilitiesFor({
            source: netuidSide(5),
            dest: netuidSide(5),
            hotkey: HOTKEY_A,
            destHotkey: HOTKEY_B,
        });
        expect(move.chainCall).toBe('moveStake');
        expect(move.canMovePrice).toBe(false);
        expect(move.priceProtection).toBe('not_applicable');

        const allPositions = capabilitiesFor({
            source: netuidSide(5),
            dest: netuidSide(5),
            destHotkey: HOTKEY_B,
            allPositions: true,
        });
        expect(allPositions.chainCall).toBe('moveStake');
        expect(allPositions.priceProtection).toBe('not_applicable');
    });

    it('still warns on a validator move between Root and a subnet, which crosses a pool', () => {
        const move = capabilitiesFor({
            source: netuidSide(ROOT_NETUID),
            dest: netuidSide(5),
            hotkey: HOTKEY_A,
            destHotkey: HOTKEY_B,
        });
        expect(move.chainCall).toBe('moveStake');
        expect(move.priceProtection).toBe('unavailable');
    });

    it('guards a validator move across subnets where the runtime carries move_stake_limit', () => {
        const move = capabilitiesFor({
            source: netuidSide(5),
            dest: netuidSide(9),
            hotkey: HOTKEY_A,
            destHotkey: HOTKEY_B,
            moveStakeLimitAvailable: true,
        });
        expect(move.chainCall).toBe('moveStakeLimit');
        expect(move.supportsLimitPrice).toBe(true);
        expect(move.supportsAllowPartial).toBe(true);
        expect(move.priceProtection).toBe('required');

        // Root → subnet with a validator change crosses the destination pool: guarded too.
        const fromRoot = capabilitiesFor({
            source: netuidSide(ROOT_NETUID),
            dest: netuidSide(5),
            hotkey: HOTKEY_A,
            destHotkey: HOTKEY_B,
            moveStakeLimitAvailable: true,
        });
        expect(fromRoot.chainCall).toBe('moveStakeLimit');
        expect(fromRoot.priceProtection).toBe('required');
    });

    it('keeps the bare move within one subnet even on a runtime with the guarded call', () => {
        const move = capabilitiesFor({
            source: netuidSide(5),
            dest: netuidSide(5),
            hotkey: HOTKEY_A,
            destHotkey: HOTKEY_B,
            moveStakeLimitAvailable: true,
        });
        // No pool is crossed, so there is no price for a guard to hold.
        expect(move.chainCall).toBe('moveStake');
        expect(move.priceProtection).toBe('not_applicable');
    });

    it('does not offer allow-partial on a route that cannot honour it', () => {
        const root = buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) })!;
        expect(getSwapRouteCapabilities(root).supportsAllowPartial).toBe(false);
        const subnet = buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(5) })!;
        expect(getSwapRouteCapabilities(subnet).supportsAllowPartial).toBe(true);
    });
});

describe('canMovePrice', () => {
    it('is false for Root, which has no pool', () => {
        expect(
            getSwapRouteCapabilities(
                buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) })!
            ).canMovePrice
        ).toBe(false);
    });

    it('is true for a subnet stake', () => {
        expect(
            getSwapRouteCapabilities(
                buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(5) })!
            ).canMovePrice
        ).toBe(true);
    });

    it('is false when both sides are the same subnet', () => {
        expect(
            getSwapRouteCapabilities(
                buildSwapRoute({ source: netuidSide(5), dest: netuidSide(5) })!
            ).canMovePrice
        ).toBe(false);
    });

    it('is true across two different subnets', () => {
        expect(
            getSwapRouteCapabilities(
                buildSwapRoute({ source: netuidSide(5), dest: netuidSide(9) })!
            ).canMovePrice
        ).toBe(true);
    });
});

describe('isMoveStakeRoute', () => {
    it('only applies to swaps', () => {
        expect(isMoveStakeRoute('stake', HOTKEY_A, HOTKEY_B)).toBe(false);
        expect(isMoveStakeRoute('unstake', HOTKEY_A, HOTKEY_B)).toBe(false);
    });

    it('needs a destination validator to be set', () => {
        expect(isMoveStakeRoute('swap', HOTKEY_A, '')).toBe(false);
        expect(isMoveStakeRoute('swap', HOTKEY_A, '   ')).toBe(false);
    });

    it('is false when both validators match', () => {
        expect(isMoveStakeRoute('swap', HOTKEY_A, HOTKEY_A)).toBe(false);
    });

    it('is true when the destination validator differs', () => {
        expect(isMoveStakeRoute('swap', HOTKEY_A, HOTKEY_B)).toBe(true);
    });

    it('is true when the source validator is unknown but a destination is chosen', () => {
        expect(isMoveStakeRoute('swap', '', HOTKEY_B)).toBe(true);
    });
});
