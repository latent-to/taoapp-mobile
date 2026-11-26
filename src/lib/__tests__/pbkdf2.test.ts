/**
 * The native derivation must be the same function as the JavaScript one — only faster. These
 * are known-answer tests: if either path ever drifts, or a build quietly swaps in weaker
 * parameters, the vectors stop matching and this fails.
 */

import {
    derivePbkdf2Sha256,
    derivePbkdf2Sha256InJs,
    resetPbkdf2ImplementationCache,
} from '@/src/lib/pbkdf2';

const utf8 = (value: string) => new TextEncoder().encode(value);
const hex = (bytes: Uint8Array) =>
    Array.from(bytes)
        .map(byte => byte.toString(16).padStart(2, '0'))
        .join('');

/** RFC 6070-style vectors, computed for PBKDF2-HMAC-SHA256. */
const VECTORS = [
    {
        password: 'password',
        salt: 'salt',
        iterations: 1,
        expected: '120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b',
    },
    {
        password: 'password',
        salt: 'salt',
        iterations: 4096,
        expected: 'c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a',
    },
];

beforeEach(() => {
    resetPbkdf2ImplementationCache();
});

describe('PBKDF2-SHA256', () => {
    it.each(VECTORS)(
        'matches the known answer at $iterations iterations',
        async ({ password, salt, iterations, expected }) => {
            const derived = await derivePbkdf2Sha256(utf8(password), utf8(salt), iterations, 32);

            expect(hex(derived)).toBe(expected);
        }
    );

    it('derives the same key with and without the native module', async () => {
        const password = utf8('correct horse battery staple');
        const salt = utf8('a fixed salt');

        const native = await derivePbkdf2Sha256(password, salt, 10_000, 32);
        const inJs = await derivePbkdf2Sha256InJs(password, salt, 10_000, 32);

        expect(hex(native)).toBe(hex(inJs));
        expect(native).toHaveLength(32);
    });

    it('honours the requested key length rather than a default', async () => {
        const derived = await derivePbkdf2Sha256(utf8('password'), utf8('salt'), 1, 16);

        expect(derived).toHaveLength(16);
        expect(hex(derived)).toBe(VECTORS[0].expected.slice(0, 32));
    });
});
