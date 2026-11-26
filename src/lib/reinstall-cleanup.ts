import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    appLockPreferenceRepository,
    deleteAppLockSubSettings,
} from '@/src/lib/app-lock-preference';
import { appLockPinRepository } from '@/src/lib/app-lock-pin';
import { appLockBiometricTokenClient } from '@/src/lib/app-lock-biometric';
import { clearAuthToken } from '@/src/lib/auth-storage';
import { deleteTrackedWalletSecretsForReset } from '@/src/lib/in-app-wallet';

/**
 * What a deleted app leaves behind, cleared on the first launch of the next install.
 *
 * iOS deletes an app's files with it but keeps its keychain items: a reinstall would open
 * behind the old App Lock, asking for Face ID the system has just forgotten granting, with
 * the old seeds still on the device and no account list left to name them.
 *
 * The app's own storage tells a fresh install apart: deleting the app empties it, an update
 * never does, and every launch writes to it. So storage that reads back empty before
 * anything has mounted is a new install, and every seed the keychain still holds is an
 * orphan — the list of accounts that would name it lived in that same storage. Storage that
 * cannot be read is never taken for empty.
 *
 * Only ever on empty storage, never retried later: by then an account made since could own
 * a seed, and nothing here may touch one.
 */
interface ReinstallCleanupDependencies {
    storageKeys(): Promise<readonly string[]>;
    deleteOrphanedSecrets(): Promise<void>;
    clearAuthToken(): Promise<void>;
    clearAppLockPreference(): Promise<void>;
    /** PIN record, attempt counter, biometric token and the App Lock sub-settings. */
    clearAppLockPinData(): Promise<void>;
    logFailure(label: string, error: unknown): void;
}

export function createReinstallCleanup(dependencies: ReinstallCleanupDependencies) {
    /** Returns whether this was a fresh install. Never throws: the launch goes on either way. */
    return async (): Promise<boolean> => {
        try {
            if ((await dependencies.storageKeys()).length > 0) return false;
        } catch (error) {
            dependencies.logFailure('storage read', error);
            return false;
        }
        const steps: Array<[string, () => Promise<void>]> = [
            ['wallet secrets', dependencies.deleteOrphanedSecrets],
            ['auth token', dependencies.clearAuthToken],
            ['App Lock preference', dependencies.clearAppLockPreference],
            ['App Lock PIN data', dependencies.clearAppLockPinData],
        ];
        const results = await Promise.allSettled(steps.map(([, run]) => run()));
        results.forEach((result, index) => {
            if (result.status === 'rejected') {
                dependencies.logFailure(steps[index][0], result.reason);
            }
        });
        return true;
    };
}

export const clearReinstallLeftovers = createReinstallCleanup({
    storageKeys: () => AsyncStorage.getAllKeys(),
    // No account list survives a reinstall, so every tracked seed is an orphan.
    deleteOrphanedSecrets: () => deleteTrackedWalletSecretsForReset([]),
    clearAuthToken,
    clearAppLockPreference: async () => {
        const result = await appLockPreferenceRepository.reset();
        if (!result.ok) throw new Error('App Lock preference reset failed');
    },
    // The PIN of the deleted install must not haunt the next one: a stale
    // record is an orphan like the seeds, and a stale attempt counter would
    // hand a fresh wallet a burned-out lock the moment App Lock is re-enabled.
    clearAppLockPinData: async () => {
        const record = await appLockPinRepository.deleteRecord();
        if (!record.ok) throw new Error('PIN record cleanup failed');
        const attempts = await appLockPinRepository.deleteAttempts();
        if (!attempts.ok) throw new Error('PIN attempts cleanup failed');
        const token = await appLockBiometricTokenClient.remove();
        if (!token.ok) throw new Error('biometric token cleanup failed');
        await deleteAppLockSubSettings();
    },
    logFailure: (label, error) =>
        console.error(`[ReinstallCleanup] ${label} cleanup failed:`, error),
});
