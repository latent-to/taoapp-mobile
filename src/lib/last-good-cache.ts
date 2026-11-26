import { getData, storeData } from '@/src/lib/storage';
import {
    canReadNetworkCacheScope,
    canWriteNetworkCacheScope,
    deleteCustomSessionEntries,
    isNetworkCacheScopeActive,
    isNetworkCacheScopeVerified,
    registerCustomSessionCache,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';

const LAST_GOOD_CACHE_SCHEMA_VERSION = 1;
const memoryOnlyLastGoodEntries = new Map<string, unknown>();

/**
 * Discards, module-wide: each remembers when it was declared and which keys it covers.
 * Every instance's queued `store` captures the counter when called and, right before
 * touching the disk, skips itself if a newer discard names its key — so deleting an
 * account fences even writes queued on instances nobody holds a reference to.
 */
let discardCounter = 0;
const discards: Array<{ at: number; matches: (key: string) => boolean }> = [];
const DISCARDS_KEPT = 16;
/** The newest discard the window has already forgotten: older writes fail closed. */
let discardsDroppedThrough = 0;

/** Fences pending last-good writes whose key matches; already-flushed writes are past help. */
export function discardPendingLastGoodWrites(matches: (key: string) => boolean): void {
    discardCounter += 1;
    discards.push({ at: discardCounter, matches });
    if (discards.length > DISCARDS_KEPT) {
        const dropped = discards.shift();
        if (dropped) discardsDroppedThrough = dropped.at;
    }
}

// Fail closed: a write older than anything the window still remembers is skipped — a
// cache write lost to caution costs one refresh; one leaked past a forgotten discard
// would resurrect a deleted account's data.
const isDiscarded = (key: string, since: number) =>
    since < discardsDroppedThrough ||
    discards.some(discard => discard.at > since && discard.matches(key));

/** Drops memory-only last-good entries whose key matches (custom-session snapshots). */
export function forgetMemoryOnlyLastGoodEntries(matches: (key: string) => boolean): void {
    for (const key of [...memoryOnlyLastGoodEntries.keys()]) {
        if (matches(key)) memoryOnlyLastGoodEntries.delete(key);
    }
}

registerCustomSessionCache(sessionId => {
    deleteCustomSessionEntries(sessionId, memoryOnlyLastGoodEntries);
});

interface LastGoodEnvelope<T> {
    schemaVersion: typeof LAST_GOOD_CACHE_SCHEMA_VERSION;
    key: string;
    observedAt: number;
    data: T;
}

export interface LastGoodValue<T> {
    data: T;
    observedAt: number;
}

export interface LastGoodCache<T> {
    load(): Promise<LastGoodValue<T> | null>;
    store(data: T): Promise<void>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

function stableSerialize(value: unknown): string {
    const json = JSON.stringify(value, (_key, candidate) => {
        if (!isRecord(candidate)) return candidate;
        return Object.keys(candidate)
            .sort()
            .reduce<Record<string, unknown>>((sorted, key) => {
                sorted[key] = candidate[key];
                return sorted;
            }, {});
    });
    if (typeof json !== 'string') {
        throw new Error('Last-good cache data must be JSON-serializable');
    }
    return json;
}

function decodeEnvelope<T>({
    raw,
    key,
    isData,
}: {
    raw: unknown;
    key: string;
    isData: (value: unknown) => value is T;
}): LastGoodValue<T> | null {
    if (!isRecord(raw)) return null;
    if (raw.schemaVersion !== LAST_GOOD_CACHE_SCHEMA_VERSION) return null;
    if (raw.key !== key) return null;
    if (
        typeof raw.observedAt !== 'number' ||
        !Number.isSafeInteger(raw.observedAt) ||
        raw.observedAt < 0
    ) {
        return null;
    }
    if (!isData(raw.data)) return null;
    return { data: raw.data, observedAt: raw.observedAt };
}

export function createLastGoodCache<T>({
    key,
    scope,
    isData,
    now = () => Date.now(),
    loadRaw = (target: string) => getData<unknown>(target),
    saveRaw = (target: string, value: unknown) => storeData(target, value),
    isScopeActive = candidate => isNetworkCacheScopeActive(candidate),
    isScopeVerified = candidate => isNetworkCacheScopeVerified(candidate),
}: {
    key: string;
    scope: NetworkCacheScope;
    isData: (value: unknown) => value is T;
    now?: () => number;
    loadRaw?: (key: string) => Promise<unknown>;
    saveRaw?: (key: string, value: unknown) => Promise<void>;
    /** Test-only override for deterministic active scope transitions. */
    isScopeActive?: (scope: NetworkCacheScope) => boolean;
    /** Test-only override for deterministic verified-genesis transitions. */
    isScopeVerified?: (scope: NetworkCacheScope) => boolean;
}): LastGoodCache<T> {
    const loadScopedRaw =
        scope.persistence === 'memory-only'
            ? async (target: string) => memoryOnlyLastGoodEntries.get(target) ?? null
            : loadRaw;
    const saveScopedRaw =
        scope.persistence === 'memory-only'
            ? async (target: string, value: unknown) => {
                  memoryOnlyLastGoodEntries.set(target, value);
              }
            : saveRaw;
    let knownPayloadJson: string | null | undefined;
    let writeQueue: Promise<void> = Promise.resolve();
    const canReadScope = () => canReadNetworkCacheScope(scope, isScopeActive);
    const canWriteScope = () =>
        canWriteNetworkCacheScope({
            scope,
            isScopeActive,
            isScopeVerified,
        });

    const hydrateKnownPayload = async () => {
        if (knownPayloadJson !== undefined) return;
        if (!canReadScope()) {
            knownPayloadJson = null;
            return;
        }
        const stored = decodeEnvelope({ raw: await loadScopedRaw(key), key, isData });
        if (!canReadScope()) {
            knownPayloadJson = null;
            return;
        }
        knownPayloadJson = stored ? stableSerialize(stored.data) : null;
    };

    return {
        async load() {
            if (!canReadScope()) return null;
            const stored = decodeEnvelope({ raw: await loadScopedRaw(key), key, isData });
            if (!canReadScope()) return null;
            knownPayloadJson = stored ? stableSerialize(stored.data) : null;
            return stored;
        },

        async store(data) {
            const payloadJson = stableSerialize(data);
            const calledAt = discardCounter;
            const operation = writeQueue.then(async () => {
                if (isDiscarded(key, calledAt)) return;
                await hydrateKnownPayload();
                if (!canWriteScope()) return;
                if (knownPayloadJson === payloadJson) return;

                const envelope: LastGoodEnvelope<T> = {
                    schemaVersion: LAST_GOOD_CACHE_SCHEMA_VERSION,
                    key,
                    observedAt: now(),
                    data,
                };
                if (!canWriteScope() || isDiscarded(key, calledAt)) return;
                await saveScopedRaw(key, envelope);
                if (!canWriteScope()) return;
                knownPayloadJson = payloadJson;
            });
            writeQueue = operation.catch(() => undefined);
            return operation;
        },
    };
}
