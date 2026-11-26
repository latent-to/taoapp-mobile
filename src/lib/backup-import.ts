/**
 * Decisions behind the backup import screen: what the file says before it is opened, which
 * accounts may be selected, and what a run over the selection actually did. The screen renders
 * these results; it does not decide them.
 */

import { compareAccountsByLabel } from '@/src/lib/account-list';
import {
    WalletBackupError,
    type BackupAccountChoice,
    type BackupSignerKind,
    type WalletBackupEnvelope,
} from '@/src/lib/wallet-backup';
import { isStoredSource, type WalletSource } from '@/src/types/wallet';
import {
    canonicalAddress,
    carriedRelationCount,
    hasCarriedData,
    type RecoveryPackage,
} from '@/src/lib/wallet-recovery';

/**
 * The source a backup's account is drawn with, for the badge every account row wears: a
 * watched address, a Ledger, a dev account. A key wears no badge, and the kinds this phone does
 * not keep as an account of their own have none to wear.
 */
export function backupRowSource(kind: BackupSignerKind): WalletSource | null {
    if (kind === 'watch_only') return 'viewonly';
    if (kind === 'ledger' || kind === 'dev') return kind;
    return null;
}

export interface BackupSummary {
    createdAt: string;
    accountCount: number;
    hint: string | null;
}

/** Shown before the password is asked, so the user can tell one backup file from another. */
export function summarizeBackup(envelope: WalletBackupEnvelope): BackupSummary {
    const created = new Date(envelope.createdAt);
    return {
        createdAt: Number.isFinite(created.getTime())
            ? created.toLocaleDateString(undefined, {
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
              })
            : 'Unknown date',
        accountCount: envelope.accountCount,
        hint: envelope.hint ?? null,
    };
}

export interface ExistingAccountRef {
    address: string;
    /** A watch-only entry has no key, so a backup restore may still add one. */
    source: WalletSource;
}

export interface BackupImportRow extends BackupAccountChoice {
    /** Its key is already on this device: shown, never selectable, never imported twice. */
    alreadyPresent: boolean;
    /**
     * The account is on this phone in any form, watched included: what Replace removes first and
     * brings back from the file. Apart from `alreadyPresent`, which only blocks an import.
     */
    onPhone: boolean;
    /** The address is only watched here; importing makes that account a key or a Ledger. */
    upgradesWatchOnly: boolean;
    /** Ticked when the backup opens: everything that can be imported, keys and watched rows. */
    selectable: boolean;
    /**
     * How a ticked row lands here, decided once and read by the run: its key, its Ledger, or
     * its address watched. A kept kind (multisig, pure proxy, QR signer, USB-only Ledger) is
     * watched only where the package keeps its definition (`watchKeepsKind`); null when the row
     * cannot be added at all.
     */
    addsAs: 'key' | 'ledger' | 'watch' | null;
    /** Can be ticked: what a run can add and is not here yet. A watched kept row starts unticked. */
    tickable: boolean;
}

/**
 * Marks accounts this device already has. They stay visible — someone comparing the file
 * against their wallet list needs to see that the account is there, not wonder where it went.
 * A key or a Ledger may still land on an address this device only watches: the import path
 * upgrades it in place. A watched address adds nothing, so any account at its address is the
 * same account already. A shown dev account is lent, not held: an account at its address is
 * restored like any other.
 */
export function buildImportRows(
    choices: readonly BackupAccountChoice[],
    existingAccounts: readonly ExistingAccountRef[],
    /** Canonical addresses whose kept kind survives being watched (`watchableInFile`). */
    watchable: ReadonlySet<string> = new Set()
): BackupImportRow[] {
    // Compared as accounts, as the import paths compare them: one key, any ss58 spelling.
    const accountOf = (address: string) => canonicalAddress(address) ?? address;
    const kept = existingAccounts.filter(a => isStoredSource(a.source));
    const held = new Set(kept.filter(a => a.source !== 'viewonly').map(a => accountOf(a.address)));
    const watched = new Set(
        kept.filter(a => a.source === 'viewonly').map(a => accountOf(a.address))
    );
    return choices.map(choice => {
        const account = accountOf(choice.address);
        // A key or a Ledger may land on an address this device only watches: the account is
        // upgraded in place. A watched address adds nothing to an account already here.
        const upgrades = choice.kind === 'software' || choice.kind === 'ledger';
        const alreadyPresent = upgrades
            ? held.has(account)
            : held.has(account) || watched.has(account);
        const upgradesWatchOnly = upgrades && !alreadyPresent && watched.has(account);
        const addsAs: BackupImportRow['addsAs'] = choice.importable
            ? choice.kind === 'software'
                ? 'key'
                : choice.kind === 'ledger'
                  ? 'ledger'
                  : 'watch'
            : choice.kind !== 'software' && watchable.has(account)
              ? 'watch'
              : null;
        return {
            ...choice,
            alreadyPresent,
            onPhone: held.has(account) || watched.has(account),
            upgradesWatchOnly,
            selectable: choice.importable && !alreadyPresent,
            addsAs,
            // Watching an address already here adds nothing, whatever the row is.
            tickable:
                addsAs !== null && !alreadyPresent && !(addsAs === 'watch' && watched.has(account)),
            blockedReason: alreadyPresent ? 'Already in your accounts' : choice.blockedReason,
        };
    });
}

