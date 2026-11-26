/**
 * PBKDF2 through OpenSSL, for wallet backups and for BIP39 seeds.
 *
 * Hermes has no JIT, so a 600 000-round derivation in JavaScript takes the better part of a
 * minute; the same work through OpenSSL takes a fraction of a second. The native path is used
 * whenever the module is present, and the JavaScript path stays as a fallback for hosts without
 * it — tests, tooling, a build where the native module failed to link.
 *
 * The fallback is slower, never weaker: both paths take the same password, salt, iteration
 * count and key length, and `pbkdf2.test.ts` pins them to the same known-answer vectors. There
 * is deliberately no path that quietly reduces the work factor.
 */

import { pbkdf2 as pbkdf2Js, pbkdf2Async } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha256';
import { sha512 } from '@noble/hashes/sha512';

type NativePbkdf2 = (
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keyLength: number,
    digest: string,
    callback: (error: Error | null, derived?: Uint8Array) => void
) => void;

type NativePbkdf2Sync = (
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keyLength: number,
    digest: string
) => Uint8Array;

let resolved = false;
let nativePbkdf2: NativePbkdf2 | null = null;
let nativePbkdf2Sync: NativePbkdf2Sync | null = null;

function loadNative(): void {
    if (resolved) return;
    resolved = true;
    try {
        // Required lazily: the module is native, and every non-device host must still work.
        const quickCrypto = require('react-native-quick-crypto');
        const module = quickCrypto?.default ?? quickCrypto;
        const async = quickCrypto?.pbkdf2 ?? module?.pbkdf2;
        const sync = quickCrypto?.pbkdf2Sync ?? module?.pbkdf2Sync;
        nativePbkdf2 = typeof async === 'function' ? (async as NativePbkdf2) : null;
        nativePbkdf2Sync = typeof sync === 'function' ? (sync as NativePbkdf2Sync) : null;
    } catch {
        nativePbkdf2 = null;
        nativePbkdf2Sync = null;
    }
}

/** Pure JavaScript derivation. Identical output to the native path, roughly thirty times slower. */
export async function derivePbkdf2Sha256InJs(
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keyLength = 32
): Promise<Uint8Array> {
    return pbkdf2Async(sha256, password, salt, { c: iterations, dkLen: keyLength });
}

export async function derivePbkdf2Sha256(
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keyLength = 32
): Promise<Uint8Array> {
    loadNative();
    const native = nativePbkdf2;
    if (!native) return derivePbkdf2Sha256InJs(password, salt, iterations, keyLength);

    return new Promise<Uint8Array>((resolve, reject) => {
        try {
            native(password, salt, iterations, keyLength, 'sha256', (error, derived) => {
                if (error || !derived) {
                    reject(error ?? new Error('PBKDF2 derivation returned no key.'));
                    return;
                }
                resolve(Uint8Array.from(derived));
            });
        } catch (cause) {
            reject(cause instanceof Error ? cause : new Error('PBKDF2 derivation failed.'));
        }
    });
}

/**
 * SHA-512, synchronous, for the 2048 rounds behind a BIP39 seed.
 *
 * Deriving an account is on the path of every keystroke in the import screen and of every
 * signature, so it stays a plain function call rather than a promise the callers would have to
 * thread through. 2048 rounds are cheap enough that the JavaScript fallback is still tolerable
 * when the native module is missing; both paths produce the same bytes.
 */
export function derivePbkdf2Sha512Sync(
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keyLength: number
): Uint8Array {
    loadNative();
    if (!nativePbkdf2Sync) {
        return pbkdf2Js(sha512, password, salt, { c: iterations, dkLen: keyLength });
    }
    return Uint8Array.from(nativePbkdf2Sync(password, salt, iterations, keyLength, 'sha512'));
}

/** Test seam: forget which implementation was picked. */
export function resetPbkdf2ImplementationCache(): void {
    resolved = false;
    nativePbkdf2 = null;
    nativePbkdf2Sync = null;
}
