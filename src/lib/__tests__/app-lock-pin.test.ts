import {
    APP_LOCK_PIN_ATTEMPTS_KEY,
    APP_LOCK_PIN_RECORD_KEY,
    CLEAR_PIN_ATTEMPTS,
    COMMON_PINS,
    MAX_PIN_FAILURES,
    PIN_KDF_ITERATIONS,
    computePinLockout,
    constantTimeEqual,
    createAppLockPinRepository,
    createPinRecord,
    failClosedPinAttempts,
    isValidPinFormat,
    isWeakPin,
    lockoutWaitMs,
    parsePinAttempts,
    parsePinRecord,
    verifyPinAgainstRecord,
    type AppLockPinRecord,
    type PinCryptoDependencies,
} from '../app-lock-pin';
import { derivePbkdf2Sha256InJs } from '../pbkdf2';
import type { AppLockPreferenceStorage } from '../app-lock-preference';

const MINUTE = 60_000;

// Real KDF at a low round count: fast, and still pins the exact derivation.
const KAT_ITERATIONS = 10;

const realCrypto = (fixedSalt?: Uint8Array): PinCryptoDependencies => ({
    derive: (password, salt, iterations, keyLength) =>
        // Tests run the pure-JS path; production swaps in the native one with
        // identical output (pinned by pbkdf2.test.ts).
        derivePbkdf2Sha256InJs(password, salt, Math.min(iterations, KAT_ITERATIONS), keyLength),
    randomBytes: length => fixedSalt ?? new Uint8Array(length).fill(7),
});

describe('pin format', () => {
    it.each(['1234', '12345', '123456', '1234567', '12345678'])(
        'accepts 4 to 8 digits: %s',
        pin => {
            expect(isValidPinFormat(pin)).toBe(true);
        }
    );

    it.each(['123', '123456789', '12345a', 'abcdef', '12 456', '１２３４５６', ''])(
        'rejects %s',
        pin => {
            expect(isValidPinFormat(pin)).toBe(false);
        }
    );
});

describe('weak pins', () => {
    it('rejects every all-same pin', () => {
        for (let digit = 0; digit <= 9; digit += 1) {
            expect(isWeakPin(String(digit).repeat(6))).toBe(true);
        }
    });

    it('rejects ascending and descending runs', () => {
        for (const pin of ['012345', '123456', '234567', '345678', '456789']) {
            expect(isWeakPin(pin)).toBe(true);
        }
        for (const pin of ['987654', '876543', '765432', '654321', '543210']) {
            expect(isWeakPin(pin)).toBe(true);
        }
    });

    it('rejects each listed common pin', () => {
        for (const pin of COMMON_PINS) {
            expect(isWeakPin(pin)).toBe(true);
        }
    });

    it('rejects year-led date shapes', () => {
        for (const pin of ['199001', '200512', '198507', '202400']) {
            expect(isWeakPin(pin)).toBe(true);
        }
    });

    it('accepts strong pins, including near-runs', () => {
        for (const pin of ['281459', '123455', '124578', '908172']) {
            expect(isWeakPin(pin)).toBe(false);
        }
    });

    it('treats malformed input as weak', () => {
        expect(isWeakPin('123')).toBe(true);
    });

    it('rejects repeated blocks at any length', () => {
        for (const pin of ['1212', '4747', '123123', '121212', '12341234', '12121212']) {
            expect(isWeakPin(pin)).toBe(true);
        }
    });

    it('rejects 4- and 8-digit date shapes', () => {
        for (const pin of ['1984', '2007', '19900101', '20241231']) {
            expect(isWeakPin(pin)).toBe(true);
        }
    });

    it('accepts strong short and long pins', () => {
        for (const pin of ['8305', '28145907', '9071']) {
            expect(isWeakPin(pin)).toBe(false);
        }
    });
});

