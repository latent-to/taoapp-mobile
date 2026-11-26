/**
 * In-App Wallet Service
 *
 * Core key management and secure storage layer for the native Bittensor wallet.
 * Supports multiple wallets — each identified by a UUID (walletId).
 *
 * Security model:
 * - Mnemonic stored in expo-secure-store (iOS Keychain / Android Keystore)
 *   with WHEN_UNLOCKED_THIS_DEVICE_ONLY access control
 * - Address stored in AsyncStorage (non-secret, for fast reads)
 * - Secret keys derived on-demand, zeroed immediately after use
 * - No sensitive material in console output
 *
 * Real Devices (Production):
 * - iOS: Keychain Services (hardware-backed encryption)
 * - Android: Android Keystore + EncryptedSharedPreferences
 *
 * Simulators/Emulators (Development):
 * - Falls back to AsyncStorage (SecureStore doesn't work on simulators)
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { secureSetItem, secureGetItem, secureRemoveItem } from './secure-storage';
import {
    mnemonicGenerate,
    mnemonicValidate,
    ed25519PairFromSeed,
    ed25519Sign,
    sr25519PairFromSeed,
    sr25519Sign,
    encodeAddress,
    decodeAddress,
    blake2AsU8a,
} from '@polkadot/util-crypto';
import type { WalletMnemonicWordCount } from '@/src/types/wallet';
import {
    assertAccountSecretUsable,
    deriveKeypairFromSecret,
    normalizeAccountSecret,
} from '@/src/lib/account-secret';
import { u8aToHex, stringToU8a, u8aConcat, u8aWrapBytes } from '@polkadot/util';
import {
    DEFAULT_WALLET_CRYPTO_TYPE,
    type TransactionPayload,
    type WalletCryptoType,
} from '@/src/types/wallet';
import { captureError } from './sentry-utils';
import {
    buildSubtensorSigningData,
    assembleSubtensorExtrinsic,
} from './subtensor-signed-extensions';
import { BITTENSOR_SS58_PREFIX, isSameAccount } from './address-format';
import {
    devAccountNameOf,
    getHeldDevAccounts,
    shownDevAccountAddress,
    shownDevAccountKeypair,
} from './dev-accounts';

// ─── Constants ───────────────────────────────────────────────

const MNEMONIC_WORD_COUNT = 12;
const SEED_INDEX_SECURE_KEY = 'taoapp_wallet_seed_index_v1';
const SEED_INDEX_FALLBACK_KEY = '@taoapp:wallet_seed_index_v1';

// ─── Keyed Storage Helpers ───────────────────────────────────

function seedKey(walletId: string): string {
    return `taoapp_wallet_seed_${walletId}`;
}

function seedFallbackKey(walletId: string): string {
    return `@taoapp:wallet_${walletId}_seed`;
}

function addressKey(walletId: string): string {
    return `@taoapp:wallet_${walletId}_address`;
}

async function readSeedIndex(): Promise<string[]> {
    const raw = await secureGetItem(SEED_INDEX_SECURE_KEY, SEED_INDEX_FALLBACK_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.some(value => typeof value !== 'string' || !value)) {
        throw new Error('Wallet seed index is invalid');
    }
    return [...new Set(parsed)];
}

async function writeSeedIndex(walletIds: string[]): Promise<void> {
    await secureSetItem(
        SEED_INDEX_SECURE_KEY,
        SEED_INDEX_FALLBACK_KEY,
        JSON.stringify([...new Set(walletIds)])
    );
}

// ─── Crypto Readiness ────────────────────────────────────────

/**
 * The polkadot crypto bridge is pinned to its empty build (`metro.config.js`), so every
 * `@polkadot/util-crypto` call runs its pure-JS path and there is nothing to initialize:
 * waking the empty bridge (`cryptoWaitReady`) would only print its FATAL line on launch.
 */
async function ensureCryptoReady(): Promise<void> {}

// ─── Internal Helpers ────────────────────────────────────────

type Keypair = {
    address: string;
    publicKey: Uint8Array;
    secretKey: Uint8Array;
};

