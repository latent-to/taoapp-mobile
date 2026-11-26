/**
 * One consent per transaction INTENT, not per signature.
 *
 * A MEV-shielded trade is one transaction to the person but two signatures to
 * the chain (the inner trade, then the encrypted wrapper — re-signed on every
 * block-window retry). Prompting per signature put Face ID inside the
 * wrapper's block-timing race, where human latency burns the window and each
 * retry asks again. The consent is therefore taken once, at the intent's
 * first in-app signature — before anything is signed — and held for the rest
 * of the intent.
 *
 * What bounds the held consent:
 * - Every signature still takes its own fresh lease (`leaseOnly`): a session
 *   that locks mid-intent refuses the next signature outright.
 * - The consent is bound to the app-lock generation it was given under. A
 *   backgrounding bumps the generation, so a resumed intent asks again —
 *   a new unlocked era is a new consent.
 * - `deviceConfirmed` intents (Ledger: the device's buttons are the consent)
 *   never raise the in-app prompt; the per-signature lease still applies.
 * - The Confirm-transactions store is read inside `confirmAndLease`, so its
 *   answer is frozen per consent: a toggle flipped mid-intent cannot inject
 *   a prompt into the wrapper's timing window.
 */
export function createIntentConsent<Lease>(dependencies: {
    deviceConfirmed: boolean;
    /** The current app-lock generation, or a constant when the lock is off. */
    generationKey(): number;
    /** The full chokepoint: store check, prompt if required, fresh lease. */
    confirmAndLease(): Promise<Lease>;
    /** A fresh lease with no prompt — consent already stands. */
    leaseOnly(): Lease;
}): () => Promise<Lease> {
    let consentedUnder: number | null = null;

    return async () => {
        if (dependencies.deviceConfirmed || consentedUnder === dependencies.generationKey()) {
            return dependencies.leaseOnly();
        }
        const lease = await dependencies.confirmAndLease();
        consentedUnder = dependencies.generationKey();
        return lease;
    };
}
