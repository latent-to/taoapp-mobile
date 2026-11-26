/**
 * Decisions behind the backup export screen: which accounts can go into a file, and whether the
 * password protecting it is acceptable. The strength rules mirror the browser extension's own
 * `validateNewPasswordStrength` — a file it would refuse to accept is not worth writing.
 */

import { compareAccountsByLabel } from '@/src/lib/account-list';
import { isInAppSource, isStoredSource, type StoredWallet } from '@/src/types/wallet';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import {
    canonicalAddress,
    carriedRelationCount,
    exportableRecoveryAccounts,
    hasCarriedData,
    keptOutranksWatch,
    recoveryForExport,
    relationsForAccounts,
    type KeylessKind,
    type RecoveryAccountDef,
    type RecoveryPackage,
} from '@/src/lib/wallet-recovery';
import type { BadgeKind } from '@/src/theme';

export interface PasswordRequirements {
    minLength: boolean;
    hasUppercase: boolean;
    hasDigit: boolean;
    hasSpecial: boolean;
}

export interface PasswordCheck {
    valid: boolean;
    error: string | null;
    requirements: PasswordRequirements;
}

/**
 * Script-agnostic strength rules. Case is compared through the character's own case mapping,
 * so every alphabet counts: `/[A-Z]/` would mean "Latin only", and a Cyrillic password could
 * never satisfy "an uppercase letter". The extension never re-checks a backup password on
 * restore, so accepting these files there is unaffected.
 */
const isUppercaseLetter = (character: string) =>
    character !== character.toLowerCase() && character === character.toUpperCase();
const isDigit = (character: string) => character >= '0' && character <= '9';
const isLetter = (character: string) => character.toLowerCase() !== character.toUpperCase();

export function checkBackupPassword(password: string): PasswordCheck {
    // Spaces around a password are never part of it (`wallet-backup.ts`).
    const characters = [...password.trim()];
    const requirements: PasswordRequirements = {
        minLength: characters.length >= 8,
        // Scripts without capitals (CJK, Arabic) cannot satisfy an uppercase rule at all, so it
        // only applies to passwords that actually contain cased letters.
        hasUppercase: characters.some(isLetter) ? characters.some(isUppercaseLetter) : true,
        hasDigit: characters.some(isDigit),
        hasSpecial: characters.some(
            character => !isLetter(character) && !isDigit(character) && character.trim() !== ''
        ),
    };
    const valid =
        requirements.minLength &&
        requirements.hasUppercase &&
        requirements.hasDigit &&
        requirements.hasSpecial;

    let error: string | null = null;
    if (!valid) {
        if (!requirements.minLength) error = 'Password must be at least 8 characters.';
        else if (!requirements.hasUppercase) error = 'Add at least one uppercase letter.';
        else if (!requirements.hasDigit) error = 'Add at least one number.';
        else error = 'Add at least one special character.';
    }
    return { valid, error, requirements };
}

/** The one blocking reason to show under the form, or null when the export may run. */
export function backupExportBlocker(input: {
    selectedCount: number;
    password: string;
    confirmation: string;
    /** `carriedData` of the saved package: a file worth writing with no account in it. */
    carriesData?: boolean;
}): string | null {
    if (input.selectedCount === 0 && !input.carriesData) return 'Select at least one account.';
    const check = checkBackupPassword(input.password);
    if (!check.valid) return check.error;
    if (input.password.trim() !== input.confirmation.trim()) return 'Passwords do not match.';
    return null;
}

/** The proxy records kept per network (`relationshipsForExport`), which ride along too. */
export type CarriedRelations = Readonly<Record<string, readonly unknown[]>>;

/**
 * Reading the accounts and data kept from extension backups, which ride along in every file —
 * and the proxy records, read apart: a package that does not read still lets them travel, and
 * records that do not read (null) leave the rest travelling.
 */
export type SavedAccountsState =
    | { kind: 'loading' }
    | { kind: 'ready'; recovery: RecoveryPackage; relations: CarriedRelations | null }
    | { kind: 'unreadable'; relations: CarriedRelations | null };

