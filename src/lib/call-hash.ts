/**
 * The one hash of a call: `blake2_256` of its bytes, what the chain stores in place of the call
 * (a multisig operation, an announcement). Kept on its own so anything that hashes a call —
 * the client, the recovery package — reaches the same function without the other's weight.
 */
import { hexToU8a, u8aToHex } from '@polkadot/util';
import { blake2AsU8a } from '@polkadot/util-crypto';

/** `blake2_256` of the call bytes, the hash the chain stores in place of the call. */
export function callHashOf(callHex: string): string {
    return u8aToHex(blake2AsU8a(hexToU8a(callHex), 256));
}
