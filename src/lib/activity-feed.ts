/**
 * What Activity lists: everything signed on this phone, on the network in view — the journal's
 * open entries still CHECKING, and the settled records with their verdicts — one list, newest
 * first. The words come from `transaction-copy` (`activityTitle`, `activityBadge`); this module
 * only merges the two stores and names each row's mark.
 */
import type { IconName } from '@/src/icons';
import type { AccountChange } from './account-change';
import { shownUnder, type PendingTransaction } from './pending-transactions';
import { isSameAccount } from './address-format';
import type { SettledTransaction } from './settled-transactions';
import type { TransactionActivityKind } from './transaction-activity';

export type ActivityRow =
    /** Still in the journal: sent, no verdict yet. */
    | { readonly state: 'checking'; readonly entry: PendingTransaction }
    /** Settled: the verdict the user was announced. */
    | { readonly state: 'settled'; readonly record: SettledTransaction };

/**
 * One list from the two stores. A crash between the record write and the journal removal
 * leaves a transaction in both; the settled record wins, deduped by its hash.
 */
export function activityRows(
    entries: readonly PendingTransaction[],
    settled: readonly SettledTransaction[]
): ActivityRow[] {
    const settledHashes = new Set(settled.map(record => record.extrinsicHash));
    const rows: ActivityRow[] = [
        ...entries
            .filter(entry => !settledHashes.has(entry.extrinsicHash))
            .map(entry => ({ state: 'checking' as const, entry })),
        ...settled.map(record => ({ state: 'settled' as const, record })),
    ];
    return rows.sort((a, b) => submittedAtOf(b) - submittedAtOf(a));
}

/**
 * The rows a form's own Activity lists beside it on a window with room (the owner's decision,
 * 2026-11-12): only its kind — swaps beside Swap, transfers beside Send — and only for the
 * account in view (the one a row acts for: `shownUnder` while it is checked, its record after).
 */
export function activityRowsOf(
    rows: readonly ActivityRow[],
    kinds: readonly TransactionActivityKind[],
    account: string | null
): ActivityRow[] {
    if (account === null) return [];
    return rows.filter(row => {
        const kind = row.state === 'checking' ? row.entry.kind : row.record.kind;
        return kinds.includes(kind) && isSameAccount(actsForOf(row), account);
    });
}

/** The account a row acts for: the journal's rule while it is checked, its record after. */
export function actsForOf(row: ActivityRow): string {
    return row.state === 'checking' ? shownUnder(row.entry) : row.record.actsFor;
}

export function submittedAtOf(row: ActivityRow): number {
    return row.state === 'checking' ? row.entry.submittedAt : row.record.submittedAt;
}

const KIND_GLYPH: Record<TransactionActivityKind, IconName> = {
    // A past movement, not the Send command: history's own arrow.
    send: 'sent',
    swap: 'swap',
    basket: 'baskets',
    claim: 'claim',
    identity: 'identity',
    site: 'site',
    lock: 'locked-stake',
};

/**
 * An account operation's mark, by what it did — never a waiting clock: an executed,
 * cancelled or withdrawn row is done. Removals have no corner mark of their own, so they
 * wear the bare relation.
 */
const CHANGE_GLYPH: Record<AccountChange, IconName> = {
    'add-proxy': 'proxy-create',
    'remove-proxy': 'proxy',
    'give-up-proxy': 'proxy',
    'create-pure': 'pure-proxy-create',
    'hand-over': 'transfer-ownership',
    'kill-pure': 'pure-proxy',
    'fee-consent': 'proxy',
    'approve-operation': 'multisig',
    'execute-operation': 'multisig',
    'cancel-operation': 'multisig',
    'execute-announcement': 'proxy',
    'withdraw-announcement': 'proxy',
    'reject-announcement': 'proxy',
};

/** The row's mark: chosen by the operation where there is one, else by the kind. */
export function activityGlyph(
    kind: TransactionActivityKind,
    change: AccountChange | undefined
): IconName {
    return change !== undefined ? CHANGE_GLYPH[change] : KIND_GLYPH[kind];
}