describe('lockout schedule', () => {
    it('matches the decided table', () => {
        expect(lockoutWaitMs(0)).toBe(0);
        expect(lockoutWaitMs(4)).toBe(0);
        expect(lockoutWaitMs(5)).toBe(MINUTE);
        expect(lockoutWaitMs(6)).toBe(5 * MINUTE);
        expect(lockoutWaitMs(7)).toBe(15 * MINUTE);
        expect(lockoutWaitMs(8)).toBe(15 * MINUTE);
        expect(lockoutWaitMs(9)).toBe(60 * MINUTE);
        expect(lockoutWaitMs(19)).toBe(60 * MINUTE);
    });

    it('is clear below five failures', () => {
        expect(computePinLockout({ failures: 4, lastFailureAt: 1_000 }, 1_001)).toEqual({
            exhausted: false,
            lockedOut: false,
            remainingMs: 0,
            normalizedLastFailureAt: null,
        });
    });

    it('counts down a live wait and releases at the boundary', () => {
        const attempts = { failures: 5, lastFailureAt: 100_000 };
        expect(computePinLockout(attempts, 100_000 + MINUTE / 2).remainingMs).toBe(MINUTE / 2);
        const atBoundary = computePinLockout(attempts, 100_000 + MINUTE);
        expect(atBoundary.lockedOut).toBe(false);
        expect(atBoundary.remainingMs).toBe(0);
    });

    it('restarts the full wait on clock rollback and reports the normalized stamp', () => {
        const status = computePinLockout({ failures: 6, lastFailureAt: 500_000 }, 400_000);
        expect(status.lockedOut).toBe(true);
        expect(status.remainingMs).toBe(5 * MINUTE);
        expect(status.normalizedLastFailureAt).toBe(400_000);
    });

    it('exhausts at the ceiling regardless of the clock', () => {
        for (const now of [0, 1, Number.MAX_SAFE_INTEGER]) {
            const status = computePinLockout(
                { failures: MAX_PIN_FAILURES, lastFailureAt: 1_000 },
                now
            );
            expect(status.exhausted).toBe(true);
            expect(status.lockedOut).toBe(true);
        }
        // A day-forward clock jump shortens a tier, never the ceiling.
        expect(
            computePinLockout({ failures: MAX_PIN_FAILURES + 5, lastFailureAt: 0 }, 86_400_000)
                .exhausted
        ).toBe(true);
    });

    it('fail-closed substitute lands on the 60-minute tier', () => {
        const substitute = failClosedPinAttempts(42);
        expect(substitute).toEqual({ failures: 9, lastFailureAt: 42 });
        expect(computePinLockout(substitute, 42).remainingMs).toBe(60 * MINUTE);
    });
});

describe('constantTimeEqual', () => {
    const base = Uint8Array.from([1, 2, 3, 4]);
    it('compares byte-for-byte', () => {
        expect(constantTimeEqual(base, Uint8Array.from([1, 2, 3, 4]))).toBe(true);
        expect(constantTimeEqual(base, Uint8Array.from([0, 2, 3, 4]))).toBe(false);
        expect(constantTimeEqual(base, Uint8Array.from([1, 2, 3, 5]))).toBe(false);
        expect(constantTimeEqual(base, Uint8Array.from([1, 2, 3]))).toBe(false);
        expect(constantTimeEqual(new Uint8Array(0), new Uint8Array(0))).toBe(true);
    });
});

