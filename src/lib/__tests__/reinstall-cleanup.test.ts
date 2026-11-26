jest.mock('@react-native-async-storage/async-storage', () => ({}));
jest.mock('@/src/lib/app-lock-preference', () => ({
    appLockPreferenceRepository: {},
    deleteAppLockSubSettings: jest.fn(),
}));
jest.mock('@/src/lib/app-lock-pin', () => ({ appLockPinRepository: {} }));
jest.mock('@/src/lib/app-lock-biometric', () => ({ appLockBiometricTokenClient: {} }));
jest.mock('@/src/lib/auth-storage', () => ({ clearAuthToken: jest.fn() }));
jest.mock('@/src/lib/in-app-wallet', () => ({ deleteTrackedWalletSecretsForReset: jest.fn() }));

import { createReinstallCleanup } from '../reinstall-cleanup';

function setup(keys: () => Promise<readonly string[]>) {
    const calls: string[] = [];
    const failures: string[] = [];
    const cleanup = createReinstallCleanup({
        storageKeys: keys,
        deleteOrphanedSecrets: async () => {
            calls.push('secrets');
        },
        clearAuthToken: async () => {
            calls.push('token');
        },
        clearAppLockPreference: async () => {
            calls.push('app lock');
        },
        clearAppLockPinData: async () => {
            calls.push('pin data');
        },
        logFailure: label => failures.push(label),
    });
    return { cleanup, calls, failures };
}

describe('the cleanup after a reinstall', () => {
    it('clears what the deleted install left on a fresh install', async () => {
        const { cleanup, calls } = setup(async () => []);
        expect(await cleanup()).toBe(true);
        expect(calls.sort()).toEqual(['app lock', 'pin data', 'secrets', 'token']);
    });

    it('leaves an update alone: its storage is never empty', async () => {
        const { cleanup, calls } = setup(async () => ['welcome_v1', '@taoapp:wallets']);
        expect(await cleanup()).toBe(false);
        expect(calls).toEqual([]);
    });

    it('never takes storage it cannot read for empty', async () => {
        const { cleanup, calls, failures } = setup(async () => {
            throw new Error('unreadable');
        });
        expect(await cleanup()).toBe(false);
        expect(calls).toEqual([]);
        expect(failures).toEqual(['storage read']);
    });

    it('goes on past a step that fails, and says which', async () => {
        const failures: string[] = [];
        const calls: string[] = [];
        const cleanup = createReinstallCleanup({
            storageKeys: async () => [],
            deleteOrphanedSecrets: async () => {
                throw new Error('keychain refused');
            },
            clearAuthToken: async () => {
                calls.push('token');
            },
            clearAppLockPreference: async () => {
                calls.push('app lock');
            },
            clearAppLockPinData: async () => {
                calls.push('pin data');
            },
            logFailure: label => failures.push(label),
        });
        await expect(cleanup()).resolves.toBe(true);
        expect(calls.sort()).toEqual(['app lock', 'pin data', 'token']);
        expect(failures).toEqual(['wallet secrets']);
    });
});
