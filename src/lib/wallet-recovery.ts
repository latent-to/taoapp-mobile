/**
 * The recovery package: everything about the user's accounts that the chain cannot give back.
 *
 * A multisig's signatories, a pure proxy's creation point, the bytes behind a call hash — lose
 * any of these and the account still exists on chain but can no longer be fully operated (a pure
 * proxy without its creation point can never be killed, a multisig operation without its call
 * can never be approved with eyes open). So they are kept here, apart from any cache, and are
 * never removed automatically: only "Delete wallet data" wipes them.
 *
 * Everything arriving from outside — a backup file, a shared multisig setup — is untrusted. The
 * validator below decides what is accepted; the rest goes to quarantine with its reason and its
 * raw form, and is kept too. Nothing a user brought in disappears because this app could not
 * read it.
 *
 * Pure functions only: storage lives in `wallet-recovery-store.ts`.
 */

import { URL as PolyfillURL } from 'react-native-url-polyfill';
import { blake2AsU8a, createKeyMulti, decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { isHex, u8aToHex } from '@polkadot/util';
import { callHashOf } from './call-hash';
import { isCarriedGenesis } from '@/src/config/tao-network';

/** Bittensor's ss58 prefix. Every address in the package is stored in this form. */
const SS58_PREFIX = 42;
const MAX_SIGNATORIES = 100;
/**
 * The whole package on disk, as JSON: one AsyncStorage value, kept well under what a single
 * read can carry. A write that would grow past it is refused with its reason, never trimmed
 * and never made room for by evicting anything — what is here cannot be rebuilt.
 */
export const MAX_PACKAGE_BYTES = 1024 * 1024;
/** One call's bytes. A preimage larger than this is refused, not stored in part. */
export const MAX_PREIMAGE_BYTES = 64 * 1024;
/** A blob larger than the package itself is not something the extension wrote. */
const MAX_BLOB_BYTES = MAX_PACKAGE_BYTES;
const MAX_JSON_DEPTH = 32;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const GENESIS_PATTERN = /^0x[0-9a-f]{64}$/;
/** Extension fields this package re-derives from verified data instead of passing through. */
const VERIFIED_FIELDS = ['multisigCallDataCache', 'announcementCallDataCache', 'pureProxyMetas'];
/**
 * Marks of what this phone itself wrote (`taoappOwnPreimages`), and of announced calls whose
 * bytes came from elsewhere (`taoappForeignPreimages`: announced from here, never removed). They
 * decide what this phone may remove, so they are never taken from a file, never written into
 * one, and only ever added by a local write.
 */
const LOCAL_ONLY_FIELDS = ['taoappOwnPreimages', 'taoappForeignPreimages'];
/**
 * A network's proxy relations live in their own store (`proxy-relationships-store.ts`), synced
 * from the chain: a package blob never carries them. A backup's are taken in apart.
 */
const RELATIONS_FIELD = 'proxyRelationships';

const CALL_HASH_PATTERN = /^0x[0-9a-f]{64}$/;

export type Genesis = string;
/** Where definitions came from: a backup file, a shared setup, or this phone itself. */
export type RecoverySource = 'backup' | 'taomsig' | 'local';

/** The signer kinds that carry no key on this device. `software` never enters the package. */
export type KeylessSigner =
    | {
          kind: 'ledger';
          publicKeyHex: string;
          derivationPath: string;
          ledgerAccountIndex: number;
          ledgerAddressOffset: number;
          ledgerDeviceName?: string;
          ledgerKeyHint?: string;
      }
    | { kind: 'qr_signer'; publicKeyHex: string }
    | { kind: 'multisig'; signatories: string[]; threshold: number }
    | { kind: 'pure_proxy' }
    | { kind: 'watch_only' }
    | { kind: 'dev'; name: string };

export type KeylessKind = KeylessSigner['kind'];
export type MultisigDefinitionSigner = Extract<KeylessSigner, { kind: 'multisig' }>;

/** The multisig a definition names, or null for any other kind. */
export function multisigOf(
    def: { readonly signer: KeylessSigner } | undefined
): MultisigDefinitionSigner | null {
    return def?.signer.kind === 'multisig' ? def.signer : null;
}

export interface RecoveryAccountDef {
    address: string;
    id: string;
    label: string;
    createdAt: string;
    cryptoType?: 'sr25519' | 'ed25519';
    /** Unpinned in the extension, where an account is pinned unless it says `false`. */
    pinned?: false;
    signer: KeylessSigner;
}

export type PureMetaStatus = 'verified' | 'unverified' | 'unavailable';

/** A pure proxy's creation point. Field names follow the chain, not the extension. */
export interface PureMetaRecord {
    address: string;
    spawner: string;
    proxyType: string;
    index: number;
    height: number;
    extIndex: number;
    status: PureMetaStatus;
}

export interface RecoveryNetworkSlice {
    pureMetas: Record<string, PureMetaRecord>;
    /** Keyed `${multisig}:${callHash}`, exactly as the extension keys them. */
    multisigPreimages: Record<string, string>;
    /** Keyed by call hash. */
    announcementPreimages: Record<string, string>;
    /** The extension's own network data, sanitised and otherwise kept as it was. */
    blob: Record<string, unknown>;
}

export type ValidationIssueCode =
    | 'malformed'
    | 'bad-ss58'
    | 'dup-signatory'
    | 'signatory-count'
    | 'threshold'
    | 'threshold-one-of-one'
    | 'multisig-address-mismatch'
    | 'pure-address-mismatch'
    | 'preimage-hash-mismatch'
    | 'bad-genesis'
    | 'secret-in-keyless'
    | 'unsupported-kind'
    | 'conflict'
    | 'blob-rejected'
    | 'too-large';

export interface QuarantineRecord {
    source: RecoverySource;
    genesis: Genesis | null;
    path: string;
    issue: ValidationIssueCode;
    raw: unknown;
}

export interface RecoveryPackage {
    schema: 1;
    accounts: Record<string, RecoveryAccountDef>;
    networks: Record<Genesis, RecoveryNetworkSlice>;
    quarantine: QuarantineRecord[];
    /**
     * The extension's dApp permissions, from the most recently imported file that carried them
     * as a plain JSON object — kept whole and written back into every backup exactly as kept.
     * This app has no dApps and never changes them; without it, a restore in the extension of a
     * file made here would wipe them. Absent until a file brings them.
     */
    permissions?: Record<string, unknown>;
    /**
     * Account id → canonical address, read from the same file as `permissions` and replaced with
     * them. The extension links a permission's `accountIds` to `accounts[].id`, and the ids an
     * account carries here are not the file's (a key imported here gets a new id; a definition
     * kept from an earlier import keeps its earlier id), so the export resolves each id through
     * the address it named in that file (`exportPermissions`).
     */
    permissionAccounts?: Record<string, string>;
    /**
     * Set on a package read from a file this app wrote, never stored. Its permissions are this
     * app's copy of an extension's, not the extension's own word, so they never replace kept
     * ones: they only fill a package that has none.
     */
    permissionsCopied?: true;
    /**
     * The extension's settings (auto-lock, network, its preferences), from the most recently
     * imported file, under the rule `permissions` follow: kept whole and written back into every
     * backup as read, so a restore there keeps them. This app reads none of them.
     */
    settings?: Record<string, unknown>;
}

export interface UntrustedDefinitions {
    source: RecoverySource;
    accounts: unknown;
    networks: unknown;
    /**
     * Quarantine an earlier package wrote into the file (`taoappRecoveryQuarantine`). It comes
     * back as quarantine only: nothing in it is validated into an accepted definition here.
     */
    quarantine?: unknown;
    /** The file's `permissions`. Undefined when the file has none, or the caller reads none. */
    permissions?: unknown;
    /** The file's `settings`. Undefined when the file has none, or the caller reads none. */
    settings?: unknown;
}

export interface ValidationContext {
    /**
     * The runtime's index for a proxy type on one network. Without it a pure proxy's address
     * cannot be re-derived, and its meta is accepted as `unverified` rather than refused.
     */
    proxyTypeIndex?: (genesis: Genesis, proxyType: string) => number | null;
}

export function emptyRecoveryPackage(): RecoveryPackage {
    return { schema: 1, accounts: {}, networks: {}, quarantine: [] };
}

function emptySlice(): RecoveryNetworkSlice {
    return { pureMetas: {}, multisigPreimages: {}, announcementPreimages: {}, blob: {} };
}

// ---------------------------------------------------------------------------------------------
// Small checks
// ---------------------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown, max: number): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

/** The address in this package's canonical form, or null when it is not an ss58 address. */
export function canonicalAddress(value: unknown): string | null {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
        return encodeAddress(decodeAddress(value.trim()), SS58_PREFIX);
    } catch {
        return null;
    }
}

export function normalizeGenesis(value: string): Genesis | null {
    return GENESIS_PATTERN.test(value) ? value : null;
}

export { callHashOf };

function isCallHex(value: unknown): value is string {
    return typeof value === 'string' && value.length > 2 && isHex(value);
}

