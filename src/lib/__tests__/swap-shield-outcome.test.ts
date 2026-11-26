import { resolveShieldOutcome, type WatchedOutcome } from '../swap/shield-outcome';
import { describeShieldOutcome, shieldVerdict } from '../transaction-copy';

const landed: WatchedOutcome = { status: 'included', dispatchSuccess: true };
const missing: WatchedOutcome = { status: 'absent' };
const unknown: WatchedOutcome = { status: 'unknown' };
const rejected: WatchedOutcome = {
    status: 'included',
    dispatchSuccess: false,
    message: 'Slippage exceeded',
};

describe('what an encrypted swap actually did', () => {
    it('is executed only when the trade itself ran', () => {
        expect(resolveShieldOutcome(landed, landed)).toEqual({ status: 'executed' });
    });

    it('reports the chain error when the trade ran and was rejected', () => {
        // A real failure the user can act on: their limit was too tight, not our problem.
        expect(resolveShieldOutcome(landed, rejected)).toEqual({
            status: 'trade_failed',
            message: 'Slippage exceeded',
        });
    });

    it('separates a wrapper that never landed from one that landed uselessly', () => {
        // The difference is money: one costs nothing, the other costs the wrapper's fee.
        expect(resolveShieldOutcome(missing, null)).toEqual({ status: 'wrapper_never_landed' });
        expect(resolveShieldOutcome(landed, missing)).toEqual({
            status: 'wrapper_landed_trade_did_not',
        });
    });

    it('does not look for a trade the wrapper never carried', () => {
        // Passing an inner result here would be a lookup that could not have happened.
        expect(resolveShieldOutcome(missing, landed)).toEqual({ status: 'wrapper_never_landed' });
    });

    it('treats a rejected wrapper as one that carried the trade nowhere', () => {
        expect(resolveShieldOutcome(rejected, null)).toEqual({ status: 'wrapper_never_landed' });
    });

    it('counts as a success only when the trade itself ran', () => {
        // A swap found after the app came back is still a swap that happened; a title of
        // "did not happen" over a "confirmed" body is an invitation to send it twice.
        expect(shieldVerdict(resolveShieldOutcome(landed, landed))).toBe('confirmed');
        expect(shieldVerdict(resolveShieldOutcome(landed, rejected))).toBe('did_not_happen');
        expect(shieldVerdict(resolveShieldOutcome(landed, missing))).toBe('did_not_happen');
        expect(shieldVerdict(resolveShieldOutcome(missing, null))).toBe('did_not_happen');
        expect(shieldVerdict(resolveShieldOutcome(unknown, null))).toBe('unknown');
    });

    it('tells the user about the fee only when there was one', () => {
        const nothing = describeShieldOutcome({ status: 'wrapper_never_landed' }, 'swap');
        const charged = describeShieldOutcome({ status: 'wrapper_landed_trade_did_not' }, 'swap');

        expect(nothing).toContain('nothing was charged');
        expect(charged).toContain('fee was spent');
        // Both have to say plainly that the swap did not happen, or "try again" reads as
        // an offer to do it twice.
        expect(nothing).toContain('did not happen');
        expect(charged).toContain('did not happen');
    });

    it('never claims anything about money it did not look at', () => {
        // A suspended app, a dropped connection and a deadline all look like "not found"
        // from the inside. Reading any of them as "nothing was charged" is how a fee that
        // was spent gets reported as one that was not.
        expect(resolveShieldOutcome(unknown, null)).toEqual({ status: 'undetermined' });
        expect(resolveShieldOutcome(landed, unknown)).toEqual({ status: 'undetermined' });

        const message = describeShieldOutcome({ status: 'undetermined' }, 'swap');
        expect(message).not.toContain('nothing was charged');
        expect(message).not.toContain('did not happen');
        // Where the swap's own row settles once the chain answers (`unconfirmedSentence`).
        expect(message).toContain('Check Activity before trying again');
        expect(describeShieldOutcome({ status: 'undetermined' }, 'basket')).toContain(
            'Check Activity before trying again'
        );
    });

    it('passes the chain error through untouched', () => {
        expect(
            describeShieldOutcome({ status: 'trade_failed', message: 'Slippage exceeded' }, 'swap')
        ).toBe('Slippage exceeded');
    });
});
