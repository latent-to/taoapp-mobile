/**
 * The mini secret behind a seed phrase.
 *
 * `mnemonicToMiniSecret` from `@polkadot/util-crypto` runs its 2048 PBKDF2 rounds inside the
 * asm.js build of the Rust crypto bundle — Hermes has no WebAssembly, so that fallback is what
 * ships on device, at about 870 ms per account — on every keystroke of the import screen, every
 * regenerate on the create screen, every account of a restored backup and every signature.
 * Through OpenSSL the same rounds are immeasurable.
 *
 * This is the substrate construction, not plain BIP39: the password is the phrase's *entropy*,
 * the salt is `mnemonic` plus an (unused here) passphrase, and the mini secret is the first 32
 * bytes of the 64-byte result. `mnemonic-seed.test.ts` pins it byte-for-byte against the
 * polkadot implementation at every phrase length.
 */

import { mnemonicToEntropy } from '@polkadot/util-crypto';
import { stringToU8a } from '@polkadot/util';
import { derivePbkdf2Sha512Sync } from '@/src/lib/pbkdf2';

const ROUNDS = 2048;
const SEED_BYTES = 64;
const MINI_SECRET_BYTES = 32;

export function miniSecretFromMnemonic(mnemonic: string, password = ''): Uint8Array {
    const entropy = mnemonicToEntropy(mnemonic);
    const seed = derivePbkdf2Sha512Sync(
        entropy,
        stringToU8a(`mnemonic${password}`),
        ROUNDS,
        SEED_BYTES
    );
    try {
        return seed.slice(0, MINI_SECRET_BYTES);
    } finally {
        seed.fill(0);
    }
}
