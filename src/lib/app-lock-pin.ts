/**
 * The wallet PIN behind App Lock: a six-digit secret only this app knows.
 *
 * Only a PBKDF2-SHA256 hash of the PIN is ever stored (600 000 rounds, 16-byte
 * random salt), next to a failed-attempt counter, both in SecureStore with
 * WHEN_UNLOCKED_THIS_DEVICE_ONLY — deliberately WITHOUT the AsyncStorage
 * fallback of `secure-storage.ts`: a PIN hash or attempt counter must never
 * land in a backup-able plain store (`app-lock-pin-hygiene.test.ts` pins this).
 *
 * The counter is the real protection: a six-digit space is 10^6, so the KDF
 * alone cannot resist an offline guess — what resists an online one is the
 * escalating wait schedule and the hard ceiling of MAX_PIN_FAILURES, after
 * which only "Forgot PIN?" (a full wallet reset) remains. The ceiling is what
 * makes the schedule clock-proof: winding the clock FORWARD skips a wait tier,
 * but never buys more than the ceiling's worth of guesses; winding it BACK
 * restarts the current wait (`computePinLockout`). Callers increment the
 * counter BEFORE verifying, so killing the app mid-verification cannot refund
 * an attempt.
 *
 * Nothing in this module logs or forwards record/attempt/digit material —
 * production Sentry attaches console output to events, and a leaked salt+hash
 * of a 10^6-space PIN cracks in minutes.
 */

// Same base64 the backup format uses (wallet-backup.ts) — Hermes has no btoa/atob.
import { base64Decode, base64Encode, base64Validate } from '@polkadot/util-crypto';
import type { AppLockPreferenceStorage } from './app-lock-preference';

export const APP_LOCK_PIN_RECORD_KEY = 'app_lock_pin_v1';
export const APP_LOCK_PIN_ATTEMPTS_KEY = 'app_lock_pin_attempts_v1';

export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 8;
export const PIN_KDF_ITERATIONS = 600_000;
export const PIN_SALT_LENGTH = 16;
export const PIN_HASH_LENGTH = 32;
/** After this many consecutive failures, entry stops: only "Forgot PIN?" remains. */
export const MAX_PIN_FAILURES = 20;

export interface AppLockPinRecord {
    v: 1;
    kdf: 'pbkdf2-sha256';
    iterations: number;
    /** 4–8; the unlock surfaces draw exactly this many slots and auto-submit. */
    length: number;
    /** base64, PIN_SALT_LENGTH bytes */
    salt: string;
    /** base64, PIN_HASH_LENGTH bytes */
    hash: string;
}

export interface AppLockPinAttempts {
    failures: number;
    /** Epoch ms of the most recent failure, or null when the counter is clear. */
    lastFailureAt: number | null;
}

export const CLEAR_PIN_ATTEMPTS: AppLockPinAttempts = Object.freeze({
    failures: 0,
    lastFailureAt: null,
});

/**
 * What a corrupt or unreadable counter becomes: the 60-minute tier, never a
 * fresh counter — corruption must not hand out free attempts. The caller
 * persists this substitute ONCE (re-stamping `now` on every read would make a
 * lockout that never counts down).
 */
export function failClosedPinAttempts(now: number): AppLockPinAttempts {
    return { failures: 9, lastFailureAt: now };
}

// ─── Format & blocklist ──────────────────────────────────────

const PIN_FORMAT = /^\d{4,8}$/;

export function isValidPinFormat(pin: string): boolean {
    return PIN_FORMAT.test(pin);
}

/**
 * PINs common enough that an attacker tries them first (NIST 800-63B asks for
 * a blocklist). All-same and stepwise runs are generated; the literal list is
 * the usual top of leaked-PIN tables. Pinned by `app-lock-pin.test.ts`.
 */
