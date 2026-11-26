/**
 * The multisig config share (§7.7), exactly as the extension writes it:
 * `taomsig:v1:<ss58 address>:<base64(salt16 ‖ iv12 ‖ ciphertext)>` — PBKDF2-SHA-256 over
 * `"<address>:<passphrase>"` with 600 000 iterations, AES-GCM-256 (its 16-byte tag at the end of
 * the ciphertext, as WebCrypto leaves it). The address is bound into the key, so a share whose
 * address was edited does not open. The plaintext is the config JSON.
 *
 * Opening a share decides nothing about keeping it: `taomsigImport` says whether this device can
 * take it — one of its keys signs, the definition derives to the address — and what to keep.
 * The passphrase is never stored.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { base64Decode, base64Encode } from '@polkadot/util-crypto';
import { stringToU8a, u8aConcat, u8aToString } from '@polkadot/util';
import { derivePbkdf2Sha256 } from './pbkdf2';
import { isSameAccount } from './address-format';
import { callHashOf } from './call-hash';
import { deriveMultisigAddress } from './wallet-recovery';

export const TAOMSIG_PREFIX = 'taomsig:v1:';
export const TAOMSIG_ITERATIONS = 600_000;
export const TAOMSIG_MIN_PASSPHRASE = 8;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** The plaintext, as the extension's `types.ts` shapes it; fields this build does not read ride along. */
export interface TaomsigConfig {
    readonly version: 1;
    readonly genesisHash?: string;
    readonly networkName?: string;
    readonly signatories: readonly string[];
    readonly threshold: number;
    readonly label?: string;
    readonly linkedPureProxies?: readonly unknown[];
    /** Call hash → SCALE call data hex. */
    readonly pendingCallData?: Readonly<Record<string, string>>;
    readonly pendingAnnouncements?: Readonly<Record<string, readonly unknown[]>>;
    readonly [field: string]: unknown;
}

export class TaomsigError extends Error {
    constructor(
        readonly reason: 'format' | 'passphrase' | 'content',
        message: string
    ) {
        super(message);
        this.name = 'TaomsigError';
    }
}

async function keyFor(address: string, passphrase: string, salt: Uint8Array) {
    return derivePbkdf2Sha256(
        stringToU8a(`${address}:${passphrase}`),
        salt,
        TAOMSIG_ITERATIONS,
        32
    );
}

function isConfig(value: unknown): value is TaomsigConfig {
    if (typeof value !== 'object' || value === null) return false;
    const config = value as Partial<TaomsigConfig>;
    return (
        config.version === 1 &&
        Array.isArray(config.signatories) &&
        config.signatories.every(entry => typeof entry === 'string') &&
        typeof config.threshold === 'number' &&
        Number.isInteger(config.threshold) &&
        config.threshold >= 1 &&
        (config.pendingCallData === undefined ||
            (typeof config.pendingCallData === 'object' &&
                config.pendingCallData !== null &&
                Object.values(config.pendingCallData).every(hex => typeof hex === 'string')))
    );
}

/** A share of `config` for `address`; `random` gives fresh bytes (salt, then iv). */
export async function encodeTaomsig(input: {
    readonly address: string;
    readonly passphrase: string;
    readonly config: TaomsigConfig;
    readonly random?: (length: number) => Uint8Array;
}): Promise<string> {
    if (input.passphrase.length < TAOMSIG_MIN_PASSPHRASE) {
        throw new TaomsigError('passphrase', 'Use a passphrase of at least 8 characters.');
    }
    const random = input.random ?? (length => crypto.getRandomValues(new Uint8Array(length)));
    const salt = random(SALT_LENGTH);
    const iv = random(IV_LENGTH);
    const key = await keyFor(input.address, input.passphrase, salt);
    try {
        const ciphertext = gcm(key, iv).encrypt(stringToU8a(JSON.stringify(input.config)));
        return `${TAOMSIG_PREFIX}${input.address}:${base64Encode(u8aConcat(salt, iv, ciphertext))}`;
    } finally {
        key.fill(0);
    }
}

/** The address a share names, before it is opened; null when the text is not a share. */
export function taomsigAddress(text: string): string | null {
    const trimmed = text.trim();
    if (!trimmed.startsWith(TAOMSIG_PREFIX)) return null;
    const rest = trimmed.slice(TAOMSIG_PREFIX.length);
    const at = rest.indexOf(':');
    return at > 0 ? rest.slice(0, at) : null;
}

