import { createLastGoodCache } from '../last-good-cache';
import {
    disposeCustomSessionCaches,
    genesisCacheKey,
    networkCacheKey,
    type NetworkCacheScope,
} from '../network-cache-scope';

type CachedPayload = {
    balance: number;
    details: {
        address: string;
    };
};

const isCachedPayload = (value: unknown): value is CachedPayload =>
    !!value &&
    typeof value === 'object' &&
    typeof (value as { balance?: unknown }).balance === 'number' &&
    !!(value as { details?: unknown }).details &&
    typeof (value as { details: { address?: unknown } }).details.address === 'string';

const scopeA: NetworkCacheScope = {
    generation: 1,
    genesisHash: `0x${'11'.repeat(32)}`,
    backendIdentity: 'https://api-a',
    customSessionId: null,
    persistence: 'persistent',
};

const scopeB: NetworkCacheScope = {
    generation: 1,
    genesisHash: `0x${'11'.repeat(32)}`,
    backendIdentity: 'https://api-b',
    customSessionId: null,
    persistence: 'persistent',
};

const scopeC: NetworkCacheScope = {
    generation: 1,
    genesisHash: `0x${'22'.repeat(32)}`,
    backendIdentity: 'https://api-a',
    customSessionId: null,
    persistence: 'persistent',
};

function memoryStorage() {
    const entries = new Map<string, unknown>();
    let writes = 0;
    return {
        entries,
        writes: () => writes,
        loadRaw: async (key: string) => entries.get(key) ?? null,
        saveRaw: async (key: string, value: unknown) => {
            writes += 1;
            entries.set(key, value);
        },
    };
}

