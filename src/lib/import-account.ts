/**
 * What to tell someone while they are entering an account secret.
 *
 * The field takes a seed phrase or a hex secret key, and the two fail in different ways: a phrase
 * is usually a wrong or misspelled word, a hex key is usually the wrong length. Saying which is
 * the difference between a user who fixes it and one who retypes everything.
 */

import { classifyAccountSecret } from '@/src/lib/account-secret';
import { MNEMONIC_WORD_COUNTS, type WalletCryptoType } from '@/src/types/wallet';

export interface ImportSecretDescription {
    usable: boolean;
    tone: 'note' | 'error';
    message: string;
}

const HEX_LIKE = /^0x[0-9a-fA-F]*$/;

export function describeImportSecret(
    value: string,
    cryptoType: WalletCryptoType
): ImportSecretDescription {
    const secret = value.trim();
    if (!secret) {
        return {
            usable: false,
            tone: 'note',
            message: 'Paste or type the secret this account was created with.',
        };
    }

    const kind = classifyAccountSecret(secret);
    if (kind === 'hex-expanded' && cryptoType !== 'sr25519') {
        return {
            usable: false,
            tone: 'error',
            message: 'An expanded secret key only works with sr25519. Change it under Advanced.',
        };
    }
    if (kind) {
        return {
            usable: true,
            tone: 'note',
            message: kind === 'mnemonic' ? 'Seed phrase recognised.' : 'Secret key recognised.',
        };
    }

    if (HEX_LIKE.test(secret)) {
        return {
            usable: false,
            tone: 'error',
            message: 'A secret key is 64 or 128 characters after 0x.',
        };
    }

    const words = secret.split(/\s+/).filter(Boolean).length;
    if (words >= 9) {
        const lengths = MNEMONIC_WORD_COUNTS.join(', ').replace(/, (\d+)$/, ' or $1');
        return {
            usable: false,
            tone: 'error',
            message: (MNEMONIC_WORD_COUNTS as readonly number[]).includes(words)
                ? 'One of these words is not in the word list.'
                : `A seed phrase has ${lengths} words; this has ${words}.`,
        };
    }

    return { usable: false, tone: 'note', message: 'Keep going — 12 to 24 words, or a 0x key.' };
}
