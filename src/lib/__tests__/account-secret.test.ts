/**
 * All three secret forms must land on the same account the extension would produce, so these
 * tests derive each one and compare against the mnemonic it came from.
 */

import { cryptoWaitReady, mnemonicToMiniSecret, sr25519PairFromSeed } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
    assertAccountSecretUsable,
    classifyAccountSecret,
    deriveKeypairFromSecret,
    normalizeAccountSecret,
} from '@/src/lib/account-secret';

const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';

beforeAll(async () => {
    await cryptoWaitReady();
});

describe('classifying an account secret', () => {
    it('recognises each form the extension can write', () => {
        expect(classifyAccountSecret(MNEMONIC)).toBe('mnemonic');
        expect(classifyAccountSecret(`0x${'8c'.repeat(32)}`)).toBe('hex-seed');
        expect(classifyAccountSecret(`0x${'8c'.repeat(64)}`)).toBe('hex-expanded');
    });

    it('rejects anything else', () => {
        for (const value of ['', 'not a secret', `0x${'8c'.repeat(16)}`, '8c'.repeat(32)]) {
            expect(classifyAccountSecret(value)).toBeNull();
        }
    });

    it('tidies a phrase without touching hex', () => {
        expect(normalizeAccountSecret(`  ${MNEMONIC.replace(' ', '   ')}  `)).toBe(MNEMONIC);
        const hex = `0x${'Ab'.repeat(32)}`;
        expect(normalizeAccountSecret(` ${hex} `)).toBe(hex);
    });
});

describe('deriving from a secret', () => {
    it('reaches the same key from a phrase and from its hex seed', () => {
        const seedHex = u8aToHex(mnemonicToMiniSecret(MNEMONIC));

        const fromPhrase = deriveKeypairFromSecret(MNEMONIC, 'sr25519');
        const fromSeed = deriveKeypairFromSecret(seedHex, 'sr25519');

        expect(u8aToHex(fromSeed.publicKey)).toBe(u8aToHex(fromPhrase.publicKey));
    });

    it('recovers the public key from an expanded secret key, with no seed involved', () => {
        const pair = sr25519PairFromSeed(mnemonicToMiniSecret(MNEMONIC));
        const expanded = u8aToHex(pair.secretKey);

        const derived = deriveKeypairFromSecret(expanded, 'sr25519');

        expect(expanded).toHaveLength(2 + 128);
        expect(u8aToHex(derived.publicKey)).toBe(u8aToHex(pair.publicKey));
        expect(derived.secretKey).toHaveLength(64);
    });

    it('derives an ed25519 account from a phrase or a hex seed', () => {
        const seedHex = u8aToHex(mnemonicToMiniSecret(MNEMONIC));

        const fromPhrase = deriveKeypairFromSecret(MNEMONIC, 'ed25519');
        const fromSeed = deriveKeypairFromSecret(seedHex, 'ed25519');

        expect(u8aToHex(fromSeed.publicKey)).toBe(u8aToHex(fromPhrase.publicKey));
        // A different curve on the same seed is a different account.
        expect(u8aToHex(fromPhrase.publicKey)).not.toBe(
            u8aToHex(deriveKeypairFromSecret(MNEMONIC, 'sr25519').publicKey)
        );
    });

    it('refuses an expanded secret key for ed25519 instead of deriving a dead account', () => {
        const expanded = `0x${'8c'.repeat(64)}`;

        expect(() => assertAccountSecretUsable(expanded, 'ed25519')).toThrow(
            'Expanded secret keys are only valid for sr25519 accounts.'
        );
        expect(() => deriveKeypairFromSecret(expanded, 'ed25519')).toThrow(
            'Expanded secret keys are only valid for sr25519 accounts.'
        );
    });

    it('refuses a secret it does not recognise', () => {
        expect(() => deriveKeypairFromSecret('nonsense', 'sr25519')).toThrow(
            'Invalid account secret. Expected a seed phrase or a hex secret key.'
        );
    });
});
