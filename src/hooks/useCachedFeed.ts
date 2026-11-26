/**
 * A screen's view of a cached feed (`src/lib/cached-feed.ts`): what it holds for this
 * owner on the active network, refreshed when the screen comes into view if it is stale.
 *
 * `owner: null` switches the feed off: nothing is read or fetched. `autoRefresh` decides
 * whether coming into view refreshes a kept copy that is stale: a flag, or a question put
 * to the copy shown at that moment — for a list the person has paged beyond it, which a
 * refresh would pull out from under them. A list with nothing kept is always fetched.
 *
 * `fetch` is given the owner it fetches for. A request is fixed to its key's owner when it
 * is made, so a later render — another account, another subnet — can never have a request
 * already on its way fetch for someone else and land under this key.
 *
 * `key` and `scope` name the list shown and the network session it was read in, for work
 * that continues it outside the feed (a wallet list's older pages).
 */
import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { EMPTY_FEED_STATE, type CachedFeed, type FeedState } from '@/src/lib/cached-feed';
import { captureNetworkCacheScope, type NetworkCacheScope } from '@/src/lib/network-cache-scope';

const noSubscription = () => () => undefined;

export function useCachedFeed<T, O extends string | number>(
    feed: CachedFeed<T>,
    owner: O | null,
    fetch: (owner: O) => Promise<T>,
    { autoRefresh = true }: { autoRefresh?: boolean | ((kept: T, key: string) => boolean) } = {}
): FeedState<T> & {
    refresh: () => Promise<void>;
    key: string | null;
    scope: NetworkCacheScope;
} {
    const { generation } = useNetwork();
    // The scope is taken again whenever the network changes, and with it the key.
    const scope = useMemo(() => captureNetworkCacheScope(), [generation]);
    const key = owner === null ? null : feed.keyFor(scope, owner);

    const fetchRef = useRef(fetch);
    fetchRef.current = fetch;
    const autoRefreshRef = useRef(autoRefresh);
    autoRefreshRef.current = autoRefresh;

    const subscribe = useCallback(
        (listener: () => void) => (key === null ? noSubscription() : feed.subscribe(key, listener)),
        [feed, key]
    );
    const read = useCallback(
        (): FeedState<T> => (key === null ? EMPTY_FEED_STATE : feed.read(key)),
        [feed, key]
    );
    const state = useSyncExternalStore(subscribe, read, read);

    const sync = useCallback(
        (force: boolean) => {
            if (key === null || owner === null) return Promise.resolve();
            const fetchForKey = fetchRef.current;
            const keyOwner = owner;
            return feed.sync({ key, scope, fetch: () => fetchForKey(keyOwner), force });
        },
        [feed, key, scope, owner]
    );

    useFocusEffect(
        useCallback(() => {
            if (key === null) return;
            const kept = feed.read(key).data;
            const refreshes = autoRefreshRef.current;
            if (
                kept === null ||
                (typeof refreshes === 'function' ? refreshes(kept, key) : refreshes)
            ) {
                void sync(false);
            }
        }, [feed, key, sync])
    );

    const refresh = useCallback(() => sync(true), [sync]);
    return useMemo(() => ({ ...state, refresh, key, scope }), [state, refresh, key, scope]);
}
