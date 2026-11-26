/**
 * What an account's actions sheet offers, in the order the browser extension's account menu
 * lists them. A decision, not a layout: the sheet draws what this returns.
 */
import {
    isInAppSource,
    isStoredSource,
    type StoredSignerDescriptor,
    type WalletSource,
} from '@/src/types/wallet';
import { groupThousands } from './group-thousands';
import type { HelpTopicId } from './help-topics';
import type { ChainBlock, ChainCheck } from './chain-removal';
import { PURE_GONE_WORDS } from './pure-flows';
import type { LedgerAction } from './ledger-action';

export type AccountAction =
    | 'details'
    | 'copy'
    | 'rename'
    | 'reveal'
    | 'reconnect'
    | 'withdraw'
    | 'export-metadata'
    | 'hand-over'
    | 'new-operation'
    | 'share-setup'
    | 'import-setup'
    | 'portfolio'
    | 'remove'
    | 'disable';

/**
 * One list per kind of account, the same in Manage accounts and behind ⋯ on its page
 * (2026-10-29): what it is, its name, then the kind's own commands, then the portfolio and its
 * removal. A command that signs through routes is not listed where the network has none.
 */
export function accountActions(
    wallet: { readonly source: WalletSource },
    context: {
        /** What its Ledger asks for (`ledgerActionOf`); null for any other row. */
        readonly ledger?: LedgerAction | null;
        /** The network signs through proxies (`offers(…, 'routedSigning')`, the caller's to ask). */
        readonly routes?: boolean;
        /** A pure proxy: handed over, never the spawner of another. */
        readonly pure?: boolean;
        readonly multisig?: boolean;
        /**
         * A pure's verified creation point is kept for the network in view; undefined until the
         * package is read — its rows wait for it, so the menu never grows under the finger.
         */
        readonly metadata?: boolean;
    }
): AccountAction[] {
    // A pure: its funds sent on, its metadata given away, then the one step that cannot be
    // taken back — as the extension orders them (2026-10-30). Adding a proxy and creating
    // a pure live in Add account alone (2026-10-30); ending it on chain is its removal's.
    const own: AccountAction[] = [];
    if (context.pure && context.metadata !== undefined) {
        if (context.routes) own.push('withdraw');
        if (context.metadata) own.push('export-metadata');
        if (context.routes) own.push('hand-over');
    }
    // A multisig: by use — a new operation, then its setup given to the others or taken in.
    if (context.multisig && context.routes)
        own.push('new-operation', 'share-setup', 'import-setup');
    // The account's own page leads: what it is, before what to do with it (2026-10-23).
    // Switching the active account lives in the Accounts sheet alone (2026-10-23).
    const actions: AccountAction[] = ['details'];
    // A dev account is named by its definition and shown in full, and its key is public, not a
    // phrase of the user's: it is not removed, only switched off, as on its own page.
    if (wallet.source === 'dev') return [...actions, 'copy', ...own, 'disable'];
    actions.push('copy', 'rename');
    // Only an account whose keys live here has a phrase to show.
    if (isInAppSource(wallet.source)) actions.push('reveal');
    if (context.ledger) actions.push('reconnect');
    actions.push(...own, 'portfolio', 'remove');
    return actions;
}

/** A row shown inactive, in the words its page would refuse it with. */
export interface RowBlock {
    readonly text: string;
    readonly topic?: HelpTopicId;
}

/**
 * Why a row that signs as the account is inactive; null where it is a choice and its page
 * decides (`useHandOverBlock`). A pure the chain no longer holds outranks the rest; then no route
 * from here (`noAccessLabelOf`: a read that found none, or one cut short — never one still read,
 * nor one that failed); then the row's own block.
 */
export function signingRowBlock(input: {
    readonly gone?: boolean;
    readonly noAccess?: string | null;
    readonly own?: RowBlock | null;
}): RowBlock | null {
    if (input.gone) return PURE_GONE_WORDS;
    if (input.noAccess) return { text: input.noAccess };
    return input.own ?? null;
}

/**
 * Whether removing one account leaves the device with none of its own. A dev account is listed
 * but never stored — switched off, not removed — so it does not count.
 */
export function isLastStoredAccount(
    wallets: readonly { readonly source: WalletSource }[]
): boolean {
    return wallets.filter(wallet => isStoredSource(wallet.source)).length === 1;
}

/**
 * What removing an account costs, said before it is done: an account whose keys live here
 * takes its seed phrase with it, and the last account leaves the device with none.
 */