export const COMMON_PINS: readonly string[] = Object.freeze([
    // 4 digits (repeated blocks and runs are caught structurally)
    '2580',
    '0852',
    '1004',
    '2468',
    '1357',
    '0007',
    '1122',
    '7788',
    // 6 digits
    '112233',
    '123321',
    '159753',
    '112112',
    '520520',
    '789456',
    '147258',
    '258369',
    '696969',
    '100000',
    '786786',
    '201314',
    '147852',
    '456123',
    '159357',
    // 8 digits
    '11223344',
    '12344321',
    '13572468',
]);

export function isWeakPin(pin: string): boolean {
    if (!isValidPinFormat(pin)) return true;
    // A PIN that is one short block repeated — 1111, 1212, 123123, 12341234 —
    // is the first thing tried after the owner's birthday.
    for (let block = 1; block <= pin.length / 2; block += 1) {
        if (pin.length % block === 0 && pin === pin.slice(0, block).repeat(pin.length / block)) {
            return true;
        }
    }
    let ascending = true;
    let descending = true;
    for (let index = 1; index < pin.length; index += 1) {
        const step = pin.charCodeAt(index) - pin.charCodeAt(index - 1);
        if (step !== 1) ascending = false;
        if (step !== -1) descending = false;
    }
    if (ascending || descending) return true;
    // Year- and date-shaped PINs top every leaked distribution: years as
    // 4-digit PINs, year-led YYYYMM as 6, full YYYYMMDD as 8.
    if (/^(19|20)\d{2}$/.test(pin)) return true;
    if (/^(19|20)\d{4}$/.test(pin)) return true;
    if (/^(19|20)\d{6}$/.test(pin)) return true;
    return COMMON_PINS.includes(pin);
}

// ─── Lockout schedule ────────────────────────────────────────

const MINUTE_MS = 60_000;

/** Wait imposed AFTER the given number of consecutive failures. */
export function lockoutWaitMs(failures: number): number {
    if (failures < 5) return 0;
    if (failures === 5) return MINUTE_MS;
    if (failures === 6) return 5 * MINUTE_MS;
    if (failures <= 8) return 15 * MINUTE_MS;
    return 60 * MINUTE_MS;
}

export interface PinLockoutStatus {
    /** The ceiling is reached: no wait ends this, only "Forgot PIN?". */
    exhausted: boolean;
    lockedOut: boolean;
    remainingMs: number;
    /**
     * Non-null when the clock ran backwards past `lastFailureAt`: the wait
     * restarts from `now`, and the caller persists this normalized stamp so
     * the restart survives a relaunch.
     */
    normalizedLastFailureAt: number | null;
}

export function computePinLockout(attempts: AppLockPinAttempts, now: number): PinLockoutStatus {
    if (attempts.failures >= MAX_PIN_FAILURES) {
        return { exhausted: true, lockedOut: true, remainingMs: 0, normalizedLastFailureAt: null };
    }
    const wait = lockoutWaitMs(attempts.failures);
    if (wait === 0 || attempts.lastFailureAt === null) {
        return {
            exhausted: false,
            lockedOut: false,
            remainingMs: 0,
            normalizedLastFailureAt: null,
        };
    }
    if (now < attempts.lastFailureAt) {
        // Clock rollback: restart the full wait from the earlier "now".
        return {
            exhausted: false,
            lockedOut: true,
            remainingMs: wait,
            normalizedLastFailureAt: now,
        };
    }
    const remaining = attempts.lastFailureAt + wait - now;
    return {
        exhausted: false,
        lockedOut: remaining > 0,
        remainingMs: Math.max(0, remaining),
        normalizedLastFailureAt: null,
    };
}

// One voice for every PIN surface: the lock screen and the fresh-auth
// overlay must announce the same wait for the same counter.
export const PIN_EXHAUSTED_MESSAGE =
    "No attempts left. Lock the app and use 'Forgot PIN?' to reset.";

export function describePinWait(remainingMs: number): string {
    const minutes = Math.ceil(remainingMs / MINUTE_MS);
    return minutes <= 1 ? 'Try again in 1 minute.' : `Try again in ${minutes} minutes.`;
}

