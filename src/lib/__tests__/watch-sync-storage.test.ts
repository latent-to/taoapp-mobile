import { createWatchSyncIdentityRepository, decodeWatchSyncIdentity } from '../watch-sync-storage';

describe('watch sync identity storage', () => {
    it('accepts only the exact persisted identity schema', () => {
        expect(decodeWatchSyncIdentity({ publisherId: 'install-a', revision: 0 })).toEqual({
            publisherId: 'install-a',
            revision: 0,
        });
        expect(
            decodeWatchSyncIdentity({ publisherId: 'install-a', revision: 1, extra: true })
        ).toBeNull();
        expect(decodeWatchSyncIdentity({ publisherId: '', revision: 1 })).toBeNull();
        expect(decodeWatchSyncIdentity({ publisherId: 'install-a', revision: -1 })).toBeNull();
        expect(decodeWatchSyncIdentity({ publisherId: 'install-a', revision: 1.5 })).toBeNull();
    });

    it('retains the recovered identity in memory when persistence is unavailable', async () => {
        const repository = createWatchSyncIdentityRepository({
            loadRaw: async () => null,
            saveRaw: async () => {
                throw new Error('disk unavailable');
            },
        });
        await expect(repository.save({ publisherId: 'install-a', revision: 42 })).rejects.toThrow(
            'disk unavailable'
        );
        await expect(repository.load()).resolves.toEqual({
            publisherId: 'install-a',
            revision: 42,
        });
    });

    it('does not regress revisions while stale persistence repeatedly fails and later recovers', async () => {
        let persisted = { publisherId: 'install-a', revision: 40 };
        let saveAttempts = 0;
        const repository = createWatchSyncIdentityRepository({
            loadRaw: async () => persisted,
            saveRaw: async identity => {
                saveAttempts += 1;
                if (saveAttempts <= 2) throw new Error('disk unavailable');
                persisted = identity;
            },
        });

        await expect(repository.load()).resolves.toEqual({
            publisherId: 'install-a',
            revision: 40,
        });
        await expect(repository.save({ publisherId: 'install-a', revision: 41 })).rejects.toThrow(
            'disk unavailable'
        );
        await expect(repository.load()).resolves.toEqual({
            publisherId: 'install-a',
            revision: 41,
        });
        await expect(repository.save({ publisherId: 'install-a', revision: 42 })).rejects.toThrow(
            'disk unavailable'
        );
        await expect(repository.load()).resolves.toEqual({
            publisherId: 'install-a',
            revision: 42,
        });

        await repository.save({ publisherId: 'install-a', revision: 43 });
        await expect(repository.load()).resolves.toEqual({
            publisherId: 'install-a',
            revision: 43,
        });
        expect(persisted).toEqual({ publisherId: 'install-a', revision: 43 });
    });

    it('does not let an in-flight stale disk read overwrite a newer memory identity', async () => {
        let resolveLoad!: (value: unknown) => void;
        const repository = createWatchSyncIdentityRepository({
            loadRaw: () =>
                new Promise(resolve => {
                    resolveLoad = resolve;
                }),
            saveRaw: async () => {
                throw new Error('disk unavailable');
            },
        });

        const staleLoad = repository.load();
        await expect(repository.save({ publisherId: 'install-a', revision: 41 })).rejects.toThrow(
            'disk unavailable'
        );
        resolveLoad({ publisherId: 'install-a', revision: 40 });

        await expect(staleLoad).resolves.toEqual({
            publisherId: 'install-a',
            revision: 41,
        });
        await expect(repository.load()).resolves.toEqual({
            publisherId: 'install-a',
            revision: 41,
        });
    });
});