describe('pin record', () => {
    it("derives with the production iteration count, and verifies with the record's", async () => {
        const derive = jest.fn(
            (password: Uint8Array, salt: Uint8Array, _iterations: number, keyLength: number) =>
                derivePbkdf2Sha256InJs(password, salt, 1, keyLength)
        );
        const crypto: PinCryptoDependencies = {
            derive,
            randomBytes: length => new Uint8Array(length).fill(7),
        };
        const record = await createPinRecord('281459', crypto);
        expect(derive).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            PIN_KDF_ITERATIONS,
            32
        );
        derive.mockClear();
        await verifyPinAgainstRecord('281459', { ...record, iterations: 123 }, crypto);
        expect(derive).toHaveBeenCalledWith(expect.anything(), expect.anything(), 123, 32);
    });

    it('derives a pinned known-answer hash', async () => {
        const record = await createPinRecord('123456', realCrypto());
        expect(record.v).toBe(1);
        expect(record.kdf).toBe('pbkdf2-sha256');
        expect(record.iterations).toBe(PIN_KDF_ITERATIONS);
        // PBKDF2-SHA256("123456", 16×0x07, c=10, dkLen=32) — recompute via the
        // independent JS implementation to catch an accidental change of either
        // the encoding of the PIN or the salt handling.
        const expected = await derivePbkdf2Sha256InJs(
            Uint8Array.from([0x31, 0x32, 0x33, 0x34, 0x35, 0x36]),
            new Uint8Array(16).fill(7),
            KAT_ITERATIONS,
            32
        );
        expect(record.hash).toBe(Buffer.from(expected).toString('base64'));
    });

    it('round-trips verification and rejects a wrong pin', async () => {
        const crypto = realCrypto();
        const record = await createPinRecord('281459', crypto);
        await expect(verifyPinAgainstRecord('281459', record, crypto)).resolves.toBe(true);
        await expect(verifyPinAgainstRecord('281458', record, crypto)).resolves.toBe(false);
        await expect(verifyPinAgainstRecord('bogus!', record, crypto)).resolves.toBe(false);
    });

    it('salts freshly per record', async () => {
        let call = 0;
        const crypto: PinCryptoDependencies = {
            ...realCrypto(),
            randomBytes: length => new Uint8Array(length).fill((call += 1)),
        };
        const first = await createPinRecord('281459', crypto);
        const second = await createPinRecord('281459', crypto);
        expect(first.salt).not.toBe(second.salt);
        expect(first.hash).not.toBe(second.hash);
    });

    it('refuses to hash a malformed pin', async () => {
        await expect(createPinRecord('123', realCrypto())).rejects.toThrow();
    });

    it('rejects a record with corrupt base64 without deriving', async () => {
        const derive = jest.fn();
        const record: AppLockPinRecord = {
            v: 1,
            kdf: 'pbkdf2-sha256',
            iterations: 10,
            length: 6,
            salt: '%%%',
            hash: '%%%',
        };
        await expect(
            verifyPinAgainstRecord('123456', record, {
                derive,
                randomBytes: length => new Uint8Array(length),
            })
        ).resolves.toBe(false);
        expect(derive).not.toHaveBeenCalled();
    });
});

describe('parsing', () => {
    const valid = {
        v: 1,
        kdf: 'pbkdf2-sha256',
        iterations: 600_000,
        length: 6,
        salt: Buffer.alloc(16, 1).toString('base64'),
        hash: Buffer.alloc(32, 2).toString('base64'),
    };

    it('accepts a well-formed record', () => {
        expect(parsePinRecord(JSON.stringify(valid))).toEqual(valid);
    });

    it.each([
        ['not json', 'nope'],
        ['wrong version', JSON.stringify({ ...valid, v: 2 })],
        ['wrong kdf', JSON.stringify({ ...valid, kdf: 'scrypt' })],
        ['missing salt', JSON.stringify({ ...valid, salt: undefined })],
        ['non-integer iterations', JSON.stringify({ ...valid, iterations: 1.5 })],
        ['missing length', JSON.stringify({ ...valid, length: undefined })],
        ['length out of range', JSON.stringify({ ...valid, length: 3 })],
        ['zero iterations', JSON.stringify({ ...valid, iterations: 0 })],
        ['corrupt base64', JSON.stringify({ ...valid, hash: '%%%' })],
    ])('rejects %s', (_label, raw) => {
        expect(parsePinRecord(raw)).toBeNull();
    });

    it('parses attempts and rejects corrupt shapes', () => {
        expect(parsePinAttempts('{"failures":3,"lastFailureAt":10}')).toEqual({
            failures: 3,
            lastFailureAt: 10,
        });
        expect(parsePinAttempts('{"failures":0,"lastFailureAt":null}')).toEqual(CLEAR_PIN_ATTEMPTS);
        expect(parsePinAttempts('{"failures":-1,"lastFailureAt":null}')).toBeNull();
        expect(parsePinAttempts('{"failures":"3","lastFailureAt":null}')).toBeNull();
        expect(parsePinAttempts('garbage')).toBeNull();
    });
});

