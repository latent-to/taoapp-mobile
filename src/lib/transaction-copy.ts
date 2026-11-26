/**
 * What a transaction says about itself once it is under way — its steps on the slider,
 * the "Confirming …" toast, its verdict on screen and on the lock screen, the receipt a
 * killed app still delivers, and the verdict again after a restart — for a swap and a
 * transfer alike. What a form says before anything is signed stays with the form.
 *
 * A screen hands over what the transaction is (a `TransactionStory`); how that reads is
 * decided here and nowhere else, so the toast, the notification and the resumed verdict
 * of one transaction always tell the same story.
 */
import type { HelpTopicId } from './help-topics';
import type { SliderLine } from './signing-slider';
import { groupThousands } from './group-thousands';
import { raoToTaoString } from './swap/amount';
import type { PendingTransaction } from './pending-transactions';
import { isAccountChange, type AccountChange } from './account-change';
import type { PreparedStakingStatus } from './staking-executor';
import type { ShieldOutcome } from './swap/shield-outcome';
import type { TransactionActivityKind } from './transaction-activity';
import type { ColdkeySwapState } from './chain-guards';

/** What a transaction is, in the words it is named by. */
export interface TransactionStory {
    readonly kind: TransactionActivityKind;
    /**
     * What leaves the account, and the unit it is counted in: τ, or a subnet's own. Null
     * only for a journal entry written before amounts were kept with their unit.
     */
    readonly amount: { readonly rao: bigint; readonly unit: string } | null;
    /** An account for a transfer, a side for a swap. */
    readonly from: string;
    readonly to: string;
    /** An operation on the account itself, which names it in place of its kind. */
    readonly change?: AccountChange;
    /**
     * A lock that deepens nothing names what it did instead; `to` is then the validator, the new
     * mode, or both ("Opentensor, perpetual").
     */
    readonly lockStep?: LockStep;
}

/** What a lock with no amount did: moved to another validator, switched its mode, or both. */
export type LockStep = 'move' | 'mode' | 'move-mode';

/** The journal's `operation` for a lock, so a resumed verdict says what it did. */
const LOCK_OPERATIONS: Record<LockStep, string> = {
    move: 'move lock',
    mode: 'switch lock mode',
    'move-mode': 'move lock and switch mode',
};
export function lockOperation(step: LockStep | undefined): string {
    return step ? LOCK_OPERATIONS[step] : 'lock stake';
}
const lockStepOfOperation = (operation: string): LockStep | undefined =>
    (Object.keys(LOCK_OPERATIONS) as LockStep[]).find(step => LOCK_OPERATIONS[step] === operation);

const NOUN: Record<TransactionActivityKind, string> = {
    swap: 'swap',
    send: 'transfer',
    basket: 'basket buy',
    claim: 'root claim',
    identity: 'identity update',
    site: 'site transaction',
    lock: 'lock',
};
const DONE: Record<TransactionActivityKind, string> = {
    swap: 'Swapped',
    send: 'Sent',
    basket: 'Bought',
    claim: 'Confirmed',
    identity: 'Confirmed',
    site: 'Confirmed',
    lock: 'Locked',
};

/** What a verdict on each kind is called: the notification's title. */
const VERDICT_TITLES: Record<
    TransactionActivityKind,
    { readonly confirmed: string; readonly didNotHappen: string; readonly unknown: string }
> = {
    claim: {
        confirmed: 'Claim confirmed on chain',
        didNotHappen: 'Claim did not happen',
        unknown: 'Could not confirm claim',
    },
    identity: {
        confirmed: 'Identity updated',
        didNotHappen: 'Identity update did not happen',
        unknown: 'Could not confirm identity update',
    },
    swap: {
        confirmed: 'Swap confirmed',
        didNotHappen: 'Swap did not happen',
        unknown: 'Could not confirm swap',
    },
    send: {
        confirmed: 'Transfer confirmed',
        didNotHappen: 'Transfer did not happen',
        unknown: 'Could not confirm transfer',
    },
    basket: {
        confirmed: 'Basket buy confirmed',
        didNotHappen: 'Basket buy did not happen',
        unknown: 'Could not confirm basket buy',
    },
    site: {
        confirmed: 'Site transaction confirmed',
        didNotHappen: 'Site transaction did not happen',
        unknown: 'Could not confirm site transaction',
    },
    lock: {
        confirmed: 'Lock confirmed',
        didNotHappen: 'Lock did not happen',
        unknown: 'Could not confirm lock',
    },
};

