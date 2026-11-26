/**
 * Stands in for the native module in tests: Node's own PBKDF2, same algorithm and parameters.
 * It exists so the native branch of `derivePbkdf2Sha256` is exercised, and so the known-answer
 * test compares that branch against the JavaScript one byte for byte.
 */
import { pbkdf2 as nodePbkdf2, pbkdf2Sync as nodePbkdf2Sync } from 'crypto';

export function pbkdf2(
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keyLength: number,
    digest: string,
    callback: (error: Error | null, derived?: Uint8Array) => void
): void {
    nodePbkdf2(password, salt, iterations, keyLength, digest, (error, derived) =>
        callback(error, derived ? Uint8Array.from(derived) : undefined)
    );
}

export function pbkdf2Sync(
    password: Uint8Array,
    salt: Uint8Array,
    iterations: number,
    keyLength: number,
    digest: string
): Uint8Array {
    return Uint8Array.from(nodePbkdf2Sync(password, salt, iterations, keyLength, digest));
}

export default { pbkdf2, pbkdf2Sync };
