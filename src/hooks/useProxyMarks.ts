/**
 * The Proxy mark each account wears (`proxyMarksOf`, `proxyMarkIn`), read from what is kept for
 * one network — its relations, and its pures' controllers — the network in view, unless the
 * caller names another (a site's chain), or none. Read again whenever either changes, the first
 * load included.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    captureNetworkCacheScope,
    storageKeyOf,
    type StorageTarget,
} from '@/src/lib/network-cache-scope';
import {
    proxyMarkIn,
    proxyMarksOf,
    type ProxyMark,
    type ProxyMarks,
} from '@/src/lib/proxy-relationships';
import {
    pureControllersNow,
    relationshipsNow,
    relationsTokenOf,
    subscribeRelationships,
} from '@/src/lib/proxy-relationships-store';
import type { StoredWallet } from '@/src/types/wallet';

export type ProxyMarkOf = (
    wallet: Pick<StoredWallet, 'source' | 'address' | 'signer'>
) => ProxyMark | null;

const NONE: ProxyMarks = { byReal: new Map(), byPure: new Map() };

export function useProxyMarks(token?: StorageTarget | null): ProxyMarkOf {
    // A switch renders this again: the network in view is read on every render, so a screen
    // that stays mounted never shows the marks of the network it left.
    useNetwork();
    const target = token === undefined ? relationsTokenOf(captureNetworkCacheScope()) : token;
    const key = target ? storageKeyOf(target) : null;
    const [changes, setChanges] = useState(0);
    useEffect(() => {
        // Subscribing is also a read: a tab paused by Activity drops this effect and runs it
        // again on return, and whatever the store took in between sent no notification here.
        setChanges(count => count + 1);
        return subscribeRelationships(() => setChanges(count => count + 1));
    }, []);
    // Read once per change of the rows, not once per account drawn.
    const marks = useMemo(
        () => (target ? proxyMarksOf(relationshipsNow(target), pureControllersNow(target)) : NONE),
        // `key` stands for the target; `changes` for what the store holds.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [key, changes]
    );
    return useCallback<ProxyMarkOf>(wallet => proxyMarkIn(marks, wallet), [marks]);
}
