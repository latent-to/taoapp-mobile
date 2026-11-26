import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { getActiveNetworkScope } from './network-boundaries';

export interface NetworkCacheScope {
    readonly generation: number;
    readonly genesisHash: string;
    readonly backendIdentity: string;
    readonly customSessionId: string | null;
    readonly persistence: 'persistent' | 'memory-only';
}

/**
 * A durable network's data on disk, named by its genesis alone: what is read or changed for a
 * network that is not the one in view (removal counts every durable genesis).
 */
export interface DurableToken {
    readonly durable: true;
    readonly genesisHash: string;
}

export const durableTokenOf = (genesisHash: string): DurableToken => ({
    durable: true,
    genesisHash: genesisHash.toLowerCase(),
});

/** Where a store reads and writes: the network in view by its scope, or a durable genesis. */
export type StorageTarget = NetworkCacheScope | DurableToken;

export const isDurableToken = (target: StorageTarget): target is DurableToken =>
    'durable' in target;

/**
 * The key a target's data is filed under in memory: its genesis for durable data, the session
 * and its generation for a memory-only network — the same as `genesisCacheKey`.
 */
export const storageKeyOf = (target: StorageTarget): string =>
    isDurableToken(target) ? target.genesisHash : genesisCacheKey(target).toLowerCase();

export function captureNetworkCacheScope(): NetworkCacheScope {
    try {
        const active = getActiveNetworkScope();
        return {
            generation: active.generation,
            genesisHash: active.verifiedGenesisHash ?? active.expectedGenesisHash,
            backendIdentity: active.apiBaseUrl ?? 'none',
            customSessionId: active.customSessionId,
            persistence: active.persistence,
        };
    } catch {
        return {
            generation: 0,
            genesisHash: TAO_NETWORK_PROFILES.finney.expectedGenesisHash.toLowerCase(),
            backendIdentity: TAO_NETWORK_PROFILES.finney.apiBaseUrl ?? 'none',
            customSessionId: null,
            persistence: 'persistent',
        };
    }
}

const ownershipKey = (scope: NetworkCacheScope): ReadonlyArray<string | number> =>
    scope.customSessionId
        ? ['custom', scope.customSessionId, scope.genesisHash, scope.generation]
        : [scope.genesisHash];

export const networkCacheKey = (scope: NetworkCacheScope, ...parts: Array<string | number>) =>
    [...ownershipKey(scope), scope.backendIdentity, ...parts].join(':');

export const genesisCacheKey = (scope: NetworkCacheScope, ...parts: Array<string | number>) =>
    [...ownershipKey(scope), ...parts].join(':');

/** A map-like in-memory cache keyed with `networkCacheKey` / `genesisCacheKey`. */
interface KeyedCache {
    keys(): Iterable<string>;
    delete(key: string): boolean;
}

/**
 * Data owned by a custom session is ephemeral: once the endpoint is retired its genesis is
 * unverifiable again, so entries are dropped instead of lingering for the process lifetime.
 * Every in-memory cache keyed by a custom session registers itself here.
 */
const customSessionDisposers = new Set<(sessionId: string) => void>();

export function registerCustomSessionCache(dispose: (sessionId: string) => void): void {
    customSessionDisposers.add(dispose);
}

export function disposeCustomSessionCaches(sessionId: string): void {
    for (const dispose of customSessionDisposers) dispose(sessionId);
}

/**
 * Whether a key made with `networkCacheKey` may hold an answer read on the chain of
 * `genesisHash`: a switch between the render and the read must not file one chain's answer under
 * another's key. Compared with the key the network in view would make for that chain, so a
 * session or a backend changed meanwhile files nothing either.
 */
export function networkKeyIsFor(
    key: string,
    genesisHash: string,
    scope: NetworkCacheScope = captureNetworkCacheScope()
): boolean {
    const base = networkCacheKey({ ...scope, genesisHash }).toLowerCase();
    const lower = key.toLowerCase();
    return lower === base || lower.startsWith(`${base}:`);
}

/** Registers in-memory caches keyed with `networkCacheKey`: a retired session's entries go with it. */
export function registerNetworkKeyedCaches(...caches: KeyedCache[]): void {
    registerCustomSessionCache(sessionId => deleteCustomSessionEntries(sessionId, ...caches));
}