/** Opens a share with its passphrase: its address and config, or a `TaomsigError` saying why not. */
export async function decodeTaomsig(
    text: string,
    passphrase: string
): Promise<{ readonly address: string; readonly config: TaomsigConfig }> {
    const trimmed = text.trim();
    const address = taomsigAddress(trimmed);
    if (!address) throw new TaomsigError('format', 'This is not a multisig share.');
    let bytes: Uint8Array;
    try {
        bytes = base64Decode(trimmed.slice(TAOMSIG_PREFIX.length + address.length + 1));
    } catch {
        throw new TaomsigError('format', 'This multisig share is damaged.');
    }
    if (bytes.length < SALT_LENGTH + IV_LENGTH + TAG_LENGTH) {
        throw new TaomsigError('format', 'This multisig share is damaged.');
    }
    const salt = bytes.subarray(0, SALT_LENGTH);
    const iv = bytes.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
    const ciphertext = bytes.subarray(SALT_LENGTH + IV_LENGTH);
    const key = await keyFor(address, passphrase, salt);
    let plaintext: Uint8Array;
    try {
        plaintext = gcm(key, iv).decrypt(ciphertext);
    } catch {
        // The tag fails for a wrong passphrase and for an edited address alike.
        throw new TaomsigError('passphrase', 'Wrong passphrase for this multisig share.');
    } finally {
        key.fill(0);
    }
    let config: unknown;
    try {
        config = JSON.parse(u8aToString(plaintext));
    } catch {
        throw new TaomsigError('content', 'This multisig share could not be read.');
    }
    if (!isConfig(config)) {
        throw new TaomsigError('content', 'This multisig share could not be read.');
    }
    return { address, config };
}

export type TaomsigImport =
    | {
          readonly status: 'ok';
          readonly address: string;
          readonly signatories: readonly string[];
          readonly threshold: number;
          readonly label?: string;
          /** Only call data whose hash it is filed under (the blake2 gate). */
          readonly callData: Readonly<Record<string, string>>;
          /**
           * Pure proxies the share links to this multisig, their creation points renamed to
           * this app's fields. Each is re-derived when kept (`keepPureProxyAccount`), never
           * trusted for its address.
           */
          readonly linkedPures: readonly LinkedPure[];
          /** Call data of the announcements it carries, by call hash, through the same gate. */
          readonly announcementCallData: Readonly<Record<string, string>>;
      }
    /** Its signatories and threshold derive another address: kept apart, never trusted. */
    | { readonly status: 'mismatch'; readonly derived: string }
    /** Shared for another network than the one in use. */
    | { readonly status: 'other-network' }
    /** Opened for one multisig, a setup of another (`expected`). */
    | { readonly status: 'other-multisig' };

export interface LinkedPure {
    readonly address: string;
    readonly label?: string;
    readonly meta: {
        readonly spawner: string;
        readonly proxyType: string;
        readonly index: number;
        readonly height: number;
        readonly extIndex: number;
    };
}

const isCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The extension's `linkedPureProxies`, its `PureProxyMeta` read into this app's fields. */
function linkedPuresOf(value: unknown): LinkedPure[] {
    if (!Array.isArray(value)) return [];
    const out: LinkedPure[] = [];
    for (const entry of value as unknown[]) {
        if (typeof entry !== 'object' || entry === null) continue;
        const { address, label, meta } = entry as Record<string, unknown>;
        if (typeof address !== 'string' || typeof meta !== 'object' || meta === null) continue;
        const { spawner, proxyType, spawnerIndex, creationHeight, creationExtrinsicIndex } =
            meta as Record<string, unknown>;
        if (
            typeof spawner !== 'string' ||
            typeof proxyType !== 'string' ||
            !isCount(spawnerIndex) ||
            !isCount(creationHeight) ||
            !isCount(creationExtrinsicIndex)
        ) {
            continue;
        }
        out.push({
            address,
            ...(typeof label === 'string' ? { label } : {}),
            meta: {
                spawner,
                proxyType,
                index: spawnerIndex,
                height: creationHeight,
                extIndex: creationExtrinsicIndex,
            },
        });
    }
    return out;
}

/** Call data that hashes to the hash it is filed under, with or without its 0x. */
function gatedCall(hash: unknown, hex: unknown): [string, string] | null {
    if (typeof hash !== 'string' || typeof hex !== 'string') return null;
    const key = (hash.startsWith('0x') ? hash : `0x${hash}`).toLowerCase();
    try {
        const data = (hex.startsWith('0x') ? hex : `0x${hex}`).toLowerCase();
        return callHashOf(data) === key ? [key, data] : null;
    } catch {
        // Not call data at all: dropped, as anything the gate refuses.
        return null;
    }
}

/**
 * What an opened share is for this phone: refused when it is for another multisig or network or
 * its signatories do not derive its address; else what it carries. Whether this phone may keep
 * the multisig is not read here: one rule decides it (`takeMultisigSetup`, `multisigKeptHere`).
 */