/** Whether call bytes fit one preimage's budget. */
export function preimageFits(callHex: string): boolean {
    return (callHex.length - 2) / 2 <= MAX_PREIMAGE_BYTES;
}

/** The multisig address the chain derives from these signatories and this threshold. */
export function deriveMultisigAddress(signatories: readonly string[], threshold: number): string {
    return encodeAddress(createKeyMulti([...signatories], threshold), SS58_PREFIX);
}

const PURE_PREFIX = new TextEncoder().encode('modlpy/proxy____');

/**
 * The pure proxy address `pallet_proxy::pure_account` derives: blake2_256 over the SCALE
 * encoding of (prefix, spawner, height u32, ext_index u32, proxy_type u8, index u16).
 */
export function derivePureAddress(input: {
    spawner: string;
    proxyTypeIndex: number;
    index: number;
    height: number;
    extIndex: number;
}): string {
    const payload = new Uint8Array(59);
    const view = new DataView(payload.buffer);
    payload.set(PURE_PREFIX, 0);
    payload.set(decodeAddress(input.spawner), 16);
    view.setUint32(48, input.height, true);
    view.setUint32(52, input.extIndex, true);
    payload[56] = input.proxyTypeIndex;
    view.setUint16(57, input.index, true);
    return encodeAddress(blake2AsU8a(payload, 256), SS58_PREFIX);
}

/**
 * A JSON-only copy: no functions, no prototypes, no keys that could reach one, bounded depth.
 * Returns null when the value cannot be represented safely — the caller quarantines it.
 */
function sanitizeJson(value: unknown, depth = 0): unknown {
    if (depth > MAX_JSON_DEPTH) throw new Error('too deep');
    if (value === null) return null;
    switch (typeof value) {
        case 'string':
        case 'boolean':
            return value;
        case 'number':
            if (!Number.isFinite(value)) throw new Error('not finite');
            return value;
        case 'object': {
            if (Array.isArray(value)) return value.map(item => sanitizeJson(item, depth + 1));
            const out: Record<string, unknown> = {};
            for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
                if (FORBIDDEN_KEYS.has(key)) throw new Error('forbidden key');
                if (item === undefined) continue;
                out[key] = sanitizeJson(item, depth + 1);
            }
            return out;
        }
        default:
            throw new Error('not json');
    }
}

