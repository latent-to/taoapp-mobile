/**
 * What this phone calls its biometrics, for every App Lock surface.
 *
 * "Face ID" is only true on a Face ID iPhone: a Touch ID iPhone has a
 * fingerprint, and Android names its sensors in plain words. The label is read
 * once from the hardware and shared — the lock screen mounts outside every
 * provider, so this is a module store, not a context.
 *
 * iOS names are product names and keep their capitals; Android's are ordinary
 * words, lower-case inside a sentence (`capitalized` starts one).
 */
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

const FINGERPRINT = 1;
const FACIAL_RECOGNITION = 2;

/**
 * A plain noun, so every sentence can carry any of them: "Unlock with X",
 * "Use X", "X can answer…". On Android a fingerprint sensor is named whenever
 * one exists: App Lock accepts strong biometrics only, most phones' face
 * unlock is the weak kind, and where face is strong too the fingerprint still
 * works — so "fingerprint" is never a false promise. Without one, the general
 * word.
 */
export function resolveBiometricLabel(platform: string, types: readonly number[]): string {
    if (platform === 'ios') {
        return types.includes(FINGERPRINT) && !types.includes(FACIAL_RECOGNITION)
            ? 'Touch ID'
            : 'Face ID';
    }
    return types.includes(FINGERPRINT) ? 'fingerprint' : 'biometrics';
}

export function capitalized(label: string): string {
    return label.charAt(0).toUpperCase() + label.slice(1);
}

let label = resolveBiometricLabel(Platform.OS, []);
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load(): void {
    if (loading) return;
    loading = (async () => {
        try {
            const { requireOptionalNativeModule } =
                require('expo-modules-core') as typeof import('expo-modules-core');
            if (!requireOptionalNativeModule('ExpoLocalAuthentication')) return;
            const LocalAuthentication =
                require('expo-local-authentication') as typeof import('expo-local-authentication');
            const resolved = resolveBiometricLabel(
                Platform.OS,
                await LocalAuthentication.supportedAuthenticationTypesAsync()
            );
            if (resolved === label) return;
            label = resolved;
            listeners.forEach(listener => listener());
        } catch {
            // The platform default stands.
        }
    })();
}

/** The label as known right now, for code outside React (a system prompt's title). */
export function getBiometricLabel(): string {
    load();
    return label;
}

/** The live label for rendering. */
export function useBiometricLabel(): string {
    useEffect(load, []);
    return useSyncExternalStore(
        listener => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        () => label
    );
}