export function taomsigImport(
    opened: { readonly address: string; readonly config: TaomsigConfig },
    context: {
        readonly genesisHash: string;
        /** Opened for a multisig already here: a setup of another one is refused. */
        readonly expected?: string;
    }
): TaomsigImport {
    const { address, config } = opened;
    if (context.expected !== undefined && !isSameAccount(address, context.expected)) {
        return { status: 'other-multisig' };
    }
    if (
        config.genesisHash !== undefined &&
        config.genesisHash.toLowerCase() !== context.genesisHash.toLowerCase()
    ) {
        return { status: 'other-network' };
    }
    let derived: string;
    try {
        derived = deriveMultisigAddress(config.signatories, config.threshold);
    } catch {
        return { status: 'mismatch', derived: '' };
    }
    if (!isSameAccount(derived, address)) return { status: 'mismatch', derived };
    const callData: Record<string, string> = {};
    for (const [key, hex] of Object.entries(config.pendingCallData ?? {})) {
        // A hash written with or without its 0x is the same hash.
        const gated = gatedCall(key, hex);
        if (gated) callData[gated[0]] = gated[1];
    }
    const announcementCallData: Record<string, string> = {};
    for (const list of Object.values(config.pendingAnnouncements ?? {})) {
        if (!Array.isArray(list)) continue;
        for (const entry of list as unknown[]) {
            if (typeof entry !== 'object' || entry === null) continue;
            const { callHash, callDataHex } = entry as Record<string, unknown>;
            const gated = gatedCall(callHash, callDataHex);
            if (gated) announcementCallData[gated[0]] = gated[1];
        }
    }
    return {
        status: 'ok',
        address: derived,
        signatories: config.signatories,
        threshold: config.threshold,
        ...(typeof config.label === 'string' ? { label: config.label } : {}),
        callData,
        // Only pure proxies this multisig created: a share names no one else's.
        linkedPures: linkedPuresOf(config.linkedPureProxies).filter(pure =>
            isSameAccount(pure.meta.spawner, derived)
        ),
        announcementCallData,
    };
}

/**
 * What this phone shares of a multisig (§7.7): its definition, its name, the network, and the
 * pure proxies it created — named as the extension names them, so either reads the other's.
 * Configuration only: an operation's call travels as its own hex, never in the share.
 */
export function shareConfigOf(input: {
    readonly signatories: readonly string[];
    readonly threshold: number;
    readonly genesisHash: string;
    readonly label?: string;
    readonly linkedPures?: readonly LinkedPure[];
}): TaomsigConfig {
    const linked = input.linkedPures ?? [];
    return {
        version: 1,
        genesisHash: input.genesisHash,
        signatories: [...input.signatories],
        threshold: input.threshold,
        ...(input.label ? { label: input.label } : {}),
        ...(linked.length > 0
            ? {
                  linkedPureProxies: linked.map(pure => ({
                      address: pure.address,
                      ...(pure.label ? { label: pure.label } : {}),
                      meta: {
                          spawner: pure.meta.spawner,
                          proxyType: pure.meta.proxyType,
                          spawnerIndex: pure.meta.index,
                          creationHeight: pure.meta.height,
                          creationExtrinsicIndex: pure.meta.extIndex,
                      },
                      proxyType: pure.meta.proxyType,
                      delay: 0,
                  })),
              }
            : {}),
    };
}

/**
 * Whether a share of a multisig already on this phone brings anything it lacks (§7.7): a pure
 * proxy not kept here with a definition of its own (a watched row of its address takes it in
 * place), or a call whose bytes are not kept behind its hash. Pure — the caller says what is
 * kept.
 */
export function shareCarriesNew(
    opened: Pick<
        Extract<TaomsigImport, { status: 'ok' }>,
        'address' | 'linkedPures' | 'callData' | 'announcementCallData'
    >,
    kept: {
        readonly isKept: (address: string) => boolean;
        readonly hasCall: (
            ref:
                | {
                      readonly kind: 'multisig';
                      readonly multisig: string;
                      readonly callHash: string;
                  }
                | { readonly kind: 'announcement'; readonly callHash: string }
        ) => boolean;
    }
): boolean {
    return (
        opened.linkedPures.some(pure => !kept.isKept(pure.address)) ||
        Object.keys(opened.callData).some(
            callHash => !kept.hasCall({ kind: 'multisig', multisig: opened.address, callHash })
        ) ||
        Object.keys(opened.announcementCallData).some(
            callHash => !kept.hasCall({ kind: 'announcement', callHash })
        )
    );
}

/** The format a multisig setup travels in over QR codes (docs/qr-transfer.md). */
export const MULTISIG_SETUP_QR_FORMAT = 'taoapp-multisig-setup';
const MULTISIG_SETUP_QR_VERSION = 1;

/**
 * The `taomsig:v1:` string a QR series carries, or null when the series is not a multisig
 * setup of a version this build reads. Pure.
 */
export function multisigSetupFromQrMessage(message: string): string | null {
    let envelope: unknown;
    try {
        envelope = JSON.parse(message);
    } catch {
        return null;
    }
    if (typeof envelope !== 'object' || envelope === null) return null;
    const { format, version, setup } = envelope as Record<string, unknown>;
    return format === MULTISIG_SETUP_QR_FORMAT &&
        version === MULTISIG_SETUP_QR_VERSION &&
        typeof setup === 'string' &&
        setup.startsWith(TAOMSIG_PREFIX)
        ? setup
        : null;
}
