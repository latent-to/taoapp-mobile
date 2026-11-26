/**
 * The identity update's slider issue (`signingSlider`), made beside its words rather than in
 * the screen: what stands in its way, in the order a person meets it.
 */
import type { IssueLine, SliderRemedy } from '@/src/lib/signing-slider';

/** Where the hotkey check for a coldkey identity stands; null where none is needed (a subnet). */
export type IdentityEligibility = 'checking' | 'eligible' | 'failed' | 'ineligible' | null;

/** The field a "Label: …" line is about. */
const fieldOf = (line: string) => line.slice(0, line.indexOf(':'));

export function identitySliderIssue(input: {
    /** What an account that cannot sign here is called; null when it can. */
    readonly cannotSign: string | null;
    readonly hasAccount: boolean;
    /** "Name: max 32 bytes": the limit is the word. */
    readonly fieldError: string | null;
    /** "Website: …": a value that is not what the field takes. */
    readonly formatError: string | null;
    /** "Image: …": an image still loading, or one that did not load. */
    readonly imageIssue: string | null;
    readonly imageFailed: boolean;
    readonly eligibility: IdentityEligibility;
    /** Checking the hotkey again, where a tap can. */
    readonly retryEligibility?: SliderRemedy;
    /** Something was edited. */
    readonly dirty: boolean;
}): IssueLine | null {
    if (input.cannotSign !== null) return { word: input.cannotSign, cause: 'blocker' };
    if (!input.hasAccount) return { word: 'Select an account', cause: 'todo' };
    if (input.fieldError !== null) return { word: input.fieldError, cause: 'blocker' };
    if (input.formatError !== null) {
        return { word: `Check ${fieldOf(input.formatError)}`, cause: 'blocker' };
    }
    if (input.imageIssue !== null) {
        return input.imageFailed
            ? { word: `${fieldOf(input.imageIssue)} did not load`, cause: 'blocker' }
            : { word: `Loading ${fieldOf(input.imageIssue)}…`, cause: 'wait' };
    }
    const retry = input.retryEligibility ? { remedy: input.retryEligibility } : {};
    if (input.eligibility === 'checking') return { word: 'Checking hotkey…', cause: 'wait' };
    if (input.eligibility === 'failed') {
        return { word: "Couldn't check hotkey", cause: 'blocker', ...retry };
    }
    if (input.eligibility === 'ineligible') {
        return { word: 'Needs a registered hotkey', cause: 'blocker', ...retry };
    }
    return input.dirty ? null : { word: 'No changes to save', cause: 'todo' };
}
