// Prints the shared single-account transfer vector: one account sealed with a known 16-digit
// confirmation code, worked out with Node's own crypto — independently of either app's code. The
// browser extension and the mobile app keep a byte-identical copy of the output and pin its
// SHA-256 in their tests: the extension opens it with its own vault cipher, the phone with its
// backup reader, so both are held to the same envelope (docs/qr-transfer.md).
//
//   node scripts/account-transfer-vector.mjs > <fixtures dir>/account-transfer-vector.json
//
// Salt and IV are fixed so the output is reproducible; a real transfer draws both at random.

import { createCipheriv, pbkdf2Sync } from 'node:crypto';

const CODE = '4821093755126604';
const ITERATIONS = 600_000;
const AT = '2026-10-09T00:00:00.000Z';
const SALT = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
const IV = Buffer.from('a0a1a2a3a4a5a6a7a8a9aaab', 'hex');

// The well-known Substrate development phrase: it never holds funds anywhere.
const account = {
    id: 'acct_vector',
    label: 'Vector',
    address: '5DfhGyQdFobKM8NsWvEeAKk5EQQgYe9AydgJ7rMB6E1EqRzV',
    createdAt: AT,
    cryptoType: 'sr25519',
    signer: {
        kind: 'software',
        mnemonic: 'bottom drive obey lake curtain smoke basket hold race lonely fit walk',
    },
};

const plaintext = Buffer.from(JSON.stringify({ version: 1, accounts: [account] }), 'utf8');
const key = pbkdf2Sync(Buffer.from(CODE, 'utf8'), SALT, ITERATIONS, 32, 'sha256');
const cipher = createCipheriv('aes-256-gcm', key, IV);
// WebCrypto's AES-GCM output, which both apps read: the ciphertext with its 16-byte tag appended.
const sealed = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

const vector = {
    description:
        'Single-account QR transfer envelope, produced by an independent Node oracle (crypto). Shared verbatim by the browser extension and the mobile app.',
    code: CODE,
    account: { address: account.address, label: account.label },
    envelope: {
        format: 'taoapp-account-transfer',
        version: 1,
        createdAt: AT,
        accountCount: 1,
        vault: {
            version: 1,
            updatedAt: AT,
            kdf: {
                algorithm: 'PBKDF2',
                hash: 'SHA-256',
                iterations: ITERATIONS,
                salt: SALT.toString('base64'),
            },
            cipher: { algorithm: 'AES-GCM', iv: IV.toString('base64') },
            ciphertext: sealed.toString('base64'),
        },
    },
};
process.stdout.write(`${JSON.stringify(vector, null, 4)}\n`);