function sanitizeBlob(value: unknown): Record<string, unknown> | null {
    if (!isRecord(value)) return null;
    try {
        const clean = sanitizeJson(value) as Record<string, unknown>;
        if (new TextEncoder().encode(JSON.stringify(clean)).length > MAX_BLOB_BYTES) return null;
        return clean;
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

interface Collector {
    source: RecoverySource;
    quarantine: QuarantineRecord[];
}

function reject(
    collector: Collector,
    genesis: Genesis | null,
    path: string,
    issue: ValidationIssueCode,
    raw: unknown
): void {
    collector.quarantine.push({
        source: collector.source,
        genesis,
        path,
        issue,
        raw: quarantineRaw(path, raw),
    });
}

/** Keys that name a secret wherever they appear, compared without case. */
const SECRET_KEYS = new Set([
    'mnemonic',
    'seed',
    'secret',
    'secretkey',
    'privatekey',
    'seedphrase',
]);

/**
 * A copy with no secret left in it: every secret-named key is dropped at any depth, and a
 * software signer keeps nothing but its kind. Quarantine is stored in plain AsyncStorage and
 * written into every backup, so this runs on everything that enters it.
 */
function scrubSecrets(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(scrubSecrets);
    if (!isRecord(value)) return value;
    if (value.kind === 'software') return { kind: 'software' };
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
        if (SECRET_KEYS.has(key.toLowerCase())) continue;
        out[key] = scrubSecrets(item);
    }
    return out;
}

/**
 * The raw form a quarantine record keeps: JSON only, without secrets. An account entry whose
 * signer is a software key, or not a signer at all, keeps only what names it — address,
 * label and kind. A keyless one keeps its scrubbed definition (signatories, threshold…): that
 * is what would be lost otherwise, and it holds nothing secret.
 */
function quarantineRaw(path: string, raw: unknown): unknown {
    let clean: unknown;
    try {
        clean = sanitizeJson(raw);
    } catch {
        return null;
    }
    if (/^accounts\[/.test(path) && isRecord(clean)) {
        const signer = clean.signer;
        if (!isRecord(signer) || signer.kind === 'software') {
            // Only string identity survives: anything else in these fields could carry a
            // secret under a name no scrub knows.
            const identity: Record<string, string> = {};
            const kind = isRecord(signer) ? signer.kind : clean.kind;
            for (const [name, value] of [
                ['address', clean.address],
                ['label', clean.label],
                ['kind', kind],
            ] as const) {
                if (typeof value === 'string') identity[name] = value;
            }
            return identity;
        }
    }
    return scrubSecrets(clean);
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function validateSigner(
    signer: Record<string, unknown>,
    address: string
): { signer: KeylessSigner } | { issue: ValidationIssueCode } {
    switch (signer.kind) {
        case 'multisig': {
            const raw = signer.signatories;
            const threshold = signer.threshold;
            if (!Array.isArray(raw)) return { issue: 'malformed' };
            const signatories = raw.map(canonicalAddress);
            if (signatories.some(item => item === null)) return { issue: 'bad-ss58' };
            const unique = new Set(signatories as string[]);
            if (unique.size !== signatories.length) return { issue: 'dup-signatory' };
            if (signatories.length < 2 || signatories.length > MAX_SIGNATORIES) {
                // One signatory cannot spend: `as_multi_threshold_1` refuses an empty
                // `other_signatories`, so a 1-of-1 is an address with no way out.
                return {
                    issue: signatories.length === 1 ? 'threshold-one-of-one' : 'signatory-count',
                };
            }
            if (!isNonNegativeInteger(threshold, signatories.length) || threshold < 1) {
                return { issue: 'threshold' };
            }
            if (deriveMultisigAddress(signatories as string[], threshold) !== address) {
                return { issue: 'multisig-address-mismatch' };
            }
            return {
                signer: { kind: 'multisig', signatories: signatories as string[], threshold },
            };
        }
        case 'ledger': {
            const publicKeyHex = readString(signer.publicKeyHex);
            const derivationPath = readString(signer.derivationPath);
            if (
                !publicKeyHex ||
                !isHex(publicKeyHex) ||
                !derivationPath ||
                !isNonNegativeInteger(signer.ledgerAccountIndex, 2 ** 31) ||
                !isNonNegativeInteger(signer.ledgerAddressOffset, 2 ** 31)
            ) {
                return { issue: 'malformed' };
            }
            return {
                signer: {
                    kind: 'ledger',
                    publicKeyHex,
                    derivationPath,
                    ledgerAccountIndex: signer.ledgerAccountIndex as number,
                    ledgerAddressOffset: signer.ledgerAddressOffset as number,
                    ...(readString(signer.ledgerDeviceName)
                        ? { ledgerDeviceName: readString(signer.ledgerDeviceName)! }
                        : {}),
                    ...(readString(signer.ledgerKeyHint)
                        ? { ledgerKeyHint: readString(signer.ledgerKeyHint)! }
                        : {}),
                },
            };
        }
        case 'qr_signer': {
            const publicKeyHex = readString(signer.publicKeyHex);
            if (!publicKeyHex || !isHex(publicKeyHex)) return { issue: 'malformed' };
            return { signer: { kind: 'qr_signer', publicKeyHex } };
        }
        case 'pure_proxy':
            return { signer: { kind: 'pure_proxy' } };
        case 'watch_only':
            return { signer: { kind: 'watch_only' } };
        case 'dev': {
            const name = readString(signer.name);
            return name ? { signer: { kind: 'dev', name } } : { issue: 'malformed' };
        }
        default:
            return { issue: 'unsupported-kind' };
    }
}

function validateAccounts(raw: unknown, collector: Collector): Record<string, RecoveryAccountDef> {
    const accepted: Record<string, RecoveryAccountDef> = {};
    if (!Array.isArray(raw)) return accepted;
    raw.forEach((entry, position) => {
        const path = `accounts[${position}]`;
        if (!isRecord(entry) || !isRecord(entry.signer)) {
            // Kept without whatever it carries: a malformed entry may still hold a secret.
            const minimal = isRecord(entry)
                ? {
                      address: entry.address,
                      label: entry.label,
                      kind: isRecord(entry.signer) ? entry.signer.kind : null,
                  }
                : null;
            reject(collector, null, path, 'malformed', minimal);
            return;
        }
        // Accounts with a key are imported (or declined) by the user through the normal flow;
        // their secrets never enter this package, whichever way the user chose.
        if (entry.signer.kind === 'software') return;

        const address = canonicalAddress(entry.address);
        if (!address) {
            reject(collector, null, path, 'bad-ss58', {
                ...entry,
                signer: { kind: entry.signer.kind },
            });
            return;
        }
        const { mnemonic, ...signerWithoutSecret } = entry.signer;
        const safeEntry = { ...entry, signer: signerWithoutSecret };
        if (typeof mnemonic === 'string' && mnemonic.trim()) {
            // A keyless account carrying a secret is not something the extension writes. The
            // secret is dropped here and never stored; the definition waits in quarantine.
            reject(collector, null, path, 'secret-in-keyless', safeEntry);
            return;
        }
        const result = validateSigner(signerWithoutSecret, address);
        if ('issue' in result) {
            reject(collector, null, path, result.issue, safeEntry);
            return;
        }
        const label = readString(entry.label) ?? address;
        const def: RecoveryAccountDef = {
            address,
            id: readString(entry.id) ?? address,
            label,
            createdAt: readString(entry.createdAt) ?? new Date(0).toISOString(),
            signer: result.signer,
        };
        if (entry.cryptoType === 'sr25519' || entry.cryptoType === 'ed25519') {
            def.cryptoType = entry.cryptoType;
        }
        if (entry.pinned === false) def.pinned = false;

        const existing = accepted[address];
        if (existing && !sameSigner(existing.signer, def.signer)) {
            reject(collector, null, path, 'conflict', safeEntry);
            return;
        }
        accepted[address] = existing ?? def;
    });
    return accepted;
}

/**
 * A pure proxy's creation point from untrusted input — a backup's `pureProxyMetas` entry, or a
 * shared setup's. With the runtime's index for its type it is re-derived and comes back
 * `verified` or `pure-address-mismatch`; without it, `unverified`.
 */
export function validatePureMeta(
    raw: unknown,
    addressOverride: string | null,
    genesis: Genesis,
    context: ValidationContext
): PureMetaRecord | ValidationIssueCode {
    if (!isRecord(raw)) return 'malformed';
    const address = canonicalAddress(addressOverride ?? raw.address);
    const spawner = canonicalAddress(raw.spawner);
    if (!address || !spawner) return 'bad-ss58';
    const proxyType = readString(raw.proxyType);
    const index = raw.spawnerIndex ?? raw.index;
    const height = raw.creationHeight ?? raw.height;
    const extIndex = raw.creationExtrinsicIndex ?? raw.extIndex;
    if (
        !proxyType ||
        !isNonNegativeInteger(index, 0xffff) ||
        !isNonNegativeInteger(height, 0xffffffff) ||
        !isNonNegativeInteger(extIndex, 0xffffffff)
    ) {
        return 'malformed';
    }
    const meta: PureMetaRecord = {
        address,
        spawner,
        proxyType,
        index,
        height,
        extIndex,
        status: 'unverified',
    };
    const typeIndex = context.proxyTypeIndex?.(genesis, proxyType) ?? null;
    if (typeIndex !== null) {
        const derived = derivePureAddress({
            spawner,
            proxyTypeIndex: typeIndex,
            index,
            height,
            extIndex,
        });
        if (derived !== address) return 'pure-address-mismatch';
        meta.status = 'verified';
    }
    return meta;
}

function validateNetwork(
    genesis: Genesis,
    raw: Record<string, unknown>,
    collector: Collector,
    context: ValidationContext
): RecoveryNetworkSlice {
    const slice = emptySlice();

    // Call data and pure meta are carried only in their verified form below. Kept in the blob
    // too, whatever failed verification would ride back out into the next file; and left out
    // before its size is checked, so a large call never costs the rest of the network's data.
    const blob = sanitizeBlob(
        Object.fromEntries(
            Object.entries(raw).filter(
                ([field]) =>
                    !VERIFIED_FIELDS.includes(field) &&
                    !LOCAL_ONLY_FIELDS.includes(field) &&
                    field !== RELATIONS_FIELD
            )
        )
    );
    if (blob) {
        slice.blob = blob;
    } else reject(collector, genesis, 'networkData', 'blob-rejected', null);

    const addMeta = (entry: unknown, address: unknown, path: string) => {
        const result = validatePureMeta(
            entry,
            typeof address === 'string' ? address : null,
            genesis,
            context
        );
        if (typeof result === 'string') {
            reject(collector, genesis, path, result, entry);
            return;
        }
        const existing = slice.pureMetas[result.address];
        if (existing && !sameMeta(existing, result)) {
            reject(collector, genesis, path, 'conflict', entry);
            return;
        }
        slice.pureMetas[result.address] = existing ? strongerMeta(existing, result) : result;
    };

    if (Array.isArray(raw.pureProxyMetas)) {
        raw.pureProxyMetas.forEach((entry, i) => addMeta(entry, null, `pureProxyMetas[${i}]`));
    }
    // A pure proxy whose multisig setup never finished has its meta only here. It is the one
    // copy of its creation point, so it is read like any other.
    if (Array.isArray(raw.pendingOperations)) {
        raw.pendingOperations.forEach((operation, i) => {
            if (!isRecord(operation) || operation.kind !== 'pure_proxy_setup') return;
            const data = isRecord(operation.data) ? operation.data : null;
            addMeta(data?.meta, data?.pureAddress, `pendingOperations[${i}].data.meta`);
        });
    }

    if (isRecord(raw.multisigCallDataCache)) {
        for (const [key, callHex] of Object.entries(raw.multisigCallDataCache)) {
            const separator = key.lastIndexOf(':');
            const multisig = separator > 0 ? canonicalAddress(key.slice(0, separator)) : null;
            const callHash = separator > 0 ? key.slice(separator + 1).toLowerCase() : '';
            const path = `multisigCallDataCache[${key}]`;
            if (!multisig || !CALL_HASH_PATTERN.test(callHash) || !isCallHex(callHex)) {
                reject(collector, genesis, path, 'malformed', { key, callHex });
                continue;
            }
            if (callHashOf(callHex) !== callHash) {
                reject(collector, genesis, path, 'preimage-hash-mismatch', { key, callHex });
                continue;
            }
            if (!preimageFits(callHex)) {
                reject(collector, genesis, path, 'too-large', { key, size: callHex.length });
                continue;
            }
            slice.multisigPreimages[`${multisig}:${callHash}`] = callHex.toLowerCase();
        }
    }
    if (isRecord(raw.announcementCallDataCache)) {
        for (const [key, callHex] of Object.entries(raw.announcementCallDataCache)) {
            const callHash = key.toLowerCase();
            const path = `announcementCallDataCache[${key}]`;
            if (!CALL_HASH_PATTERN.test(callHash) || !isCallHex(callHex)) {
                reject(collector, genesis, path, 'malformed', { key, callHex });
                continue;
            }
            if (callHashOf(callHex) !== callHash) {
                reject(collector, genesis, path, 'preimage-hash-mismatch', { key, callHex });
                continue;
            }
            if (!preimageFits(callHex)) {
                reject(collector, genesis, path, 'too-large', { key, size: callHex.length });
                continue;
            }
            slice.announcementPreimages[callHash] = callHex.toLowerCase();
        }
    }
    return slice;
}

/**
 * Splits untrusted definitions into what this app accepts and what it quarantines. Software
 * accounts are skipped entirely: they are imported (or not) by the user, and their secrets are
 * never kept here. Verification flags carried by the input are ignored — status is earned here.
 */
export function validateUntrustedDefinitions(
    input: UntrustedDefinitions,
    context: ValidationContext = {}
): RecoveryPackage {
    const collector: Collector = { source: input.source, quarantine: [] };
    const accounts = validateAccounts(input.accounts, collector);
    const networks: Record<Genesis, RecoveryNetworkSlice> = {};
    if (isRecord(input.networks)) {
        for (const [key, raw] of Object.entries(input.networks)) {
            const genesis = normalizeGenesis(key);
            if (!genesis) {
                reject(collector, null, `networkData[${key}]`, 'bad-genesis', raw);
                continue;
            }
            if (!isRecord(raw)) {
                reject(collector, genesis, `networkData[${key}]`, 'malformed', raw);
                continue;
            }
            networks[genesis] = validateNetwork(genesis, raw, collector, context);
        }
    }
    readCarriedQuarantine(input.quarantine, collector);
    const pkg: RecoveryPackage = {
        schema: 1,
        accounts,
        networks,
        quarantine: collector.quarantine,
    };
    if (input.permissions !== undefined) {
        // Checked for shape only: a plain JSON object is kept whole, anything else is
        // quarantined and never written back as the file's permissions.
        const sanitized = sanitizeBlob(input.permissions);
        // A site under an internationalized name is set aside on its own (no IDNA tables here
        // to vouch for it): the rest of the sites still travel. What is left is still this
        // file's word, an empty object too when every site was set aside: the extension that
        // wrote it no longer grants the sites kept from an earlier file, and keeping them would
        // grant them back on the next restore there.
        const permissions = sanitized && withoutUnvouchedSites(sanitized, collector);
        if (permissions && isRestorablePermissions(permissions)) {
            pkg.permissions = permissions;
            pkg.permissionAccounts = permissionAccountsOf(input.accounts);
        } else reject(collector, null, 'permissions', 'malformed', input.permissions);
    }
    if (input.settings !== undefined) {
        const settings = sanitizeBlob(input.settings);
        if (settings && isRestorableSettings(settings)) pkg.settings = settings;
        else reject(collector, null, 'settings', 'malformed', input.settings);
    }
    return pkg;
}

/**
 * What the extension's restore reads of `settings` (`assertVaultPlaintext`, domain/crypto.ts,
 * and the network it connects to, controller/wallet.ts): its auto-lock and a network with an
 * endpoint and a genesis.
 */
function isRestorableSettings(settings: Record<string, unknown>): boolean {
    const network = settings.network;
    return (
        typeof settings.autoLockMinutes === 'number' &&
        isRecord(network) &&
        typeof network.rpcEndpoint === 'string' &&
        typeof network.genesisHash === 'string'
    );
}

const ORIGIN_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:', 'ws:', 'wss:']);

/**
 * Whether `value` is the origin the extension's `normalizeOrigin` (shared/utils.ts) returns for
 * it: an http(s) or ws(s) URL whose `origin` is `value` itself. Parsed with the same WHATWG URL
 * implementation the app installs globally (react-native-url-polyfill, App.tsx), imported here
 * directly so tests run the very parser the phone does. Anything it cannot parse, or rewrites
 * (`https://0x7f000001` → `https://127.0.0.1`), is not canonical.
 */
function isCanonicalOrigin(value: string): boolean {
    // The polyfill leaves out the WHATWG host's ASCII step (lower-casing, punycode) that the
    // extension's browser applies, so a canonical origin is also lower-case ASCII by itself.
    if (!/^[\x21-\x7e]+$/.test(value) || value !== value.toLowerCase()) return false;
    try {
        const url = new PolyfillURL(value);
        return (
            ORIGIN_PROTOCOLS.has(url.protocol) &&
            url.origin === value &&
            url.hostname.split('.').every(isAcceptableAsciiLabel)
        );
    } catch {
        return false;
    }
}

/**
 * The polyfill passes an `xn--` label through unread, where the browser decodes it and refuses
 * the URL unless the name is valid IDNA — rules (mappings, bidi, joiners, normalization) this
 * app has no tables for. So no internationalized name is vouched for: such a blob is quarantined,
 * never written into a file the extension would refuse to restore whole.
 */
function isAcceptableAsciiLabel(label: string): boolean {
    return !label.startsWith('xn--');
}

/** The permissions less every site under an `xn--` name, each quarantined by its origin. */
function withoutUnvouchedSites(
    permissions: Record<string, unknown>,
    collector: Collector
): Record<string, unknown> {
    const kept: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(permissions)) {
        if (hasPunycodeLabel(key)) {
            reject(collector, null, `permissions.${key}`, 'unsupported-kind', entry);
        } else kept[key] = entry;
    }
    return kept;
}

function hasPunycodeLabel(origin: string): boolean {
    try {
        return new PolyfillURL(origin).hostname.split('.').some(label => label.startsWith('xn--'));
    } catch {
        return false;
    }
}

/** The extension's own timestamp check (`isIsoTimestamp`, permissions/store.ts). */
function isIsoTimestamp(value: unknown): boolean {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
        return false;
    }
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

/**
 * Whether every entry has the shape the extension's restore needs. Its restore projects the
 * permissions (`buildAuthorizedSitesProjection`, permissions/model.ts) and then checks the
 * projection strictly (`assertValidAuthorizedSites` → `parseSiteEntry`, permissions/store.ts):
 * the key and `origin` the same canonical origin, `accountIds` an array of ids, `updatedAt`
 * an ISO timestamp, `appName` absent or a string. One entry short of that throws there and
 * fails the whole restore, so one bad entry quarantines the whole blob.
 */
function isRestorablePermissions(permissions: Record<string, unknown>): boolean {
    return Object.entries(permissions).every(
        ([key, entry]) =>
            isRecord(entry) &&
            entry.origin === key &&
            isCanonicalOrigin(key) &&
            Array.isArray(entry.accountIds) &&
            entry.accountIds.every(id => typeof id === 'string') &&
            isIsoTimestamp(entry.updatedAt) &&
            (entry.appName === undefined || typeof entry.appName === 'string')
    );
}

/**
 * Every entry of the file with a string id and an ss58 address, any kind, keys included: the
 * map only resolves a permission's ids, it never adds an account. A repeated id resolves to its
 * last entry, as the extension's own `indexAccountsByInternalId` (a Map) does.
 */
function permissionAccountsOf(accounts: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (!Array.isArray(accounts)) return out;
    for (const entry of accounts) {
        if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id) continue;
        if (FORBIDDEN_KEYS.has(entry.id)) continue;
        const address = canonicalAddress(entry.address);
        if (address !== null) out[entry.id] = address;
    }
    return out;
}

const RECOVERY_SOURCES: readonly RecoverySource[] = ['backup', 'taomsig', 'local'];
const ISSUE_CODES: ReadonlySet<string> = new Set<ValidationIssueCode>([
    'malformed',
    'bad-ss58',
    'dup-signatory',
    'signatory-count',
    'threshold',
    'threshold-one-of-one',
    'multisig-address-mismatch',
    'pure-address-mismatch',
    'preimage-hash-mismatch',
    'bad-genesis',
    'secret-in-keyless',
    'unsupported-kind',
    'conflict',
    'blob-rejected',
    'too-large',
]);

/**
 * Quarantine carried by a file comes back as quarantine, whatever it holds: the record keeps
 * its source, network, path and reason where they read as such, and an entry that does not
 * read as a record at all is quarantined whole under its own position. Trust is never raised
 * on the way — a definition that waited in quarantine on the other device waits here too.
 */
function readCarriedQuarantine(raw: unknown, collector: Collector): void {
    if (raw === undefined || raw === null) return;
    if (!Array.isArray(raw)) {
        reject(collector, null, 'taoappRecoveryQuarantine', 'malformed', raw);
        return;
    }
    raw.forEach((entry, position) => {
        if (
            !isRecord(entry) ||
            typeof entry.path !== 'string' ||
            typeof entry.issue !== 'string' ||
            !ISSUE_CODES.has(entry.issue)
        ) {
            reject(collector, null, `taoappRecoveryQuarantine[${position}]`, 'malformed', entry);
            return;
        }
        const { path, issue } = entry;
        const source = RECOVERY_SOURCES.includes(entry.source as RecoverySource)
            ? (entry.source as RecoverySource)
            : collector.source;
        const genesis = typeof entry.genesis === 'string' ? normalizeGenesis(entry.genesis) : null;
        collector.quarantine.push({
            source,
            genesis,
            path,
            issue: issue as ValidationIssueCode,
            raw: quarantineRaw(path, entry.raw ?? null),
        });
    });
}

// ---------------------------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------------------------

/** The public key behind an address, as hex; the address itself when it does not decode. */
function publicKeyOf(address: string): string {
    try {
        return u8aToHex(decodeAddress(address));
    } catch {
        return address;
    }
}

/**
 * Whether two definitions name the same signer. A multisig is its set of signatories and
 * its threshold — the chain sorts the signatories before deriving the address — so the same
 * multisig written with its signatories in another order, or in another ss58 prefix, is the
 * same signer, never a conflict. Every other kind compares field by field. What is stored keeps
 * the order it came in.
 */
export function sameSigner(a: KeylessSigner, b: KeylessSigner): boolean {
    if (a.kind === 'multisig' && b.kind === 'multisig') {
        if (a.threshold !== b.threshold || a.signatories.length !== b.signatories.length) {
            return false;
        }
        const left = a.signatories.map(publicKeyOf).sort();
        const right = b.signatories.map(publicKeyOf).sort();
        return left.every((key, index) => key === right[index]);
    }
    return JSON.stringify(a) === JSON.stringify(b);
}

function sameMeta(a: PureMetaRecord, b: PureMetaRecord): boolean {
    return (
        a.address === b.address &&
        a.spawner === b.spawner &&
        a.proxyType === b.proxyType &&
        a.index === b.index &&
        a.height === b.height &&
        a.extIndex === b.extIndex
    );
}

const STATUS_RANK: Record<PureMetaStatus, number> = { verified: 2, unverified: 1, unavailable: 0 };

function strongerMeta(a: PureMetaRecord, b: PureMetaRecord): PureMetaRecord {
    return STATUS_RANK[b.status] > STATUS_RANK[a.status] ? b : a;
}

function quarantineKey(record: QuarantineRecord): string {
    return JSON.stringify([record.source, record.genesis, record.path, record.issue, record.raw]);
}

function mergeById(
    base: unknown,
    incoming: unknown,
    idOf: (item: unknown) => string | null
): unknown {
    if (!Array.isArray(incoming)) return base;
    if (!Array.isArray(base)) return incoming;
    const seen = new Set(base.map(idOf).filter((id): id is string => id !== null));
    const added = incoming.filter(item => {
        const id = idOf(item);
        if (id === null)
            return !base.some(existing => JSON.stringify(existing) === JSON.stringify(item));
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
    });
    return [...base, ...added];
}

const byField = (field: string) => (item: unknown) =>
    isRecord(item) && typeof item[field] === 'string' ? (item[field] as string) : null;

function mergeStrings(base: unknown, incoming: unknown): unknown {
    if (!Array.isArray(incoming)) return base;
    if (!Array.isArray(base)) return incoming;
    return [...new Set([...base, ...incoming])];
}

function mergeMaxRecord(base: unknown, incoming: unknown): unknown {
    if (!isRecord(incoming)) return base;
    if (!isRecord(base)) return incoming;
    const out: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(incoming)) {
        const current = out[key];
        out[key] =
            typeof current === 'number' && typeof value === 'number'
                ? Math.max(current, value)
                : (current ?? value);
    }
    return out;
}

