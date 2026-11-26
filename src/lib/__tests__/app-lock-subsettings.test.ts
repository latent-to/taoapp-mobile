const mockSecureMap = new Map<string, string>();

jest.mock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    getItemAsync: jest.fn(async (key: string) => mockSecureMap.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
        mockSecureMap.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
        mockSecureMap.delete(key);
    }),
}));

import {
    APP_LOCK_ALLOW_PASSCODE_KEY,
    APP_LOCK_CONFIRM_TX_KEY,
    allowDevicePasscodeStore,
    confirmTransactionsStore,
    deleteAppLockSubSettings,
} from '../app-lock-preference';

describe('app lock sub-settings', () => {
    beforeEach(() => {
        mockSecureMap.clear();
    });

    it('defaults to false before and after an empty load', async () => {
        expect(allowDevicePasscodeStore.getCached()).toBe(false);
        await expect(allowDevicePasscodeStore.load()).resolves.toBe(false);
        expect(confirmTransactionsStore.getCached()).toBe(false);
    });

    it('persists as explicit strings and reads them back', async () => {
        await expect(allowDevicePasscodeStore.set(true)).resolves.toBe(true);
        expect(mockSecureMap.get(APP_LOCK_ALLOW_PASSCODE_KEY)).toBe('true');
        expect(allowDevicePasscodeStore.getCached()).toBe(true);
        await expect(allowDevicePasscodeStore.set(false)).resolves.toBe(true);
        expect(mockSecureMap.get(APP_LOCK_ALLOW_PASSCODE_KEY)).toBe('false');
    });

    it('treats a corrupt stored value as unset (falls back to false)', async () => {
        mockSecureMap.set(APP_LOCK_CONFIRM_TX_KEY, 'maybe');
        await expect(confirmTransactionsStore.load()).resolves.toBe(false);
    });

    it('confirm-transactions fails CLOSED on a read error', async () => {
        // The store memoizes its first read, so take a fresh module instance.
        await jest.isolateModulesAsync(async () => {
            const SecureStore = jest.requireMock('expo-secure-store') as {
                getItemAsync: jest.Mock;
            };
            SecureStore.getItemAsync.mockRejectedValueOnce(new Error('keychain'));
            const fresh =
                require('../app-lock-preference') as typeof import('../app-lock-preference');
            // A read ERROR must demand the confirmation, not skip it.
            await expect(fresh.confirmTransactionsStore.load()).resolves.toBe(true);
        });
    });

    it('deletes both keys on reset', async () => {
        mockSecureMap.set(APP_LOCK_ALLOW_PASSCODE_KEY, 'true');
        mockSecureMap.set(APP_LOCK_CONFIRM_TX_KEY, 'true');
        await deleteAppLockSubSettings();
        expect(mockSecureMap.has(APP_LOCK_ALLOW_PASSCODE_KEY)).toBe(false);
        expect(mockSecureMap.has(APP_LOCK_CONFIRM_TX_KEY)).toBe(false);
    });

    it('retires the live caches with the keys — no reload stands between', async () => {
        // Turning the lock off does not restart the app: a cache still
        // answering true would keep the signing chokepoint prompting with
        // its Settings row already gone.
        await jest.isolateModulesAsync(async () => {
            mockSecureMap.set(APP_LOCK_ALLOW_PASSCODE_KEY, 'true');
            mockSecureMap.set(APP_LOCK_CONFIRM_TX_KEY, 'true');
            const fresh =
                require('../app-lock-preference') as typeof import('../app-lock-preference');
            await expect(fresh.allowDevicePasscodeStore.load()).resolves.toBe(true);
            await expect(fresh.confirmTransactionsStore.load()).resolves.toBe(true);

            await fresh.deleteAppLockSubSettings();

            expect(fresh.allowDevicePasscodeStore.getCached()).toBe(false);
            expect(fresh.confirmTransactionsStore.getCached()).toBe(false);
            await expect(fresh.confirmTransactionsStore.load()).resolves.toBe(false);
            expect(mockSecureMap.has(APP_LOCK_CONFIRM_TX_KEY)).toBe(false);
        });
    });
});