/**
 * Two groups, each ordered by label the same way every other account list in the app is: what
 * the user can act on, and what is only there to be seen. The screen shows the first and keeps
 * the second behind a collapsed section — it is reassurance that nothing was lost, not a list
 * anyone needs open.
 */
export function groupImportRows(rows: readonly BackupImportRow[]): {
    importable: BackupImportRow[];
    blocked: BackupImportRow[];
} {
    const byLabel = (a: BackupImportRow, b: BackupImportRow) => compareAccountsByLabel(a, b);
    return {
        importable: rows.filter(row => row.selectable).sort(byLabel),
        blocked: rows.filter(row => !row.selectable).sort(byLabel),
    };
}

/** Everything that can be imported, for the "select all" control and its enabled state. */
export function selectableIds(rows: readonly BackupImportRow[]): string[] {
    return rows.filter(row => row.selectable).map(row => row.id);
}

/** Everything a run can add: the selectable rows and the kept ones that can be watched. */
export function tickableIds(rows: readonly BackupImportRow[]): string[] {
    return rows.filter(row => row.tickable).map(row => row.id);
}

/** A kept row ticked to be watched: blocked for import, added as watch-only. */
export const watchesKeptRow = (row: BackupImportRow): boolean =>
    row.addsAs === 'watch' && !row.importable;

/**
 * What a restore does with the accounts on this phone: adds the file's to them, or replaces
 * them — every account here removed first, then the file restored as onto an empty phone.
 */
export type RestoreOnPhone = 'add' | 'replace';

/** The accounts a restore's rows are checked against: none once the phone is to be replaced. */
export function accountsRestoredOnto<T>(onPhone: RestoreOnPhone, here: readonly T[]): readonly T[] {
    return onPhone === 'replace' ? [] : here;
}

/** Whether the restore asks what to do with the phone's accounts: only when it holds any. */
export function asksOnPhone(input: {
    readonly accountTransfer: boolean;
    readonly rowsHere: number;
    readonly devAccountsOn: number;
}): boolean {
    return !input.accountTransfer && (input.rowsHere > 0 || input.devAccountsOn > 0);
}

/**
 * The selection once the choice changes: to replace, every account the phone already had joins
 * it — removed first, it comes back only from the file; to add, it narrows to what can be added.
 */
export function selectionOnPhone(
    selected: readonly string[],
    to: RestoreOnPhone,
    rows: { readonly add: readonly BackupImportRow[]; readonly replace: readonly BackupImportRow[] }
): string[] {
    if (to === 'add') {
        const addable = tickableIds(rows.add);
        return selected.filter(id => addable.includes(id));
    }
    const here = rows.add.filter(row => row.onPhone).map(row => row.id);
    // Whatever the run can add back, a kept account watched here included: Replace removes it first.
    const restorable = tickableIds(rows.replace);
    return [...new Set([...selected, ...here.filter(id => restorable.includes(id))])];
}

export function toggleSelection(selected: readonly string[], id: string): string[] {
    return selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id];
}

export interface ImportOutcome {
    id: string;
    label: string;
    status: 'imported' | 'failed';
    error?: string;
    /** False for a failure a second try cannot cure: the run does not select it again. */
    retryable?: boolean;
}

/**
 * One line the user can act on. Partial success is normal here — a single bad account must not
 * present the whole run as a failure, and a silent partial success would be worse still.
 */