function mergeBlob(
    base: Record<string, unknown>,
    incoming: Record<string, unknown>,
    source: RecoverySource
): Record<string, unknown> {
    const out: Record<string, unknown> = { ...incoming, ...base };
    delete out[RELATIONS_FIELD];
    out.pendingAnnouncements = mergeById(
        base.pendingAnnouncements,
        incoming.pendingAnnouncements,
        byField('id')
    );
    out.pendingOperations = mergeById(
        base.pendingOperations,
        incoming.pendingOperations,
        byField('id')
    );
    out.regularProxySyncCheckedAt = mergeMaxRecord(
        base.regularProxySyncCheckedAt,
        incoming.regularProxySyncCheckedAt
    );
    out.pureProxySyncCheckedAt = mergeMaxRecord(
        base.pureProxySyncCheckedAt,
        incoming.pureProxySyncCheckedAt
    );
    // This app's own records ride in the blob too, where an older build keeps them: creation
    // intents by id, and which preimages this phone wrote (the only ones it may ever remove).
    out.taoappIntents = mergeById(base.taoappIntents, incoming.taoappIntents, byField('id'));
    out.taoappOwnPreimages =
        source === 'local'
            ? mergeStrings(base.taoappOwnPreimages, incoming.taoappOwnPreimages)
            : base.taoappOwnPreimages;
    out.taoappForeignPreimages =
        source === 'local'
            ? mergeStrings(base.taoappForeignPreimages, incoming.taoappForeignPreimages)
            : base.taoappForeignPreimages;
    for (const field of ['delegateProxyDiscoveryCheckedAt', 'delegateProxyDiscoveryAttemptedAt']) {
        const a = base[field];
        const b = incoming[field];
        if (typeof a === 'number' && typeof b === 'number') out[field] = Math.max(a, b);
    }
    for (const [key, value] of Object.entries(out)) {
        if (value === undefined) delete out[key];
    }
    return out;
}

