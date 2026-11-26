import {
    buildQuotePlan,
    planLegPrices,
    planPricesLive,
    quoteHasDestImpact,
    quoteHasSourceImpact,
} from '../swap/quote-plan';
import { buildSwapRoute } from '../swap/route';
import { FREE_TAO_SIDE, netuidSide } from '../swap/sides';
import { ROOT_NETUID } from '../swap/types';

const planFor = (args: Parameters<typeof buildSwapRoute>[0]) =>
    buildQuotePlan(buildSwapRoute(args));

describe('buildQuotePlan', () => {
    it('needs nothing from the chain for Root, which has no pool', () => {
        expect(planFor({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) })).toEqual({
            kind: 'identity',
        });
        expect(planFor({ source: netuidSide(ROOT_NETUID), dest: FREE_TAO_SIDE })).toEqual({
            kind: 'identity',
        });
    });

    it('simulates the destination pool when staking into a subnet', () => {
        expect(planFor({ source: FREE_TAO_SIDE, dest: netuidSide(5) })).toEqual({
            kind: 'legs',
            source: null,
            dest: 5,
        });
    });

    it('simulates the source pool when selling a subnet', () => {
        expect(planFor({ source: netuidSide(5), dest: FREE_TAO_SIDE })).toEqual({
            kind: 'legs',
            source: 5,
            dest: null,
        });
    });

    it('simulates both pools for a cross-subnet swap', () => {
        expect(planFor({ source: netuidSide(5), dest: netuidSide(9) })).toEqual({
            kind: 'legs',
            source: 5,
            dest: 9,
        });
    });

    it('drops the Root leg when swapping out of Root', () => {
        expect(planFor({ source: netuidSide(ROOT_NETUID), dest: netuidSide(9) })).toEqual({
            kind: 'legs',
            source: null,
            dest: 9,
        });
    });

    it('drops the Root leg when swapping into Root', () => {
        expect(planFor({ source: netuidSide(5), dest: netuidSide(ROOT_NETUID) })).toEqual({
            kind: 'legs',
            source: 5,
            dest: null,
        });
    });

    it('needs nothing for the same subnet on both sides', () => {
        expect(planFor({ source: netuidSide(5), dest: netuidSide(5) })).toEqual({
            kind: 'identity',
        });
    });

    it('has nothing to quote without a route', () => {
        expect(buildQuotePlan(null)).toEqual({ kind: 'unavailable' });
    });
});

describe('per-leg price impact', () => {
    it('reports impact only where a pool is traded against', () => {
        const stake = planFor({ source: FREE_TAO_SIDE, dest: netuidSide(5) });
        expect(quoteHasSourceImpact(stake)).toBe(false);
        expect(quoteHasDestImpact(stake)).toBe(true);

        const sell = planFor({ source: netuidSide(5), dest: FREE_TAO_SIDE });
        expect(quoteHasSourceImpact(sell)).toBe(true);
        expect(quoteHasDestImpact(sell)).toBe(false);

        const swap = planFor({ source: netuidSide(5), dest: netuidSide(9) });
        expect(quoteHasSourceImpact(swap)).toBe(true);
        expect(quoteHasDestImpact(swap)).toBe(true);
    });

    it('reports no impact at all for an identity conversion', () => {
        const identity = planFor({ source: FREE_TAO_SIDE, dest: netuidSide(ROOT_NETUID) });
        expect(quoteHasSourceImpact(identity)).toBe(false);
        expect(quoteHasDestImpact(identity)).toBe(false);
    });
});

describe('planLegPrices', () => {
    const prices = { '0': 1_000_000_000n, '1': 7_796_000n, '51': 81_431_400n };

    it('prices a buy against the subnet being bought', () => {
        // `stake` keeps its target in `selectedNetuid` and leaves `destinationNetuid` null,
        // so reading the destination from the wrong field gives the buy leg a spot of 1:
        // a wildly wrong price impact and a limit price far too low.
        const plan = buildQuotePlan(
            buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(1) })!
        );
        expect(planLegPrices(plan, prices)).toEqual({
            sourcePriceRao: 1_000_000_000n,
            destPriceRao: 7_796_000n,
        });
    });

    it('prices a sell against the subnet being sold', () => {
        const plan = buildQuotePlan(
            buildSwapRoute({ source: netuidSide(1), dest: FREE_TAO_SIDE })!
        );
        expect(planLegPrices(plan, prices)).toEqual({
            sourcePriceRao: 7_796_000n,
            destPriceRao: 1_000_000_000n,
        });
    });

    it('prices both pools of a cross-subnet swap', () => {
        const plan = buildQuotePlan(
            buildSwapRoute({ source: netuidSide(1), dest: netuidSide(51) })!
        );
        expect(planLegPrices(plan, prices)).toEqual({
            sourcePriceRao: 7_796_000n,
            destPriceRao: 81_431_400n,
        });
    });

    it('treats the Root side of a swap as 1:1, because it has no pool', () => {
        const plan = buildQuotePlan(
            buildSwapRoute({ source: netuidSide(0), dest: netuidSide(51) })!
        );
        expect(planLegPrices(plan, prices)).toEqual({
            sourcePriceRao: 1_000_000_000n,
            destPriceRao: 81_431_400n,
        });
    });

    it('reports a missing price as zero, so the caller can refuse to quote', () => {
        // Zero is the "unknown" signal the CTA already blocks on; 1 would be a lie.
        const plan = buildQuotePlan(
            buildSwapRoute({ source: FREE_TAO_SIDE, dest: netuidSide(99) })!
        );
        expect(planLegPrices(plan, prices).destPriceRao).toBe(0n);
    });
});

describe('planPricesLive: the limit is built on live pool prices only', () => {
    it('holds a leg whose price came from TAO.app or an earlier read', () => {
        const plan = { kind: 'legs', source: 5, dest: 7 } as const;
        expect(planPricesLive(plan, { '5': 'live', '7': 'live' })).toBe(true);
        expect(planPricesLive(plan, { '5': 'live', '7': 'backend' })).toBe(false);
        expect(planPricesLive(plan, { '5': 'previous', '7': 'live' })).toBe(false);
        expect(planPricesLive(plan, { '5': 'live' })).toBe(false);
    });

    it('never holds the TAO side, Root, or a trade with no pool', () => {
        expect(planPricesLive({ kind: 'legs', source: null, dest: 0 }, {})).toBe(true);
        expect(planPricesLive({ kind: 'legs', source: null, dest: 3 }, { '3': 'live' })).toBe(true);
        expect(planPricesLive({ kind: 'identity' }, {})).toBe(true);
        expect(planPricesLive({ kind: 'unavailable' }, {})).toBe(true);
    });
});
