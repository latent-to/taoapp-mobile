import type { TransactionSigningProfile } from '@/src/types/wallet';
/**
 * The arithmetic of sending TAO, in rao: what an account can send, what the network fee is
 * priced for, and what a recipient must end up holding.
 *
 * A transfer keeps the sender alive (`transfer_keep_alive`): the existential deposit stays,
 * and so does whatever locks and holds keep in place — the part of `frozen` the reserve
 * does not already cover.
 */
import { WATCH_ONLY_WORD } from '@/src/lib/signing-slider';
import { compactToU8a } from '@polkadot/util';
import { SEND_UNAVAILABLE_HERE } from '@/src/backendless/wording';
import { ACCOUNT_NEEDED_LABEL } from '@/src/lib/connect-wallet-prompt';
import type { AccountBalancesRao } from '@/src/lib/subtensor-ws-client';
import { ROUTE_UNREAD_SENTENCE } from '@/src/lib/route-words';
import type { IssueLine, SliderRemedy } from '@/src/lib/signing-slider';

/** What must stay in the account: the existential deposit, or what locks keep beyond the reserve. */
export function mustStayRao(balances: AccountBalancesRao, existentialDepositRao: bigint): bigint {
    const lockedBeyondReserve =
        balances.frozen > balances.reserved ? balances.frozen - balances.reserved : 0n;
    return existentialDepositRao > lockedBeyondReserve
        ? existentialDepositRao
        : lockedBeyondReserve;
}

/** What a transfer can move out of the account: free, less what must stay. */
export function spendableRao(balances: AccountBalancesRao, existentialDepositRao: bigint): bigint {
    const mustStay = mustStayRao(balances, existentialDepositRao);
    return balances.free > mustStay ? balances.free - mustStay : 0n;
}

/**
 * What the network fee of a transfer is keyed on. The call's length is what varies with the
 * amount — its compact encoding grows with its size — and the recipient is a fixed 32 bytes.
 * So the fee is priced once for the largest amount the account can send: no smaller amount
 * costs more, and the fee is known before a recipient is.
 */
export function transferFeeKey(args: {
    networkGeneration: number;
    sender: string;
    spendableRao: bigint;
    profile?: TransactionSigningProfile;
}): string {
    return `${args.networkGeneration}:${args.sender}:${compactToU8a(args.spendableRao).length}:${args.profile ?? 'standard'}`;
}

/**
 * The recipient would end below the existential deposit: an account that does not exist yet
 * must receive at least that much, or the chain refuses the transfer.
 */
export function leavesRecipientBelowMinimum(args: {
    recipientFreeRao: bigint;
    amountRao: bigint;
    existentialDepositRao: bigint;
}): boolean {
    return (
        args.amountRao > 0n && args.recipientFreeRao + args.amountRao < args.existentialDepositRao
    );
}

/** What stops the transfer — something the person must change, or a read that failed. */
export type SendIssueReason =
    | 'send_unavailable'
    | 'connect'
    | 'view_only'
    /** A watched account whose route could not be read (offline): not watch-only. */
    | 'route_unread'
    | 'balance_unavailable'
    | 'invalid_recipient'
    | 'recipient_unavailable'
    | 'insufficient_balance'
    | 'recipient_minimum'
    | 'fee_unknown'
    /** The route the transfer would take cannot take it now. */
    | 'route_unavailable';

export interface SendIssue {
    reason: SendIssueReason;
    /** The slider's word: one short line. */
    label: string;
    /** The field the issue is about: it wears the error's edge. */
    field: 'recipient' | 'amount' | null;
    /** A read that failed: a tap on the issue asks again. */
    retryable: boolean;
}

/**
 * Where the form stands, and what the slider says. `ready`: everything is filled in, read
 * and right — the fee shows and the slider slides. `blocked`: something is wrong, in the
 * error's ink. `pending`: nothing is wrong yet; something is still to be filled in or still
 * on its way, said plainly — an unfinished form is not an error.
 */
export type SendFormState =
    | { status: 'ready' }
    | { status: 'pending'; label: string; cause: 'wait' | 'todo' }
    | { status: 'blocked'; issue: SendIssue };

/** What the slider says once it can be slid, and once letting go signs. */
export const SEND_READY_LABEL = 'Slide to send';
export const SEND_RELEASE_LABEL = 'Release to send';

/**
 * The one place that decides whether the transfer can go, and if not, why. An error is
 * never hidden behind something still unfinished: every issue is looked for first, in the
 * order it matters — the account, the balances, the recipient, the amount, the fee — and
 * only a form with none is either ready or still pending.
 */
