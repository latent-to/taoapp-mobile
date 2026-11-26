/**
 * TAO.app wallet backup (`.tawb`) — the interchange format shared with the browser extension.
 *
 * A backup is plain JSON wrapping one encrypted vault: PBKDF2-SHA256 derives an AES-GCM key
 * from the backup password, and the ciphertext holds every account, including the mnemonics of
 * software accounts. Nothing here writes to storage: parsing, decryption and account selection
 * stay separate from importing, so a wrong password or an unusable account never half-imports.
 */

import { isCarriedGenesis, TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { gcm } from '@noble/ciphers/aes.js';
import { isSameAccount, truncateAddress } from '@/src/lib/address-format';
import { base64Decode, base64Encode } from '@polkadot/util-crypto';
import { derivePbkdf2Sha256 } from '@/src/lib/pbkdf2';
import { exportRoutePreferences, routePreferencesForAccounts } from '@/src/lib/route-preferences';
import { importRelationships } from '@/src/lib/proxy-relationships-store';
import { classifyAccountSecret } from '@/src/lib/account-secret';
import { ledgerDescriptorFromRecord, ledgerModelFromName } from '@/src/lib/ledger-account';
import { ledgerRecordState, whyNotSignedHere } from '@/src/lib/unsignable-account';
import { type LedgerAccountDescriptor } from '@/src/types/wallet';
import { u8aToString, stringToU8a } from '@polkadot/util';
import {
    buildExportNetworkData,
    canonicalAddress,
    carriedQuarantine,
    carriedRelationCount,
    emptyRecoveryPackage,
    exportableRecoveryAccounts,
    exportPermissions,
    hasCarriedData,
    keptOutranksWatch,
    recoveryForExport,
    relationsForAccounts,
    uniqueExportIds,
    validateUntrustedDefinitions,
    type RecoveryAccountDef,
    type RecoveryPackage,
} from '@/src/lib/wallet-recovery';

export const WALLET_BACKUP_FORMAT = 'taoapp-wallet-backup';
/**
 * One account from the extension (docs/qr-transfer.md): the backup envelope under its own
 * format, holding exactly one account and sealed with a one-time confirmation code of digits.
 * It only ever arrives over the camera.
 */
export const ACCOUNT_TRANSFER_FORMAT = 'taoapp-account-transfer';
export const WALLET_BACKUP_VERSION = 1;
/**
 * Marks a file this app wrote. The extension reads only the envelope fields it knows and
 * writes its own (wallet-tao-app src/ui/lib/backup.ts), so the mark never survives into a file
 * the extension writes: a marked file's site permissions are this app's copy, not the
 * extension's word (`RecoveryPackage.permissionsCopied`).
 */
const WALLET_BACKUP_WRITER = 'taoapp-mobile';
const WALLET_BACKUP_EXTENSION = 'tawb';

/** Matches the extension: anything outside this range is a malformed or hostile file. */
const MIN_ITERATIONS = 10_000;
const MAX_ITERATIONS = 1_000_000;
const EXPORT_ITERATIONS = 600_000;
const IV_LENGTH = 12;
/** AES-GCM accepts nonces from 8 bytes, and every ciphertext ends in a 16-byte tag. */
const MIN_IV_LENGTH = 8;
const GCM_TAG_LENGTH = 16;

export interface EncryptedVault {
    version: 1;
    updatedAt: string;
    kdf: { algorithm: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
    cipher: { algorithm: 'AES-GCM'; iv: string };
    ciphertext: string;
}

export interface WalletBackupEnvelope {
    format: typeof WALLET_BACKUP_FORMAT | typeof ACCOUNT_TRANSFER_FORMAT;
    version: typeof WALLET_BACKUP_VERSION;
    createdAt: string;
    accountCount: number;
    vault: EncryptedVault;
    hint?: string;
    writer?: typeof WALLET_BACKUP_WRITER;
}

/** Signer kinds the extension writes; only `software` carries a key this app can use. */
export type BackupSignerKind =
    'software' | 'ledger' | 'qr_signer' | 'multisig' | 'pure_proxy' | 'watch_only' | 'dev';

export type BackupCryptoType = 'sr25519' | 'ed25519';

export interface BackupVaultAccount {
    id: string;
    label: string;
    address: string;
    createdAt?: string;
    /** The extension records the curve per account; importing on the wrong one derives a
     *  different address, so it travels with the seed phrase rather than being assumed. */
    cryptoType?: BackupCryptoType;
    signer: {
        kind: BackupSignerKind;
        /** Despite its name, `mnemonic` holds whichever secret form the account uses. */
        mnemonic?: string;
        // A Ledger account, in the extension's own words: no secret, only the public
        // record a device-held key is found by — enough to add the account back.
        publicKeyHex?: string;
        derivationPath?: string;
        ledgerAccountIndex?: number;
        ledgerAddressOffset?: number;
        ledgerDeviceName?: string;
        ledgerKeyHint?: string;
        /** The other kinds carry their own fields (signatories, a public key…), read by
         *  `wallet-recovery`. */
        [field: string]: unknown;
    };
}

export interface BackupVault {
    version: 1;
    updatedAt: string;
    accounts: BackupVaultAccount[];
    settings?: unknown;
    permissions?: unknown;
    networkData?: unknown;
    /** See `RECOVERY_QUARANTINE_FIELD`. */
    quarantine?: unknown;
    /** See `ROUTE_PREFERENCES_FIELD`. */
    routePreferences?: unknown;
    /** The file was written by this app (`WALLET_BACKUP_WRITER`). */
    writtenHere?: true;
}

/**
 * Where a backup carries the recovery package's quarantine: definitions this app could not
 * accept, kept so that a backup → restore on another device does not lose them. It is a
 * top-level field of the vault plaintext of its own, apart from `accounts` and `networkData`,
 * so nothing that acts on accounts or network data ever reads it; a restore brings it back
 * as quarantine and never as an accepted definition.
 *
 * The extension carries an unknown top-level field through untouched (wallet-tao-app
 * baf0bfdf): `assertVaultPlaintext` (src/domain/crypto.ts:184-192) checks only `version`,
 * `updatedAt`, `accounts` and `settings` and returns the parsed object as it is;
 * `restoreBackup` (src/background/controller/wallet.ts:327-372) stores
 * `normalizeVaultForBackup(decrypted)`, which spreads `...vault` (src/domain/vault.ts:104-119);
 * and its own export spreads `...unlocked.vault` the same way (wallet.ts:279).
 */
export const RECOVERY_QUARANTINE_FIELD = 'taoappRecoveryQuarantine';

/**
 * Where a backup carries the remembered default routes: a top-level
 * vault field of its own, `{genesis: {accountKey: RoutePreference}}`, which the extension
 * carries through untouched like the quarantine above. On a restore it merges newest-wins per
 * genesis and account; only live defaults travel, the stores' read-driven cleaning seeing to it.
 */
export const ROUTE_PREFERENCES_FIELD = 'taoappRoutePreferences';

/** One row of the import picker: what it is, and whether it can be selected. */
export interface BackupAccountChoice {
    id: string;
    label: string;
    address: string;
    kind: BackupSignerKind;
    importable: boolean;
    /** Why an account cannot be imported — shown next to a disabled row. */
    blockedReason: string | null;
    /** What an importable account will be on this phone, when that is not obvious. */
    note: string | null;
    /** The name the backup gave the account; absent when it gave none, so this app names it. */
    name: string | undefined;
    /** When the file says the account was made, kept on its row here. */
    createdAt?: string;
    /** Unpinned in the file (`StoredWallet.pinned`), kept on its row here. */
    pinned?: false;
}

export class WalletBackupError extends Error {
    readonly isPasswordError: boolean;

    constructor(message: string, options: { isPasswordError?: boolean } = {}) {
        super(message);
        this.name = 'WalletBackupError';
        this.isPasswordError = options.isPasswordError ?? false;
    }
}

function assertRecord(value: unknown, message: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new WalletBackupError(message);
    }
    return value as Record<string, unknown>;
}

function validateEncryptedVault(value: unknown): EncryptedVault {
    const vault = assertRecord(value, 'Backup file is invalid.');
    const kdf = assertRecord(vault.kdf, 'Backup file is invalid.');
    const cipher = assertRecord(vault.cipher, 'Backup file is invalid.');

    if (vault.version !== 1) throw new WalletBackupError('Unsupported vault version.');
    if (kdf.algorithm !== 'PBKDF2' || kdf.hash !== 'SHA-256') {
        throw new WalletBackupError('Unsupported backup encryption.');
    }
    if (cipher.algorithm !== 'AES-GCM') {
        throw new WalletBackupError('Unsupported backup encryption.');
    }
    const iterations = kdf.iterations;
    if (
        typeof iterations !== 'number' ||
        !Number.isInteger(iterations) ||
        iterations < MIN_ITERATIONS ||
        iterations > MAX_ITERATIONS
    ) {
        throw new WalletBackupError('Backup file is invalid.');
    }
    for (const field of [kdf.salt, cipher.iv, vault.ciphertext]) {
        if (typeof field !== 'string' || !field.trim()) {
            throw new WalletBackupError('Backup file is invalid.');
        }
    }

    return {
        version: 1,
        updatedAt:
            typeof vault.updatedAt === 'string' ? vault.updatedAt : new Date(0).toISOString(),
        kdf: { algorithm: 'PBKDF2', hash: 'SHA-256', iterations, salt: kdf.salt as string },
        cipher: { algorithm: 'AES-GCM', iv: cipher.iv as string },
        ciphertext: vault.ciphertext as string,
    };
}

function validateWalletBackupEnvelope(value: unknown): WalletBackupEnvelope {
    const candidate = assertRecord(value, 'Backup file is invalid.');
    const format = candidate.format;
    if (format !== WALLET_BACKUP_FORMAT && format !== ACCOUNT_TRANSFER_FORMAT) {
        throw new WalletBackupError('Unsupported backup format.');
    }
    if (candidate.version !== WALLET_BACKUP_VERSION) {
        throw new WalletBackupError('Unsupported backup version.');
    }
    if (typeof candidate.createdAt !== 'string' || !candidate.createdAt.trim()) {
        throw new WalletBackupError('Backup file is invalid.');
    }
    if (!Number.isInteger(candidate.accountCount) || (candidate.accountCount as number) < 0) {
        throw new WalletBackupError('Backup file is invalid.');
    }
    if (format === ACCOUNT_TRANSFER_FORMAT && candidate.accountCount !== 1) {
        throw new WalletBackupError('Backup file is invalid.');
    }

    const envelope: WalletBackupEnvelope = {
        format,
        version: WALLET_BACKUP_VERSION,
        createdAt: candidate.createdAt,
        accountCount: candidate.accountCount as number,
        vault: validateEncryptedVault(candidate.vault),
    };
    // A transfer's code is never hinted at.
    if (
        format === WALLET_BACKUP_FORMAT &&
        typeof candidate.hint === 'string' &&
        candidate.hint.trim()
    ) {
        envelope.hint = candidate.hint.trim();
    }
    if (candidate.writer === WALLET_BACKUP_WRITER) envelope.writer = WALLET_BACKUP_WRITER;
    return envelope;
}

/** A single account sealed with a confirmation code, not a backup opened with a password. */
export function isAccountTransfer(envelope: WalletBackupEnvelope): boolean {
    return envelope.format === ACCOUNT_TRANSFER_FORMAT;
}

/** Reads the envelope without touching the password: date, count and hint come from here. */
export function parseWalletBackupJson(json: string): WalletBackupEnvelope {
    let parsed: unknown;
    try {
        parsed = JSON.parse(json);
    } catch {
        throw new WalletBackupError('Backup file is invalid.');
    }
    return validateWalletBackupEnvelope(parsed);
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number) {
    return derivePbkdf2Sha256(stringToU8a(password), salt, iterations, 32);
}

/**
 * Decrypts the vault. A wrong password surfaces as an authentication failure rather than a
 * corrupt-file error, because AES-GCM cannot tell the two apart from the outside.
 */
export async function decryptWalletBackup(
    envelope: WalletBackupEnvelope,
    password: string
): Promise<BackupVault> {
    // Spaces around a password are never part of it, here or when a file is written.
    const secret = password.trim();
    if (!secret) throw new WalletBackupError('Password is required.', { isPasswordError: true });

    let salt: Uint8Array;
    let iv: Uint8Array;
    let ciphertext: Uint8Array;
    try {
        salt = base64Decode(envelope.vault.kdf.salt);
        iv = base64Decode(envelope.vault.cipher.iv);
        ciphertext = base64Decode(envelope.vault.ciphertext);
    } catch {
        throw new WalletBackupError('Backup file is invalid.');
    }
    // Checked before the seconds of key derivation, and so that a truncated file is never
    // reported as a wrong password: the cipher's own length errors mention its tag.
    if (iv.length < MIN_IV_LENGTH || ciphertext.length <= GCM_TAG_LENGTH) {
        throw new WalletBackupError('Backup file is invalid.');
    }
    const key = await deriveKey(secret, salt, envelope.vault.kdf.iterations);
    let plaintext: Uint8Array;
    try {
        plaintext = gcm(key, iv).decrypt(ciphertext);
    } catch (cause) {
        // Only an authentication-tag mismatch means the password was wrong. Anything else is a
        // fault on our side and must not be reported to the user as their mistake.
        const message = cause instanceof Error ? cause.message : String(cause);
        if (/tag|auth/i.test(message)) {
            throw new WalletBackupError('Wrong backup password.', { isPasswordError: true });
        }
        console.error('[backup] vault decrypt failed:', message);
        throw new WalletBackupError(`Could not decrypt this backup: ${message}`);
    } finally {
        key.fill(0);
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(u8aToString(plaintext));
    } catch {
        throw new WalletBackupError('Backup contents are unreadable.');
    } finally {
        plaintext.fill(0);
    }

    const vault = assertRecord(parsed, 'Backup contents are unreadable.');
    if (vault.version !== 1) throw new WalletBackupError('Unsupported vault version.');
    if (!Array.isArray(vault.accounts))
        throw new WalletBackupError('Backup contents are unreadable.');
    if (isAccountTransfer(envelope) && vault.accounts.length !== 1)
        throw new WalletBackupError('Backup contents are unreadable.');

    return {
        version: 1,
        updatedAt:
            typeof vault.updatedAt === 'string' ? vault.updatedAt : new Date(0).toISOString(),
        accounts: vault.accounts as BackupVaultAccount[],
        settings: vault.settings,
        permissions: vault.permissions,
        networkData: vault.networkData,
        quarantine: vault[RECOVERY_QUARANTINE_FIELD],
        routePreferences: vault[ROUTE_PREFERENCES_FIELD],
        ...(envelope.writer === WALLET_BACKUP_WRITER ? { writtenHere: true as const } : {}),
    };
}

/** The line an importable account carries, saying what it will be here. */
function importNote(kind: BackupSignerKind, account: BackupVaultAccount): string | null {
    if (kind === 'watch_only') return 'Watch-only — follows the address, no signing';
    if (kind !== 'ledger') return null;
    const model = ledgerModelFromName(account.signer?.ledgerDeviceName);
    return `${model?.modelName ?? 'Ledger'} — connect it in Accounts to sign`;
}

/** The secret an entry carries, or '' when the field is missing or not text at all. */
function entrySecret(account: BackupVaultAccount): string {
    const secret: unknown = account.signer?.mnemonic;
    return typeof secret === 'string' ? secret.trim() : '';
}

/**
 * Every account in the file, in the order the extension wrote them. Unusable ones stay in the
 * list with a reason: hiding them would read as data loss to someone who backed them up.
 */
export function listBackupAccounts(vault: BackupVault): BackupAccountChoice[] {
    return vault.accounts
        .filter(account => account && typeof account.address === 'string' && account.address)
        .map(account => {
            const kind = (account.signer?.kind ?? 'dev') as BackupSignerKind;
            const secret = entrySecret(account);
            const secretKind = kind === 'software' && secret ? classifyAccountSecret(secret) : null;
            // An expanded key only exists for sr25519; on any other curve it cannot sign here.
            const usable =
                kind === 'watch_only' ||
                (kind === 'ledger' &&
                    ledgerRecordState(account.signer, account.address, account.cryptoType) ===
                        'ok') ||
                (secretKind !== null &&
                    !(secretKind === 'hex-expanded' && account.cryptoType === 'ed25519'));
            return {
                id: backupRowId(account),
                label:
                    typeof account.label === 'string' && account.label.trim()
                        ? account.label.trim()
                        : truncateAddress(account.address),
                name:
                    typeof account.label === 'string' && account.label.trim()
                        ? account.label.trim()
                        : undefined,
                address: account.address,
                kind,
                importable: usable,
                blockedReason: usable
                    ? null
                    : kind === 'software'
                      ? secretKind === 'hex-expanded'
                          ? 'Expanded secret key on ed25519 — not supported'
                          : 'Account secret missing or unreadable in this backup'
                      : whyNotSignedHere(
                            account.signer ?? { kind },
                            account.address,
                            account.cryptoType
                        ),
                note: usable ? importNote(kind, account) : null,
                ...(typeof account.createdAt === 'string' ? { createdAt: account.createdAt } : {}),
                ...((account as { pinned?: unknown }).pinned === false
                    ? { pinned: false as const }
                    : {}),
            };
        });
}

/** A row's id: the file's own, or the address when it gives none. */
function backupRowId(account: BackupVaultAccount): string {
    return typeof account.id === 'string' && account.id ? account.id : account.address;
}

/**
 * What the file holds that cannot be rebuilt from the chain: keyless account definitions, pure
 * proxy creation points and call data. Validated, never trusted; software accounts excluded.
 * The quarantine the file carries comes back as quarantine, never promoted. Every pure proxy
 * creation point is kept `unverified`: nothing here reads the chain.
 */
export function recoveryFromBackup(vault: BackupVault): RecoveryPackage {
    const validated = validateUntrustedDefinitions({
        source: 'backup',
        accounts: vault.accounts,
        networks: carriedNetworkData(vault.networkData),
        quarantine: vault.quarantine,
        permissions: vault.permissions,
        settings: vault.settings,
    });
    // Another chain's data never outlives its session: a file's is left out, quarantine too.
    const pkg = { ...validated, quarantine: carriedQuarantine(validated) };
    return vault.writtenHere ? { ...pkg, permissionsCopied: true } : pkg;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * A file's network data of Finney and Testnet: another chain's is left out unread. A key that is
 * no genesis at all goes on, to be quarantined as one.
 */
function carriedNetworkData(raw: unknown): unknown {
    if (!isPlainRecord(raw)) return raw;
    return Object.fromEntries(
        Object.entries(raw)
            .map(([key, value]): [string, unknown] => [
                /^0x[0-9a-f]{64}$/i.test(key) ? key.toLowerCase() : key,
                value,
            ])
            .filter(([key]) => !/^0x[0-9a-f]{64}$/.test(key) || isCarriedGenesis(key))
    );
}

/**
 * A file's proxy records, network by network, every row as written — kept apart from the
 * package, in the relations store (`importRelationships` decides what is new).
 */
export function relationsFromBackup(vault: BackupVault): Record<string, unknown[]> {
    const out: Record<string, unknown[]> = {};
    const data = carriedNetworkData(vault.networkData);
    if (!isPlainRecord(data)) return out;
    for (const [genesis, network] of Object.entries(data)) {
        if (!isCarriedGenesis(genesis)) continue;
        if (!isPlainRecord(network) || !Array.isArray(network.proxyRelationships)) continue;
        if (network.proxyRelationships.length > 0) out[genesis] = [...network.proxyRelationships];
    }
    return out;
}

/**
 * Keeps a file's proxy records, apart from its keys and package: whatever happens here never
 * stops a restore. `none` when the file carries none.
 */
export async function keepBackupRelations(vault: BackupVault): Promise<'none' | 'kept' | 'failed'> {
    const relations = relationsFromBackup(vault);
    if (Object.keys(relations).length === 0) return 'none';
    try {
        await importRelationships(relations);
        return 'kept';
    } catch {
        return 'failed';
    }
}

/** Keyless accounts a restore can put in the wallet list itself: a Ledger, and a watched address. */
const LISTED_KEYLESS_KINDS: ReadonlySet<string> = new Set(['ledger', 'watch_only']);

/**
 * The N of "Keep N accounts for later" and "Kept N accounts for later": the file's accounts
 * without a key that this run does not put in the wallet list. A Ledger or watch-only row
 * selected for import, or one whose account is already here (`inWalletIds`), is in the list,
 * so it is not counted; nor is a multisig or pure proxy the run listed (`listedAddresses`).
 * Every other keyless account is, whichever way it was checked.
 */
export function keptAccountCount(
    vault: BackupVault,
    inWalletIds: readonly string[],
    listedAddresses: readonly string[] = []
): number {
    const inWallet = new Set(inWalletIds);
    return vault.accounts.filter(
        account =>
            account?.signer?.kind &&
            account.signer.kind !== 'software' &&
            !(
                LISTED_KEYLESS_KINDS.has(account.signer.kind) && inWallet.has(backupRowId(account))
            ) &&
            !listedAddresses.some(address => isSameAccount(address, account.address))
    ).length;
}

export interface BackupAccountSecret {
    /** A seed phrase, a hex seed or an expanded sr25519 secret key. */
    secret: string;
    cryptoType: BackupCryptoType;
}

/** The secret and curve for one chosen account, or null when it carries no usable key. */
export function getBackupAccountSecret(
    vault: BackupVault,
    accountId: string
): BackupAccountSecret | null {
    const account = vault.accounts.find(
        item => item && (item.id === accountId || item.address === accountId)
    );
    const secret = account ? entrySecret(account) : '';
    if (!secret || !classifyAccountSecret(secret)) return null;
    return {
        secret,
        cryptoType: account?.cryptoType === 'ed25519' ? 'ed25519' : 'sr25519',
    };
}

/**
 * A Ledger record from the file as the account this app adds — or null when the record
 * does not hold together. Trusted like every other record in the file (it is sealed by the
 * same password that guards the seed phrases beside it), and checked the way a stored
 * Ledger account is: ed25519, the path canonical for its indices, and the address the one the
 * public key encodes. Signing stays the device's: the key it reports is compared with this
 * record before anything is signed. The model the extension saw over USB names the device
 * until it is linked here.
 */
function ledgerAccountFromBackup(
    account: BackupVaultAccount
): { address: string; descriptor: LedgerAccountDescriptor } | null {
    const descriptor = ledgerDescriptorFromRecord(
        account?.signer,
        account?.address,
        account?.cryptoType
    );
    return descriptor ? { address: account.address, descriptor } : null;
}

export function getBackupLedgerAccount(
    vault: BackupVault,
    accountId: string
): { address: string; descriptor: LedgerAccountDescriptor } | null {
    const account = vault.accounts.find(
        item => item && (item.id === accountId || item.address === accountId)
    );
    return account ? ledgerAccountFromBackup(account) : null;
}

export function makeWalletBackupFilename(createdAt: Date | string = new Date()): string {
    const date = createdAt instanceof Date ? createdAt : new Date(createdAt);
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `taoapp-wallet-backup-${yyyy}-${mm}-${dd}.${WALLET_BACKUP_EXTENSION}`;
}

export type ExportableAccount =
    | {
          kind?: 'software';
          id: string;
          label: string;
          address: string;
          /** Written verbatim into `signer.mnemonic`, whichever form it takes. */
          secret: string;
          cryptoType: BackupCryptoType;
          createdAt?: string;
          pinned?: false;
      }
    | {
          /** Written as the extension writes one: the public record, no secret. */
          kind: 'ledger';
          id: string;
          label: string;
          address: string;
          ledger: LedgerAccountDescriptor;
          createdAt?: string;
          pinned?: false;
      }
    | {
          /** A watched account, a delegated one included: the extension rebuilds its relations. */
          kind: 'watch_only';
          id: string;
          label: string;
          address: string;
          createdAt?: string;
          pinned?: false;
      };

/** The settings a file carries when no imported file gave any: the extension's on Finney. */
const DEFAULT_EXPORT_SETTINGS = {
    autoLockMinutes: 15,
    network: {
        name: 'Latent',
        // The extension's own default node, read from the one list of Finney's nodes.
        rpcEndpoint: TAO_NETWORK_PROFILES.finney.rpcEndpoints.find(
            endpoint => endpoint.id === 'opentensor-light'
        )!.url,
        genesisHash: TAO_NETWORK_PROFILES.finney.expectedGenesisHash,
        chainId: 'bittensor-finney',
    },
};

function exportedSigner(account: ExportableAccount) {
    if (account.kind === 'watch_only') return { kind: 'watch_only' as const };
    if (account.kind === 'ledger') {
        return {
            kind: 'ledger' as const,
            publicKeyHex: account.ledger.publicKey,
            derivationPath: account.ledger.derivationPath,
            ledgerAccountIndex: account.ledger.accountIndex,
            ledgerAddressOffset: account.ledger.addressOffset,
            ...(account.ledger.deviceName ? { ledgerDeviceName: account.ledger.deviceName } : {}),
            ...(account.ledger.keyHint ? { ledgerKeyHint: account.ledger.keyHint } : {}),
        };
    }
    return { kind: 'software' as const, mnemonic: account.secret };
}

/**
 * The kept accounts a file carries beside the phone's own (`ownAddresses`). Keyless accounts
 * kept from earlier imports travel with every backup: they hold nothing secret, and leaving
 * them out would make a round trip through this app lose them. An address the phone holds
 * itself is the phone's to write — a selected key, or any Ledger account here, selected or not:
 * a Ledger left out of the file stays out, never replaced by an older kept copy of it.
 */
export function carriedForExport(
    recovery: RecoveryPackage,
    ownAddresses: readonly string[]
): RecoveryAccountDef[] {
    const own = new Set(ownAddresses.map(address => canonicalAddress(address) ?? address));
    return exportableRecoveryAccounts(recovery).filter(account => !own.has(account.address));
}

/**
 * The addresses whose kept definition outranks a watched row of the same address: the file
 * writes the definition — a kept Ledger, QR signer, multisig or pure proxy says more about the
 * account than "watch" does, and writing the row would drop the definition from the file.
 */
function outrankedWatchAddresses(recovery: RecoveryPackage): Set<string> {
    return new Set(
        exportableRecoveryAccounts(recovery)
            .filter(def => keptOutranksWatch(def.signer.kind))
            .map(def => canonicalAddress(def.address) ?? def.address)
    );
}

/**
 * Builds a file the extension can restore: same envelope, same KDF cost, and a vault shaped the
 * way its validator expects — version, timestamp, accounts, settings with a known network.
 */
export async function createWalletBackup(
    accounts: ExportableAccount[],
    password: string,
    options: {
        hint?: string;
        createdAt?: Date;
        recovery?: RecoveryPackage;
        /** The proxy records kept per network (`relationshipsForExport`). */
        relations?: Readonly<Record<string, readonly unknown[]>>;
        /** Every Ledger account on this phone, selected or not: see `carriedForExport`. */
        ledgerAddresses?: readonly string[];
        /**
         * The addresses ticked on the backup screen: the file holds exactly those, one row per
         * address. The package, the proxy records and the remembered routes are cut to them
         * (`recoveryForExport`); absent, everything travels, as a file written by code that
         * never showed a choice.
         */
        selected?: readonly string[];
        /**
         * The name shown for an address on the phone, by canonical address: a kept definition
         * going into the file wears the row's name, not the one an old file brought.
         */
        labels?: Readonly<Record<string, string>>;
    } = {}
): Promise<WalletBackupEnvelope> {
    // Spaces around a password are never part of it, here or when a file is opened.
    const secret = password.trim();
    if (!secret) throw new WalletBackupError('Password is required.', { isPasswordError: true });

    const createdAt = options.createdAt ?? new Date();
    // The file holds exactly what was ticked: definitions of unticked addresses and the data
    // only they could act on leave the package before anything is written.
    const recovery =
        options.recovery && options.selected
            ? recoveryForExport(options.recovery, options.selected)
            : options.recovery;
    const relations = options.selected
        ? relationsForAccounts(options.relations ?? {}, options.selected)
        : (options.relations ?? {});
    // A kept Ledger, QR signer, multisig or pure proxy goes as its definition, never as the
    // watched row of the same address: a row whose descriptor this build cannot read (an
    // earlier build's) or one reached by a route would otherwise write it as watch-only and
    // leave its definition out.
    const defined = recovery ? outrankedWatchAddresses(recovery) : new Set();
    const written = accounts.filter(
        account =>
            account.kind !== 'watch_only' ||
            !defined.has(canonicalAddress(account.address) ?? account.address)
    );
    const carried = (
        recovery
            ? carriedForExport(recovery, [
                  ...written.map(account => account.address),
                  ...(options.ledgerAddresses ?? []),
              ])
            : []
    ).map(account => {
        const label = options.labels?.[canonicalAddress(account.address) ?? account.address];
        return label === undefined ? account : { ...account, label };
    });
    // Quarantine and pending data are worth a file of their own: they are what cannot be
    // rebuilt, even when no account — with a key or without — goes in beside them.
    const carriesData =
        (recovery ? hasCarriedData(recovery) : false) || carriedRelationCount(relations) > 0;
    if (written.length === 0 && carried.length === 0 && !carriesData)
        throw new WalletBackupError('Select at least one account to export.');

    // Every id in the file is unique: the extension links permissions to accounts by id.
    const ids = uniqueExportIds([...written, ...carried]);
    const vault: Record<string, unknown> & { accounts: { id: string; address: string }[] } = {
        version: 1 as const,
        updatedAt: createdAt.toISOString(),
        settings: recovery?.settings ?? DEFAULT_EXPORT_SETTINGS,
        accounts: [
            ...written.map((account, i) => ({
                id: ids[i],
                label: account.label,
                address: account.address,
                createdAt: account.createdAt ?? createdAt.toISOString(),
                ...(account.kind === undefined || account.kind === 'software'
                    ? { cryptoType: account.cryptoType }
                    : {}),
                ...(account.pinned === false ? { pinned: false } : {}),
                signer: exportedSigner(account),
            })),
            ...carried.map((account, i) => ({
                id: ids[written.length + i],
                label: account.label,
                address: account.address,
                createdAt: account.createdAt,
                ...(account.cryptoType ? { cryptoType: account.cryptoType } : {}),
                ...(account.pinned === false ? { pinned: false } : {}),
                signer: account.signer,
            })),
        ],
        permissions: {},
        networkData: buildExportNetworkData(recovery ?? emptyRecoveryPackage(), relations),
        ...(recovery && carriedQuarantine(recovery).length > 0
            ? { [RECOVERY_QUARANTINE_FIELD]: carriedQuarantine(recovery) }
            : {}),
        ...(await (async () => {
            // The remembered routes ride along, each with the account it signs for; a failure
            // to read them never stops keys.
            try {
                const read = await exportRoutePreferences();
                const preferences = options.selected
                    ? routePreferencesForAccounts(read, options.selected)
                    : read;
                return Object.keys(preferences).length > 0
                    ? { [ROUTE_PREFERENCES_FIELD]: preferences }
                    : {};
            } catch {
                return {};
            }
        })()),
    };

    // The extension's dApp permissions as the last imported file brought them — a restore there
    // replaces its own with these — their account ids pointed at the accounts in this file.
    if (recovery) vault.permissions = exportPermissions(recovery, vault.accounts);

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const key = await deriveKey(secret, salt, EXPORT_ITERATIONS);
    let ciphertext: Uint8Array;
    try {
        ciphertext = gcm(key, iv).encrypt(stringToU8a(JSON.stringify(vault)));
    } finally {
        key.fill(0);
    }

    const envelope: WalletBackupEnvelope = {
        format: WALLET_BACKUP_FORMAT,
        version: WALLET_BACKUP_VERSION,
        writer: WALLET_BACKUP_WRITER,
        createdAt: createdAt.toISOString(),
        accountCount: vault.accounts.length,
        vault: {
            version: 1,
            updatedAt: createdAt.toISOString(),
            kdf: {
                algorithm: 'PBKDF2',
                hash: 'SHA-256',
                iterations: EXPORT_ITERATIONS,
                salt: base64Encode(salt),
            },
            cipher: { algorithm: 'AES-GCM', iv: base64Encode(iv) },
            ciphertext: base64Encode(ciphertext),
        },
    };
    if (options.hint?.trim()) envelope.hint = options.hint.trim();
    return envelope;
}

export function serializeWalletBackup(envelope: WalletBackupEnvelope): string {
    return `${JSON.stringify(envelope, null, 2)}\n`;
}