export function removalWarning(source: WalletSource, isLastAccount: boolean): string {
    if (isInAppSource(source)) {
        return isLastAccount
            ? 'This is the last account. Its seed phrase will be deleted from this device — without a backup it cannot be recovered.'
            : 'Its seed phrase will be deleted from this device — without a backup it cannot be recovered.';
    }
    return isLastAccount
        ? 'This is the last account. It will be removed from this device.'
        : 'The account will be removed from this device.';
}

/** What a row is, for its removal: its own keys here, or which account on chain it mirrors. */
export type RemovalKind = 'key' | 'proxy' | 'pure' | 'multisig' | 'watched';

/** `descriptor` is the row's proven one (`signerDescriptorOf`), or null. */
export function removalKindOf(
    source: WalletSource,
    descriptor: Pick<StoredSignerDescriptor, 'kind'> | null
): RemovalKind {
    if (isInAppSource(source) || source === 'ledger') return 'key';
    switch (descriptor?.kind) {
        case 'multisig':
            return 'multisig';
        case 'pure_proxy':
            return 'pure';
        case 'delegated':
            return 'proxy';
        default:
            return 'watched';
    }
}

/**
 * The facts a removal is said by, read before it is shown — each a name or a count of something
 * on this phone. Absent means none.
 */
export interface RemovalFacts {
    readonly isLastAccount: boolean;
    /** The network a chain step runs on, as the app names it. */
    readonly network: string;
    /** A pure: the multisigs here among its controllers. */
    readonly controllingMultisigs?: readonly string[];
    /** A pure: operations and announcements waiting here that run through it. */
    readonly waitingThrough?: number;
    /** A pure: operations of the multisigs controlling it whose call this phone does not hold. */
    readonly unknownCalls?: number;
    /** A pure: its verified creation point, as the extension's "Export metadata" writes it. */
    readonly creationPoint?: string;
    /** A multisig: its open operations whose deposit a key here holds. */
    readonly depositsHeld?: number;
    /** A multisig: operations whose call data only this phone holds. */
    readonly callDataOnlyHere?: number;
    /** A multisig: open operations announcing a call only this phone holds, lost with it. */
    readonly announcedOnlyHere?: number;
    /** A multisig: the pures here it controls. */
    readonly controlledPures?: readonly string[];
    /** A multisig: a pure it is creating, still waiting to be captured here. */
    readonly creatingPure?: boolean;
    /** A key: the pures it created and the multisigs it signs for. */
    readonly createdPures?: readonly string[];
    readonly signsFor?: readonly string[];
    /** A key: the rows here no other key reaches without it, view only after this. */
    readonly viewOnlyAfter?: readonly string[];
    /** Its proxy relations kept on this phone, as real and as delegate, its removal takes. */
    readonly relationRecords?: number;
    /**
     * Why "This phone and chain" cannot run now, read fresh by the rule its operation page signs
     * by (`chain-removal`): empty when it can, absent while not known.
     */
    readonly chainBlocks?: readonly ChainBlock[];
    /** The open announcement among them: where its way out leads, and who clears it. */
    readonly chainAnnouncement?: ChainCheck['announcement'];
}

export interface RemovalLine {
    readonly text: string;
    readonly tone: 'error' | 'warning';
    readonly help?: HelpTopicId;
}

export interface RemovalPlan {
    /** The second choice beside "This phone", ending it on chain too; null when there is none. */
    readonly chainStep: 'give-up-proxy' | 'kill-pure' | null;
    /** What "This phone" leaves behind, in this order. */
    readonly lines: readonly RemovalLine[];
    readonly confirm: 'Remove account' | 'Remove anyway';
}

const listOf = (names: readonly string[]) => names.join(', ');
const count = (n: number, one: string, many: string) =>
    `${groupThousands(String(n))} ${n === 1 ? one : many}`;

/**
 * What removing a row from this phone says, and whether it can also be ended on chain.
 * Never refused: each of these is its own account on chain, and removing it from this phone
 * changes nothing there (2026-10-16). Each line only when it is true.
 */
