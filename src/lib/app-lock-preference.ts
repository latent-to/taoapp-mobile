export const APP_LOCK_PREFERENCE_KEY = 'app_lock_v1';

export type AppLockPolicy = 'enabled' | 'disabled';

export type AppLockPreferenceReadResult =
    | { ok: true; policy: AppLockPolicy; source: 'missing' | 'stored' }
    | { ok: false; reason: 'invalid-value' | 'read-error' };

export type AppLockPreferenceWriteResult = { ok: true } | { ok: false; reason: 'write-error' };
export type AppLockPreferenceResetResult = { ok: true } | { ok: false; reason: 'reset-error' };

export interface AppLockPreferenceStorage {
    getItemAsync(key: string): Promise<string | null>;
    setItemAsync(key: string, value: string): Promise<void>;
    deleteItemAsync(key: string): Promise<void>;
}

export interface AppLockPreferenceRepository {
    read(): Promise<AppLockPreferenceReadResult>;
    write(policy: AppLockPolicy): Promise<AppLockPreferenceWriteResult>;
    reset(): Promise<AppLockPreferenceResetResult>;
}

export function createAppLockPreferenceRepository(
    storage: AppLockPreferenceStorage
): AppLockPreferenceRepository {
    return {
        async read() {
            try {
                const value = await storage.getItemAsync(APP_LOCK_PREFERENCE_KEY);
                if (value === null) {
                    return { ok: true, policy: 'disabled', source: 'missing' };
                }
                if (value === 'enabled' || value === 'disabled') {
                    return { ok: true, policy: value, source: 'stored' };
                }
                return { ok: false, reason: 'invalid-value' };
            } catch {
                return { ok: false, reason: 'read-error' };
            }
        },

        async write(policy) {
            try {
                await storage.setItemAsync(APP_LOCK_PREFERENCE_KEY, policy);
                return { ok: true };
            } catch {
                return { ok: false, reason: 'write-error' };
            }
        },

        async reset() {
            try {
                await storage.deleteItemAsync(APP_LOCK_PREFERENCE_KEY);
                return { ok: true };
            } catch {
                return { ok: false, reason: 'reset-error' };
            }
        },
    };
}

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

export const appLockPreferenceRepository = createAppLockPreferenceRepository(secureStoreStorage);

// ─── App Lock sub-settings ───────────────────────────────────
//
// Two booleans that only mean anything while App Lock (PIN) is enabled. They
// live in the same SecureStore as the policy flag, behind the same preference-
// store discipline every rendered setting uses. Missing or corrupt reads fall
// back to `false` — the safe direction for both.

import { createPreferenceStore } from './preference-store';

export const APP_LOCK_ALLOW_PASSCODE_KEY = 'app_lock_allow_passcode_v1';
export const APP_LOCK_CONFIRM_TX_KEY = 'app_lock_confirm_tx_v1';

function createSecureBooleanStore(key: string, onReadError: boolean | null) {
    return createPreferenceStore<boolean>({
        read: async () => {
            try {
                const stored = await secureStoreStorage.getItemAsync(key);
                if (stored === 'true') return true;
                if (stored === 'false') return false;
                return null;
            } catch {
                return onReadError;
            }
        },
        write: value => secureStoreStorage.setItemAsync(key, value ? 'true' : 'false'),
        fallback: false,
    });
}

/**
 * Lets the system sheet fall back to the device passcode (Face ID
 * sub-setting). A read error falls back to false — the stricter direction.
 */
export const allowDevicePasscodeStore = createSecureBooleanStore(APP_LOCK_ALLOW_PASSCODE_KEY, null);

/**
 * Asks for a fresh Face ID / PIN confirmation right before signing. A read
 * ERROR (not a missing value) answers true: for this key the safe direction
 * is to confirm, not to skip the confirmation.
 */
export const confirmTransactionsStore = createSecureBooleanStore(APP_LOCK_CONFIRM_TX_KEY, true);

/**
 * Retires both sub-settings: the lock turned off, or the wallet reset.
 *
 * Through the stores first — cache and disk move together, so every live
 * consumer (the unlock split, the signing chokepoint, the settings rows)
 * sees the retirement in the same frame, with no reload between. `set`
 * resolves only once its write landed, so the key deletions that follow
 * cannot race a queued write back onto the keychain.
 */
export async function deleteAppLockSubSettings(): Promise<void> {
    await Promise.all([allowDevicePasscodeStore.set(false), confirmTransactionsStore.set(false)]);
    await secureStoreStorage.deleteItemAsync(APP_LOCK_ALLOW_PASSCODE_KEY);
    await secureStoreStorage.deleteItemAsync(APP_LOCK_CONFIRM_TX_KEY);
}
