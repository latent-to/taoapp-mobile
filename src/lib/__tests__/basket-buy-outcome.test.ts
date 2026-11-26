import {
    basketBuyOutcome,
    basketBuySettlement,
    BUY_RELAY_REFUSED_MESSAGE,
    BUY_UNREAD_MESSAGE,
    BUY_UNRESOLVED_MESSAGE,
    landedRefusal,
} from '@/src/lib/basket-buy-outcome';

const RESULT = { taoRao: 1_500_000_000n, valueRao: 1_487_771_312n, shares: 53_412n };

describe('a basket buy that ran', () => {
    it('is bought only with its own event, and closes the journal entry', () => {
        expect(
            basketBuyOutcome({
                outcome: { status: 'included', relay: false, extrinsicHash: '0xa' },
                result: RESULT,
                handedOff: true,
            })
        ).toEqual({
            outcome: { status: 'bought', result: RESULT },
            settled: true,
            unresolved: false,
        });
    });

    it('without a readable event is not called done — nor failed — and the entry still closes', () => {
        expect(
            basketBuyOutcome({
                outcome: { status: 'included', relay: true, submissionId: 's', blockHash: 'b' },
                result: null,
                handedOff: true,
            })
        ).toEqual({
            outcome: { status: 'unknown', message: BUY_UNREAD_MESSAGE },
            settled: true,
            unresolved: false,
        });
    });
});

describe('a basket buy the chain refused', () => {
    it('names AmountTooLow plainly, with what it cost', () => {
        const decided = basketBuyOutcome({
            outcome: {
                status: 'failed',
                landed: true,
                message: 'Amount too low',
                errorName: 'AmountTooLow',
            },
            result: null,
            handedOff: true,
        });
        expect(decided.settled).toBe(true);
        expect(decided.unresolved).toBe(false);
        expect(decided.outcome.status).toBe('failed');
        if (decided.outcome.status !== 'failed') return;
        expect(decided.outcome.message).toContain('Too small for this basket');
        expect(decided.outcome.message).toContain('network fee was charged; the amount was not');
    });

    it('carries any other refusal in the chain’s words, and the fee sentence after it', () => {
        expect(
            landedRefusal({
                message: 'Not enough balance to stake',
                errorName: 'NotEnoughBalanceToStake',
            })
        ).toBe('Not enough balance to stake. The network fee was charged; the amount was not.');
        expect(landedRefusal({ message: 'Already a sentence.' })).toBe(
            'Already a sentence. The network fee was charged; the amount was not.'
        );
        expect(landedRefusal({})).toBe(
            'The chain refused this buy. The network fee was charged; the amount was not.'
        );
    });

    it('turned down by the relay is a plain retry: nothing was sent', () => {
        expect(
            basketBuyOutcome({
                outcome: { status: 'failed', refused: true },
                result: null,
                handedOff: false,
            })
        ).toEqual({
            outcome: { status: 'failed', message: BUY_RELAY_REFUSED_MESSAGE },
            settled: true,
            unresolved: false,
        });
    });
});

describe('a basket buy behind the shield that did not run', () => {
    it('says nothing was charged when the envelope never landed', () => {
        const decided = basketBuyOutcome({
            outcome: { status: 'shield_missed', outcome: { status: 'wrapper_never_landed' } },
            result: null,
            handedOff: true,
        });
        expect(decided.settled).toBe(true);
        expect(decided.outcome.status).toBe('failed');
        if (decided.outcome.status === 'failed') {
            expect(decided.outcome.message).toContain('nothing was charged');
            expect(decided.outcome.message).toContain('basket buy');
        }
    });

    it('says the envelope fee went when it landed and the buy did not run (a full block)', () => {
        const decided = basketBuyOutcome({
            outcome: {
                status: 'shield_missed',
                outcome: { status: 'wrapper_landed_trade_did_not' },
            },
            result: null,
            handedOff: true,
        });
        expect(decided.outcome.status).toBe('failed');
        if (decided.outcome.status === 'failed') {
            expect(decided.outcome.message).toContain('fee was spent');
        }
    });
});

describe('a basket buy whose fate is not known', () => {
    it('keeps its entry and holds the next buy, undetermined behind the shield', () => {
        const decided = basketBuyOutcome({
            outcome: { status: 'shield_missed', outcome: { status: 'undetermined' } },
            result: null,
            handedOff: true,
        });
        expect(decided.settled).toBe(false);
        expect(decided.unresolved).toBe(true);
        expect(decided.outcome.status).toBe('unknown');
    });

    it('past the hand-off, a timeout or a failure to confirm is unknown, never failed', () => {
        for (const outcome of [{ status: 'timeout' as const }, { status: 'failed' as const }]) {
            expect(basketBuyOutcome({ outcome, result: null, handedOff: true })).toEqual({
                outcome: { status: 'unknown', message: BUY_UNRESOLVED_MESSAGE },
                settled: false,
                unresolved: true,
            });
        }
    });

    it("sends an unknown buy to Activity, where its own row settles — not to the basket's holdings", () => {
        expect(BUY_UNRESOLVED_MESSAGE).toContain('Check Activity before trying again');
    });

    it('before the hand-off holds nothing: no bytes left the device', () => {
        expect(
            basketBuyOutcome({ outcome: { status: 'failed' }, result: null, handedOff: false })
                .unresolved
        ).toBe(false);
    });
});

describe('what the journal records for a settled buy', () => {
    const confirmed = { verdict: 'confirmed' as const, blockNumber: 7, extrinsicIndex: 2 };

    it("records a buy whose result could not be read as unconfirmed, in the form's words", () => {
        expect(
            basketBuySettlement({ status: 'unknown', message: BUY_UNREAD_MESSAGE }, confirmed)
        ).toEqual({
            verdict: 'unknown',
            reason: BUY_UNREAD_MESSAGE,
            blockNumber: 7,
            extrinsicIndex: 2,
        });
    });

    it("keeps the executor's verdict for a buy the form calls bought or failed", () => {
        expect(basketBuySettlement({ status: 'bought', result: RESULT }, confirmed)).toEqual(
            confirmed
        );
        const failed = { verdict: 'did_not_happen' as const, reason: BUY_RELAY_REFUSED_MESSAGE };
        expect(
            basketBuySettlement({ status: 'failed', message: BUY_RELAY_REFUSED_MESSAGE }, failed)
        ).toEqual(failed);
        expect(basketBuySettlement({ status: 'bought', result: RESULT }, null)).toBeUndefined();
    });

    it("records a refusal in the form's words, not the chain's, where it landed", () => {
        const words = landedRefusal({ errorName: 'AmountTooLow' });
        const executed = {
            verdict: 'did_not_happen' as const,
            reason: 'Amount too low.',
            blockNumber: 7,
        };
        expect(basketBuySettlement({ status: 'failed', message: words }, executed)).toEqual({
            verdict: 'did_not_happen',
            reason: words,
            blockNumber: 7,
        });
    });
});
