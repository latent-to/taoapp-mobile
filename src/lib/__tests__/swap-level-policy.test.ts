import {
    SIMPLE_SWAP_CHOICES,
    destinationValidatorOffered,
    simpleLeavesDestinationUnnamed,
    gearHasControls,
    pickerHiddenNetuid,
    swapGearControls,
    resolveSwapChoices,
    sameSubnetSourceExclusion,
    simpleSameSubnetPairOffered,
    swapPairOffered,
    type SwapChoices,
} from '../swap/level-policy';
import { FREE_TAO_SIDE, netuidSide } from '../swap/sides';
import { TAO_APP_VALIDATOR, type RecommendedValidator } from '../swap/validators';
import type { SwapOperation } from '../swap/types';
import { createInitialSwapState } from '../swap/reducer';

const advancedPicks: SwapChoices = {
    useAllPositions: false,
    useRecommendedValidator: false,
    allowPartial: true,
};

describe('resolveSwapChoices', () => {
    it('lets Simple decide: every position, TAOApp, no partial fill', () => {
        expect(SIMPLE_SWAP_CHOICES).toEqual({
            useAllPositions: true,
            useRecommendedValidator: true,
            allowPartial: false,
        });
        expect(resolveSwapChoices('lite', advancedPicks)).toEqual(SIMPLE_SWAP_CHOICES);
    });

    it('hands Advanced exactly what the user chose', () => {
        expect(resolveSwapChoices('pro', advancedPicks)).toBe(advancedPicks);
    });

    it('keeps an Advanced choice for the way back instead of erasing it', () => {
        // Pro → Lite → Pro over the same form state: Simple lays its values over the
        // choice, it does not overwrite it.
        expect(resolveSwapChoices('lite', advancedPicks)).toEqual(SIMPLE_SWAP_CHOICES);
        expect(resolveSwapChoices('pro', advancedPicks)).toEqual(advancedPicks);
    });

    it('starts Advanced on the form defaults', () => {
        const state = createInitialSwapState();
        expect(
            resolveSwapChoices('pro', {
                useAllPositions: state.useAllPositions,
                useRecommendedValidator: state.useRecommendedValidator,
                allowPartial: state.allowPartial,
            })
        ).toEqual({ useAllPositions: true, useRecommendedValidator: true, allowPartial: false });
    });
});

const OTHER = '5Other';
const held = (netuid: number, hotkey: string, alphaRao: bigint) => ({ netuid, hotkey, alphaRao });

describe('Simple and a move within one subnet', () => {
    it('hides the subnet when its stake sits only on TAOApp', () => {
        expect(
            simpleSameSubnetPairOffered([held(5, TAO_APP_VALIDATOR, 10n)], 5, TAO_APP_VALIDATOR)
        ).toBe(false);
    });

    it('hides the subnet when nothing is staked there at all', () => {
        expect(simpleSameSubnetPairOffered([held(9, OTHER, 10n)], 5, TAO_APP_VALIDATOR)).toBe(
            false
        );
    });

    it('shows it when another validator holds stake there', () => {
        expect(
            simpleSameSubnetPairOffered(
                [held(5, TAO_APP_VALIDATOR, 10n), held(5, OTHER, 3n)],
                5,
                TAO_APP_VALIDATOR
            )
        ).toBe(true);
    });

    it('shows it for a position too small to trade — the form says why it cannot go', () => {
        // Dust is a TAO-value judgement; any positive alpha keeps the pair on offer.
        expect(simpleSameSubnetPairOffered([held(5, OTHER, 1n)], 5, TAO_APP_VALIDATOR)).toBe(true);
        expect(simpleSameSubnetPairOffered([held(5, OTHER, 0n)], 5, TAO_APP_VALIDATOR)).toBe(false);
    });

    it('leaves the subnet out of the opposite picker only, in both directions', () => {
        const onlyTaoApp = [held(5, TAO_APP_VALIDATOR, 10n)];
        const fromFive = { source: netuidSide(5), dest: FREE_TAO_SIDE };
        const intoFive = { source: FREE_TAO_SIDE, dest: netuidSide(5) };
        expect(pickerHiddenNetuid('lite', 'dest', fromFive, onlyTaoApp, TAO_APP_VALIDATOR)).toBe(5);
        expect(pickerHiddenNetuid('lite', 'source', intoFive, onlyTaoApp, TAO_APP_VALIDATOR)).toBe(
            5
        );
        // Available TAO on the other side leaves nothing to hide.
        expect(
            pickerHiddenNetuid('lite', 'source', fromFive, onlyTaoApp, TAO_APP_VALIDATOR)
        ).toBeNull();
    });

    it('hides nothing in Advanced, where both ends are the user’s', () => {
        const onlyTaoApp = [held(5, TAO_APP_VALIDATOR, 10n)];
        const fromFive = { source: netuidSide(5), dest: FREE_TAO_SIDE };
        expect(
            pickerHiddenNetuid('pro', 'dest', fromFive, onlyTaoApp, TAO_APP_VALIDATOR)
        ).toBeNull();
        expect(
            swapPairOffered(
                'pro',
                { source: netuidSide(5), dest: netuidSide(5) },
                onlyTaoApp,
                TAO_APP_VALIDATOR
            )
        ).toBe(true);
    });

    it('refuses a pair Simple does not offer, e.g. one left over from Advanced', () => {
        const pair = { source: netuidSide(5), dest: netuidSide(5) };
        expect(
            swapPairOffered('lite', pair, [held(5, TAO_APP_VALIDATOR, 10n)], TAO_APP_VALIDATOR)
        ).toBe(false);
        expect(swapPairOffered('lite', pair, [held(5, OTHER, 10n)], TAO_APP_VALIDATOR)).toBe(true);
        expect(
            swapPairOffered(
                'lite',
                { source: netuidSide(5), dest: netuidSide(9) },
                [],
                TAO_APP_VALIDATOR
            )
        ).toBe(true);
    });

    it('never draws a Simple same-subnet move from TAOApp, where it lands', () => {
        expect(sameSubnetSourceExclusion('lite', true, TAO_APP_VALIDATOR)).toBe(TAO_APP_VALIDATOR);
        expect(sameSubnetSourceExclusion('lite', false, TAO_APP_VALIDATOR)).toBeUndefined();
        expect(sameSubnetSourceExclusion('pro', true, TAO_APP_VALIDATOR)).toBeUndefined();
    });
});

