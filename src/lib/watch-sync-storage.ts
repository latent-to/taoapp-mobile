import { getData, storeData } from './storage';
import type { WatchSyncIdentity, WatchSyncIdentityRepository } from './watch-sync';

export const WATCH_SYNC_IDENTITY_STORAGE_KEY = 'apple_watch_sync_identity_v1';

export function decodeWatchSyncIdentity(value: unknown): WatchSyncIdentity | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const candidate = value as Record<string, unknown>;
    if (
        Object.keys(candidate).length !== 2 ||
        typeof candidate.publisherId !== 'string' ||
        candidate.publisherId.trim() === '' ||
        typeof candidate.revision !== 'number' ||
        !Number.isSafeInteger(candidate.revision) ||
        candidate.revision < 0
    ) {
        return null;
    }
    return { publisherId: candidate.publisherId, revision: candidate.revision };
}

export function createWatchSyncIdentityRepository(dependencies: {
    loadRaw: () => Promise<unknown>;
    saveRaw: (identity: WatchSyncIdentity) => Promise<void>;
}): WatchSyncIdentityRepository {
    let memoryIdentity: WatchSyncIdentity | null = null;
    return {
        async load() {
            if (memoryIdentity) return memoryIdentity;
            const persisted = decodeWatchSyncIdentity(await dependencies.loadRaw());
            if (memoryIdentity) return memoryIdentity;
            memoryIdentity = persisted;
            return memoryIdentity;
        },
        async save(identity) {
            memoryIdentity = identity;
            await dependencies.saveRaw(identity);
        },
    };
}

export const watchSyncIdentityRepository = createWatchSyncIdentityRepository({
    loadRaw: () => getData<unknown>(WATCH_SYNC_IDENTITY_STORAGE_KEY),
    saveRaw: identity => storeData(WATCH_SYNC_IDENTITY_STORAGE_KEY, identity),
});
