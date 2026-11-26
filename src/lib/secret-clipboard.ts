/**
 * Everything a secret does with the clipboard, in one place: the write, the
 * warning that follows it, and the auto-clear setting.
 *
 * Where the native module is present, the write is marked the way the OS wants secrets marked: Android hides the copy
 * preview and keeps honoring keyboards (Gboard) from saving it to clipboard
 * history; iOS keeps it off Universal Clipboard and — when the auto-clear
 * setting says so — hands the OS an expiration date, so the copy erases
 * itself even if the app is long dead by then. A client without the module
 * falls back to a plain copy.
 *
 * Clearing beyond that stays the person's act — the warning's "Clear now" is
 * the only clear that works unconditionally, because a timer's main scenario
 * (paste into another app) requires backgrounding, where a wipe is neither
 * possible nor safe.
 */
import { Alert, Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { optionalNativeModule } from '@/src/lib/native-module';
import { createPreferenceStore, usePreference } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

const AUTO_CLEAR_KEY = 'clipboard_autoclear_v1';

/**
 * The one list both the setting screen and the validation read — adding a
 * duration is adding a row here, nowhere else. iOS-only: Android has no
 * per-clip expiration API.
 */
export const CLIPBOARD_AUTO_CLEAR_OPTIONS = [
    { value: 0, label: 'Off' },
    { value: 60, label: '1 min' },
    { value: 300, label: '5 min' },
] as const;

/** Seconds until iOS erases a copied secret; 0 means never. */
export type ClipboardAutoClear = (typeof CLIPBOARD_AUTO_CLEAR_OPTIONS)[number]['value'];

export const clipboardAutoClearStore = createPreferenceStore<ClipboardAutoClear>({
    read: async () => {
        const stored = await getData<number>(AUTO_CLEAR_KEY);
        const known = CLIPBOARD_AUTO_CLEAR_OPTIONS.find(option => option.value === stored);
        return known ? known.value : null;
    },
    write: seconds => storeData(AUTO_CLEAR_KEY, seconds),
    fallback: 300,
});

export function useClipboardAutoClear(): ClipboardAutoClear {
    return usePreference(clipboardAutoClearStore);
}

interface SecureClipboardNativeModule {
    setSensitiveString(text: string, expireSeconds: number): void;
}

/** Copies a secret. Resolves false when the copy did not happen. */
export async function copySecretToClipboard(secret: string): Promise<boolean> {
    const native = optionalNativeModule<SecureClipboardNativeModule>('SecureClipboard');
    if (native) {
        try {
            const expireSeconds = Platform.OS === 'ios' ? await clipboardAutoClearStore.load() : 0;
            native.setSensitiveString(secret, expireSeconds);
            return true;
        } catch {
            // A module that is present but failing must not quietly downgrade the
            // secret to a plain copy that keyboards keep and iOS never expires.
            return false;
        }
    }
    try {
        await Clipboard.setStringAsync(secret);
        return true;
    } catch {
        return false;
    }
}

/**
 * The one dialog that follows copying a secret, wherever the copy happened.
 * When to show it — every copy, or once per reveal — is the caller's policy.
 */
export function showSecretClipboardWarning(kind: 'phrase' | 'key'): void {
    Alert.alert(
        'Clear your clipboard',
        kind === 'phrase'
            ? 'After saving your recovery phrase safely, we recommend clearing your clipboard.'
            : 'After saving your secret key safely, we recommend clearing your clipboard.',
        [
            { text: 'Clear now', onPress: () => void Clipboard.setStringAsync('').catch(() => {}) },
            { text: 'I understand' },
        ],
        { cancelable: false }
    );
}
