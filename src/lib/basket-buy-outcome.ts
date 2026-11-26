/**
 * What a basket buy's end is called, and what it leaves behind — kept pure because the words
 * are on the money path: the user is told whether a fee was spent, and whether it is safe to
 * buy again.
 *
 * Four ends. It ran, proven by its own `BasketStakedIn`. The chain refused it (a fee went,
 * the amount did not). It never ran and nothing was charged. Or it is not known — then the
 * journal keeps it, and nothing new is signed over it until the journal settles.
 */
import type { BasketBuyResult } from '@/src/lib/basket-buy';
import type { TransactionSettlement } from '@/src/lib/pending-transactions';
import type { PreparedStakingOutcome } from '@/src/lib/staking-executor';
import {
    describeShieldOutcome,
    relayRefusedSentence,
    unconfirmedSentence,
} from '@/src/lib/transaction-copy';

export type BasketBuyOutcome =
    /** It ran, and its own event says what it did: the sheet closes. */
    | { readonly status: 'bought'; readonly result: BasketBuyResult }
    /** A verdict that it did not run; `message` says whether a fee went. */
    | { readonly status: 'failed'; readonly message: string }
    /** Not known: the journal keeps it; nothing new is signed until it is settled. */
    | { readonly status: 'unknown'; readonly message: string };

export const BUY_UNRESOLVED_MESSAGE = unconfirmedSentence('Activity');

/** The chain ran it, but its event could not be read: not called done, not called failed. */
export const BUY_UNREAD_MESSAGE =
    'The buy ran on chain, but its result could not be read. Check Root baskets in your wallet before buying again.';

export const BUY_RELAY_REFUSED_MESSAGE = relayRefusedSentence('basket');

/**
 * The chain's no, in words, and what it cost: a refusal that landed always charged the
 * network fee and never the amount. `AmountTooLow` after the split is said plainly — the
 * amount cleared the chain's floor but not every holding of this basket.
 */
export function landedRefusal(refusal: { message?: string; errorName?: string }): string {
    if (refusal.errorName === 'AmountTooLow') {
        return 'Too small for this basket: one of its holdings would have bought nothing. The network fee was charged; the amount was not. Try a larger amount.';
    }
    const reason = refusal.message?.trim();
    return `${reason ? `${reason.replace(/[.!]?$/, '.')} ` : 'The chain refused this buy. '}The network fee was charged; the amount was not.`;
}

/**
 * What the executor's answer amounts to. `result` is the buy's own event, read only for an
 * included one; `handedOff` says the signed bytes left the device, past which a failure to
 * confirm is not a failure of the buy.
 */
export function basketBuyOutcome(input: {
    readonly outcome: PreparedStakingOutcome;
    readonly result: BasketBuyResult | null;
    readonly handedOff: boolean;
}): {
    readonly outcome: BasketBuyOutcome;
    /** A verdict: the journal entry can go. */
    readonly settled: boolean;
    /** Nothing is known: the entry stays, and the next buy waits for it. */
    readonly unresolved: boolean;
} {
    const { outcome } = input;
    if (outcome.status === 'included') {
        return input.result !== null
            ? {
                  outcome: { status: 'bought', result: input.result },
                  settled: true,
                  unresolved: false,
              }
            : // It ran — the chain said so — so the entry closes, but it is not called done.
              {
                  outcome: { status: 'unknown', message: BUY_UNREAD_MESSAGE },
                  settled: true,
                  unresolved: false,
              };
    }
    if (outcome.status === 'shield_missed') {
        const message = describeShieldOutcome(outcome.outcome, 'basket');
        return outcome.outcome.status === 'undetermined'
            ? { outcome: { status: 'unknown', message }, settled: false, unresolved: true }
            : { outcome: { status: 'failed', message }, settled: true, unresolved: false };
    }
    if (outcome.status === 'failed' && outcome.refused === true) {
        return {
            outcome: { status: 'failed', message: BUY_RELAY_REFUSED_MESSAGE },
            settled: true,
            unresolved: false,
        };
    }
    if (outcome.status === 'failed' && outcome.landed === true) {
        return {
            outcome: { status: 'failed', message: landedRefusal(outcome) },
            settled: true,
            unresolved: false,
        };
    }
    return {
        outcome: { status: 'unknown', message: BUY_UNRESOLVED_MESSAGE },
        settled: false,
        unresolved: input.handedOff,
    };
}

/**
 * What the journal records for a settled buy: the executor's verdict and where it landed
 * (`stakingSettlement`), in the words the form said — Activity never words a buy otherwise.
 * A buy the form cannot call done is not recorded as done either.
 */
export function basketBuySettlement(
    outcome: BasketBuyOutcome,
    executed: TransactionSettlement | null
): TransactionSettlement | undefined {
    if (executed === null) return undefined;
    if (outcome.status === 'bought') return executed;
    return {
        ...executed,
        ...(outcome.status === 'unknown' && executed.verdict === 'confirmed'
            ? { verdict: 'unknown' as const }
            : {}),
        reason: outcome.message,
    };
}
