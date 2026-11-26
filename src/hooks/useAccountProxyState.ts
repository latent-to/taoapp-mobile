/**
 * The account's proxy picture for a page: the last good one at once, read again on focus, on
 * demand, and once the chain finalizes the block a signature of this phone acting on an account
 * could have landed in — read on a finalized block, a relation just added is not there sooner. Keyed by the network scope and the account (Network Cache Invariant): another
 * network or custom session never shows this one's figures. Memory only.
 */
import { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useReadPendingWhenLanded } from '@/src/hooks/usePendingAccounts';
import {
    captureNetworkCacheScope,
    registerNetworkKeyedCaches,
    networkCacheKey,
    networkKeyIsFor,
} from '@/src/lib/network-cache-scope';
import { readAccountProxyState, type AccountProxyState } from '@/src/lib/proxy-account-state';
import { publicKeyOf } from '@/src/lib/proxy-relations';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';

const lastGood = new Map<string, AccountProxyState>();
registerNetworkKeyedCaches(lastGood);

function cacheKey(address: string): string | null {
    try {
        return networkCacheKey(captureNetworkCacheScope(), publicKeyOf(address));
    } catch {
        return null;
    }
}

export function useAccountProxyState(address: string | null) {
    const { generation } = useNetwork();
    const key = address ? cacheKey(address) : null;
    const [fresh, setFresh] = useState<{ key: string; data: AccountProxyState } | null>(null);
    const [failed, setFailed] = useState(false);
    const [token, setToken] = useState(0);

    useFocusEffect(
        useCallback(() => {
            if (!address || !key) return;
            let active = true;
            setFailed(false);
            readAccountProxyState(getActiveSubtensorClient(), address)
                .then(data => {
                    // Read on the network the key names, or not kept under it: a switch
                    // between the render and the read must not file one chain under another.
                    if (!networkKeyIsFor(key, data.genesisHash)) return;
                    lastGood.set(key, data);
                    if (active) setFresh({ key, data });
                })
                .catch(error => {
                    console.warn('[useAccountProxyState] read failed:', error);
                    if (active) setFailed(true);
                });
            return () => {
                active = false;
            };
        }, [address, key, generation, token])
    );

    const data =
        (fresh?.key === key ? fresh?.data : undefined) ?? (key ? lastGood.get(key) : undefined);
    const refresh = useCallback(() => setToken(value => value + 1), []);
    useReadPendingWhenLanded(refresh);
    return { data: data ?? null, failed, refresh };
}
