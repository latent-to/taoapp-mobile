import {
    APP_LOCK_PREFERENCE_KEY,
    AppLockPreferenceStorage,
    createAppLockPreferenceRepository,
} from '../app-lock-preference';

function createStorage(value: string | null): AppLockPreferenceStorage & {
    getItemAsync: jest.Mock;
    setItemAsync: jest.Mock;
    deleteItemAsync: jest.Mock;
} {
    return {
        getItemAsync: jest.fn().mockResolvedValue(value),
        setItemAsync: jest.fn().mockResolvedValue(undefined),
        deleteItemAsync: jest.fn().mockResolvedValue(undefined),
    };
}

describe('App Lock preference repository', () => {
    it('treats a missing app_lock_v1 key as disabled', async () => {
        const storage = createStorage(null);
        const repository = createAppLockPreferenceRepository(storage);

        await expect(repository.read()).resolves.toEqual({
            ok: true,
            policy: 'disabled',
            source: 'missing',
        });
        expect(storage.getItemAsync).toHaveBeenCalledWith(APP_LOCK_PREFERENCE_KEY);
    });

    it.each(['enabled', 'disabled'] as const)('honors an explicit %s value', async policy => {
        const repository = createAppLockPreferenceRepository(createStorage(policy));

        await expect(repository.read()).resolves.toEqual({
            ok: true,
            policy,
            source: 'stored',
        });
    });

    it('fails closed on an invalid value', async () => {
        const repository = createAppLockPreferenceRepository(createStorage('true'));

        await expect(repository.read()).resolves.toEqual({
            ok: false,
            reason: 'invalid-value',
        });
    });

    it('fails closed on a read error', async () => {
        const storage = createStorage(null);
        storage.getItemAsync.mockRejectedValueOnce(new Error('read failed'));
        const repository = createAppLockPreferenceRepository(storage);

        await expect(repository.read()).resolves.toEqual({
            ok: false,
            reason: 'read-error',
        });
    });

    it('writes only the versioned SecureStore key', async () => {
        const storage = createStorage(null);
        const repository = createAppLockPreferenceRepository(storage);

        await expect(repository.write('enabled')).resolves.toEqual({ ok: true });
        expect(storage.setItemAsync).toHaveBeenCalledWith(APP_LOCK_PREFERENCE_KEY, 'enabled');
    });

    it('reports a write failure without mutating policy itself', async () => {
        const storage = createStorage(null);
        storage.setItemAsync.mockRejectedValueOnce(new Error('write failed'));
        const repository = createAppLockPreferenceRepository(storage);

        await expect(repository.write('disabled')).resolves.toEqual({
            ok: false,
            reason: 'write-error',
        });
    });

    it('deletes the versioned SecureStore key for a factory reset', async () => {
        const storage = createStorage('enabled');
        const repository = createAppLockPreferenceRepository(storage);

        await expect(repository.reset()).resolves.toEqual({ ok: true });
        expect(storage.deleteItemAsync).toHaveBeenCalledWith(APP_LOCK_PREFERENCE_KEY);
    });

    it('reports a reset failure so deletion cannot claim success', async () => {
        const storage = createStorage('enabled');
        storage.deleteItemAsync.mockRejectedValueOnce(new Error('delete failed'));
        const repository = createAppLockPreferenceRepository(storage);

        await expect(repository.reset()).resolves.toEqual({
            ok: false,
            reason: 'reset-error',
        });
    });
});
