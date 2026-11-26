/**
 * MEV Shield encryption for Subtensor MEV-relay path.
 *
 * Mirrors taoapp/frontend/lib/mev-shield.ts.
 * Pure crypto — chain reads are handled by the caller (SubtensorWSClient).
 */

import { createMlKem768 } from 'mlkem';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { xxhashAsU8a } from '@polkadot/util-crypto';

const MLKEM768_PUBLIC_KEY_SIZE = 1184;
const MLKEM_NONCE_LEN = 24;
const KEY_HASH_LEN = 16;
const U16MAX = 65535;

async function encryptMlkem768(pkBytes: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
    const maxOutLength = KEY_HASH_LEN + 2048 + plaintext.length + 64;
    const outBuf = new Uint8Array(maxOutLength);

    const sender = await createMlKem768();
    const [kemCt, sharedSecret] = sender.encap(pkBytes);

    if (kemCt.length > U16MAX) {
        throw new Error('KEM CT length exceeds U16MAX');
    }
    if (sharedSecret.length !== 32) {
        throw new Error('Shared secret length is not 32');
    }

    const nonce = new Uint8Array(MLKEM_NONCE_LEN);
    crypto.getRandomValues(nonce);

    const aeadCt = xchacha20poly1305(sharedSecret, nonce, new Uint8Array(0)).encrypt(plaintext);

    // twox_128(pk) = two xxHash64 with seeds 0,1 concatenated LE
    const keyHash = xxhashAsU8a(pkBytes, 128);

    // Wire format: [key_hash(16)][u16 kem_len LE][kem_ct][nonce24][aead_ct]
    let offset = 0;
    outBuf.set(keyHash, offset);
    offset += KEY_HASH_LEN;

    // kem_ct length as little-endian u16
    outBuf[offset] = kemCt.length & 0xff;
    outBuf[offset + 1] = (kemCt.length >> 8) & 0xff;
    offset += 2;

    outBuf.set(kemCt, offset);
    offset += kemCt.length;

    outBuf.set(nonce, offset);
    offset += MLKEM_NONCE_LEN;

    outBuf.set(aeadCt, offset);
    offset += aeadCt.length;

    return outBuf.slice(0, offset);
}

/**
 * Encrypt a signed extrinsic using the chain's ML-KEM-768 public key.
 *
 * @param nextKeyBytes Raw public key bytes from chain storage `MevShield::NextKey`
 *                     (already unwrapped from SCALE Option + length prefix by the caller).
 * @param signedExtrinsicBytes The full SCALE-encoded signed extrinsic (`hexToU8a(signedHex)`).
 * @returns Encrypted ciphertext bytes ready for relay submission.
 */
export async function encryptForMevShield(
    nextKeyBytes: Uint8Array,
    signedExtrinsicBytes: Uint8Array
): Promise<Uint8Array> {
    if (nextKeyBytes.length !== MLKEM768_PUBLIC_KEY_SIZE) {
        throw new Error(
            `Invalid ML-KEM-768 public key size: ${nextKeyBytes.length} bytes. Expected exactly ${MLKEM768_PUBLIC_KEY_SIZE} bytes.`
        );
    }
    return encryptMlkem768(nextKeyBytes, signedExtrinsicBytes);
}
