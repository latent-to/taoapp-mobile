/**
 * Whether a signing error is the person saying no in their connected wallet, rather than
 * something that went wrong: a decline is not a failure — nothing to report, nothing to
 * retry on their behalf.
 *
 * Only an external signer can decline; the app's own keys sign without
 * asking, so any error from them is a real one. The standard rejection code is 4001; wallets
 * that do not send it say so in words.
 *
 * One exception reaches in-app signers too: the "Confirm transactions" check.
 * A dismissed or locked-out confirmation is the person saying no at our own
 * prompt — the same decline, thrown before the adapter ever signs.
 */

/** Thrown by the signing chokepoint when the fresh confirmation did not pass. */
export class TransactionConfirmationError extends Error {
    readonly code = 'TX_CONFIRMATION_DECLINED';

    constructor(readonly reason: 'cancelled' | 'lockout' | 'failed') {
        super(reason === 'lockout' ? 'Too many PIN attempts' : 'Transaction cancelled');
        this.name = 'TransactionConfirmationError';
    }
}

export function isSignerDeclined(thrown: unknown, inAppSigner: boolean): boolean {
    if (thrown instanceof TransactionConfirmationError) return true;
    if (inAppSigner) return false;
    const message = ((thrown as Error)?.message || String(thrown)).toLowerCase();
    const code = (thrown as { code?: number })?.code;
    return (
        code === 4001 ||
        message.includes('rejected') ||
        message.includes('user denied') ||
        message.includes('cancelled')
    );
}