// ─── Record creation & verification ──────────────────────────

export interface PinCryptoDependencies {
    derive(
        password: Uint8Array,
        salt: Uint8Array,
        iterations: number,
        keyLength: number
    ): Promise<Uint8Array>;
    randomBytes(length: number): Uint8Array;
}

/** No early exit: the loop touches every byte whatever the inputs. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    let difference = 0;
    for (let index = 0; index < a.length; index += 1) {
        difference |= a[index] ^ b[index];
    }
    return difference === 0;
}

const encodePinBytes = (pin: string): Uint8Array => {
    const bytes = new Uint8Array(pin.length);
    for (let index = 0; index < pin.length; index += 1) {
        bytes[index] = pin.charCodeAt(index);
    }
    return bytes;
};

function bytesToBase64(bytes: Uint8Array): string {
    return base64Encode(bytes);
}

function base64ToBytes(value: string): Uint8Array | null {
    try {
        base64Validate(value);
        return base64Decode(value);
    } catch {
        return null;
    }
}

export async function createPinRecord(
    pin: string,
    crypto: PinCryptoDependencies
): Promise<AppLockPinRecord> {
    if (!isValidPinFormat(pin)) {
        throw new Error('PIN must be 4 to 8 digits');
    }
    const salt = crypto.randomBytes(PIN_SALT_LENGTH);
    const hash = await crypto.derive(
        encodePinBytes(pin),
        salt,
        PIN_KDF_ITERATIONS,
        PIN_HASH_LENGTH
    );
    return {
        v: 1,
        kdf: 'pbkdf2-sha256',
        iterations: PIN_KDF_ITERATIONS,
        length: pin.length,
        salt: bytesToBase64(salt),
        hash: bytesToBase64(hash),
    };
}

export async function verifyPinAgainstRecord(
    pin: string,
    record: AppLockPinRecord,
    crypto: PinCryptoDependencies
): Promise<boolean> {
    if (!isValidPinFormat(pin)) return false;
    const salt = base64ToBytes(record.salt);
    const expected = base64ToBytes(record.hash);
    if (!salt || !expected) return false;
    const derived = await crypto.derive(
        encodePinBytes(pin),
        salt,
        record.iterations,
        expected.length
    );
    return constantTimeEqual(derived, expected);
}

// ─── Parsing ─────────────────────────────────────────────────

export function parsePinRecord(raw: string): AppLockPinRecord | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (typeof parsed !== 'object' || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (record.v !== 1 || record.kdf !== 'pbkdf2-sha256') return null;
    if (
        typeof record.iterations !== 'number' ||
        !Number.isInteger(record.iterations) ||
        record.iterations < 1
    ) {
        return null;
    }
    if (
        typeof record.length !== 'number' ||
        !Number.isInteger(record.length) ||
        record.length < PIN_MIN_LENGTH ||
        record.length > PIN_MAX_LENGTH
    ) {
        return null;
    }
    if (typeof record.salt !== 'string' || typeof record.hash !== 'string') return null;
    if (base64ToBytes(record.salt) === null || base64ToBytes(record.hash) === null) return null;
    return {
        v: 1,
        kdf: 'pbkdf2-sha256',
        iterations: record.iterations,
        length: record.length,
        salt: record.salt,
        hash: record.hash,
    };
}

export function parsePinAttempts(raw: string): AppLockPinAttempts | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (typeof parsed !== 'object' || parsed === null) return null;
    const attempts = parsed as Record<string, unknown>;
    if (
        typeof attempts.failures !== 'number' ||
        !Number.isInteger(attempts.failures) ||
        attempts.failures < 0
    ) {
        return null;
    }
    if (attempts.lastFailureAt !== null && typeof attempts.lastFailureAt !== 'number') {
        return null;
    }
    return { failures: attempts.failures, lastFailureAt: attempts.lastFailureAt as number | null };
}

// ─── Repository ──────────────────────────────────────────────

export type PinRecordReadResult =
    | { ok: true; record: AppLockPinRecord | null }
    | { ok: false; reason: 'invalid-value' | 'read-error' };
export type PinAttemptsReadResult =
    | { ok: true; attempts: AppLockPinAttempts; source: 'missing' | 'stored' }
    | { ok: false; reason: 'invalid-value' | 'read-error' };
export type PinWriteResult = { ok: true } | { ok: false; reason: 'write-error' };
export type PinDeleteResult = { ok: true } | { ok: false; reason: 'delete-error' };

export interface AppLockPinRepository {
    readRecord(): Promise<PinRecordReadResult>;
    writeRecord(record: AppLockPinRecord): Promise<PinWriteResult>;
    deleteRecord(): Promise<PinDeleteResult>;
    readAttempts(): Promise<PinAttemptsReadResult>;
    writeAttempts(attempts: AppLockPinAttempts): Promise<PinWriteResult>;
    deleteAttempts(): Promise<PinDeleteResult>;
}

export function createAppLockPinRepository(
    storage: AppLockPreferenceStorage
): AppLockPinRepository {
    return {
        async readRecord() {
            try {
                const raw = await storage.getItemAsync(APP_LOCK_PIN_RECORD_KEY);
                if (raw === null) return { ok: true, record: null };
                const record = parsePinRecord(raw);
                if (record === null) return { ok: false, reason: 'invalid-value' };
                return { ok: true, record };
            } catch {
                return { ok: false, reason: 'read-error' };
            }
        },

        async writeRecord(record) {
            try {
                await storage.setItemAsync(APP_LOCK_PIN_RECORD_KEY, JSON.stringify(record));
                return { ok: true };
            } catch {
                return { ok: false, reason: 'write-error' };
            }
        },

        async deleteRecord() {
            try {
                await storage.deleteItemAsync(APP_LOCK_PIN_RECORD_KEY);
                return { ok: true };
            } catch {
                return { ok: false, reason: 'delete-error' };
            }
        },

        async readAttempts() {
            try {
                const raw = await storage.getItemAsync(APP_LOCK_PIN_ATTEMPTS_KEY);
                if (raw === null) {
                    return { ok: true, attempts: CLEAR_PIN_ATTEMPTS, source: 'missing' };
                }
                const attempts = parsePinAttempts(raw);
                if (attempts === null) return { ok: false, reason: 'invalid-value' };
                return { ok: true, attempts, source: 'stored' };
            } catch {
                return { ok: false, reason: 'read-error' };
            }
        },

        async writeAttempts(attempts) {
            try {
                await storage.setItemAsync(APP_LOCK_PIN_ATTEMPTS_KEY, JSON.stringify(attempts));
                return { ok: true };
            } catch {
                return { ok: false, reason: 'write-error' };
            }
        },

        async deleteAttempts() {
            try {
                await storage.deleteItemAsync(APP_LOCK_PIN_ATTEMPTS_KEY);
                return { ok: true };
            } catch {
                return { ok: false, reason: 'delete-error' };
            }
        },
    };
}

// ─── Production bindings ─────────────────────────────────────

const secureStoreStorage: AppLockPreferenceStorage = {
    async getItemAsync(key) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        return SecureStore.getItemAsync(key);
    },

    async setItemAsync(key, value) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        await SecureStore.setItemAsync(key, value, {
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
    },

    async deleteItemAsync(key) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        await SecureStore.deleteItemAsync(key);
    },
};

export const appLockPinRepository = createAppLockPinRepository(secureStoreStorage);

export const appLockPinCrypto: PinCryptoDependencies = {
    derive(password, salt, iterations, keyLength) {
        const { derivePbkdf2Sha256 } = require('./pbkdf2') as typeof import('./pbkdf2');
        return derivePbkdf2Sha256(password, salt, iterations, keyLength);
    },
    randomBytes(length) {
        const bytes = new Uint8Array(length);
        crypto.getRandomValues(bytes);
        return bytes;
    },
};
