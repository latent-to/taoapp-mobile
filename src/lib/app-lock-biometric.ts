/**
 * Result-bound biometric unlock: a random token that the OS releases only to
 * the biometric set it was written under.
 *
 * The token lives in SecureStore with `requireAuthentication` — on iOS that is
 * a Keychain item behind `.biometryCurrentSet`, on Android a Keystore key with
 * user authentication required. "Face ID passed" is not a boolean from a
 * dialog: it is the fact that this read returned the token. Adding a face or
 * finger to the device invalidates the item, and that is the feature — the
 * app then falls back to the wallet PIN and biometric unlock stays off until
 * the person re-enables it in Settings (never silently re-enrolled: a silent
 * re-enroll would bind whatever faces the device holds by then, a thief's
 * included).
 *
 * A plain marker key says "biometric unlock is enabled" so that hydration can
 * answer without touching the protected item — a protected read would show a
 * system prompt. The marker is bookkeeping, not a security control.
 *
 * Write order matters on iOS: writing over an existing protected item goes
 * through SecItemUpdate, which prompts; a fresh SecItemAdd does not. So
 * `enroll` always deletes before it writes (deletes never prompt), and
 * `remove` clears the marker first so a half-finished removal reads as "off".
 *
 * On Android the WRITE itself shows a BiometricPrompt and requires the app to
 * be foregrounded — callers only enroll from explicit, labelled UI steps.
 *
 * Simulators: iOS protected reads succeed without prompting; Android emulators
 * without enrolled biometrics throw on key creation (enroll fails, non-fatal).
 * Both are acceptable in development — do not "fix" this with AsyncStorage.
 *
 * Nothing here logs: production Sentry ships console output.
 */

import { Platform } from 'react-native';
import type { AppLockPreferenceStorage } from './app-lock-preference';
import type { AppLockAuthenticationPrompt } from './app-lock-authentication';

export const APP_LOCK_BIOMETRIC_TOKEN_KEY = 'app_lock_biometric_token_v1';
export const APP_LOCK_BIOMETRIC_MARKER_KEY = 'app_lock_biometric_marker_v1';

const TOKEN_LENGTH = 32;
const MARKER_VALUE = JSON.stringify({ v: 1 });

export type BiometricMarkerState = 'enrolled' | 'absent';

export type BiometricEnrollResult =
    { ok: true } | { ok: false; reason: 'cancelled' | 'unavailable' | 'write-error' };
export type BiometricAuthResult =
    { ok: true } | { ok: false; reason: 'cancelled' | 'invalidated' | 'unavailable' | 'failed' };
export type BiometricRemoveResult = { ok: true } | { ok: false; reason: 'delete-error' };

export interface AppLockBiometricTokenClient {
    /** Marker only — never the protected item, so this can never prompt. */
    isEnrolled(): Promise<boolean>;
    /**
     * Whether `enroll` itself runs the system biometric prompt. Android's
     * protected write authenticates its cipher (the prompt IS the write);
     * iOS guards reads only — a fresh SecItemAdd never prompts — so there
     * the controller must raise its own gate before enrolling.
     */
    enrollShowsSystemPrompt: boolean;
    /** Shows a system prompt on Android (the protected write authenticates). */
    enroll(): Promise<BiometricEnrollResult>;
    /** The biometric challenge itself: reading the token back. */
    authenticate(prompt: AppLockAuthenticationPrompt): Promise<BiometricAuthResult>;
    remove(): Promise<BiometricRemoveResult>;
}

export interface ProtectedTokenStorage {
    getItemAsync(key: string, prompt: AppLockAuthenticationPrompt): Promise<string | null>;
    setItemAsync(key: string, value: string): Promise<void>;
    deleteItemAsync(key: string): Promise<void>;
}

/**
 * Conservative substring mapping over the native error message. The exact
 * strings differ per platform and OS release (device spike pins the known
 * ones); anything unrecognized is `failed`, which the callers treat as "fall
 * back to the PIN" — a misclassification can never skip a challenge.
 */
export function mapBiometricError(
    message: string
): Exclude<BiometricAuthResult, { ok: true }>['reason'] {
    const normalized = message.toLowerCase();
    if (normalized.includes('cancel')) return 'cancelled';
    if (
        normalized.includes('invalidat') ||
        normalized.includes('keypermanentlyinvalidated') ||
        normalized.includes('biometry has changed') ||
        normalized.includes('not be authenticated') // iOS: item no longer satisfies its ACL
    ) {
        return 'invalidated';
    }
    if (
        normalized.includes('not available') ||
        normalized.includes('unavailable') ||
        normalized.includes('no hardware') ||
        normalized.includes('not enrolled') ||
        normalized.includes('not in the foreground')
    ) {
        return 'unavailable';
    }
    return 'failed';
}

