/**
 * Moving to another account to open something as it: a switch another selection
 * superseded meanwhile is that selection's business and says nothing; a real failure says one
 * sentence.
 */

/** A switch another selection took over before it was done. */
export class SwitchSupersededError extends Error {
    constructor() {
        super('Another account was chosen meanwhile.');
        this.name = 'SwitchSupersededError';
    }
}

/** What a failed switch says: nothing when superseded, else one sentence. */
export function switchFailureSentence(error: unknown): string | null {
    return error instanceof SwitchSupersededError ? null : 'Could not switch account.';
}