type CryptoScheme = {
    deriveKeypair(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
    sign(message: Uint8Array, keypair: Pick<Keypair, 'publicKey' | 'secretKey'>): Uint8Array;
    multiSignaturePrefix: number;
};

const CRYPTO_SCHEMES: Record<WalletCryptoType, CryptoScheme> = {
    ed25519: {
        deriveKeypair: ed25519PairFromSeed,
        sign: ed25519Sign,
        multiSignaturePrefix: 0x00,
    },
    sr25519: {
        deriveKeypair: sr25519PairFromSeed,
        sign: sr25519Sign,
        multiSignaturePrefix: 0x01,
    },
};

function deriveKeypair(
    secret: string,
    cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
): Keypair {
    const keypair = deriveKeypairFromSecret(secret, cryptoType);
    try {
        return {
            address: encodeAddress(keypair.publicKey, BITTENSOR_SS58_PREFIX),
            publicKey: keypair.publicKey,
            secretKey: keypair.secretKey,
        };
    } catch (error) {
        // Nothing downstream can wipe a key it never received.
        keypair.secretKey.fill(0);
        throw error;
    }
}

/** The account's key pair: a shown dev account's from memory, any other derived from its secret. */
async function loadKeypair(walletId: string, cryptoType: WalletCryptoType): Promise<Keypair> {
    const dev = shownDevAccountKeypair(walletId);
    if (!dev) {
        if (devAccountNameOf(walletId) !== null) {
            const held = getHeldDevAccounts();
            if (held === null || held.some(wallet => wallet.id === walletId)) {
                throw new Error('This network is still being checked. Nothing was signed.');
            }
            throw new Error('This dev account is switched off. Nothing was signed.');
        }
        return deriveKeypair(await retrieveSecret(walletId), cryptoType);
    }
    try {
        return { address: encodeAddress(dev.publicKey, BITTENSOR_SS58_PREFIX), ...dev };
    } catch (error) {
        dev.secretKey.fill(0);
        throw error;
    }
}

async function storeSecret(walletId: string, mnemonic: string): Promise<void> {
    // Index first, seed second. A stale index entry is harmless — reset deletion
    // ignores missing seeds — but a secret stored without an index entry could
    // become unrecoverable if the registry write also failed. The caller's
    // failure path (`importWallet`) removes both the seed and the index entry.
    const walletIds = await readSeedIndex();
    if (!walletIds.includes(walletId)) await writeSeedIndex([...walletIds, walletId]);
    await secureSetItem(seedKey(walletId), seedFallbackKey(walletId), mnemonic);
}

async function retrieveSecret(walletId: string): Promise<string> {
    const mnemonic = await secureGetItem(seedKey(walletId), seedFallbackKey(walletId));
    if (!mnemonic) {
        throw new Error('No wallet found. Create or import a wallet first.');
    }
    return mnemonic;
}

/**
 * Reads a seed phrase out of secure storage so it can be written into an encrypted backup.
 * Keep it to the backup builder, hold the value no longer than the encryption needs it,
 * and never log it.
 */
export async function readSecretForBackup(walletId: string): Promise<string> {
    return retrieveSecret(walletId);
}

/**
 * Reads a stored secret so the reveal screen can show it to its owner. The other path
 * that hands a secret back is `readSecretForBackup`; there are exactly these two, both
 * behind a fresh system challenge at their call sites. Never log the value, and drop
 * it from state the moment the screen leaves the foreground.
 */
export async function readSecretForReveal(walletId: string): Promise<string | null> {
    // null means nothing is stored; a storage failure throws, and the screen tells the two apart.
    return secureGetItem(seedKey(walletId), seedFallbackKey(walletId));
}

async function deleteMnemonic(walletId: string): Promise<void> {
    await secureRemoveItem(seedKey(walletId), seedFallbackKey(walletId));
    const walletIds = await readSeedIndex();
    if (walletIds.includes(walletId)) {
        await writeSeedIndex(walletIds.filter(id => id !== walletId));
    }
}

/**
 * Reset-only secure deletion. The durable index catches a seed whose registry
 * write failed, while the registry IDs migrate wallets created before the index
 * existed. The index itself is removed only after every tracked seed is gone.
 */
export async function deleteTrackedWalletSecretsForReset(
    registryWalletIds: string[]
): Promise<void> {
    const legacyWalletIds = (await AsyncStorage.getAllKeys()).flatMap(key => {
        const match = key.match(/^@taoapp:wallet_(.+)_(?:address|seed)$/);
        return match ? [match[1]] : [];
    });
    const walletIds = [
        ...new Set([...registryWalletIds, ...(await readSeedIndex()), ...legacyWalletIds]),
    ];
    const deletions = await Promise.allSettled(
        walletIds.map(walletId => secureRemoveItem(seedKey(walletId), seedFallbackKey(walletId)))
    );
    const failures = deletions.filter(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failures.length > 0) {
        throw new AggregateError(
            failures.map(result => result.reason),
            'Could not delete every tracked wallet secret'
        );
    }
    await secureRemoveItem(SEED_INDEX_SECURE_KEY, SEED_INDEX_FALLBACK_KEY);
}

async function storeWalletAddress(walletId: string, address: string): Promise<void> {
    await AsyncStorage.setItem(addressKey(walletId), address);
}

async function deleteWalletAddress(walletId: string): Promise<void> {
    await AsyncStorage.removeItem(addressKey(walletId));
}

// ─── Public API: Wallet Lifecycle ────────────────────────────

/**
 * Generate a new BIP39 mnemonic and derive its address.
 * Nothing is written to storage — use this for the "preview" step
 * before the user confirms they've backed up the seed phrase.
 */
export async function generateMnemonicPreview(
    cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE,
    wordCount: WalletMnemonicWordCount = MNEMONIC_WORD_COUNT,
    pendingMnemonic?: string
): Promise<{ mnemonic: string; address: string }> {
    await ensureCryptoReady();
    const mnemonic = pendingMnemonic
        ? pendingMnemonic.trim().replace(/\s+/g, ' ')
        : mnemonicGenerate(wordCount);
    if (!mnemonicValidate(mnemonic)) {
        throw new Error('Invalid seed phrase. Please check your words and try again.');
    }
    let secretKey: Uint8Array | null = null;
    try {
        const keypair = deriveKeypair(mnemonic, cryptoType);
        secretKey = keypair.secretKey;
        return { mnemonic, address: keypair.address };
    } finally {
        secretKey?.fill(0);
    }
}

export function getMnemonicWordCount(mnemonic: string): number {
    const normalized = mnemonic.trim().replace(/\s+/g, ' ');
    return normalized ? normalized.split(' ').length : 0;
}

export function isWalletAddressPreviewCurrent(
    preview: {
        address: string;
        mnemonic: string;
        cryptoType: WalletCryptoType;
    } | null,
    mnemonic: string,
    cryptoType: WalletCryptoType
): boolean {
    if (!preview?.address || preview.cryptoType !== cryptoType) return false;
    const canonicalMnemonic = (value: string) => value.trim().replace(/\s+/g, ' ');
    return canonicalMnemonic(preview.mnemonic) === canonicalMnemonic(mnemonic);
}

/**
 * Import an existing wallet, keyed by walletId. The secret may be a seed phrase, a hex seed or
 * an expanded sr25519 secret key — see `account-secret`; it is stored exactly as given.
 */
export async function importWallet(
    walletId: string,
    secret: string,
    cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
): Promise<{ address: string }> {
    await ensureCryptoReady();

    const normalized = normalizeAccountSecret(secret);
    assertAccountSecretUsable(normalized, cryptoType);

    let secretKey: Uint8Array | null = null;
    try {
        const keypair = deriveKeypair(normalized, cryptoType);
        secretKey = keypair.secretKey;
        const { address } = keypair;
        secretKey.fill(0);
        secretKey = null;
        try {
            await storeSecret(walletId, normalized);
            await storeWalletAddress(walletId, address);
        } catch (err) {
            captureError(err, 'wallet', 'import_wallet_storage');
            await deleteMnemonic(walletId).catch(() => {});
            await deleteWalletAddress(walletId).catch(() => {});
            throw new Error('Failed to store wallet securely. Please try again.');
        }
        return { address };
    } finally {
        secretKey?.fill(0);
    }
}

/**
 * Check if an in-app wallet with the given ID exists in storage.
 */
export async function hasWallet(walletId: string): Promise<boolean> {
    return (await getAddress(walletId)) !== null;
}

/**
 * Get the stored address for a wallet — or a shown dev account's, which is never stored.
 */
export async function getAddress(walletId: string): Promise<string | null> {
    return shownDevAccountAddress(walletId) ?? AsyncStorage.getItem(addressKey(walletId));
}

/**
 * Delete a wallet from all storage. Irreversible.
 */
export async function deleteWallet(walletId: string): Promise<void> {
    await deleteMnemonic(walletId);
    await deleteWalletAddress(walletId);
}

// ─── Public API: Crypto Operations ───────────────────────────

/**
 * Validate a BIP39 mnemonic phrase. Does not require a walletId.
 */
export function validateMnemonic(mnemonic: string): boolean {
    const normalized = mnemonic.trim().replace(/\s+/g, ' ');
    if (!normalized) return false;
    return mnemonicValidate(normalized);
}

/**
 * Derive the SS58 address from any account secret without storing anything.
 * Use this to check for duplicates before committing any crypto material.
 */
export async function deriveAddressFromSecret(
    secret: string,
    cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
): Promise<{ address: string }> {
    await ensureCryptoReady();
    const normalized = normalizeAccountSecret(secret);
    assertAccountSecretUsable(normalized, cryptoType);
    let secretKey: Uint8Array | null = null;
    try {
        const keypair = deriveKeypair(normalized, cryptoType);
        secretKey = keypair.secretKey;
        return { address: keypair.address };
    } finally {
        secretKey?.fill(0);
    }
}

/**
 * Sign a message with the wallet's private key, inside the `<Bytes>…</Bytes>` wrap, as
 * {@link signWrappedBytes} does for sites: a message signature can never pass for a
 * transaction's. Sign-in verifiers accept the wrapped form.
 */
export async function signMessage(
    walletId: string,
    message: string,
    cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
): Promise<string> {
    await ensureCryptoReady();

    const keypair = await loadKeypair(walletId, cryptoType);
    try {
        const messageBytes = u8aWrapBytes(stringToU8a(message));
        const signature = CRYPTO_SCHEMES[cryptoType].sign(messageBytes, {
            publicKey: keypair.publicKey,
            secretKey: keypair.secretKey,
        });
        return u8aToHex(signature);
    } finally {
        keypair.secretKey.fill(0);
    }
}

/**
 * Sign bytes a site asked this account to sign, inside the `<Bytes>…</Bytes>` wrap.
 *
 * The wrap is what makes a message signature unusable as anything else: wrapped bytes can
 * never be a transaction's signing payload, so a site cannot pass a transaction off as a
 * message. `u8aWrapBytes` leaves bytes that are already wrapped as they are. Verifiers
 * (`signatureVerify`, SIWS) accept the wrapped form. The signature is the bare 64 bytes.
 */
export async function signWrappedBytes(
    walletId: string,
    address: string,
    data: Uint8Array,
    cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
): Promise<string> {
    await ensureCryptoReady();

    const keypair = await loadKeypair(walletId, cryptoType);
    try {
        if (!isSameAccount(u8aToHex(keypair.publicKey), address)) {
            throw new Error('The account changed before signing. Nothing was signed.');
        }
        const signature = CRYPTO_SCHEMES[cryptoType].sign(u8aWrapBytes(data), {
            publicKey: keypair.publicKey,
            secretKey: keypair.secretKey,
        });
        return u8aToHex(signature);
    } finally {
        keypair.secretKey.fill(0);
    }
}

/** A transaction signed here: the signature on its own and the extrinsic it completes. */
export interface SignedPayload {
    /** MultiSignature: the scheme's type byte, then the 64-byte signature. */
    signature: string;
    signedExtrinsic: string;
}

/**
 * Sign a Substrate transaction locally with the wallet's private key.
 *
 * Bittensor uses 13 signed extensions. The four custom extensions are validated
 * as Null/Null before this payload reaches the signer, so they add zero bytes.
 * CheckMetadataHash adds Mode::Disabled (0x00) to Extra and Option::None
 * (0x00) to AdditionalSigned.
 *
 * If the signing payload exceeds 256 bytes, its blake2-256 hash is signed instead.
 */
export async function signPayload(
    walletId: string,
    payload: TransactionPayload,
    cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
): Promise<SignedPayload> {
    const signingData = buildSubtensorSigningData(payload);
    await ensureCryptoReady();

    const keypair = await loadKeypair(walletId, cryptoType);
    try {
        // The key signs as itself whatever the payload names: a payload built for another
        // account — one switched to while a flow was still reading the chain — would be
        // sent from this one. The only safe answer is to sign nothing.
        if (!isSameAccount(u8aToHex(keypair.publicKey), payload.address)) {
            throw new Error('The account changed before signing. Nothing was signed.');
        }

        const toSign =
            signingData.signingPayload.length > 256
                ? blake2AsU8a(signingData.signingPayload)
                : signingData.signingPayload;

        const scheme = CRYPTO_SCHEMES[cryptoType];
        const signature = scheme.sign(toSign, {
            publicKey: keypair.publicKey,
            secretKey: keypair.secretKey,
        });

        const signedExtrinsic = assembleSubtensorExtrinsic(
            signingData,
            keypair.publicKey,
            signature,
            scheme.multiSignaturePrefix
        );
        return {
            signature: u8aToHex(
                u8aConcat(new Uint8Array([scheme.multiSignaturePrefix]), signature)
            ),
            signedExtrinsic: u8aToHex(signedExtrinsic),
        };
    } finally {
        keypair.secretKey.fill(0);
    }
}

/** Sign a transaction this app built and return the extrinsic, ready to submit. */
export async function signTransaction(
    walletId: string,
    payload: TransactionPayload,
    cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
): Promise<string> {
    return (await signPayload(walletId, payload, cryptoType)).signedExtrinsic;
}

/**
 * Get the public key for a wallet by decoding its stored SS58 address.
 */
export async function getPublicKey(walletId: string): Promise<string> {
    const address = await AsyncStorage.getItem(addressKey(walletId));
    if (!address) {
        throw new Error('No wallet found. Create or import a wallet first.');
    }
    const publicKeyBytes = decodeAddress(address);
    return u8aToHex(publicKeyBytes);
}
