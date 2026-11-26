import { storeData } from '@/src/lib/storage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    captureNetworkCacheScope,
    genesisCacheKey,
    isNetworkCacheScopeActive,
    type NetworkCacheScope,
} from './network-cache-scope';
import { isFinneyGenesis } from '@/src/config/tao-network';

const WATCHLIST_STORAGE_KEY = 'subnet_watchlist';
let writeQueue: Promise<void> = Promise.resolve();
const memoryWatchlists = new Map<string, number[]>();

export type WatchlistToggleResult =
    | { ok: true; netuids: number[]; isWatched: boolean }
    | { ok: false; netuids: number[]; isWatched: boolean; error: unknown };

const scopedKey = () => {
    const scope = captureNetworkCacheScope();
    return { scope, key: genesisCacheKey(scope, WATCHLIST_STORAGE_KEY, 'v1') };
};

export function disposeCustomWatchlistSession(sessionId: string): void {
    const prefix = `custom:${sessionId}:`;
    for (const key of memoryWatchlists.keys()) {
        if (key.startsWith(prefix)) memoryWatchlists.delete(key);
    }
}

/**
 * Whether a freshly loaded watchlist says anything new. Focus reloads fire on
 * every visit; handing React an equal-but-new array would recompute every
 * filter, sort and row derived from it for nothing.
 */
export function sameWatchlist(a: readonly number[], b: readonly number[]): boolean {
    return a.length === b.length && a.every((netuid, index) => netuid === b[index]);
}

async function readSubnetWatchlist({
    scope,
    key,
}: {
    scope: NetworkCacheScope;
    key: string;
}): Promise<number[]> {
    if (scope.persistence === 'memory-only') {
        return [...(memoryWatchlists.get(key) ?? [])];
    }
    let value = await AsyncStorage.getItem(key);
    if (value === null && isFinneyGenesis(scope.genesisHash)) {
        value = await AsyncStorage.getItem(WATCHLIST_STORAGE_KEY);
        if (value !== null) await AsyncStorage.setItem(key, value);
    }
    if (value === null) return [];
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || !parsed.every(item => typeof item === 'number')) {
        throw new Error('Invalid watchlist storage value');
    }
    return parsed;
}

/**
 * The one reader of the watchlist. A storage failure is an error, never an
 * empty list, and a read waits for the star taps already queued, so it sees
 * what they wrote.
 */
export async function loadSubnetWatchlist(): Promise<number[]> {
    const captured = scopedKey();
    await writeQueue;
    return readSubnetWatchlist(captured);
}

/**
 * Serializes read-modify-write updates so rapid star taps cannot overwrite one
 * another.
 */
export function toggleSubnetWatchlist(netuid: number): Promise<WatchlistToggleResult> {
    const captured = scopedKey();
    const operation = writeQueue.then(async () => {
        let current: number[];
        try {
            current = await readSubnetWatchlist(captured);
        } catch (error) {
            return { ok: false as const, netuids: [], isWatched: false, error };
        }
        const isWatched = !current.includes(netuid);
        const netuids = isWatched
            ? [...current, netuid]
            : current.filter(value => value !== netuid);
        try {
            if (!isNetworkCacheScopeActive(captured.scope)) {
                throw new Error('Network changed while updating watchlist');
            }
            if (captured.scope.persistence === 'memory-only') {
                memoryWatchlists.set(captured.key, [...netuids]);
            } else {
                await storeData(captured.key, netuids);
            }
            return { ok: true as const, netuids, isWatched };
        } catch (error) {
            console.error('[Watchlist] Failed to save watchlist:', error);
            return {
                ok: false as const,
                netuids: current,
                isWatched: current.includes(netuid),
                error,
            };
        }
    });
    writeQueue = operation.then(
        () => undefined,
        () => undefined
    );
    return operation;
}
