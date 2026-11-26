import { appIconSwitch } from '@/src/lib/app-icon';
import { clearAuthToken } from '@/src/lib/auth-storage';
import {
    appLockPreferenceRepository,
    deleteAppLockSubSettings,
} from '@/src/lib/app-lock-preference';
import { appLockPinRepository } from '@/src/lib/app-lock-pin';
import { appLockBiometricTokenClient } from '@/src/lib/app-lock-biometric';
import { deleteTrackedWalletSecretsForReset } from '@/src/lib/in-app-wallet';
import * as walletStore from '@/src/lib/wallet-store';
import { createWalletReset } from '@/src/lib/wallet-reset';
import { stagePendingWalletReset } from '@/src/lib/wallet-reset-pending';
import { disconnectAllSessionsForReset } from '@/src/lib/walletconnect/dapp-wallet-service';

async function requireSuccessfulPreferenceReset(
    reset: () => Promise<{ ok: true } | { ok: false }>
): Promise<void> {
    const result = await reset();
    if (!result.ok) throw new Error('Preference reset failed');
}

function reloadApp(): Promise<void> {
    const { reloadAppAsync } = require('expo') as typeof import('expo');
    return reloadAppAsync('wallet factory reset');
}

/**
 * Retry for a reset that already passed its commit barrier: secure data is gone
 * and the reset journal is staged, so finishing needs only the JS reload — no
 * re-authentication and no repeated deletion.
 */
export const retryStagedWalletResetReload = reloadApp;

/**
 * The Forgot-PIN reset, runnable from the lock surface where no provider is
 * reachable: the watch's pre-reload clear — best-effort with a deadline even
 * on the Settings path — is skipped, and the republish after the reload
 * corrects the watch instead. Reset policy stays in this file, not the lock's.
 */
export const resetWalletDataFromLockScreen = () =>
    resetWalletData({ clearWatchPrivateData: () => Promise.resolve() });

export const resetWalletData = createWalletReset({
    getWallets: walletStore.getWallets,
    deleteTrackedInAppWalletSecrets: deleteTrackedWalletSecretsForReset,
    endWalletConnectSessions: disconnectAllSessionsForReset,
    clearAuthToken,
    clearAppLockPreference: () =>
        requireSuccessfulPreferenceReset(() => appLockPreferenceRepository.reset()),
    clearAppLockPinData: async () => {
        // Inside the commit barrier like every other secure deletion: a PIN
        // record or biometric token that survives a "successful" reset would
        // resurface after reinstall on iOS.
        await requireSuccessfulPreferenceReset(() => appLockPinRepository.deleteRecord());
        await requireSuccessfulPreferenceReset(() => appLockPinRepository.deleteAttempts());
        await requireSuccessfulPreferenceReset(() => appLockBiometricTokenClient.remove());
        await deleteAppLockSubSettings();
    },
    resetAppIcon: async () => {
        const icon = appIconSwitch();
        if (icon && icon.current() !== null) await icon.set(null);
    },
    stageAppReset: stagePendingWalletReset,
    reloadApp,
    logCleanupFailure: (label, error) =>
        console.error(`[WalletReset] ${label} cleanup failed:`, error),
});