/** One address on the backup screen: ticked, it is in the file; unticked, it is not at all. */
export interface BackupRow {
    /** The selection key: the address in its canonical spelling, one row per address. */
    key: string;
    /** The spelling shown and written: the phone row's, else the kept definition's. */
    address: string;
    /** The phone row's name, else the kept definition's. */
    label: string;
    /** The phone row of the address, when one exists: it wears the row's own badge. */
    wallet?: StoredWallet;
    /** The kept definition of the same address, when the package holds one. */
    definition?: RecoveryAccountDef;
    /**
     * What writes the address into the file — the signer rank's verdict: key > Ledger >
     * kept Ledger / QR signer / multisig / pure proxy > watch. A `definition` goes as the kept
     * record (`carriedForExport`); the rest the phone writes itself.
     */
    writes: 'key' | 'ledger' | 'watch' | 'definition';
    /** Written with a key so a restore derives the same address rather than guessing. */
    cryptoType?: 'sr25519' | 'ed25519';
    /**
     * False when the row has nothing to write: a definition row whose definition the open-time
     * package does not hold — it did not read, or the definition arrived after opening. Such a
     * row is shown but cannot be ticked, so the file never holds less than the button promised.
     */
    writable: boolean;
}

export interface BackupRowSections {
    /** Accounts on this phone, wearing the phone's badges. */
    phone: BackupRow[];
    /** Definitions kept from earlier backups with no row here, badged by kind. */
    kept: BackupRow[];
}

/**
 * Every account the next file can hold, one row per canonical address: the phone's rows first,
 * then the kept definitions with no row here. Dev accounts never (as the extension backs up its
 * vault, which holds none).
 */
export function backupRows(
    wallets: readonly StoredWallet[],
    recovery: RecoveryPackage | null
): BackupRowSections {
    const definitions = new Map<string, RecoveryAccountDef>();
    for (const definition of recovery ? exportableRecoveryAccounts(recovery) : []) {
        const key = canonicalAddress(definition.address) ?? definition.address;
        if (!definitions.has(key)) definitions.set(key, definition);
    }
    const phone: BackupRow[] = [];
    const here = new Set<string>();
    for (const wallet of wallets) {
        if (!isStoredSource(wallet.source)) continue;
        const holdsKey = isInAppSource(wallet.source);
        const isLedger = wallet.source === 'ledger' && wallet.ledger !== undefined;
        if (!holdsKey && !isLedger && wallet.source !== 'viewonly') continue;
        const key = canonicalAddress(wallet.address) ?? wallet.address;
        if (here.has(key)) continue;
        here.add(key);
        const definition = definitions.get(key);
        // A row that is itself a definition-bearing account — a multisig or a pure proxy, by
        // its own descriptor — never writes as watch, whether or not the package read: writing
        // it watch-only would strip what the account is.
        const descriptor = wallet.source === 'viewonly' ? signerDescriptorOf(wallet)?.kind : null;
        const writes = holdsKey
            ? ('key' as const)
            : isLedger
              ? ('ledger' as const)
              : (descriptor !== null && descriptor !== undefined && descriptor !== 'delegated') ||
                  (definition && keptOutranksWatch(definition.signer.kind))
                ? ('definition' as const)
                : ('watch' as const);
        phone.push({
            key,
            address: wallet.address,
            label: wallet.label,
            wallet,
            ...(definition ? { definition } : {}),
            writes,
            ...(writes === 'key'
                ? {
                      cryptoType:
                          wallet.cryptoType === 'ed25519'
                              ? ('ed25519' as const)
                              : ('sr25519' as const),
                  }
                : {}),
            writable: writes !== 'definition' || definition !== undefined,
        });
    }
    const kept: BackupRow[] = [...definitions.entries()]
        .filter(([key]) => !here.has(key))
        .map(([key, definition]) => ({
            key,
            address: definition.address,
            label: definition.label,
            definition,
            writes: 'definition' as const,
            writable: true,
        }));
    return {
        phone: phone.sort(compareAccountsByLabel),
        kept: kept.sort(compareAccountsByLabel),
    };
}