describe('repository', () => {
    const createStorage = () => {
        const map = new Map<string, string>();
        const storage: AppLockPreferenceStorage = {
            getItemAsync: jest.fn(async key => map.get(key) ?? null),
            setItemAsync: jest.fn(async (key, value) => {
                map.set(key, value);
            }),
            deleteItemAsync: jest.fn(async key => {
                map.delete(key);
            }),
        };
        return { map, storage };
    };

    it('round-trips the record and reports absence as null', async () => {
        const { storage } = createStorage();
        const repository = createAppLockPinRepository(storage);
        await expect(repository.readRecord()).resolves.toEqual({ ok: true, record: null });
        const record = await createPinRecord('281459', realCrypto());
        await expect(repository.writeRecord(record)).resolves.toEqual({ ok: true });
        await expect(repository.readRecord()).resolves.toEqual({ ok: true, record });
        await expect(repository.deleteRecord()).resolves.toEqual({ ok: true });
        await expect(repository.readRecord()).resolves.toEqual({ ok: true, record: null });
    });

    it('reports a corrupt record as invalid-value, not as absent', async () => {
        const { map, storage } = createStorage();
        map.set(APP_LOCK_PIN_RECORD_KEY, '{"v":1}');
        const repository = createAppLockPinRepository(storage);
        await expect(repository.readRecord()).resolves.toEqual({
            ok: false,
            reason: 'invalid-value',
        });
    });

    it('treats missing attempts as a clear counter and round-trips writes', async () => {
        const { storage } = createStorage();
        const repository = createAppLockPinRepository(storage);
        await expect(repository.readAttempts()).resolves.toEqual({
            ok: true,
            attempts: CLEAR_PIN_ATTEMPTS,
            source: 'missing',
        });
        await repository.writeAttempts({ failures: 7, lastFailureAt: 123 });
        await expect(repository.readAttempts()).resolves.toEqual({
            ok: true,
            attempts: { failures: 7, lastFailureAt: 123 },
            source: 'stored',
        });
    });

    it('reports corrupt attempts as invalid-value', async () => {
        const { map, storage } = createStorage();
        map.set(APP_LOCK_PIN_ATTEMPTS_KEY, 'garbage');
        const repository = createAppLockPinRepository(storage);
        await expect(repository.readAttempts()).resolves.toEqual({
            ok: false,
            reason: 'invalid-value',
        });
    });

    it('maps storage throws to read/write/delete errors', async () => {
        const failing: AppLockPreferenceStorage = {
            getItemAsync: async () => {
                throw new Error('nope');
            },
            setItemAsync: async () => {
                throw new Error('nope');
            },
            deleteItemAsync: async () => {
                throw new Error('nope');
            },
        };
        const repository = createAppLockPinRepository(failing);
        await expect(repository.readRecord()).resolves.toEqual({
            ok: false,
            reason: 'read-error',
        });
        await expect(repository.readAttempts()).resolves.toEqual({
            ok: false,
            reason: 'read-error',
        });
        await expect(
            repository.writeRecord(await createPinRecord('281459', realCrypto()))
        ).resolves.toEqual({ ok: false, reason: 'write-error' });
        await expect(repository.writeAttempts(CLEAR_PIN_ATTEMPTS)).resolves.toEqual({
            ok: false,
            reason: 'write-error',
        });
        await expect(repository.deleteRecord()).resolves.toEqual({
            ok: false,
            reason: 'delete-error',
        });
        await expect(repository.deleteAttempts()).resolves.toEqual({
            ok: false,
            reason: 'delete-error',
        });
    });
});
