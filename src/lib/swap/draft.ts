/**
 * When a trade starts over, and what it keeps when it does not.
 *
 * A swap is one trade, not a draft that lingers: leaving the Swap tab, opening a new sheet
 * or switching the trading account each begin a new one. Within a trade, choosing a
 * different token keeps the amount the user can see and recomputes the other side.
 *
 * Pure, because there is no React renderer in the test setup and these are the rules
 * a user notices when they are wrong.
 */
import { raoToTaoString } from './amount';
import type { SwapEditedField } from './types';

/** The precision the pay field shows a computed amount at; carried exactly as seen. */
const CARRIED_AMOUNT_DECIMALS = 6;

/**
 * The pay amount a token change keeps: the one on screen.
 *
 * Typed into the pay field, that is what was typed. Typed into the receive field, it is
 * the computed input — or nothing while it is still being computed. Never the pay value
 * from before the receive field was edited: it is hidden, and it answered another question.
 */
export function carriedSourceAmount(args: {
    lastEditedField: SwapEditedField;
    amountInput: string;
    estimatedInputRao: bigint | null;
}): string {
    if (args.lastEditedField === 'input') return args.amountInput;
    return args.estimatedInputRao === null
        ? ''
        : raoToTaoString(args.estimatedInputRao, CARRIED_AMOUNT_DECIMALS);
}

export interface AccountDraftStep {
    /** The last account that actually held the form; null until one has. */
    readonly lastKnownAddress: string | null;
    /** The trade belonged to another account and starts over. */
    readonly reset: boolean;
}

/**
 * Whether a change of address ends the trade.
 *
 * Measured against the last account that held the form, not the previous value: switching
 * to a wallet whose session is not connected passes through no address at all, and
 * comparing step by step would carry the old account's trade across. The first account to
 * arrive — connecting from a form opened with none — keeps what the form was opened with.
 */
export function stepAccountDraft(
    lastKnownAddress: string | null,
    address: string | null
): AccountDraftStep {
    if (!address) return { lastKnownAddress, reset: false };
    return {
        lastKnownAddress: address,
        reset: lastKnownAddress !== null && lastKnownAddress !== address,
    };
}