export function describeImportOutcome(outcomes: readonly ImportOutcome[]): {
    message: string;
    failed: ImportOutcome[];
} {
    const imported = outcomes.filter(outcome => outcome.status === 'imported');
    const failed = outcomes.filter(outcome => outcome.status === 'failed');
    const plural = (count: number) => (count === 1 ? 'account' : 'accounts');

    if (failed.length === 0) {
        return { message: `Imported ${imported.length} ${plural(imported.length)}.`, failed };
    }
    if (imported.length === 0) {
        return { message: `Could not import ${failed.length} ${plural(failed.length)}.`, failed };
    }
    return {
        message: `Imported ${imported.length} of ${outcomes.length} ${plural(outcomes.length)}; ${failed.length} failed.`,
        failed,
    };
}

const NEEDS_NEWER_APP = 'This backup needs a newer TAOApp. Update the app and scan again.';
/** A version or cipher this build does not know: a newer extension's backup, not a broken one. */
const NEWER_BACKUP = /^Unsupported (backup version|backup encryption|vault version)/;

/** What to say when a complete, intact series is still not a backup this app can open. */
export function transferReadError(cause: unknown): string {
    const message = cause instanceof WalletBackupError ? cause.message : '';
    return NEWER_BACKUP.test(message) ? NEEDS_NEWER_APP : "These QR codes aren't from TAOApp.";
}

/**
 * What to say when a transfer does not open: a whole wallet with the password typed in the
 * extension, one account with the confirmation code it shows. Null leaves the backup's own words.
 */
export function transferUnlockError(cause: unknown, accountTransfer = false): string | null {
    if (!(cause instanceof WalletBackupError)) return null;
    if (cause.isPasswordError && cause.message === 'Wrong backup password.') {
        return accountTransfer
            ? 'Wrong code. Check it in the TAOApp extension and try again.'
            : 'Wrong password. Enter the one you used in the TAOApp extension.';
    }
    return NEWER_BACKUP.test(cause.message) ? NEEDS_NEWER_APP : null;
}

export interface RestoreAction {
    enabled: boolean;
    label: string;
}

const accounts = (count: number) => `${count} ${count === 1 ? 'account' : 'accounts'}`;

/**
 * The label of a run that only keeps what the file carries beside its accounts (pending data,
 * site permissions), and its line once kept.
 */
export const KEEP_PENDING_DATA = 'Keep the rest of this backup';
const KEPT_PENDING_DATA = 'Kept the rest of this backup.';

/**
 * The restore button. Multisig, pure proxy and the other keyless accounts in the file are saved
 * on every run, so a file holding only those can still be restored — the button says what it
 * will do rather than asking for a selection that cannot exist. The same holds for a file
 * whose only remaining content is pending data (announcements, call data, an unfinished pure
 * proxy setup): every key already here, or a save that failed after the keys went in. It stays
 * possible to keep it, whatever is selected or counted. After a failed save, `recoveryToKeep`
 * is whatever a run keeps (`restoreRunKeepsRecovery`): the line asked to tap Keep again.
 */
export function restoreAction(input: {
    selectedCount: number;
    keptCount: number;
    retrying: boolean;
    /** `hasRecoveryToKeep` of the opened file; `restoreRunKeepsRecovery` after a failed save. */
    recoveryToKeep?: boolean;
    /** The phone's accounts are to be replaced: the action says so. */
    replacing?: boolean;
}): RestoreAction {
    const action = restoreActionOf(input);
    if (!input.replacing || !action.enabled) return action;
    return {
        ...action,
        label: `Replace and ${action.label[0].toLowerCase()}${action.label.slice(1)}`,
    };
}

function restoreActionOf(input: {
    selectedCount: number;
    keptCount: number;
    retrying: boolean;
    recoveryToKeep?: boolean;
}): RestoreAction {
    if (input.selectedCount === 0) {
        if (input.keptCount > 0) {
            return { enabled: true, label: `Keep ${accounts(input.keptCount)} for later` };
        }
        return input.recoveryToKeep
            ? { enabled: true, label: KEEP_PENDING_DATA }
            : { enabled: false, label: 'Import 0 accounts' };
    }
    return {
        enabled: true,
        label: `${input.retrying ? 'Try again with' : 'Import'} ${accounts(input.selectedCount)}`,
    };
}