export function resolveSendForm(input: {
    /** Why the account or the network cannot send at all, if it cannot. */
    blockedBy: 'send_unavailable' | 'connect' | 'view_only' | 'route_unread' | null;
    balance: 'loading' | 'unavailable' | 'ready';
    /** `none` also covers an address still being typed: it is not wrong until it is whole. */
    recipient: 'none' | 'invalid' | 'loading' | 'unavailable' | 'ready';
    amountRao: bigint;
    fee: 'loading' | 'unknown' | 'ready';
    exceedsBalance: boolean;
    /** What a new recipient must receive at least, when this amount falls short of it. */
    recipientShortfallRao: bigint | null;
    /** Why the route in use refuses this transfer, when it signs through one: the slider's word. */
    routeIssue?: { word: string; retryable: boolean } | null;
    /** What a `view_only` account that acts through others says instead (§7.8). */
    noAccessLabel?: string | null;
    /** A watched account whose route is still being proven: nothing is wrong yet. */
    checkingAccess?: boolean;
    /** Through a route the fee may be another account's: then the amount alone is short. */
    insufficientLabel?: string;
    formatRao: (rao: bigint) => string;
}): SendFormState {
    const blocked = (
        reason: SendIssueReason,
        label: string,
        field: SendIssue['field'] = null,
        retryable = false
    ): SendFormState => ({
        status: 'blocked',
        issue: { reason, label, field, retryable },
    });

    switch (input.blockedBy) {
        case 'send_unavailable':
            return blocked('send_unavailable', SEND_UNAVAILABLE_HERE);
        case 'connect':
            return blocked('connect', ACCOUNT_NEEDED_LABEL);
        case 'view_only':
            return blocked('view_only', input.noAccessLabel ?? WATCH_ONLY_WORD);
        case 'route_unread':
            return blocked('route_unread', ROUTE_UNREAD_SENTENCE);
    }
    if (input.checkingAccess) {
        return { status: 'pending', label: 'Checking access…', cause: 'wait' };
    }
    if (input.balance === 'unavailable') {
        return blocked('balance_unavailable', 'Balances unavailable', null, true);
    }
    if (input.recipient === 'invalid') {
        return blocked('invalid_recipient', 'Not a valid address', 'recipient');
    }
    if (input.recipient === 'unavailable') {
        return blocked('recipient_unavailable', 'Recipient unavailable', 'recipient', true);
    }
    const typed = input.amountRao > 0n;
    if (typed && input.exceedsBalance) {
        return blocked(
            'insufficient_balance',
            input.insufficientLabel ?? 'Not enough TAO + fee',
            'amount'
        );
    }
    if (typed && input.recipientShortfallRao !== null) {
        return blocked(
            'recipient_minimum',
            `New account · at least ${input.formatRao(input.recipientShortfallRao)}`,
            'amount'
        );
    }
    if (typed && input.routeIssue) {
        return blocked(
            'route_unavailable',
            input.routeIssue.word,
            null,
            input.routeIssue.retryable
        );
    }
    if (input.fee === 'unknown') return blocked('fee_unknown', 'Fee unavailable', null, true);

    // Still to be filled in or read, in the order a person meets it.
    if (input.balance === 'loading') {
        return { status: 'pending', label: 'Loading balances…', cause: 'wait' };
    }
    if (input.recipient === 'none') {
        return { status: 'pending', label: 'Enter a recipient', cause: 'todo' };
    }
    if (input.recipient === 'loading') {
        return { status: 'pending', label: 'Checking recipient…', cause: 'wait' };
    }
    if (!typed) return { status: 'pending', label: 'Enter an amount', cause: 'todo' };
    if (input.fee === 'loading') {
        return { status: 'pending', label: 'Estimating fee…', cause: 'wait' };
    }
    return { status: 'ready' };
}

/**
 * The slider's issue for the form (`signingSlider`): a blocker for whatever is wrong — a
 * route's refusal the route's, said on the slider, whose signer button cures it — and a wait or
 * a to-do for what is still on its way or to be filled in; null when it is ready.
 */
export function sendFormIssue(form: SendFormState, remedy?: SliderRemedy): IssueLine | null {
    if (form.status === 'ready') return null;
    if (form.status === 'pending') return { word: form.label, cause: form.cause };
    return {
        word: form.issue.label,
        cause: 'blocker',
        ...(form.issue.reason === 'route_unavailable' ? { route: true } : {}),
        ...(remedy ? { remedy } : {}),
    };
}
