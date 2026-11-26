/**
 * Which validator a swap stakes to.
 *
 * By default the form does not ask: it stakes to the TAO.app validator and does not put
 * a choice in front of someone who has no reason to make one. Turning off the
 * "Recommended validator" preference in Advanced reveals the picker.
 *
 * This is a product rule, not a chain rule — it is meant to stay easy to remove.
 */
import { matchesQuery } from '@/src/lib/text-search';
import type { SwapOperation } from './types';

export const TAO_APP_VALIDATOR = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';
export const TAO_APP_VALIDATOR_LABEL = 'TAOApp';

export interface ValidatorChoice {
    readonly hotkey: string;
    readonly name: string;
    /**
     * What the validator holds on the subnet being staked to. Null when the amount is not
     * known, which happens only for the TAO.app row pinned into a subnet that pays it
     * nothing: a row with no figure is honest, a zero would not be.
     */
    readonly totalStake: number | null;
}

export type RecommendedValidator =
    | { status: 'not_required' }
    | { status: 'resolved'; hotkey: string; label: string }
    /** The stake already sits on TAOApp: where it moves to has to be the user's choice. */
    | { status: 'unavailable'; reason: 'source_is_recommended' }
    /** No recommended validator (not Finney's chain): the user names one. */
    | { status: 'unavailable'; reason: 'no_recommendation' };

/**
 * Resolve the destination validator.
 *
 * Only staking and swapping have a destination; selling draws from positions the account
 * already holds, so the validator is a property of the position, not a choice.
 */
export function resolveRecommendedValidator(args: {
    enabled: boolean;
    operation: SwapOperation;
    destinationNetuid: number | null;
    /** Excluded when moving stake within one subnet: the destination must differ. */
    excludeHotkey?: string;
    /** The recommended validator (`recommendedValidatorFor`); null on another chain. */
    recommendedHotkey: string | null;
}): RecommendedValidator {
    if (!args.enabled || args.operation === 'unstake' || args.destinationNetuid === null) {
        return { status: 'not_required' };
    }
    if (args.recommendedHotkey === null) {
        return { status: 'unavailable', reason: 'no_recommendation' };
    }

    // Moving stake off TAOApp within a subnet: the recommendation is where it already is.
    // Some other validator would be a choice made on the user's behalf about whom to
    // delegate to, so none is made — the user names one.
    if (args.excludeHotkey?.trim() === args.recommendedHotkey) {
        return { status: 'unavailable', reason: 'source_is_recommended' };
    }
    return {
        status: 'resolved',
        hotkey: args.recommendedHotkey,
        label: args.recommendedHotkey === TAO_APP_VALIDATOR ? TAO_APP_VALIDATOR_LABEL : '',
    };
}

/**
 * The recommended validator first (`recommendedValidatorFor`: TAO.app on Finney's chain),
 * then by stake: the default should not need hunting for. With none, stake alone orders.
 */
export function sortValidatorChoices(
    candidates: readonly ValidatorChoice[],
    recommendedHotkey: string | null
): ValidatorChoice[] {
    return candidates.slice().sort((a, b) => {
        if (recommendedHotkey !== null && a.hotkey === recommendedHotkey) return -1;
        if (recommendedHotkey !== null && b.hotkey === recommendedHotkey) return 1;
        // An unknown amount sorts last: it says nothing about size, so it cannot claim a
        // place among the figures.
        return (b.totalStake ?? -Infinity) - (a.totalStake ?? -Infinity);
    });
}

/**
 * What the picker offers: the list as read, then those it must list whatever the list holds
 * (each once), less the one excluded.
 */
export function pickerChoices(
    listed: readonly ValidatorChoice[],
    alsoList: readonly ValidatorChoice[],
    excludeHotkey: string | undefined
): ValidatorChoice[] {
    const seen = new Set(listed.map(choice => choice.hotkey));
    const extra = alsoList.filter(choice => !seen.has(choice.hotkey));
    return [...listed, ...extra].filter(choice => choice.hotkey !== excludeHotkey);
}

/**
 * The recommended validator is in the list, wherever the list came from.
 *
 * The form recommends it by default, so the picker has to be able to name it even on a
 * subnet where it earns nothing and therefore has no row of its own. Added without an
 * amount, since the source that would carry one does not list it. With no recommendation,
 * nothing is added.
 */
export function pinRecommended(
    candidates: readonly ValidatorChoice[],
    recommendedHotkey: string | null
): ValidatorChoice[] {
    if (
        recommendedHotkey === null ||
        candidates.some(candidate => candidate.hotkey === recommendedHotkey)
    ) {
        return [...candidates];
    }
    return [{ hotkey: recommendedHotkey, name: '', totalStake: null }, ...candidates];
}

/**
 * A validator list as the picker shows it, whatever it was read from (Root, a subnet from
 * the backend, a subnet from the chain): the recommendation in it and first, the rest by
 * stake. Every list is ordered here, so they cannot drift apart.
 */
export function orderValidatorChoices(
    candidates: readonly ValidatorChoice[],
    recommendedHotkey: string | null
): ValidatorChoice[] {
    return sortValidatorChoices(pinRecommended(candidates, recommendedHotkey), recommendedHotkey);
}

/**
 * Why the picker asks for a hotkey by hand instead of offering a list — or null when it
 * has a list to offer.
 *
 * Three ways to end up there, and the sheet says which: the list could not be read, the
 * subnet has no validators at all, or everything it offered was the validator the stake
 * is moving off. Without them the form would face an empty list and no way out. Every
 * network has a list: the backend's, or the chain's.
 */
export type ManualHotkeyReason = 'load_failed' | 'no_validators' | 'no_other_validator';

export function manualHotkeyReason(args: {
    failed: boolean;
    /** Every choice the list holds, the excluded hotkey included; null while loading. */
    listed: readonly ValidatorChoice[] | null;
    /** The choices left after the excluded hotkey was dropped; null while loading. */
    available: readonly ValidatorChoice[] | null;
}): ManualHotkeyReason | null {
    if (args.failed) return 'load_failed';
    if (args.listed !== null && args.listed.length === 0) return 'no_validators';
    if (args.available !== null && args.available.length === 0) return 'no_other_validator';
    return null;
}

/**
 * Narrow the validator list by what was typed.
 *
 * Matches the name and the hotkey, because both are how people identify a validator: a
 * name for the ones they have heard of, a pasted address for the one they were given.
 */
export function filterValidatorChoices(
    candidates: readonly ValidatorChoice[],
    query: string
): ValidatorChoice[] {
    return candidates.filter(candidate =>
        matchesQuery(
            query,
            validatorDisplayName(candidate.hotkey, candidate.name),
            candidate.hotkey
        )
    );
}

/**
 * How a validator is named wherever it is shown.
 *
 * TAO.app carries our own label even when the directory has no name for it. Everything
 * else falls back to whatever the caller can offer instead — a directory name in the
 * picker, a shortened address in a row that has no directory to consult. One place decides
 * the TAO.app case, so renaming it cannot leave three screens disagreeing.
 */
export function validatorDisplayName(hotkey: string, fallback: string): string {
    if (hotkey === TAO_APP_VALIDATOR) return TAO_APP_VALIDATOR_LABEL;
    return fallback.trim();
}