/** The receipt's title: the transaction left, its verdict still to come. */
const SENT_TITLES: Record<TransactionActivityKind, string> = {
    swap: 'Swap sent',
    send: 'Transfer sent',
    basket: 'Basket buy sent',
    claim: 'Claim submitted',
    identity: 'Identity update submitted',
    site: 'Site transaction signed',
    lock: 'Lock sent',
};

/** What an account operation is called, where its kind (`identity`) would say too little. */
const CHANGE_COPY: Record<
    AccountChange,
    {
        /** The operation's name on an Activity row: what it is, never how it ended. */
        readonly name: string;
        readonly noun: string;
        readonly done: string;
        readonly confirmed: string;
        readonly didNotHappen: string;
        readonly unknown: string;
        readonly sent: string;
    }
> = {
    'add-proxy': {
        name: 'Add proxy',
        noun: 'proxy',
        done: 'Added',
        confirmed: 'Proxy added',
        didNotHappen: 'Proxy was not added',
        unknown: 'Could not confirm the proxy',
        sent: 'Proxy submitted',
    },
    'remove-proxy': {
        name: 'Remove proxy',
        noun: 'proxy removal',
        done: 'Removed',
        confirmed: 'Proxy removed',
        didNotHappen: 'Proxy was not removed',
        unknown: 'Could not confirm the proxy removal',
        sent: 'Proxy removal submitted',
    },
    'give-up-proxy': {
        name: 'Give up proxy',
        noun: 'proxy',
        done: 'Ended',
        confirmed: 'Proxy ended',
        didNotHappen: 'Proxy was not ended',
        unknown: 'Could not confirm the proxy was ended',
        sent: 'Proxy ending submitted',
    },
    'create-pure': {
        name: 'Create pure proxy',
        noun: 'pure proxy',
        done: 'Created',
        confirmed: 'Pure proxy created',
        didNotHappen: 'Pure proxy was not created',
        unknown: 'Could not confirm the pure proxy',
        sent: 'Pure proxy submitted',
    },
    'hand-over': {
        name: 'Hand over pure proxy',
        noun: 'ownership transfer',
        done: 'Transferred',
        confirmed: 'Pure proxy ownership transferred',
        didNotHappen: 'Ownership transfer did not happen',
        unknown: 'Could not confirm the ownership transfer',
        sent: 'Ownership transfer submitted',
    },
    'kill-pure': {
        name: 'Remove pure proxy',
        noun: 'pure proxy removal',
        done: 'Removed',
        confirmed: 'Pure proxy removed',
        didNotHappen: 'Pure proxy was not removed',
        unknown: 'Could not confirm the pure proxy removal',
        sent: 'Pure proxy removal submitted',
    },
    'fee-consent': {
        name: 'Who pays fees',
        noun: 'who pays fees',
        done: 'Set',
        confirmed: 'Who pays fees changed',
        didNotHappen: 'Who pays fees was not changed',
        unknown: 'Could not confirm who pays fees',
        sent: 'Who pays fees submitted',
    },
    'approve-operation': {
        name: 'Approve operation',
        noun: 'operation',
        done: 'Approved',
        confirmed: 'Approved',
        didNotHappen: 'Approval did not happen',
        unknown: 'Could not confirm the approval',
        sent: 'Approval submitted',
    },
    'execute-operation': {
        name: 'Execute operation',
        noun: 'operation',
        done: 'Executed',
        confirmed: 'Operation executed',
        didNotHappen: 'Operation did not run',
        unknown: 'Could not confirm the operation',
        sent: 'Operation submitted',
    },
    'cancel-operation': {
        name: 'Cancel operation',
        noun: 'cancellation',
        done: 'Cancelled',
        confirmed: 'Operation cancelled',
        didNotHappen: 'Operation was not cancelled',
        unknown: 'Could not confirm the cancellation',
        sent: 'Cancellation submitted',
    },
    'execute-announcement': {
        name: 'Execute announced call',
        noun: 'announced call',
        done: 'Executed',
        confirmed: 'Announced call executed',
        didNotHappen: 'Announced call did not run',
        unknown: 'Could not confirm the announced call',
        sent: 'Announced call submitted',
    },
    'withdraw-announcement': {
        name: 'Withdraw announcement',
        noun: 'withdrawal',
        done: 'Withdrawn',
        confirmed: 'Announcement withdrawn',
        didNotHappen: 'Announcement was not withdrawn',
        unknown: 'Could not confirm the withdrawal',
        sent: 'Withdrawal submitted',
    },
    'reject-announcement': {
        name: 'Reject announcement',
        noun: 'rejection',
        done: 'Rejected',
        confirmed: 'Announcement rejected',
        didNotHappen: 'Announcement was not rejected',
        unknown: 'Could not confirm the rejection',
        sent: 'Rejection submitted',
    },
};

