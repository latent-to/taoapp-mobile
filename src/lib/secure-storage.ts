/**
 * Secure Storage Utility
 *
 * Shared abstraction over expo-secure-store with automatic fallback to
 * AsyncStorage on simulators/emulators where SecureStore is unavailable.
 *
 * Real Devices (Production):
 * - iOS: Keychain Services (hardware-backed encryption)
 * - Android: Android Keystore + EncryptedSharedPreferences
 *
 * Simulators/Emulators (Development):
 * - Falls back to AsyncStorage (SecureStore doesn't work on simulators)
 *
 * Each caller provides a `secureKey` (for SecureStore on real devices) and a
 * `fallbackKey` (for AsyncStorage on simulators). The two keys differ because
 * SecureStore keys cannot start with `@`, while AsyncStorage keys conventionally do.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { isPhysicalDevice } from '@/src/lib/environment';

// ─── Runtime Detection ───────────────────────────────────────

/**
 * Determines whether to use SecureStore or AsyncStorage based on runtime environment.
 * SecureStore works on real devices only — not on simulators/emulators or Expo Go.
 */
export const useSecureStore: boolean = isPhysicalDevice;

// ─── Public API ──────────────────────────────────────────────

/**
 * Store a value in secure storage.
 *
 * Uses SecureStore with WHEN_UNLOCKED_THIS_DEVICE_ONLY on real devices,
 * falls back to AsyncStorage on simulators.
 *
 * @param secureKey   - Key for SecureStore (real devices)
 * @param fallbackKey - Key for AsyncStorage (simulators)
 * @param value       - String value to store
 */
export async function secureSetItem(
    secureKey: string,
    fallbackKey: string,
    value: string
): Promise<void> {
    if (useSecureStore) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        await SecureStore.setItemAsync(secureKey, value, {
            keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
    } else {
        await AsyncStorage.setItem(fallbackKey, value);
    }
}

/**
 * Retrieve a value from secure storage.
 *
 * Tries the primary backend first (SecureStore on real devices, AsyncStorage
 * on simulators/Expo Go). If the primary returns null, falls back to the
 * other backend so that data written in a different build environment
 * (e.g. dev build → Expo Go or vice-versa) is still accessible.
 *
 * @param secureKey   - Key for SecureStore (real devices)
 * @param fallbackKey - Key for AsyncStorage (simulators)
 * @returns The stored string, or null if not found
 */
export async function secureGetItem(
    secureKey: string,
    fallbackKey: string
): Promise<string | null> {
    if (useSecureStore) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        const value = await SecureStore.getItemAsync(secureKey);
        if (value !== null) return value;
        return await AsyncStorage.getItem(fallbackKey);
    } else {
        const value = await AsyncStorage.getItem(fallbackKey);
        if (value !== null) return value;
        return null;
    }
}

/**
 * Delete a value from secure storage.
 *
 * Removes from BOTH backends to match secureGetItem's cross-environment
 * fallback behavior. This ensures deleted data (mnemonics, auth tokens)
 * cannot resurface when switching between dev builds and Expo Go.
 *
 * @param secureKey   - Key for SecureStore (real devices)
 * @param fallbackKey - Key for AsyncStorage (simulators)
 */
export async function secureRemoveItem(secureKey: string, fallbackKey: string): Promise<void> {
    await AsyncStorage.removeItem(fallbackKey);

    // On a physical device the Keychain/Keystore copy is authoritative. A failed
    // deletion must reach the caller; otherwise a destructive reset could report
    // success while the secret remains recoverable after reinstalling the app.
    if (useSecureStore) {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        await SecureStore.deleteItemAsync(secureKey);
        return;
    }

    // Development builds can leave a SecureStore copy behind when switching from
    // a physical runtime. Try to remove it, but simulators and Expo Go may not
    // provide the native module at all.
    try {
        const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
        await SecureStore.deleteItemAsync(secureKey);
    } catch {
        // SecureStore unavailable — ignore
    }
}