export function createAppLockBiometricTokenClient(dependencies: {
    protectedStorage: ProtectedTokenStorage;
    plainStorage: AppLockPreferenceStorage;
    randomBytes(length: number): Uint8Array;
    /** See `AppLockBiometricTokenClient.enrollShowsSystemPrompt`. */
    enrollShowsSystemPrompt: boolean;
}): AppLockBiometricTokenClient {
    const { protectedStorage, plainStorage, randomBytes, enrollShowsSystemPrompt } = dependencies;

    return {
        enrollShowsSystemPrompt,

        async isEnrolled() {
            try {
                return (await plainStorage.getItemAsync(APP_LOCK_BIOMETRIC_MARKER_KEY)) !== null;
            } catch {
                return false;
            }
        },

        async enroll() {
            const token = Array.from(randomBytes(TOKEN_LENGTH), byte =>
                byte.toString(16).padStart(2, '0')
            ).join('');
            try {
                // Delete first: a fresh SecItemAdd never prompts on iOS, while
                // overwriting an existing item would (SecItemUpdate).
                await protectedStorage.deleteItemAsync(APP_LOCK_BIOMETRIC_TOKEN_KEY);
                await protectedStorage.setItemAsync(APP_LOCK_BIOMETRIC_TOKEN_KEY, token);
            } catch (cause) {
                const reason = mapBiometricError(cause instanceof Error ? cause.message : '');
                return {
                    ok: false,
                    reason:
                        reason === 'cancelled'
                            ? 'cancelled'
                            : reason === 'unavailable'
                              ? 'unavailable'
                              : 'write-error',
                };
            }
            try {
                // Token before marker: a crash between the two reads as "off",
                // never as "on without a token".
                await plainStorage.setItemAsync(APP_LOCK_BIOMETRIC_MARKER_KEY, MARKER_VALUE);
            } catch {
                return { ok: false, reason: 'write-error' };
            }
            return { ok: true };
        },

        async authenticate(prompt) {
            let value: string | null;
            try {
                value = await protectedStorage.getItemAsync(APP_LOCK_BIOMETRIC_TOKEN_KEY, prompt);
            } catch (cause) {
                return {
                    ok: false,
                    reason: mapBiometricError(cause instanceof Error ? cause.message : ''),
                };
            }
            // The marker said "enrolled" but the item is gone: the OS dropped it
            // when the biometric set changed.
            if (value === null) return { ok: false, reason: 'invalidated' };
            return { ok: true };
        },

        async remove() {
            try {
                // Marker first: a half-finished removal must read as "off".
                await plainStorage.deleteItemAsync(APP_LOCK_BIOMETRIC_MARKER_KEY);
                await protectedStorage.deleteItemAsync(APP_LOCK_BIOMETRIC_TOKEN_KEY);
                return { ok: true };
            } catch {
                return { ok: false, reason: 'delete-error' };
            }
        },
    };
}

// ─── Production bindings ─────────────────────────────────────

const protectedSecureStore: ProtectedTokenStorage = {
    async getItemAsync(key, prompt) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        return SecureStore.getItemAsync(key, {
            requireAuthentication: true,
            authenticationPrompt: prompt.message,
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
    },

    async setItemAsync(key, value) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        await SecureStore.setItemAsync(key, value, {
            requireAuthentication: true,
            authenticationPrompt: 'Enable biometric unlock',
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
    },

    async deleteItemAsync(key) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        await SecureStore.deleteItemAsync(key);
    },
};

const plainSecureStore: AppLockPreferenceStorage = {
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

export const appLockBiometricTokenClient = createAppLockBiometricTokenClient({
    protectedStorage: protectedSecureStore,
    plainStorage: plainSecureStore,
    randomBytes(length) {
        const bytes = new Uint8Array(length);
        crypto.getRandomValues(bytes);
        return bytes;
    },
    // Android authenticates the protected write's cipher (BiometricPrompt on
    // the write itself); iOS keychain guards reads only.
    enrollShowsSystemPrompt: Platform.OS === 'android',
});