describe('the gear', () => {
    const everything = {
        slippage: true,
        allowPartial: true,
        recommendedValidator: true,
        allPositions: true,
        mevShield: true,
        relay: true,
    };

    it('offers Simple the price guard alone', () => {
        expect(swapGearControls('lite', everything)).toEqual({
            slippage: true,
            allowPartial: false,
            recommendedValidator: false,
            allPositions: false,
            mevShield: false,
            relay: false,
        });
    });

    it('has no execution controls for Simple on a route with no price to guard', () => {
        const root = { ...everything, slippage: false };
        expect(gearHasControls(swapGearControls('lite', root))).toBe(false);
    });

    it('offers Advanced every control the route honours, and only those', () => {
        expect(swapGearControls('pro', everything)).toEqual(everything);
        const unstake = { ...everything, recommendedValidator: false, allPositions: false };
        expect(swapGearControls('pro', unstake)).toEqual(unstake);
        expect(gearHasControls(swapGearControls('pro', { ...everything, slippage: false }))).toBe(
            true
        );
    });
});

describe('Simple off Finney: no validator to move onto', () => {
    it('offers a move within a subnet wherever stake sits, TAO.app included', () => {
        expect(simpleSameSubnetPairOffered([held(5, TAO_APP_VALIDATOR, 10n)], 5, null)).toBe(true);
        expect(simpleSameSubnetPairOffered([held(5, OTHER, 0n)], 5, null)).toBe(false);
    });

    it('excludes no source', () => {
        expect(sameSubnetSourceExclusion('lite', true, null)).toBeUndefined();
    });
});

describe('destinationValidatorOffered', () => {
    const resolved = { status: 'resolved', hotkey: 'H', label: '' } as const;
    const offTaoApp = { status: 'unavailable', reason: 'source_is_recommended' } as const;
    const none = { status: 'unavailable', reason: 'no_recommendation' } as const;
    const ask = (
        mode: 'lite' | 'pro',
        recommended: RecommendedValidator,
        operation: SwapOperation | null,
        sameSubnetMove = false,
        useRecommendedValidator = true
    ) =>
        destinationValidatorOffered({
            mode,
            useRecommendedValidator,
            recommended,
            operation,
            sameSubnetMove,
        });

    it('keeps Finney as it was: the row only where the choice is the user’s or TAOApp is left', () => {
        expect(ask('lite', resolved, 'stake')).toBe(false);
        expect(ask('lite', offTaoApp, 'swap', true)).toBe(true);
        expect(ask('pro', resolved, 'swap', false, false)).toBe(true);
        expect(ask('pro', resolved, 'unstake', false, false)).toBe(false);
    });

    it('asks Simple off Finney only where the trade cannot go without a validator', () => {
        expect(ask('lite', none, 'stake')).toBe(true);
        expect(ask('lite', none, 'swap', true)).toBe(true);
        // Across subnets each position keeps its own validator: nothing to name.
        expect(ask('lite', none, 'swap', false)).toBe(false);
        expect(ask('lite', none, 'unstake')).toBe(false);
    });

    it('lets Advanced off Finney name a validator for any trade that lands on one', () => {
        expect(ask('pro', none, 'swap', false)).toBe(true);
        expect(ask('pro', none, 'stake')).toBe(true);
        expect(ask('pro', none, 'unstake')).toBe(false);
    });
});

describe('simpleLeavesDestinationUnnamed', () => {
    const ask = (
        mode: 'lite' | 'pro',
        recommendedHotkey: string | null,
        operation: SwapOperation | null,
        sameSubnetMove = false
    ) => simpleLeavesDestinationUnnamed({ mode, recommendedHotkey, operation, sameSubnetMove });

    it('drops an Advanced pick only from a Simple swap across subnets off Finney', () => {
        expect(ask('lite', null, 'swap')).toBe(true);
        expect(ask('lite', null, 'swap', true)).toBe(false);
        expect(ask('lite', null, 'stake')).toBe(false);
        expect(ask('pro', null, 'swap')).toBe(false);
        // On Finney the recommendation names the destination anyway.
        expect(ask('lite', TAO_APP_VALIDATOR, 'swap')).toBe(false);
    });
});
