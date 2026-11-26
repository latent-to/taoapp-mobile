/**
 * What an account's stored secret may be.
 *
 * A TAO.app account does not always come from a seed phrase. The browser extension writes
 * whichever secret the account was created with, and a wallet backup carries it verbatim:
 *
 *   - a BIP39 mnemonic — 12 or 24 words;
 *   - a 32-byte seed in hex (`0x` + 64) — the mini-secret a mnemonic would have produced;
 *   - an expanded sr25519 secret key in hex (`0x` + 128) — key and nonce, with no seed behind
 *     it, so the public key comes from the secret itself rather than from a derivation.
 *
 * This module owns the recognition rules and the derivation branch for all three. Everything
 * else in the app treats an account secret as an opaque string.
 */

import { ed25519PairFromSeed, mnemonicValidate, sr25519PairFromSeed } from '@polkadot/util-crypto';
import { hexToU8a } from '@polkadot/util';
import { getPublicKey as sr25519PublicKeyFromSecret } from '@scure/sr25519';
import { miniSecretFromMnemonic } from '@/src/lib/mnemonic-seed';
import type { WalletCryptoType } from '@/src/types/wallet';

export type AccountSecretKind = 'mnemonic' | 'hex-seed' | 'hex-expanded';

const HEX_SEED = /^0x[0-9a-fA-F]{64}$/;
const HEX_EXPANDED = /^0x[0-9a-fA-F]{128}$/;

export function normalizeAccountSecret(value: string): string {
    const trimmed = value.trim();
    // Only a phrase has meaningful whitespace; hex is left exactly as written.
    return HEX_SEED.test(trimmed) || HEX_EXPANDED.test(trimmed)
        ? trimmed
        : trimmed.replace(/\s+/g, ' ');
}

/** The form of a secret, or null when it is none of them. */
export function classifyAccountSecret(value: string): AccountSecretKind | null {
    const secret = normalizeAccountSecret(value);
    if (HEX_SEED.test(secret)) return 'hex-seed';
    if (HEX_EXPANDED.test(secret)) return 'hex-expanded';
    return mnemonicValidate(secret) ? 'mnemonic' : null;
}

/**
 * An expanded secret key is an sr25519 construction: it holds the key and nonce that curve
 * signs with, and ed25519 has no equivalent. Accepting one for ed25519 would produce an
 * account that cannot sign and a backup the extension refuses, so it is rejected on the way in.
 */
export function assertAccountSecretUsable(value: string, cryptoType: WalletCryptoType): void {
    const kind = classifyAccountSecret(value);
    if (!kind) {
        throw new Error('Invalid account secret. Expected a seed phrase or a hex secret key.');
    }
    if (kind === 'hex-expanded' && cryptoType !== 'sr25519') {
        throw new Error('Expanded secret keys are only valid for sr25519 accounts.');
    }
}

export interface DerivedKeypair {
    publicKey: Uint8Array;
    secretKey: Uint8Array;
}

/**
 * Derives the keypair for any supported secret. The caller owns the returned `secretKey` and is
 * expected to wipe it; intermediate seed material is wiped here.
 */
export function deriveKeypairFromSecret(
    value: string,
    cryptoType: WalletCryptoType
): DerivedKeypair {
    const secret = normalizeAccountSecret(value);
    assertAccountSecretUsable(secret, cryptoType);

    if (HEX_EXPANDED.test(secret)) {
        const secretKey = hexToU8a(secret);
        try {
            return { publicKey: sr25519PublicKeyFromSecret(secretKey), secretKey };
        } catch (error) {
            secretKey.fill(0);
            throw error;
        }
    }

    const seed = HEX_SEED.test(secret) ? hexToU8a(secret) : miniSecretFromMnemonic(secret);
    try {
        const pair =
            cryptoType === 'ed25519' ? ed25519PairFromSeed(seed) : sr25519PairFromSeed(seed);
        return { publicKey: pair.publicKey, secretKey: pair.secretKey };
    } finally {
        seed.fill(0);
    }
}