/** The badge a kept definition wears, by its kind — the phone's rows wear their own. */
export function keptBadgeOf(kind: KeylessKind): { label: string; kind: BadgeKind } {
    switch (kind) {
        case 'ledger':
            return { label: 'Ledger', kind: 'ledger' };
        case 'qr_signer':
            return { label: 'QR signer', kind: 'vault' };
        case 'multisig':
            return { label: 'Multisig', kind: 'multisig' };
        case 'pure_proxy':
            return { label: 'Pure proxy', kind: 'pure' };
        case 'dev':
            return { label: 'Dev', kind: 'dev' };
        case 'watch_only':
            return { label: 'Watch', kind: 'watch' };
    }
}

/** What the file carries beside accounts, each worth a file of its own. */
export interface CarriedExtras {
    /** Quarantined definitions, pending operations, call data. */
    readonly pending: boolean;
    /** Proxy records. */
    readonly records: boolean;
}

/** The package, records and extras as the file will hold them: cut to the ticked addresses. */
export interface ExportCut {
    recovery: RecoveryPackage | null;
    relations: CarriedRelations;
    extras: CarriedExtras;
}

/**
 * What survives the cut to the ticked addresses: the file's data, judged before it is written,
 * so the empty-file blocker and the line under the list read what the file will hold — never
 * data an unticked account would have carried.
 */
export function cutForExport(saved: SavedAccountsState, selected: readonly string[]): ExportCut {
    const recovery = saved.kind === 'ready' ? recoveryForExport(saved.recovery, selected) : null;
    const relations =
        saved.kind !== 'loading' && saved.relations !== null
            ? relationsForAccounts(saved.relations, selected)
            : {};
    return {
        recovery,
        relations,
        extras: {
            pending: recovery !== null && hasCarriedData(recovery),
            records: carriedRelationCount(relations) > 0,
        },
    };
}

/** Whether the cut file carries anything beyond its accounts. */
export function carriedData(extras: CarriedExtras): boolean {
    return extras.pending || extras.records;
}

/** "A", "A and B", "A, B and C". */
const listed = (parts: readonly string[]): string =>
    parts.length <= 1
        ? (parts[0] ?? '')
        : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;

const extraParts = (extras: CarriedExtras): string[] => [
    ...(extras.pending ? ['pending data'] : []),
    ...(extras.records ? ['proxy records'] : []),
];

/** The one reason the accounts step cannot continue, or null. */
export function exportAccountsBlocker(input: {
    saved: SavedAccountsState;
    selectedCount: number;
    extras: CarriedExtras;
}): string | null {
    if (input.saved.kind === 'loading') return 'Reading accounts…';
    if (input.selectedCount === 0 && !carriedData(input.extras)) {
        return 'Select at least one account.';
    }
    return null;
}

/** The accounts step's button: what the file will hold. */
export function exportContinueLabel(fileCount: number, extras: CarriedExtras): string {
    if (fileCount === 0 && (extras.pending || extras.records)) {
        return `Continue with ${listed(extraParts(extras))}`;
    }
    return `Continue with ${fileCount} ${fileCount === 1 ? 'account' : 'accounts'}`;
}

/** The quiet line under the list: what rides in the file beside the ticked accounts, or null. */
export function carriedSummary(extras: CarriedExtras): string | null {
    const parts = extraParts(extras);
    return parts.length > 0 ? `The file also carries ${listed(parts)}.` : null;
}

/**
 * The accounts step's line when there is no account to tick at all. The file can still carry
 * pending data and proxy records; with none of them there is nothing to back up. Null while the
 * saved accounts are read, or when they could not be: a failed read is not "nothing", and the
 * screen says it failed.
 */
export function exportNoKeysLine(saved: SavedAccountsState, extras: CarriedExtras): string | null {
    if (saved.kind !== 'ready') return null;
    const parts = extraParts(extras);
    return parts.length > 0
        ? `No accounts here can be backed up. The file will carry ${listed(parts)}.`
        : 'No accounts here can be backed up.';
}