/**
 * Whether a restore run writes the recovery package (every run does, whatever
 * was selected). The package is the file's validated keyless accounts, its network data —
 * announcements, call data, the meta of an unfinished pure proxy setup — and its quarantine,
 * so a file holding software accounts only still keeps what it carries beside them. Only a
 * package with nothing in it is skipped: merging it would change nothing.
 */
export function hasRecoveryToKeep(
    pkg: RecoveryPackage,
    /** The file's proxy records (`relationsFromBackup`): kept apart, worth a run of their own. */
    relations: Readonly<Record<string, readonly unknown[]>>
): boolean {
    return (
        Object.keys(pkg.accounts).length > 0 ||
        hasCarriedData(pkg) ||
        carriedRelationCount(relations) > 0
    );
}

/**
 * Whether a run that goes ahead writes the file's package: `hasRecoveryToKeep`, or the file
 * carries dApp permissions or settings — the latest file's replace the kept ones, even beside
 * nothing else. They alone never make a run worth starting (`restoreAction` reads
 * `hasRecoveryToKeep`), only one that retries a save which failed.
 */
export function restoreRunKeepsRecovery(
    pkg: RecoveryPackage,
    relations: Readonly<Record<string, readonly unknown[]>>
): boolean {
    return (
        hasRecoveryToKeep(pkg, relations) ||
        pkg.permissions !== undefined ||
        pkg.settings !== undefined
    );
}

/**
 * How many entries of call data a file brings that are too large to keep: counted from the file
 * itself, so a file restored twice says it again — the data is still not kept.
 */
export function droppedTooLargeIn(recovery: Pick<RecoveryPackage, 'quarantine'>): number {
    return recovery.quarantine.filter(record => record.issue === 'too-large').length;
}

const listedLine = (listed: { multisigs: number; pures: number }): string | null => {
    const parts = [
        listed.multisigs > 0
            ? `${listed.multisigs} ${listed.multisigs === 1 ? 'multisig' : 'multisigs'}`
            : null,
        listed.pures > 0
            ? `${listed.pures} ${listed.pures === 1 ? 'pure proxy' : 'pure proxies'}`
            : null,
    ].filter(Boolean);
    return parts.length > 0 ? `Added ${parts.join(' and ')}.` : null;
};

/**
 * The line after a run. Saving the keyless accounts and importing keys are separate outcomes:
 * keys still go in when saving failed, and the line says so instead of hiding it. A package
 * with no room left (`keptFull`) is said as that: trying again would fail the same way.
 * Multisigs and pure proxies the run proved here and listed (`listed`) are said as added; they
 * are not in `keptCount`.
 */
export function describeRestoreRun(input: {
    importMessage: string | null;
    keptCount: number;
    keptSaved: boolean;
    keptFull?: boolean;
    /** Operations' call data left out as too large to keep (over 64 KiB each). */
    droppedTooLarge?: number;
    listed?: { multisigs: number; pures: number };
    /** False when the file's proxy records could not be kept (`keepBackupRelations`). */
    recordsKept?: boolean;
}): string {
    const added = input.listed ? listedLine(input.listed) : null;
    const full = !input.keptSaved && input.keptFull === true;
    const kept = full
        ? input.keptCount === 0
            ? 'There is no room left on this phone to keep the rest of this backup.'
            : `There is no room left on this phone to keep ${accounts(input.keptCount)} for later.`
        : input.keptCount === 0
          ? input.keptSaved
              ? // A run that imported nothing kept the file's pending data, and says so.
                // Unless what failed was the file's proxy records: then the rest is not all kept.
                input.importMessage === null && added === null && input.recordsKept !== false
                  ? KEPT_PENDING_DATA
                  : null
              : // Nothing to keep for later, but the file's pending data was not saved. The
                // keys are in; the button stays to try the rest again.
                'Could not keep the rest of this backup. Tap Keep to try again.'
          : input.keptSaved
            ? `Kept ${accounts(input.keptCount)} for later.`
            : `Could not keep ${accounts(input.keptCount)} for later. Tap Keep to try again.`;
    const dropped =
        input.droppedTooLarge && input.droppedTooLarge > 0
            ? input.droppedTooLarge === 1
                ? 'Call data for one operation is too large to keep on this phone.'
                : `Call data for ${input.droppedTooLarge} operations is too large to keep on this phone.`
            : null;
    const records =
        input.recordsKept === false
            ? 'The file’s proxy records could not be kept on this phone.'
            : null;
    return [input.importMessage, added, kept, dropped, records].filter(Boolean).join(' ');
}