/** A lock that only moves or switches its mode, named for what it did. */
const LOCK_STEP_COPY: Record<LockStep, (typeof CHANGE_COPY)[AccountChange]> = {
    move: {
        name: 'Move lock',
        noun: 'lock move',
        done: 'Moved',
        confirmed: 'Lock moved',
        didNotHappen: 'Lock was not moved',
        unknown: 'Could not confirm the lock move',
        sent: 'Lock move sent',
    },
    mode: {
        name: 'Switch lock mode',
        noun: 'lock mode switch',
        done: 'Switched',
        confirmed: 'Lock mode switched',
        didNotHappen: 'Lock mode was not switched',
        unknown: 'Could not confirm the mode switch',
        sent: 'Mode switch sent',
    },
    'move-mode': {
        name: 'Move lock and switch mode',
        noun: 'lock move',
        done: 'Moved',
        confirmed: 'Lock moved and switched',
        didNotHappen: 'Lock was not moved',
        unknown: 'Could not confirm the lock move',
        sent: 'Lock move sent',
    },
};

/** The words that name it in place of its kind, when anything does. */
const namedCopy = (story: TransactionStory) =>
    story.change
        ? CHANGE_COPY[story.change]
        : story.kind === 'lock' && story.lockStep
          ? LOCK_STEP_COPY[story.lockStep]
          : null;
const nounOf = (story: TransactionStory) => namedCopy(story)?.noun ?? NOUN[story.kind];
const doneOf = (story: TransactionStory) => namedCopy(story)?.done ?? DONE[story.kind];
const titlesOf = (story: TransactionStory) => namedCopy(story) ?? VERDICT_TITLES[story.kind];
const sentTitleOf = (story: TransactionStory) => namedCopy(story)?.sent ?? SENT_TITLES[story.kind];

/** The receipt's title ("Transfer sent"): what a still-checking Activity row's sheet is headed. */
export const sentTitle = sentTitleOf;

/** "1.5 τ from Available TAO to Chutes" — the transaction in a line. */
export function describeTransaction(story: TransactionStory): string {
    if (story.kind === 'claim') return `root claim for ${story.from}`;
    if (story.kind === 'identity') return `${story.to} for ${story.from}`;
    // "add stake for Treasury, asked by app.tao.app": the call, for the account, and who asked.
    if (story.kind === 'site') return `${story.to}, asked by ${story.from}`;
    // "Apex lock to Opentensor", "Apex lock to perpetual": nothing left the account.
    if (story.kind === 'lock' && story.lockStep) {
        const to = story.lockStep === 'mode' ? story.to.toLowerCase() : story.to;
        return `${story.from} lock to ${to}`;
    }
    const amount = story.amount
        ? `${groupThousands(raoToTaoString(story.amount.rao))} ${story.amount.unit} `
        : '';
    return `${amount}from ${story.from} to ${story.to}`;
}

