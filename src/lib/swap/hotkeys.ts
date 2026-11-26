/**
 * Which validators a trade actually leaves and lands on.
 *
 * The form state only holds what the user chose by hand. Defaults fill the gaps: the
 * source starts on the first position off the recommended validator (TAO.app on Finney's
 * chain), and the destination on it. On another chain there is no recommendation: the
 * source starts on the first position and the destination is the user's to name. Both
 * are resolved here, before the route is built, so the route, the review and the signed
 * call all read the same two hotkeys.
 * Resolved after the route, the review could say "TAO.app" while a route built from an
 * empty destination signed a different call.
 */
import type { SwapOperation } from './types';
import { resolveRecommendedValidator, type RecommendedValidator } from './validators';

export interface ResolveSwapHotkeysInput {
    operation: SwapOperation;
    selectedNetuid: number | null;
    destinationNetuid: number | null;
    /** The hand-picked source position, or empty. */
    sourceHotkey: string;
    /** The sale draws from every eligible position, so no single one is its source. */
    useAllPositions: boolean;
    /** The hand-picked destination validator, or empty. */
    destHotkey: string;
    useRecommendedValidator: boolean;
    /** Every position the sale could draw from, in the source subnet. */
    eligibleSourceHotkeys: readonly string[];
    /** The recommended validator (`recommendedValidatorFor`); null on another chain. */
    recommendedHotkey: string | null;
}

export interface ResolvedSwapHotkeys {
    sourceHotkey: string;
    destHotkey: string;
    recommended: RecommendedValidator;
    /** Origin and destination are the same subnet, so the validator has to change. */
    sameSubnetMove: boolean;
}

export function resolveSwapHotkeys(input: ResolveSwapHotkeysInput): ResolvedSwapHotkeys {
    const eligible = input.eligibleSourceHotkeys;
    // A stake has no source position, and a sale across all of them has no single one:
    // the route reads an empty source as "every position" and signs accordingly.
    const drawsFromOne =
        input.operation !== 'stake' && !(input.useAllPositions && eligible.length > 1);
    // A hand-picked position only counts while the account still has it. Switching
    // accounts keeps the form, and a choice carried over from the previous one would sign
    // a call against a validator this account never staked with.
    const picked = eligible.includes(input.sourceHotkey) ? input.sourceHotkey : '';
    // Unpicked, the sale starts on the first position that is not on TAO.app — compared
    // by hotkey, the one identity a validator has. Stake on TAO.app is where the app would
    // have it stay; and a move within a subnet, which lands on TAO.app by default, could
    // not also leave from there. With only TAO.app to draw from, TAO.app it is.
    const firstOffRecommended =
        eligible.find(hotkey => hotkey !== input.recommendedHotkey) ?? eligible[0] ?? '';
    const sourceHotkey = drawsFromOne ? picked || firstOffRecommended : '';

    const sameSubnetMove =
        input.operation === 'swap' &&
        input.selectedNetuid !== null &&
        input.selectedNetuid === input.destinationNetuid;

    const recommendation = (enabled: boolean) =>
        resolveRecommendedValidator({
            enabled,
            operation: input.operation,
            destinationNetuid:
                input.operation === 'stake' ? input.selectedNetuid : input.destinationNetuid,
            // Excluded against the position the sale really leaves, not only a hand-picked
            // one: a lone TAO.app position is the source whether or not it was tapped.
            excludeHotkey: sameSubnetMove ? sourceHotkey : undefined,
            recommendedHotkey: input.recommendedHotkey,
        });
    const recommended = recommendation(input.useRecommendedValidator);
    // With the preference off the choice is the user's, but it starts on TAO.app: the
    // stake lands there until another validator is picked.
    const fallback = recommendation(true);

    return {
        sourceHotkey,
        destHotkey:
            recommended.status === 'resolved'
                ? recommended.hotkey
                : input.destHotkey || (fallback.status === 'resolved' ? fallback.hotkey : ''),
        recommended,
        sameSubnetMove,
    };
}

/**
 * Whether the trade cannot be signed until a destination validator is named.
 *
 * A stake has to land somewhere. A move within one subnet has to land on a different
 * validator than it left. A swap across subnets can keep each position's own validator
 * (`swapStakeLimit`), so an empty destination there is a choice, not a gap.
 */
export function destinationValidatorRequired(
    operation: SwapOperation,
    sameSubnetMove: boolean,
    destHotkey: string
): boolean {
    if (destHotkey !== '') return false;
    return operation === 'stake' || sameSubnetMove;
}

/**
 * The validators the form names beside the trade. Over a flight they are the signed
 * trade's (`signed`, the flight's own snapshot): a gear switched since, or a
 * recommendation that names another, must not put a different name beside a trade already
 * sent. A signed validator is said where the form would say one, and also where it is not
 * the one the form would name; a trade that named none (all positions, or each position
 * keeping its own validator) says none — never "choose" over a trade already sent.
 * Without a flight, the form's own.
 */
export function shownValidators(args: {
    signed: { readonly hotkey: string; readonly destHotkey: string } | null;
    sourceHotkey: string;
    destHotkey: string;
    /** The form names a source position (several to draw from, and not all of them). */
    sourceOffered: boolean;
    /** The form asks for a destination (`destinationValidatorOffered`). */
    destOffered: boolean;
}): { sourceHotkey: string; destHotkey: string; sourceShown: boolean; destShown: boolean } {
    const { signed } = args;
    if (signed === null) {
        return {
            sourceHotkey: args.sourceHotkey,
            destHotkey: args.destHotkey,
            sourceShown: args.sourceOffered,
            destShown: args.destOffered,
        };
    }
    const said = (signedHotkey: string, offered: boolean, formHotkey: string) =>
        signedHotkey !== '' && (offered || signedHotkey !== formHotkey);
    return {
        sourceHotkey: signed.hotkey,
        destHotkey: signed.destHotkey,
        sourceShown: said(signed.hotkey, args.sourceOffered, args.sourceHotkey),
        destShown: said(signed.destHotkey, args.destOffered, args.destHotkey),
    };
}
