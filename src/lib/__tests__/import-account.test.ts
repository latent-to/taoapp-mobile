import { describeImportSecret } from '@/src/lib/import-account';

const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';

describe('describing what has been entered', () => {
    it('says nothing is wrong before anything is typed', () => {
        expect(describeImportSecret('', 'sr25519')).toMatchObject({ usable: false, tone: 'note' });
    });

    it('recognises both forms of a usable secret', () => {
        expect(describeImportSecret(MNEMONIC, 'sr25519')).toMatchObject({
            usable: true,
            message: 'Seed phrase recognised.',
        });
        expect(describeImportSecret(`0x${'8c'.repeat(32)}`, 'sr25519')).toMatchObject({
            usable: true,
            message: 'Secret key recognised.',
        });
    });

    it('names the length problem instead of calling the key invalid', () => {
        expect(describeImportSecret(`0x${'8c'.repeat(20)}`, 'sr25519')).toMatchObject({
            usable: false,
            tone: 'error',
            message: 'A secret key is 64 or 128 characters after 0x.',
        });
    });

    it('separates a wrong word from a wrong word count', () => {
        const wrongWord = MNEMONIC.replace('bottom', 'bottomx');
        expect(describeImportSecret(wrongWord, 'sr25519').message).toBe(
            'One of these words is not in the word list.'
        );
        expect(describeImportSecret(`${MNEMONIC} extra`, 'sr25519').message).toBe(
            'A seed phrase has 12, 15, 18, 21 or 24 words; this has 13.'
        );
    });

    it('points at the setting that makes an expanded key usable', () => {
        expect(describeImportSecret(`0x${'8c'.repeat(64)}`, 'ed25519')).toMatchObject({
            usable: false,
            message: 'An expanded secret key only works with sr25519. Change it under Advanced.',
        });
    });

    it('stays quiet while a phrase is still being typed', () => {
        expect(describeImportSecret('bottom drive obey', 'sr25519')).toMatchObject({
            usable: false,
            tone: 'note',
        });
    });
});