/**
 * A watched address gaining its definition on this phone. A watched definition says nothing of
 * who signs, so a definition proved by the address itself loses nothing it held: a multisig
 * (its signatories and threshold derive the address — the validator checked it) or a pure proxy
 * whose creation point re-derives it (`verified`). This phone's own writes promote, and a share
 * promotes a multisig — its address proves it whatever brought it; a file disagreeing with what
 * is kept still goes to quarantine.
 */
function promotesWatched(
    existing: RecoveryAccountDef,
    def: RecoveryAccountDef,
    incoming: RecoveryPackage,
    source: RecoverySource
): boolean {
    if (existing.signer.kind !== 'watch_only') return false;
    if (def.signer.kind === 'multisig') return source === 'local' || source === 'taomsig';
    return (
        source === 'local' &&
        def.signer.kind === 'pure_proxy' &&
        Object.values(incoming.networks).some(
            slice => slice.pureMetas[def.address]?.status === 'verified'
        )
    );
}

/**
 * Folds `incoming` into `base`. Idempotent: merging a package into itself changes nothing.
 * What is already kept wins a disagreement; the disagreeing copy goes to quarantine rather
 * than overwriting anything, because the package holds data that cannot be rebuilt. The one
 * exception is a kept `watch_only` definition, which holds nothing about who signs: this
 * phone's own definition proved by the address replaces it (`promotesWatched`).
 *
 * `source` is trust, not a label: `'local'` may promote and may mark call data as this phone's
 * own, so only this phone's own writes pass it — a file passes `'backup'`, a share `'taomsig'`.
 */
export function mergeRecoveryPackages(
    base: RecoveryPackage,
    incoming: RecoveryPackage,
    source: RecoverySource = 'backup'
): RecoveryPackage {
    const quarantine = [...base.quarantine];
    const seen = new Set(quarantine.map(quarantineKey));
    const keep = (record: QuarantineRecord) => {
        const key = quarantineKey(record);
        if (seen.has(key)) return;
        seen.add(key);
        quarantine.push(record);
    };
    incoming.quarantine.forEach(keep);

    const accounts: Record<string, RecoveryAccountDef> = { ...base.accounts };
    for (const [address, def] of Object.entries(incoming.accounts)) {
        const existing = accounts[address];
        if (!existing) {
            accounts[address] = def;
        } else if (promotesWatched(existing, def, incoming, source)) {
            accounts[address] = { ...def, id: existing.id, createdAt: existing.createdAt };
        } else if (!sameSigner(existing.signer, def.signer)) {
            keep({
                source,
                genesis: null,
                path: `accounts[${address}]`,
                issue: 'conflict',
                raw: def,
            });
        }
    }

    // Every preimage passes the one gate, whichever path brought it — a file, a shared setup or
    // this phone's own write: bytes that do not hash to their key are kept in quarantine only.
    const gated = (genesis: Genesis, slice: RecoveryNetworkSlice): RecoveryNetworkSlice => {
        const multisigPreimages: Record<string, string> = {};
        for (const [key, callHex] of Object.entries(slice.multisigPreimages)) {
            const callHash = key.slice(key.lastIndexOf(':') + 1);
            if (isCallHex(callHex) && !preimageFits(callHex)) {
                keep({
                    source,
                    genesis,
                    path: `multisigPreimages[${key}]`,
                    issue: 'too-large',
                    raw: { key, size: callHex.length },
                });
            } else if (isCallHex(callHex) && callHashOf(callHex) === callHash) {
                multisigPreimages[key] = callHex;
            } else {
                keep({
                    source,
                    genesis,
                    path: `multisigPreimages[${key}]`,
                    issue: 'preimage-hash-mismatch',
                    raw: { key, callHex },
                });
            }
        }
        const announcementPreimages: Record<string, string> = {};
        for (const [callHash, callHex] of Object.entries(slice.announcementPreimages)) {
            if (isCallHex(callHex) && !preimageFits(callHex)) {
                keep({
                    source,
                    genesis,
                    path: `announcementPreimages[${callHash}]`,
                    issue: 'too-large',
                    raw: { key: callHash, size: callHex.length },
                });
            } else if (isCallHex(callHex) && callHashOf(callHex) === callHash) {
                announcementPreimages[callHash] = callHex;
            } else {
                keep({
                    source,
                    genesis,
                    path: `announcementPreimages[${callHash}]`,
                    issue: 'preimage-hash-mismatch',
                    raw: { key: callHash, callHex },
                });
            }
        }
        return { ...slice, multisigPreimages, announcementPreimages };
    };

    const networks: Record<Genesis, RecoveryNetworkSlice> = { ...base.networks };
    for (const [genesis, ungated] of Object.entries(incoming.networks)) {
        const slice = gated(genesis, ungated);
        const current = networks[genesis];
        if (!current) {
            networks[genesis] = {
                ...slice,
                blob:
                    source === 'local'
                        ? slice.blob
                        : Object.fromEntries(
                              Object.entries(slice.blob).filter(
                                  ([field]) => !LOCAL_ONLY_FIELDS.includes(field)
                              )
                          ),
            };
            continue;
        }
        const pureMetas = { ...current.pureMetas };
        for (const [address, meta] of Object.entries(slice.pureMetas)) {
            const existing = pureMetas[address];
            if (!existing) pureMetas[address] = meta;
            else if (sameMeta(existing, meta)) pureMetas[address] = strongerMeta(existing, meta);
            else
                keep({
                    source,
                    genesis,
                    path: `pureMetas[${address}]`,
                    issue: 'conflict',
                    raw: meta,
                });
        }
        networks[genesis] = {
            pureMetas,
            // Both sides passed the gate, so one key can only ever hold one value.
            multisigPreimages: { ...slice.multisigPreimages, ...current.multisigPreimages },
            announcementPreimages: {
                ...slice.announcementPreimages,
                ...current.announcementPreimages,
            },
            blob: mergeBlob(current.blob, slice.blob, source),
        };
    }

    // The latest extension file's permissions replace the kept ones whole, an empty object too
    // (every site revoked): no deep merge, since this app never changes them itself. A package
    // that brings none leaves the kept ones as they are, and so does one copied by this app
    // (`permissionsCopied`) unless nothing is kept yet. The id map belongs to the file the
    // permissions came from, so the two move together.
    const from =
        incoming.permissions !== undefined &&
        (!incoming.permissionsCopied || base.permissions === undefined)
            ? incoming
            : base;
    return {
        schema: 1,
        accounts,
        networks,
        quarantine,
        ...(from.permissions !== undefined ? { permissions: from.permissions } : {}),
        ...(from.permissionAccounts !== undefined
            ? { permissionAccounts: from.permissionAccounts }
            : {}),
        ...settingsKept(base, incoming),
    };
}

