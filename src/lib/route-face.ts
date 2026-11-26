/**
 * The slider's face (the final list): what stands where the slide
 * control is, decided from what the plan read — never inside a component. One live route is a
 * plain slider; several live arm the slider only through a valid default or an explicit choice
 * in this sheet, and carry the change icon; without either the slider IS the "Choose signer"
 * button (with the one-shot marker's reason when a set default was removed from outside); no
 * live routes but judged branches is the diagnostic face; an account with nothing at all keeps
 * its own words and no control. Repeat-signing in zero steps is reached through the Default
 * toggle, deliberately.
 */
import type { HelpTopicId } from './help-topics';
import type { PublicKeyHex } from './proxy-relations';
import type { DefaultStanding } from './route-chooser';
import type { RemovedDefault, RouteHop, RoutePreference } from './route-preferences';

export type SliderFace =
    /** No branches at all: the host's own watch-only words stand, no control. */
    | { readonly kind: 'hidden' }
    /** Routes not resolved yet: no icon, no flash. */
    | { readonly kind: 'settling' }
    | { readonly kind: 'slider'; readonly icon: boolean }
    /** The reason line a removed default left, saying itself why; null when there is none. */
    | { readonly kind: 'choose'; readonly reason: string | null }
    /** Branches exist, none signable: opens the all-disabled tree. */
    | { readonly kind: 'unavailable' };

export interface SliderFaceInput {
    /** The remembered route is still being read, or routes are. */
    readonly settling: boolean;
    /** Judged routes, blocked included; null while nothing was resolved. */
    readonly routeCount: number | null;
    readonly liveCount: number;
    /**
     * A default is set and signs this call whole: a live chain is exactly its steps, with the face
     * it was set with (a default that stops part of the way leaves the rest to the person).
     */
    readonly defaultValid: boolean;
    /** A default is kept for the account, whether or not it signs here. */
    readonly defaultKept?: boolean;
    /** The person picked a route in this sheet. */
    readonly chosen: boolean;
    /** The one-shot marker a removal from outside left. */
    readonly removed: RemovedDefault | null;
    /** Why the stored default cannot sign this call, when it is stored and cannot. */
    readonly defaultBlocked?: string | null;
}

export function sliderFaceOf(input: SliderFaceInput): SliderFace {
    if (input.settling || input.routeCount === null) return { kind: 'settling' };
    if (input.routeCount === 0) return { kind: 'hidden' };
    if (input.liveCount === 0) return { kind: 'unavailable' };
    if (input.chosen || input.defaultValid) {
        return { kind: 'slider', icon: input.liveCount > 1 };
    }
    // A removal says itself first; a default that cannot sign this call says why it waits.
    // Either way the person picks, even with one way left: never signed past their default.
    if (input.removed) return { kind: 'choose', reason: removedReasonLine(input.removed) };
    if (input.defaultBlocked) {
        return { kind: 'choose', reason: defaultBlockedLine(input.defaultBlocked) };
    }
    if (input.defaultKept) return { kind: 'choose', reason: null };
    if (input.liveCount === 1) return { kind: 'slider', icon: false };
    return { kind: 'choose', reason: null };
}

/** The button's one-line reason when the stored default cannot sign this call. */
function defaultBlockedLine(reason: string): string {
    // The reason is said as it is: it may start with a name or a proxy type.
    return `Your default can’t sign this: ${reason}`;
}

/** The button's one-line reason when a set default was removed by a read. */
export function removedReasonLine(removed: RemovedDefault): string {
    return removed.reason === 'gone'
        ? 'Your default signer was removed: its path is gone from the chain.'
        : 'Your default signer was removed: it now signs another way or charges another account.';
}

/** The accounts a kept prefix runs through, target first — the spoken line's own order. */
export function prefixAccountsOf(
    target: PublicKeyHex,
    prefix: readonly RouteHop[]
): PublicKeyHex[] {
    return [target, ...prefix.map(hop => (hop.kind === 'proxy' ? hop.delegate : hop.signatory))];
}

/** A kept default's mode in a word, as the preference recorded its face; '' when unrecorded. */
export function preferenceModeWords(preference: RoutePreference): string {
    switch (preference.mode) {
        case 'own-key':
        case 'immediate':
            return 'Signs now';
        case 'collect':
            return 'Waits for approvals';
        case 'announce':
            return 'Waits';
        default:
            return '';
    }
}

/** A kept default that does not sign as it was set: what is said, and what explains it. */
export function standingLine(
    standing: DefaultStanding
): { readonly words: string; readonly help: HelpTopicId } | null {
    switch (standing) {
        case 'blocked':
            return { words: 'Doesn’t sign now', help: 'default-signer-blocked' };
        case 'gone':
            return { words: 'Its route is gone', help: 'default-signer-gone' };
        case 'no-key':
            return { words: 'Its key isn’t on this phone', help: 'default-signer-no-key' };
        default:
            return null;
    }
}