export function removalPlan(
    source: WalletSource,
    kind: RemovalKind,
    facts: RemovalFacts
): RemovalPlan {
    const lines: RemovalLine[] = [];
    switch (kind) {
        case 'key': {
            lines.push({ text: removalWarning(source, facts.isLastAccount), tone: 'error' });
            if (facts.createdPures?.length) {
                lines.push({
                    text: `It created ${listOf(facts.createdPures)}.`,
                    tone: 'warning',
                    help: 'remove-key-dependents',
                });
            }
            if (facts.signsFor?.length) {
                lines.push({
                    text: `It signs for ${listOf(facts.signsFor)}.`,
                    tone: 'warning',
                    // One (?) for what depends on it: on the first of these lines.
                    ...(facts.createdPures?.length
                        ? {}
                        : { help: 'remove-key-dependents' as const }),
                });
            }
            if (facts.viewOnlyAfter?.length) {
                lines.push({
                    text: `${listOf(facts.viewOnlyAfter)} will be view only here.`,
                    tone: 'warning',
                    ...(facts.createdPures?.length || facts.signsFor?.length
                        ? {}
                        : { help: 'remove-key-dependents' as const }),
                });
            }
            break;
        }
        case 'proxy':
            // Its records say it where there are any: the relation itself stays on the chain —
            // unless no key here is its proxy any more, and nothing of this phone's is there.
            if (!facts.relationRecords && !facts.chainBlocks?.includes('nothing-to-end')) {
                lines.push({
                    text: 'Its proxy stays on the chain, and the account it acts for keeps it.',
                    tone: 'warning',
                });
            }
            break;
        case 'pure':
            lines.push(
                // Gone from the chain: nothing is left there to lose with its creation point.
                facts.chainBlocks?.includes('gone')
                    ? { text: PURE_GONE_WORDS.text, tone: 'warning', help: PURE_GONE_WORDS.topic }
                    : {
                          text: 'It stays on the chain. Without its creation point it can no longer be removed there.',
                          tone: 'error',
                          help: 'pure-remove-from-phone',
                      }
            );
            if (facts.controllingMultisigs?.length) {
                lines.push({
                    text: `${listOf(facts.controllingMultisigs)} still ${facts.controllingMultisigs.length === 1 ? 'controls' : 'control'} it, and will no longer list it.`,
                    tone: 'warning',
                });
            }
            if (facts.waitingThrough) {
                lines.push({
                    text: `${count(facts.waitingThrough, 'item waiting', 'items waiting')} through it ${facts.waitingThrough === 1 ? 'stays' : 'stay'} in Pending.`,
                    tone: 'warning',
                });
            }
            if (facts.unknownCalls) {
                lines.push({
                    text: `${count(facts.unknownCalls, 'operation', 'operations')} here ${facts.unknownCalls === 1 ? 'runs' : 'run'} a call this phone does not hold.`,
                    tone: 'warning',
                });
            }
            break;
        case 'multisig':
            lines.push({
                text: 'What it holds stays at its address and is back when it is added again.',
                tone: 'warning',
            });
            if (facts.depositsHeld) {
                lines.push({
                    text: `${count(facts.depositsHeld, 'open operation keeps its', 'open operations keep their')} deposit reserved until cancelled.`,
                    tone: 'warning',
                });
            }
            if (facts.callDataOnlyHere) {
                lines.push({
                    text: `Only this phone holds the call of ${count(facts.callDataOnlyHere, 'operation', 'operations')}. Share setup first.`,
                    tone: 'warning',
                    help: 'multisig-share',
                });
            }
            if (facts.announcedOnlyHere) {
                lines.push({
                    text: `${count(facts.announcedOnlyHere, 'open operation announces a call', 'open operations announce calls')} only this phone holds. Once removed, ${facts.announcedOnlyHere === 1 ? 'it' : 'they'} cannot run.`,
                    tone: 'warning',
                });
            }
            if (facts.controlledPures?.length) {
                lines.push({
                    text: `${listOf(facts.controlledPures)} can no longer be used here.`,
                    tone: 'warning',
                });
            }
            if (facts.creatingPure) {
                lines.push({
                    text: 'The pure proxy it is creating will no longer be added here.',
                    tone: 'warning',
                });
            }
            break;
        case 'watched':
            lines.push({ text: removalWarning(source, facts.isLastAccount), tone: 'error' });
            break;
    }
    // Its proxy relations kept here, as real or as delegate: they go with it, whatever it is.
    if (facts.relationRecords) {
        lines.push({
            text: 'Its proxy records leave this phone; the chain keeps them.',
            tone: 'warning',
        });
    }
    const dependents =
        kind === 'key' &&
        !!(facts.createdPures?.length || facts.signsFor?.length || facts.viewOnlyAfter?.length);
    return {
        chainStep: kind === 'proxy' ? 'give-up-proxy' : kind === 'pure' ? 'kill-pure' : null,
        lines,
        confirm: dependents ? 'Remove anyway' : 'Remove account',
    };
}