/** The latest file's settings replace the kept ones, as its permissions do (`permissionsCopied`). */
function settingsKept(
    base: RecoveryPackage,
    incoming: RecoveryPackage
): Pick<RecoveryPackage, 'settings'> {
    const from =
        incoming.settings !== undefined &&
        (!incoming.permissionsCopied || base.settings === undefined)
            ? incoming
            : base;
    return from.settings !== undefined ? { settings: from.settings } : {};
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

/** The extension's `NetworkScopedData`, in the shape its restore path reads without guards. */
export interface ExtensionNetworkScopedData {
    proxyRelationships: unknown[];
    pendingAnnouncements: unknown[];
    pendingOperations: unknown[];
    pureProxyMetas: unknown[];
    multisigCallDataCache: Record<string, string>;
    announcementCallDataCache: Record<string, string>;
    regularProxySyncCheckedAt: Record<string, unknown>;
    pureProxySyncCheckedAt: Record<string, unknown>;
    [passthrough: string]: unknown;
}

/**
 * A creation point as the extension writes it — in a backup's `pureProxyMetas` and in its
 * "Export metadata" (shared/utils.ts `formatPureProxyMetaForExport`).
 */
export function extensionPureMeta(
    meta: Pick<
        PureMetaRecord,
        'address' | 'spawner' | 'proxyType' | 'index' | 'height' | 'extIndex'
    >
) {
    return {
        address: meta.address,
        spawner: meta.spawner,
        proxyType: meta.proxyType,
        spawnerIndex: meta.index,
        creationHeight: meta.height,
        creationExtrinsicIndex: meta.extIndex,
    };
}

/**
 * Network data for a backup file: the extension's own data as it arrived, with what this app
 * knows folded in. Every field the extension reads without a guard is present, so a restore
 * there never trips over a missing array.
 */
export function buildExportNetworkData(
    pkg: RecoveryPackage,
    /** The relations kept per network (`relationshipsForExport`), every row as stored. */
    relations: Readonly<Record<Genesis, readonly unknown[]>>
): Record<Genesis, ExtensionNetworkScopedData> {
    const out: Record<Genesis, ExtensionNetworkScopedData> = {};
    const geneses = [...new Set([...Object.keys(pkg.networks), ...Object.keys(relations)])];
    for (const genesis of geneses.filter(isCarriedGenesis)) {
        const slice = pkg.networks[genesis] ?? emptySlice();
        const blob = slice.blob;
        const asArray = (value: unknown) => (Array.isArray(value) ? value : []);
        const asRecord = (value: unknown) => (isRecord(value) ? value : {});

        const pureProxyMetas: unknown[] = Object.values(slice.pureMetas).map(extensionPureMeta);

        const exported = Object.fromEntries(
            Object.entries(blob).filter(([field]) => !LOCAL_ONLY_FIELDS.includes(field))
        );
        delete exported[RELATIONS_FIELD];
        out[genesis] = {
            ...exported,
            proxyRelationships: [...(relations[genesis] ?? [])],
            pendingAnnouncements: asArray(blob.pendingAnnouncements),
            pendingOperations: asArray(blob.pendingOperations),
            pureProxyMetas,
            multisigCallDataCache: { ...slice.multisigPreimages },
            announcementCallDataCache: { ...slice.announcementPreimages },
            regularProxySyncCheckedAt: asRecord(blob.regularProxySyncCheckedAt),
            pureProxySyncCheckedAt: asRecord(blob.pureProxySyncCheckedAt),
        };
    }
    return out;
}

/**
 * The ids a backup file gives its accounts, in order, each one unique. The extension finds an
 * account by its id (a Map, last entry wins), and ids from different imports can collide — a
 * key's id and a definition's, or two definitions kept from different files. The first account
 * keeps its id; a later one that collides gets an id derived from its address, so the same
 * account gets the same id in every export. Every id that does not collide stays as it is.
 */
export function uniqueExportIds(accounts: readonly { id: string; address: string }[]): string[] {
    const taken = new Set<string>();
    return accounts.map(account => {
        let id = account.id;
        if (taken.has(id)) {
            const base = `taoapp:${canonicalAddress(account.address) ?? account.address}`;
            id = base;
            for (let n = 2; taken.has(id); n++) id = `${base}:${n}`;
        }
        taken.add(id);
        return id;
    });
}

/**
 * The kept permissions as a backup file carries them: a copy, with each permission's
 * `accountIds` — the one field the extension links to `accounts[].id` (wallet-tao-app
 * src/background/permissions/model.ts, `buildAuthorizedSitesProjection`) — rewritten from the
 * ids of the file they came from to the ids of the accounts this file holds, through the
 * address each id named. An id whose address is not in this file is dropped: the extension
 * ignores an id that matches no account anyway. Everything else is written as kept, and the
 * kept blob itself is never changed.
 */
export function exportPermissions(
    pkg: RecoveryPackage,
    exported: readonly { id: string; address: string }[]
): Record<string, unknown> {
    if (pkg.permissions === undefined) return {};
    const idByAddress = new Map<string, string>();
    for (const account of exported) {
        const address = canonicalAddress(account.address);
        if (address !== null && !idByAddress.has(address)) idByAddress.set(address, account.id);
    }
    // An id may name one address only: one claimed by two would resolve, in the extension, to
    // whichever account it finds last. `uniqueExportIds` keeps this from happening; this makes
    // sure a permission can never be pointed at the wrong account if it ever does.
    const addressesOfId = new Map<string, Set<string>>();
    for (const [address, id] of idByAddress) {
        addressesOfId.set(id, (addressesOfId.get(id) ?? new Set()).add(address));
    }
    for (const account of exported) {
        const address = canonicalAddress(account.address);
        if (address !== null && idByAddress.get(address) !== account.id) {
            addressesOfId.set(
                account.id,
                (addressesOfId.get(account.id) ?? new Set()).add(address)
            );
        }
    }
    for (const [address, id] of [...idByAddress]) {
        if ((addressesOfId.get(id)?.size ?? 0) > 1) idByAddress.delete(address);
    }
    const addressOf = pkg.permissionAccounts ?? {};
    const out: Record<string, unknown> = {};
    for (const [origin, permission] of Object.entries(pkg.permissions)) {
        if (!isRecord(permission) || !Array.isArray(permission.accountIds)) {
            out[origin] = permission;
            continue;
        }
        const accountIds: string[] = [];
        for (const id of permission.accountIds) {
            const address =
                typeof id === 'string' && Object.prototype.hasOwnProperty.call(addressOf, id)
                    ? addressOf[id]
                    : undefined;
            const next = address === undefined ? undefined : idByAddress.get(address);
            if (next !== undefined && !accountIds.includes(next)) accountIds.push(next);
        }
        // A permission pointing at no account in the file is dropped, as the extension prunes
        // one whose accounts are removed (`prunePermissionsForAccountIds`).
        if (accountIds.length === 0) continue;
        out[origin] = { ...permission, accountIds };
    }
    return out;
}

const hasContent = (value: unknown): boolean => {
    if (value === null || value === undefined) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return true;
};

/**
 * When the extension last read the chain. It writes them for every wallet that can sign, with
 * or without a proxy or multisig, so they are carried but never count as data.
 */
const SYNC_STAMP_FIELDS: ReadonlySet<string> = new Set([
    'regularProxySyncCheckedAt',
    'pureProxySyncCheckedAt',
    'delegateProxyDiscoveryCheckedAt',
    'delegateProxyDiscoveryDelegateSetHash',
    'delegateProxyDiscoveryAttemptedAt',
]);

/** This phone's creation steps count as data only while one is unfinished. */
const hasOpenIntent = (value: unknown): boolean =>
    Array.isArray(value) &&
    value.some(
        intent => isRecord(intent) && intent.state !== 'settled' && intent.state !== 'absent'
    );

const sliceHasData = (slice: RecoveryNetworkSlice): boolean =>
    Object.keys(slice.pureMetas).length > 0 ||
    Object.keys(slice.multisigPreimages).length > 0 ||
    Object.keys(slice.announcementPreimages).length > 0 ||
    hasOpenIntent(slice.blob.taoappIntents) ||
    Object.entries(slice.blob).some(
        ([field, value]) =>
            !SYNC_STAMP_FIELDS.has(field) &&
            !LOCAL_ONLY_FIELDS.includes(field) &&
            field !== RELATIONS_FIELD &&
            field !== 'taoappIntents' &&
            hasContent(value)
    );

/**
 * Whether the package holds anything beyond its accepted accounts: quarantine, or verified
 * network data (pending operations, announcements, call data, pure proxy meta). Empty arrays
 * and empty records do not count. A backup carries it, and a restore keeps it, with or
 * without an account beside it.
 */
export function hasCarriedData(pkg: RecoveryPackage): boolean {
    return (
        carriedQuarantine(pkg).length > 0 ||
        Object.entries(pkg.networks).some(
            ([genesis, slice]) => isCarriedGenesis(genesis) && sliceHasData(slice)
        )
    );
}

/** How many proxy records a backup carries: the kept rows of Finney's and Testnet's. */
export function carriedRelationCount(
    relations: Readonly<Record<Genesis, readonly unknown[]>>
): number {
    return Object.entries(relations)
        .filter(([genesis]) => isCarriedGenesis(genesis))
        .reduce((count, [, rows]) => count + rows.length, 0);
}

/** The quarantine a backup carries: of no network, Finney's or Testnet's. */
export function carriedQuarantine(pkg: Pick<RecoveryPackage, 'quarantine'>): QuarantineRecord[] {
    return pkg.quarantine.filter(
        record => record.genesis === null || isCarriedGenesis(record.genesis)
    );
}

/** Keyless accounts the next backup file carries. Dev accounts stay here, as in the extension. */
export function exportableRecoveryAccounts(pkg: RecoveryPackage): RecoveryAccountDef[] {
    return Object.values(pkg.accounts).filter(account => account.signer.kind !== 'dev');
}

/** The kept kinds that outrank a watched row of the same address in a backup file. */
export function keptOutranksWatch(kind: KeylessKind): boolean {
    return (
        kind === 'ledger' || kind === 'qr_signer' || kind === 'multisig' || kind === 'pure_proxy'
    );
}

const addressIn = (chosen: ReadonlySet<string>) => (value: unknown) => {
    const address = canonicalAddress(value);
    return address !== null && chosen.has(address);
};

/** The call hash a pending announcement names, or null when the row does not say. */
const announcedHashOf = (row: unknown): string | null =>
    isRecord(row) && isCallHash(row.callHash) ? row.callHash : null;

const isCallHash = (value: unknown): value is string =>
    typeof value === 'string' && CALL_HASH_PATTERN.test(value);

/**
 * The package cut to the chosen addresses, as the backup screen's ticks define the file: the
 * definitions of the chosen accounts only, and each network's data only where an account in the
 * file can act on it. What belongs to no account — quarantine, the extension's unknown fields,
 * call data tied to no announcement — always travels: it cannot be rebuilt and names nobody.
 */
export function recoveryForExport(
    pkg: RecoveryPackage,
    selected: readonly string[]
): RecoveryPackage {
    const chosen = new Set(
        selected.map(address => canonicalAddress(address) ?? address).filter(Boolean)
    );
    const has = addressIn(chosen);
    // A named value that reads is judged by the ticks; one that is absent or does not read as
    // an address names nobody and travels, as quarantine does — a cut must never silently lose
    // bytes it could not even attribute.
    const cuts = (value: unknown) => {
        if (value === undefined) return false;
        const address = canonicalAddress(value);
        return address !== null && !chosen.has(address);
    };
    const accounts = Object.fromEntries(
        Object.entries(pkg.accounts).filter(([, def]) => has(def.address))
    );
    const networks: Record<Genesis, RecoveryNetworkSlice> = {};
    for (const [genesis, slice] of Object.entries(pkg.networks)) {
        // A delayed announcement is run by its delegate — the multisig where one fronts it.
        const announcements = Array.isArray(slice.blob.pendingAnnouncements)
            ? slice.blob.pendingAnnouncements
            : [];
        const executorOf = (row: unknown): unknown =>
            isRecord(row) ? (row.multisigAddress ?? row.delegateAddress) : undefined;
        const keptAnnouncements = announcements.filter(row => !cuts(executorOf(row)));
        // Call data follows its announcement; a preimage tied to none stays (it cannot be rebuilt).
        const announcedHashes = new Set(announcements.map(announcedHashOf).filter(Boolean));
        const keptHashes = new Set(keptAnnouncements.map(announcedHashOf).filter(Boolean));
        const operations = Array.isArray(slice.blob.pendingOperations)
            ? slice.blob.pendingOperations
            : [];
        const keptOperations = operations.filter(
            row => !cuts(isRecord(row) && isRecord(row.data) ? row.data.multisigAddress : undefined)
        );
        const intents = Array.isArray(slice.blob.taoappIntents) ? slice.blob.taoappIntents : [];
        const keptIntents = intents.filter(row => !cuts(isRecord(row) ? row.spawner : undefined));
        // The extension's sync stamps are keyed by the address they were read for.
        const stampsCut = Object.fromEntries(
            Object.entries(slice.blob)
                .filter(([field, value]) => SYNC_STAMP_FIELDS.has(field) && isRecord(value))
                .map(([field, value]) => [
                    field,
                    Object.fromEntries(
                        Object.entries(value as Record<string, unknown>).filter(
                            ([address]) => !cuts(address)
                        )
                    ),
                ])
        );
        networks[genesis] = {
            pureMetas: Object.fromEntries(
                Object.entries(slice.pureMetas).filter(([, meta]) => has(meta.address))
            ),
            multisigPreimages: Object.fromEntries(
                Object.entries(slice.multisigPreimages).filter(([key]) => {
                    // A key that does not read names nobody: it travels, as quarantine does —
                    // a cut must never silently lose bytes that cannot be rebuilt.
                    const at = key.indexOf(':');
                    return at === -1 ? true : has(key.slice(0, at));
                })
            ),
            announcementPreimages: Object.fromEntries(
                Object.entries(slice.announcementPreimages).filter(
                    ([hash]) => keptHashes.has(hash) || !announcedHashes.has(hash)
                )
            ),
            blob: {
                ...slice.blob,
                ...stampsCut,
                ...(Array.isArray(slice.blob.pendingAnnouncements)
                    ? { pendingAnnouncements: keptAnnouncements }
                    : {}),
                ...(Array.isArray(slice.blob.pendingOperations)
                    ? { pendingOperations: keptOperations }
                    : {}),
                ...(Array.isArray(slice.blob.taoappIntents) ? { taoappIntents: keptIntents } : {}),
            },
        };
    }
    return { ...pkg, accounts, networks };
}

/**
 * The proxy records that name a chosen account, on either end. A row whose addresses cannot be
 * read is kept, as quarantine is.
 */
export function relationsForAccounts(
    relations: Readonly<Record<Genesis, readonly unknown[]>>,
    selected: readonly string[]
): Record<Genesis, readonly unknown[]> {
    const chosen = new Set(selected.map(address => canonicalAddress(address) ?? address));
    return Object.fromEntries(
        Object.entries(relations).map(([genesis, rows]) => [
            genesis,
            rows.filter(row => {
                if (!isRecord(row)) return true;
                // Only the addresses that read count as named: a row whose fields do not read
                // names nobody and travels, as quarantine does.
                const named = [row.realAddress, row.delegateAddress]
                    .map(value => canonicalAddress(value))
                    .filter((value): value is string => value !== null);
                return named.length === 0 ? true : named.some(address => chosen.has(address));
            }),
        ])
    );
}

// ---------------------------------------------------------------------------------------------
// Unowned data — what no account on this phone and no kept definition owns
// ---------------------------------------------------------------------------------------------

/** Who a byte belongs to: present, absent, or beyond reading. */
type OwnerVerdict = 'owned' | 'orphaned' | 'unreadable';

/**
 * Whether this run wrote the mark recently (`keptThisRun`): the store's private memory, passed
 * in — a pure function cannot read it, and the count and the sweep must share one judge.
 */
export type FreshOwnMarkJudge = (genesis: Genesis, ownMark: string) => boolean;

/** The two buckets a sweep offers: always the orphaned, the unreadable only when switched on. */
export interface UnownedCounts {
    /** Owners that read but are neither a stored row nor a kept definition. */
    orphaned: number;
    /**
     * What this build cannot use: entries whose owner cannot be read, and quarantine, which can
     * hold a newer extension's records.
     */
    unreadable: number;
}

/** One sweep judgement: the counts said on the page, and the package with the buckets removed. */
export interface UnownedSweep extends UnownedCounts {
    swept: (includeUnreadable: boolean) => RecoveryPackage;
}

const ownersOf = (pkg: RecoveryPackage, stored: readonly string[]): Set<string> => {
    const owners = new Set(
        stored.map(address => canonicalAddress(address) ?? address).filter(Boolean)
    );
    for (const def of Object.values(pkg.accounts)) {
        const address = canonicalAddress(def.address) ?? def.address;
        owners.add(address);
    }
    return owners;
};

/** `'owned'`/`'orphaned'` by one readable owner; `null` when the value does not read. */
const verdictOfAddress = (owners: Set<string>, value: unknown): OwnerVerdict | null => {
    const address = canonicalAddress(value);
    if (address === null) return null;
    return owners.has(address) ? 'owned' : 'orphaned';
};

/** An announcement row's owner is its executor; an unreadable row cannot be attributed. */
const announcementVerdict = (owners: Set<string>, row: unknown): OwnerVerdict => {
    if (!isRecord(row)) return 'unreadable';
    const executor = row.multisigAddress ?? row.delegateAddress;
    return verdictOfAddress(owners, executor) ?? 'unreadable';
};

/**
 * A pure-setup operation stays while any of its three addresses keeps it alive; an operation of
 * a kind this build does not know is read the way the export reads it, by `data.multisigAddress`.
 */
const operationVerdict = (owners: Set<string>, row: unknown): OwnerVerdict => {
    if (!isRecord(row) || !isRecord(row.data)) return 'unreadable';
    if (row.kind === 'pure_proxy_setup') {
        const verdicts = [
            row.data.multisigAddress,
            row.data.pureAddress,
            row.data.controllerAddress,
        ]
            .map(value => verdictOfAddress(owners, value))
            .filter((verdict): verdict is OwnerVerdict => verdict !== null);
        if (verdicts.length === 0) return 'unreadable';
        return verdicts.includes('owned') ? 'owned' : 'orphaned';
    }
    return verdictOfAddress(owners, row.data.multisigAddress) ?? 'unreadable';
};

const intentVerdict = (owners: Set<string>, row: unknown): OwnerVerdict =>
    isRecord(row) ? (verdictOfAddress(owners, row.spawner) ?? 'unreadable') : 'unreadable';

/**
 * The sweep's one judgement over the package: every ownable entry is owned,
 * orphaned or unreadable; announcement call data, fresh own-marked preimages, the extension's
 * unknown fields and scalars, and the package's settings and permissions are never swept, and
 * an own mark leaves only with the bytes it marks. `stored` is the phone's account addresses; `isFresh` is the store's judge.
 * The counts and the swept package come from the same walk, so they cannot disagree.
 */
export function unownedData(
    pkg: RecoveryPackage,
    stored: readonly string[],
    isFresh: FreshOwnMarkJudge
): UnownedSweep {
    const owners = ownersOf(pkg, stored);
    let orphaned = 0;
    let unreadable = pkg.quarantine.length;
    const apply: ((out: RecoveryPackage, includeUnreadable: boolean) => void)[] = [];

    for (const [genesis, slice] of Object.entries(pkg.networks)) {
        // A pure meta's owner is its address.
        const metas = new Map<string, OwnerVerdict>();
        for (const [key, meta] of Object.entries(slice.pureMetas)) {
            const verdict = verdictOfAddress(owners, meta.address) ?? 'unreadable';
            if (verdict === 'owned') continue;
            metas.set(key, verdict);
            if (verdict === 'orphaned') orphaned += 1;
            else unreadable += 1;
        }

        // Multisig call data: the key's address owns it; a fresh own mark protects it;
        // a stale own mark of an absent owner goes with its bytes.
        const ownMarks = new Set(
            Array.isArray(slice.blob.taoappOwnPreimages)
                ? (slice.blob.taoappOwnPreimages as unknown[]).filter(
                      (mark): mark is string => typeof mark === 'string'
                  )
                : []
        );
        const preimages = new Map<string, OwnerVerdict>();
        for (const key of Object.keys(slice.multisigPreimages)) {
            const at = key.indexOf(':');
            const verdict =
                at === -1
                    ? 'unreadable'
                    : (verdictOfAddress(owners, key.slice(0, at)) ?? 'unreadable');
            if (verdict === 'owned') continue;
            if (ownMarks.has(`m:${key}`) && isFresh(genesis, `m:${key}`)) continue;
            preimages.set(key, verdict);
            if (verdict === 'orphaned') orphaned += 1;
            else unreadable += 1;
        }

        const announcements = Array.isArray(slice.blob.pendingAnnouncements)
            ? (slice.blob.pendingAnnouncements as unknown[])
            : null;
        const operations = Array.isArray(slice.blob.pendingOperations)
            ? (slice.blob.pendingOperations as unknown[])
            : null;
        const intents = Array.isArray(slice.blob.taoappIntents)
            ? (slice.blob.taoappIntents as unknown[])
            : null;
        const rows = (list: unknown[] | null, verdictOf: (row: unknown) => OwnerVerdict) => {
            const verdicts = (list ?? []).map(row => verdictOf(row));
            for (const verdict of verdicts) {
                if (verdict === 'orphaned') orphaned += 1;
                else if (verdict === 'unreadable') unreadable += 1;
            }
            return verdicts;
        };
        const announcementVerdicts = rows(announcements, row => announcementVerdict(owners, row));
        const operationVerdicts = rows(operations, row => operationVerdict(owners, row));
        const intentVerdicts = rows(intents, row => intentVerdict(owners, row));

        // Per-address sync stamps: the key owns the entry; a key that does not read is
        // unreadable, a readable absent one is orphaned.
        const stamps = new Map<string, Map<string, OwnerVerdict>>();
        for (const [field, value] of Object.entries(slice.blob)) {
            if (!SYNC_STAMP_FIELDS.has(field) || !isRecord(value)) continue;
            const entries = new Map<string, OwnerVerdict>();
            for (const key of Object.keys(value)) {
                const verdict = verdictOfAddress(owners, key) ?? 'unreadable';
                if (verdict === 'owned') continue;
                entries.set(key, verdict);
                if (verdict === 'orphaned') orphaned += 1;
                else unreadable += 1;
            }
            if (entries.size > 0) stamps.set(field, entries);
        }

        apply.push((out, includeUnreadable) => {
            const goes = (verdict: OwnerVerdict) =>
                verdict === 'orphaned' || (includeUnreadable && verdict === 'unreadable');
            const current = out.networks[genesis];
            if (!current) return;
            const keptMetas = Object.fromEntries(
                Object.entries(current.pureMetas).filter(([key]) => {
                    const verdict = metas.get(key);
                    return verdict === undefined || !goes(verdict);
                })
            );
            const keptPreimages = { ...current.multisigPreimages };
            const marks = new Set(ownMarks);
            for (const [key, verdict] of preimages) {
                if (!goes(verdict)) continue;
                delete keptPreimages[key];
                marks.delete(`m:${key}`);
            }
            const keep = (list: unknown[] | null, verdicts: OwnerVerdict[]) =>
                list === null ? null : list.filter((_, at) => !goes(verdicts[at]));
            const blob: Record<string, unknown> = { ...current.blob };
            const keptAnnouncements = keep(announcements, announcementVerdicts);
            if (keptAnnouncements !== null) blob.pendingAnnouncements = keptAnnouncements;
            const keptOperations = keep(operations, operationVerdicts);
            if (keptOperations !== null) blob.pendingOperations = keptOperations;
            const keptIntents = keep(intents, intentVerdicts);
            if (keptIntents !== null) blob.taoappIntents = keptIntents;
            if (ownMarks.size !== marks.size) blob.taoappOwnPreimages = [...marks];
            for (const [field, entries] of stamps) {
                const value = blob[field];
                if (!isRecord(value)) continue;
                blob[field] = Object.fromEntries(
                    Object.entries(value).filter(([key]) => {
                        const verdict = entries.get(key);
                        return verdict === undefined || !goes(verdict);
                    })
                );
            }
            out.networks[genesis] = {
                ...current,
                pureMetas: keptMetas,
                multisigPreimages: keptPreimages,
                blob,
            };
        });
    }

    return {
        orphaned,
        unreadable,
        swept: includeUnreadable => {
            const out: RecoveryPackage = {
                ...pkg,
                quarantine: includeUnreadable ? [] : pkg.quarantine,
                networks: { ...pkg.networks },
            };
            for (const step of apply) step(out, includeUnreadable);
            return out;
        },
    };
}

/** A relation row's owners are its two sides; rows the sweep judges like everything else. */
export function unownedRelations(
    relations: Readonly<Record<Genesis, readonly unknown[]>>,
    pkg: RecoveryPackage,
    stored: readonly string[]
): {
    counts: UnownedCounts;
    swept: (includeUnreadable: boolean) => Record<Genesis, readonly unknown[]>;
} {
    const owners = ownersOf(pkg, stored);
    const verdicts: Record<Genesis, OwnerVerdict[]> = {};
    const counts: UnownedCounts = { orphaned: 0, unreadable: 0 };
    for (const [genesis, rows] of Object.entries(relations)) {
        verdicts[genesis] = rows.map(row => {
            if (!isRecord(row)) return 'unreadable';
            const sides = [row.realAddress, row.delegateAddress]
                .map(value => verdictOfAddress(owners, value))
                .filter((verdict): verdict is OwnerVerdict => verdict !== null);
            if (sides.length === 0) return 'unreadable';
            return sides.includes('owned') ? 'owned' : 'orphaned';
        });
        for (const verdict of verdicts[genesis]) {
            if (verdict === 'orphaned') counts.orphaned += 1;
            else if (verdict === 'unreadable') counts.unreadable += 1;
        }
    }
    return {
        counts,
        swept: includeUnreadable =>
            Object.fromEntries(
                Object.entries(relations).map(([genesis, rows]) => [
                    genesis,
                    rows.filter((_, at) => {
                        const verdict = verdicts[genesis][at];
                        return (
                            verdict === 'owned' || (verdict === 'unreadable' && !includeUnreadable)
                        );
                    }),
                ])
            ),
    };
}