function sentence(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The Activity row's name: what the transaction is, never how it ended — the verdict is the
 * badge's job (`activityBadge`), as a Pending row's state is its badge's. "Transfer 1.5 τ",
 * "Swap 25 τ", "Root claim", "Add proxy".
 */
export function activityTitle(story: TransactionStory): string {
    const named = namedCopy(story);
    if (named) return named.name;
    const amount = story.amount
        ? ` ${groupThousands(raoToTaoString(story.amount.rao))} ${story.amount.unit}`
        : '';
    if (story.kind === 'send') return `Transfer${amount}`;
    if (story.kind === 'swap') return `Swap${amount}`;
    if (story.kind === 'basket') return `Basket buy${amount}`;
    if (story.kind === 'lock') return `Lock${amount}`;
    return sentence(NOUN[story.kind]);
}

/** An Activity row still in the journal: sent, no verdict yet — Pending's own word for it. */
export const CHECKING_BADGE = { label: 'CHECKING', variant: 'accent' } as const;

/**
 * The one-word state a settled Activity row wears, in StatusBadge's existing tones. FAILED,
 * not REFUSED: "refused" means nothing was signed or sent (the site contract's word), while a
 * failed transaction was sent and may have cost its fee. UNCONFIRMED, not UNKNOWN: the stem
 * of "Not confirmed yet" — the chain was not heard, which is not a fact about the trade.
 */
export function activityBadge(verdict: TransactionVerdict): {
    label: string;
    variant: 'accent' | 'success' | 'error' | 'warning';
} {
    switch (verdict) {
        case 'confirmed':
            return { label: 'CONFIRMED', variant: 'success' };
        case 'did_not_happen':
            return { label: 'FAILED', variant: 'error' };
        case 'unknown':
            return { label: 'UNCONFIRMED', variant: 'warning' };
        case 'opened':
            return { label: 'OPENED', variant: 'accent' };
        case 'approved':
            return { label: 'APPROVED', variant: 'accent' };
        case 'announced':
            return { label: 'ANNOUNCED', variant: 'accent' };
    }
}

/** The toast held up while the chain is asked. */
export function confirmingMessage(story: TransactionStory): string {
    return `Confirming ${nounOf(story)}: ${describeTransaction(story)}`;
}

/**
 * How a transaction ended. A route can also land without running its call yet: a multisig
 * operation `opened`, waiting for its other approvals, or a call `announced`, waiting out its
 * delay — neither is a confirmation.
 */
export const TRANSACTION_VERDICTS = [
    'confirmed',
    'did_not_happen',
    'unknown',
    'opened',
    'approved',
    'announced',
] as const;
export type TransactionVerdict = (typeof TRANSACTION_VERDICTS)[number];

/** A verdict's toast: confirmed is a success, a call still waiting is news, the rest a failure. */
export function toastTypeOfVerdict(verdict: TransactionVerdict): 'success' | 'info' | 'error' {
    if (verdict === 'confirmed') return 'success';
    return verdict === 'opened' || verdict === 'approved' || verdict === 'announced'
        ? 'info'
        : 'error';
}

/** What still has to happen before an opened or announced call runs. */
const WAITING: Record<'opened' | 'approved' | 'announced', { title: string; next: string }> = {
    opened: { title: 'awaits approvals', next: 'It runs once enough signatories approve.' },
    approved: {
        title: 'approved',
        next: 'It runs when a signatory executes it with its call, once enough have approved.',
    },
    announced: { title: 'announced', next: 'It can be executed once its delay has passed.' },
};

/**
 * A verdict in words. The title says how it ended; the body says what it was, and for
 * anything short of confirmed, why. The toast leads with the title either way, so how it
 * ended is read in words, never only in the toast's colour.
 */
export function verdictCopy(
    story: TransactionStory,
    verdict: TransactionVerdict,
    /** Why it did not go through; ignored for a confirmed one. */
    reason?: string
): { toast: string; title: string; body: string } {
    const titles = titlesOf(story);
    const line = describeTransaction(story);
    if (verdict === 'confirmed') {
        return {
            toast: `${titles.confirmed}: ${line}`,
            title: titles.confirmed,
            body: `${doneOf(story)} ${line}.`,
        };
    }
    if (verdict === 'opened' || verdict === 'approved' || verdict === 'announced') {
        const waiting = WAITING[verdict];
        const title = `${sentence(nounOf(story))} ${waiting.title}`;
        return {
            toast: `${title}: ${line}. ${waiting.next}`,
            title,
            body: `${sentence(line)}. ${waiting.next}`,
        };
    }
    const why = reason ?? 'Check Activity before retrying.';
    const body = `${sentence(line)}. ${why}`;
    const title = verdict === 'did_not_happen' ? titles.didNotHappen : titles.unknown;
    return {
        toast: `${title}: ${line}. ${why}`,
        title,
        body,
    };
}

/**
 * Everything a verdict is announced with, in one place: the toast — the one toast worth
 * reading to the end — and the note said to the lock screen when the app is away.
 */
export function verdictAnnouncement(
    story: TransactionStory,
    verdict: TransactionVerdict,
    reason?: string,
    /** The extrinsic hash of its Activity row, when the journal holds it: both open it. */
    activity?: string
): {
    text: string;
    options: {
        type: 'success' | 'info' | 'error';
        position: 'top';
        duration: number;
        verdict: true;
        activity?: string;
    };
    notice: { title: string; body: string; confirmed: boolean; activity?: string };
} {
    const copy = verdictCopy(story, verdict, reason);
    const opens = activity !== undefined ? { activity } : {};
    return {
        text: copy.toast,
        options: {
            type: toastTypeOfVerdict(verdict),
            position: 'top',
            duration: 8000,
            verdict: true,
            ...opens,
        },
        notice: {
            title: copy.title,
            body: copy.body,
            confirmed: verdict === 'confirmed',
            ...opens,
        },
    };
}

/**
 * What the last attempt said, as the slider takes it (`signingSlider`): it failed — the slider
 * stays live, sliding again retries — or its result is not known yet, and the slider stays shut
 * until what it was about changes.
 */
export function attemptLine(
    outcome: 'failed' | 'unconfirmed',
    word: string,
    sentence: string,
    helpTopic?: HelpTopicId
): SliderLine {
    return { word, cause: outcome, sentence, ...(helpTopic ? { helpTopic } : {}) };
}

/** A signed transaction whose result is not known yet: the slider's word. */
export const UNCONFIRMED_WORD = 'Not confirmed yet';

/**
 * The same, said in plain words: what happened, what may still happen, and what to check
 * before trying again — `where` names the place in the app that shows it.
 */
export function unconfirmedSentence(where: string, what = 'it'): string {
    return `The network hasn't confirmed ${what} yet — it may still go through in the next few minutes. Check ${where} before trying again, so it isn't done twice.`;
}

/** Why an ordinary transaction is "unknown" when the live watch ran out of time. */
export const INCLUSION_UNCONFIRMED = unconfirmedSentence('Activity');

/**
 * Why a journalled transaction past its window is "unknown" — the words its Activity row keeps,
 * where sending the reader to Activity would point at the page they are on.
 */
export const NO_LONGER_PENDING = 'The network no longer has it waiting.';

/** The same, said away from Activity — a toast, the lock screen: where to look first. */
export const NO_LONGER_PENDING_ANNOUNCED = `${NO_LONGER_PENDING} Check Activity before trying again.`;

/** The same outcome as a slider's word, one short line beside `describeShieldOutcome`'s. */
export function shieldOutcomeWord(outcome: ShieldOutcome): string {
    switch (outcome.status) {
        case 'executed':
            return 'Swapped';
        case 'trade_failed':
            return 'Swap failed';
        case 'wrapper_never_landed':
            return "Swap didn't happen";
        case 'wrapper_landed_trade_did_not':
            return 'Fee spent, not swapped';
        case 'undetermined':
            return UNCONFIRMED_WORD;
    }
}

/**
 * What to tell the user about an encrypted transaction. The fee sentence is the part they
 * cannot work out themselves.
 */
export function describeShieldOutcome(
    outcome: ShieldOutcome,
    kind: TransactionActivityKind
): string {
    const noun = NOUN[kind];
    switch (outcome.status) {
        case 'executed':
            return VERDICT_TITLES[kind].confirmed;
        case 'trade_failed':
            return outcome.message;
        case 'wrapper_never_landed':
            return `The encrypted ${noun} never reached a block, so it did not happen and nothing was charged. You can try again.`;
        case 'wrapper_landed_trade_did_not':
            return `The encrypted ${noun} reached a block but did not run there, so it did not happen. Its network fee was spent; the amount was not. You can try again.`;
        case 'undetermined':
            return unconfirmedSentence('Activity', `this ${noun}`);
    }
}

/** The relay said no before anything was sent: what the form and Activity both say. */
export function relayRefusedSentence(kind: TransactionActivityKind): string {
    return `The relay turned this ${NOUN[kind]} down. Nothing was sent — try again.`;
}

/** The verdict an encrypted swap's outcome amounts to. */
export function shieldVerdict(outcome: ShieldOutcome): TransactionVerdict {
    if (outcome.status === 'executed') return 'confirmed';
    return outcome.status === 'undetermined' ? 'unknown' : 'did_not_happen';
}

/**
 * The receipt a killed app still delivers: it says the transaction went out, not how it
 * ended — the tap opens the app, and the journal says the rest.
 */
export function fallbackNotificationCopy(story: TransactionStory): {
    title: string;
    body: string;
} {
    return {
        title: sentTitleOf(story),
        body: `${sentence(describeTransaction(story))} — open the app to see the result.`,
    };
}

export const TEST_NOTIFICATION_COPY = {
    title: 'Test notification',
    body: 'This is how a transaction result reaches you while you are away from the app.',
} as const;

/**
 * What a step is called while the transaction is in the air. Before the first step it is
 * being prepared; a connected wallet signs elsewhere, so its signatures are waits.
 */
export function transactionStepLabel(
    step: PreparedStakingStatus | undefined,
    isInAppWallet: boolean
): string {
    switch (step) {
        case undefined:
            return 'Preparing transaction…';
        case 'signing':
            return isInAppWallet ? 'Signing transaction…' : 'Waiting for approval…';
        case 'signing_wrapper':
            return isInAppWallet ? 'Signing MEV Shield wrapper…' : 'Waiting for second approval…';
        case 'relay_encrypting':
            return 'Encrypting for MEV Shield…';
        case 'relay_submitting':
            return 'Sending encrypted…';
        case 'submitting':
            return 'Submitting to network…';
        case 'accepted':
            return 'Accepted by node';
        case 'verifying':
            return 'Verifying…';
    }
}

/** What assistive tech hears for a transaction found in the air. */
export function inFlightAccessibilityLabel(
    kind: TransactionActivityKind,
    summary: string,
    step: PreparedStakingStatus | undefined,
    isInAppWallet: boolean
): string {
    return `${sentence(NOUN[kind])} in progress: ${summary}. ${transactionStepLabel(
        step,
        isInAppWallet
    )}`;
}

/** The story a journal entry tells; an entry from before units were kept names no amount. */
export function storyOfEntry(
    entry: Pick<PendingTransaction, 'kind' | 'summary' | 'accountChange'>
): TransactionStory {
    const { amountRao, amountUnit, sourceLabel, destLabel } = entry.summary;
    return {
        kind: entry.kind,
        amount:
            typeof amountRao === 'string' &&
            typeof amountUnit === 'string' &&
            /^\d+$/.test(amountRao)
                ? { rao: BigInt(amountRao), unit: amountUnit }
                : null,
        from: sourceLabel,
        to: destLabel,
        ...(isAccountChange(entry.accountChange) ? { change: entry.accountChange } : {}),
        ...(entry.kind === 'lock' && lockStepOfOperation(entry.summary.operation)
            ? { lockStep: lockStepOfOperation(entry.summary.operation) }
            : {}),
    };
}

/**
 * What the chain's refusal of a proxy or multisig step means, in words. `race` marks a refusal
 * that is the normal course of several people acting on one operation — another signatory
 * approved, ran or cancelled it first, a relation changed between the review and the block —
 * so the flow reads the chain again instead of reporting a fault.
 */
export interface ChainRefusalCopy {
    readonly sentence: string;
    readonly verdict: TransactionVerdict;
    readonly race: boolean;
}

const refused = (sentence: string, race = false): ChainRefusalCopy => ({
    sentence,
    verdict: 'did_not_happen',
    race,
});

/** Keyed `Pallet.Error`, as the runtime names them; every error of both pallets has an entry. */
export const PROXY_MULTISIG_REFUSALS: Readonly<Record<string, ChainRefusalCopy>> = {
    'Proxy.TooMany': refused(
        'This account already holds as many proxies or pending announcements as the chain allows.'
    ),
    'Proxy.NotFound': refused('That proxy or announcement no longer exists.', true),
    'Proxy.NotProxy': refused('This account is no longer a proxy of that account.', true),
    'Proxy.Unproxyable': refused('This proxy type does not allow that action.'),
    'Proxy.Duplicate': refused('That proxy is already set up.', true),
    'Proxy.NoPermission': refused('A proxy cannot grant or remove more access than it holds.'),
    'Proxy.Unannounced': refused(
        'This action was not announced, or its waiting period has not ended yet.'
    ),
    'Proxy.NoSelfProxy': refused('An account cannot be its own proxy.'),
    'Proxy.AnnouncementDepositInvariantViolated': refused(
        'The chain could not settle the announcement deposit.'
    ),
    'Proxy.InvalidDerivedAccountId': refused(
        'The chain could not derive an address for the pure proxy.'
    ),
    'Multisig.MinimumThreshold': refused('A multisig needs at least two approvals.'),
    'Multisig.AlreadyApproved': refused('This account has already approved the operation.', true),
    'Multisig.NoApprovalsNeeded': refused(
        'The operation already has every approval it needs.',
        true
    ),
    'Multisig.TooFewSignatories': refused('A multisig needs at least two signatories.'),
    'Multisig.TooManySignatories': refused(
        'This multisig has more signatories than the chain allows.'
    ),
    'Multisig.SignatoriesOutOfOrder': refused(
        'The signatories were not in the order the chain expects.'
    ),
    'Multisig.SenderInSignatories': refused(
        'The signing account was also listed among the other signatories.'
    ),
    'Multisig.NotFound': refused(
        'The operation is no longer pending: it was executed or cancelled.',
        true
    ),
    'Multisig.NotOwner': refused('Only the account that opened the operation can cancel it.'),
    'Multisig.NoTimepoint': refused(
        'The operation is already under way, and this approval did not name it.',
        true
    ),
    'Multisig.WrongTimepoint': refused(
        'The operation was opened again since it was read. Refresh and try again.',
        true
    ),
    'Multisig.UnexpectedTimepoint': refused(
        'The operation is no longer under way: it was executed or cancelled.',
        true
    ),
    'Multisig.MaxWeightTooLow': refused(
        'The approval did not allow enough weight to run the call.'
    ),
    'Multisig.AlreadyStored': refused('This call data is already stored.'),
    /**
     * A call filter turned it away: the proxy type's own filter (a lasting no) or safe mode (a
     * pause). Which one is told apart where safe mode is read, so the sentence covers both.
     */
    'System.CallFiltered': refused(
        'The chain filtered this action out: the proxy’s type does not allow it, or the chain is in safe mode.'
    ),
};

/** The pool turned the transaction away before any block: whoever pays its fee cannot. */
export const FEE_PAYER_CANNOT_PAY = refused(
    'The account paying the network fee does not have enough free TAO.'
);

/** Lock and stake-availability refusals, named by metadata on every network. */
const SUBTENSOR_LOCK_REFUSALS: Readonly<Record<string, ChainRefusalCopy>> = {
    'SubtensorModule.StakeUnavailable': refused(
        'That stake is locked or held as collateral — only the available part can leave this subnet.'
    ),
    'SubtensorModule.RootStakeLocked': refused(
        'That root stake is still in its hold period. Try again once it ends.'
    ),
    'SubtensorModule.LockHotkeyMismatch': refused(
        'This subnet’s lock is on another validator. Move the lock to the chosen validator first.'
    ),
    'SubtensorModule.InsufficientStakeForLock': refused(
        'There is not enough stake on this subnet for that lock.'
    ),
    'SubtensorModule.NoExistingLock': refused('There is no existing lock on this subnet.'),
};

/** The words for `Pallet.Error`, or null for an error this table does not cover. */
export function chainRefusalCopy(pallet: string, error: string): ChainRefusalCopy | null {
    const name = `${pallet}.${error}`;
    return PROXY_MULTISIG_REFUSALS[name] ?? SUBTENSOR_LOCK_REFUSALS[name] ?? null;
}

/**
 * A routed signature's own words for the balance errors a deposit inside its route meets — a
 * multisig whose operation announces, short at its last approval. Only a route's verdict
 * reads them; any other transaction keeps its own words for these errors.
 */
const ROUTED_REFUSALS: Readonly<Record<string, ChainRefusalCopy>> = {
    'Balances.InsufficientBalance': refused(
        'The account it ran as did not hold enough free TAO for it, a deposit included.'
    ),
    'Balances.LiquidityRestrictions': refused(
        'The account it ran as could not set that much aside: part of its balance is locked.'
    ),
};

/**
 * The words for a routed dispatch error named `Pallet.Error`: a proxy or multisig one, or a
 * balance error a deposit inside the route met.
 */
export function refusalCopyOfError(errorName: string | undefined): ChainRefusalCopy | null {
    const [pallet, error] = errorName?.split('.') ?? [];
    if (!pallet || !error) return null;
    return chainRefusalCopy(pallet, error) ?? ROUTED_REFUSALS[`${pallet}.${error}`] ?? null;
}

/** A transaction found in a block, as the chain reported it. */
export type LandedDispatch =
    | {
          readonly dispatchSuccess: true;
          readonly routedEffect?: 'opened' | 'approved' | 'announced';
      }
    | {
          readonly dispatchSuccess: false;
          readonly message: string;
          readonly errorName?: string;
      };

/**
 * The verdict a landed transaction is announced with. A routed one (`routed`) says what its
 * route left — run, opened, announced — and a proxy or multisig refusal in the words of
 * `chainRefusalCopy`; any other keeps the verdict it has always had.
 */
export function landedVerdict(
    landed: LandedDispatch,
    routed: boolean
): { readonly verdict: TransactionVerdict; readonly reason?: string } {
    if (landed.dispatchSuccess) {
        return { verdict: routed && landed.routedEffect ? landed.routedEffect : 'confirmed' };
    }
    const copy = routed ? refusalCopyOfError(landed.errorName) : null;
    return { verdict: 'did_not_happen', reason: copy?.sentence ?? landed.message };
}

/**
 * Why a route stops before anything is signed, when a runtime guard would refuse it at dispatch
 * whatever the proxy or multisig allows. `account` names the account in the user's own words.
 */
export function coldkeySwapGuardCopy(
    state: Exclude<ColdkeySwapState, 'none' | 'locked-announced'>,
    account: string
): string {
    if (state === 'disputed') {
        return `${account} is under a disputed coldkey swap, and the chain refuses every action from it until the dispute is settled.`;
    }
    return state === 'locked'
        ? `${account} has a recovery lock on its coldkey, and the chain refuses almost every action from it until it moves to another coldkey or the lock is lifted.`
        : `${account} has a coldkey swap announced, and the chain refuses almost every action from it until the swap completes.`;
}

/**
 * The chain is paused in safe mode: proxy calls wait, multisig approvals still go through. `wait`
 * is how long is left in `countdownWords`' words ("now" once it ends).
 */
export function safeModeGuardCopy(wait: string): string {
    return wait === 'now'
        ? 'The chain is leaving safe mode. Try again in a moment.'
        : `The chain is in safe mode for another ${wait}. Actions through a proxy wait until then.`;
}