/** Deletes every entry whose ownership prefix belongs to the retired custom session. */
export function deleteCustomSessionEntries(sessionId: string, ...caches: KeyedCache[]): void {
    const prefix = `custom:${sessionId}:`;
    for (const cache of caches) {
        for (const key of [...cache.keys()]) {
            if (key.startsWith(prefix)) cache.delete(key);
        }
    }
}

export function isNetworkCacheScopeActive(scope: NetworkCacheScope): boolean {
    const active = captureNetworkCacheScope();
    return (
        active.generation === scope.generation &&
        active.genesisHash === scope.genesisHash &&
        active.backendIdentity === scope.backendIdentity &&
        active.customSessionId === scope.customSessionId &&
        active.persistence === scope.persistence
    );
}

/**
 * Persistent writes are allowed only after the active network has verified a genesis that
 * matches the captured scope. Memory-only sessions stay in-memory and may write while active.
 */
export function isNetworkCacheScopeVerified(scope: NetworkCacheScope): boolean {
    try {
        const active = getActiveNetworkScope();
        const verifiedGenesisHash = active.verifiedGenesisHash?.toLowerCase() ?? null;
        return (
            verifiedGenesisHash !== null &&
            active.generation === scope.generation &&
            verifiedGenesisHash === scope.genesisHash &&
            (active.apiBaseUrl ?? 'none') === scope.backendIdentity &&
            (active.customSessionId ?? null) === scope.customSessionId &&
            active.persistence === scope.persistence
        );
    } catch {
        return false;
    }
}

export function canReadNetworkCacheScope(
    scope: NetworkCacheScope,
    isScopeActive: (scope: NetworkCacheScope) => boolean = isNetworkCacheScopeActive
): boolean {
    return isScopeActive(scope);
}

/** Why a write to a network's records is refused now: it left view, or is not confirmed yet. */
export type WriteRefusal = 'network-changed' | 'network-unconfirmed';

/** What each refusal says, wherever a write is refused for it. */
export const WRITE_REFUSALS: Record<WriteRefusal, string> = {
    'network-changed': 'The network changed.',
    'network-unconfirmed': 'The network is not confirmed yet.',
};

/**
 * Whether a write may land on a network's records now, and if not, why: adding needs the network
 * in view and, unless memory-only, its genesis confirmed; changing what is there needs only that
 * it is still in view (a socket drop clears the confirmation without leaving it).
 */
export function writeRefusalOf(
    scope: NetworkCacheScope,
    write: 'adds' | 'changes',
    {
        isScopeActive = isNetworkCacheScopeActive,
        isScopeVerified = isNetworkCacheScopeVerified,
    }: {
        isScopeActive?: (scope: NetworkCacheScope) => boolean;
        isScopeVerified?: (scope: NetworkCacheScope) => boolean;
    } = {}
): WriteRefusal | null {
    if (!isScopeActive(scope)) return 'network-changed';
    if (write === 'changes' || scope.persistence === 'memory-only') return null;
    return isScopeVerified(scope) ? null : 'network-unconfirmed';
}

export function canWriteNetworkCacheScope({
    scope,
    isScopeActive,
    isScopeVerified,
}: {
    scope: NetworkCacheScope;
    isScopeActive?: (scope: NetworkCacheScope) => boolean;
    isScopeVerified?: (scope: NetworkCacheScope) => boolean;
}): boolean {
    return writeRefusalOf(scope, 'adds', { isScopeActive, isScopeVerified }) === null;
}

/**
 * Where an account's records go when a row of it leaves this phone (one rule for its removal,
 * what its removal says, and a dev account switched off): the stored networks' only when no
 * stored row and no dev account switched on of its address is left — a session's row has none
 * there; the session in view's only when no row of any kind is left. Definitions go before the
 * row, relations after it.
 */
export function recordPlacesOf(input: {
    readonly sessionRow: boolean;
    readonly storedLeft: boolean;
    readonly sessionLeft: boolean;
    readonly devLeft: boolean;
    readonly scope: NetworkCacheScope | null;
}): ('durable' | NetworkCacheScope)[] {
    const { sessionRow, storedLeft, sessionLeft, devLeft, scope } = input;
    if (storedLeft || devLeft) return [];
    const places: ('durable' | NetworkCacheScope)[] = sessionRow ? [] : ['durable'];
    if (scope?.persistence === 'memory-only' && !sessionLeft) places.push(scope);
    return places;
}