describe('last-good cache', () => {
    const alwaysActive = () => true;
    const alwaysVerified = () => true;

    it('hits with valid data and writes only when payload changes', async () => {
        const storage = memoryStorage();
        const key = networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v1');
        const cache = createLastGoodCache({
            key,
            scope: scopeA,
            isData: isCachedPayload,
            now: () => 123,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });

        await cache.store({ balance: 12, details: { address: 'addr-1' } });
        await cache.store({ details: { address: 'addr-1' }, balance: 12 });

        await expect(cache.load()).resolves.toEqual({
            data: { balance: 12, details: { address: 'addr-1' } },
            observedAt: 123,
        });
        expect(storage.writes()).toBe(1);
    });

    it('misses when nothing is stored for the scoped key', async () => {
        const storage = memoryStorage();
        const key = genesisCacheKey(scopeA, 'subnet-list', 'schema-v1');
        const cache = createLastGoodCache({
            key,
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });

        await expect(cache.load()).resolves.toBeNull();
    });

    it('treats invalid or corrupt envelopes as cache misses', async () => {
        const storage = memoryStorage();
        const key = networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v1');
        const cache = createLastGoodCache({
            key,
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });

        storage.entries.set(key, 'broken');
        await expect(cache.load()).resolves.toBeNull();

        storage.entries.set(key, {
            schemaVersion: 1,
            key: `${key}:wrong`,
            observedAt: 1,
            data: { balance: 3, details: { address: 'addr-3' } },
        });
        await expect(cache.load()).resolves.toBeNull();

        storage.entries.set(key, {
            schemaVersion: 1,
            key,
            observedAt: 1,
            data: { balance: 'bad', details: { address: 'addr-3' } },
        });
        await expect(cache.load()).resolves.toBeNull();
    });

    it('isolates cached data by scoped genesis and backend keys', async () => {
        const storage = memoryStorage();
        const walletA = createLastGoodCache({
            key: networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v1'),
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });
        const walletB = createLastGoodCache({
            key: networkCacheKey(scopeB, 'wallet', 'acct-1', 'schema-v1'),
            scope: scopeB,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });
        const subnetA = createLastGoodCache({
            key: genesisCacheKey(scopeA, 'subnet-list', 'schema-v1'),
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });
        const subnetC = createLastGoodCache({
            key: genesisCacheKey(scopeC, 'subnet-list', 'schema-v1'),
            scope: scopeC,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });

        await walletA.store({ balance: 1, details: { address: 'addr-a' } });
        await walletB.store({ balance: 2, details: { address: 'addr-b' } });
        await subnetA.store({ balance: 3, details: { address: 'addr-subnet-a' } });
        await subnetC.store({ balance: 4, details: { address: 'addr-subnet-c' } });

        await expect(walletA.load()).resolves.toEqual({
            data: { balance: 1, details: { address: 'addr-a' } },
            observedAt: expect.any(Number),
        });
        await expect(walletB.load()).resolves.toEqual({
            data: { balance: 2, details: { address: 'addr-b' } },
            observedAt: expect.any(Number),
        });
        await expect(subnetA.load()).resolves.toEqual({
            data: { balance: 3, details: { address: 'addr-subnet-a' } },
            observedAt: expect.any(Number),
        });
        await expect(subnetC.load()).resolves.toEqual({
            data: { balance: 4, details: { address: 'addr-subnet-c' } },
            observedAt: expect.any(Number),
        });
    });

    it('isolates schema versions through distinct scoped keys', async () => {
        const storage = memoryStorage();
        const v1 = createLastGoodCache({
            key: networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v1'),
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });
        const v2 = createLastGoodCache({
            key: networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v2'),
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });

        await v1.store({ balance: 10, details: { address: 'addr-v1' } });
        await v2.store({ balance: 20, details: { address: 'addr-v2' } });

        await expect(v1.load()).resolves.toEqual({
            data: { balance: 10, details: { address: 'addr-v1' } },
            observedAt: expect.any(Number),
        });
        await expect(v2.load()).resolves.toEqual({
            data: { balance: 20, details: { address: 'addr-v2' } },
            observedAt: expect.any(Number),
        });
    });

    it('keeps memory-only custom-session values in-memory and disposes them by session', async () => {
        const storage = memoryStorage();
        const customScope: NetworkCacheScope = {
            generation: 7,
            genesisHash: `0x${'33'.repeat(32)}`,
            backendIdentity: 'none',
            customSessionId: 'session-a',
            persistence: 'memory-only',
        };
        const memoryLoadRaw = jest.fn(async (_key: string): Promise<unknown> => null);
        const memorySaveRaw = jest.fn(
            async (_key: string, _value: unknown): Promise<void> => undefined
        );

        const customKey = networkCacheKey(customScope, 'wallet', 'acct-1', 'schema-v1');
        const persistentKey = networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v1');
        const customCache = createLastGoodCache({
            key: customKey,
            scope: customScope,
            isData: isCachedPayload,
            loadRaw: memoryLoadRaw,
            saveRaw: memorySaveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: () => false,
        });
        const persistentCache = createLastGoodCache({
            key: persistentKey,
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: alwaysVerified,
        });

        await customCache.store({ balance: 9, details: { address: 'custom' } });
        await persistentCache.store({ balance: 1, details: { address: 'persistent' } });

        expect(memoryLoadRaw).not.toHaveBeenCalled();
        expect(memorySaveRaw).not.toHaveBeenCalled();
        expect(storage.entries.has(customKey)).toBe(false);
        expect(storage.writes()).toBe(1);

        disposeCustomSessionCaches('session-a');

        await expect(customCache.load()).resolves.toBeNull();
        await expect(persistentCache.load()).resolves.toEqual({
            data: { balance: 1, details: { address: 'persistent' } },
            observedAt: expect.any(Number),
        });
    });

    it('does not repopulate storage when scope retires during delayed hydration', async () => {
        const storage = memoryStorage();
        const key = networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v1');
        let resolveLoad!: (value: unknown) => void;
        const delayedLoad = new Promise<unknown>(resolve => {
            resolveLoad = resolve;
        });
        const isScopeActive = jest
            .fn((_scope: NetworkCacheScope) => true)
            .mockReturnValueOnce(true)
            .mockReturnValueOnce(false)
            .mockReturnValue(false);
        const cache = createLastGoodCache({
            key,
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: jest.fn(async () => delayedLoad),
            saveRaw: storage.saveRaw,
            isScopeActive,
            isScopeVerified: alwaysVerified,
        });

        const storePromise = cache.store({ balance: 99, details: { address: 'retired' } });
        resolveLoad(null);
        await storePromise;

        expect(storage.writes()).toBe(0);
    });

    it('loads expected-genesis persistent cache before verification but skips writes', async () => {
        const storage = memoryStorage();
        const key = networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v1');
        storage.entries.set(key, {
            schemaVersion: 1,
            key,
            observedAt: 5,
            data: { balance: 1, details: { address: 'cached' } },
        });
        let verified = false;
        const cache = createLastGoodCache({
            key,
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: alwaysActive,
            isScopeVerified: () => verified,
        });

        await expect(cache.load()).resolves.toEqual({
            data: { balance: 1, details: { address: 'cached' } },
            observedAt: 5,
        });

        await cache.store({ balance: 2, details: { address: 'live' } });
        expect(storage.writes()).toBe(0);

        verified = true;
        await cache.store({ balance: 2, details: { address: 'live' } });
        expect(storage.writes()).toBe(1);
    });

    it('skips persistent writes when verification mismatches or scope switches', async () => {
        const storage = memoryStorage();
        const key = networkCacheKey(scopeA, 'wallet', 'acct-1', 'schema-v1');
        let active = true;
        let verified = true;
        const cache = createLastGoodCache({
            key,
            scope: scopeA,
            isData: isCachedPayload,
            loadRaw: storage.loadRaw,
            saveRaw: storage.saveRaw,
            isScopeActive: () => active,
            isScopeVerified: () => verified,
        });

        await cache.store({ balance: 1, details: { address: 'first' } });
        expect(storage.writes()).toBe(1);

        verified = false;
        await cache.store({ balance: 2, details: { address: 'mismatch' } });
        expect(storage.writes()).toBe(1);

        verified = true;
        active = false;
        await cache.store({ balance: 3, details: { address: 'switched' } });
        expect(storage.writes()).toBe(1);
    });
});
