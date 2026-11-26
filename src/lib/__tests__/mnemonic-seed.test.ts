import {
    cryptoWaitReady,
    mnemonicGenerate,
    mnemonicToEntropy,
    mnemonicToMiniSecret,
} from '@polkadot/util-crypto';
import { stringToU8a } from '@polkadot/util';
import { pbkdf2 as pbkdf2Js } from '@noble/hashes/pbkdf2';
import { sha512 } from '@noble/hashes/sha512';
import { miniSecretFromMnemonic } from '@/src/lib/mnemonic-seed';

const KNOWN = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';

beforeAll(async () => {
    await cryptoWaitReady();
});

describe('miniSecretFromMnemonic', () => {
    it('matches the polkadot derivation for a known phrase', () => {
        expect(miniSecretFromMnemonic(KNOWN)).toEqual(mnemonicToMiniSecret(KNOWN));
    });

    it.each([12, 15, 18, 21, 24] as const)('matches at %i words', wordCount => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const mnemonic = mnemonicGenerate(wordCount);
            expect(miniSecretFromMnemonic(mnemonic)).toEqual(mnemonicToMiniSecret(mnemonic));
        }
    });

    it('matches with a passphrase, which the two paths salt the same way', () => {
        expect(miniSecretFromMnemonic(KNOWN, 'trezor')).toEqual(
            mnemonicToMiniSecret(KNOWN, 'trezor')
        );
    });

    it('gives the same bytes through OpenSSL and through JavaScript', () => {
        const inJs = pbkdf2Js(sha512, mnemonicToEntropy(KNOWN), stringToU8a('mnemonic'), {
            c: 2048,
            dkLen: 64,
        }).slice(0, 32);

        expect(miniSecretFromMnemonic(KNOWN)).toEqual(inJs);
    });

    it('returns 32 bytes', () => {
        expect(miniSecretFromMnemonic(KNOWN)).toHaveLength(32);
    });
});
