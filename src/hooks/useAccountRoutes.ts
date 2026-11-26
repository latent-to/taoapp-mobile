/**
 * An account's routes for setting its default (Account details): planned on a stand-in call,
 * since no call is being signed — for the default's standing on the page, and for the chooser.
 * Read in the background, light on the phone: after the page's arrival (never during its
 * transition), one read at a time per account, and the last answer kept in memory per network,
 * account and the keys on this phone, so a page opens on it while it is read again. The standing
 * alone is not read again within a minute of the last answer; opening the chooser, or Retry,
 * always reads. A failed read keeps the last answer, and says so only when there is none.
 */
import { useCallback, useEffect, useState } from 'react';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import { walletsSignature } from '@/src/hooks/useSigningRouteReach';
import { useWallet } from '@/src/hooks/useWallet';
import {
    captureNetworkCacheScope,
    networkCacheKey,
    registerNetworkKeyedCaches,
} from '@/src/lib/network-cache-scope';
import { publicKeyOf } from '@/src/lib/proxy-relations';
import { ACCOUNT_ROUTES_INTENT, chooserRoutesOf } from '@/src/lib/route-chooser';
import type { FoldNode } from '@/src/lib/route-fold';
import type { ResolvedRoute } from '@/src/lib/route-resolver';
import { runWhenIdle } from '@/src/lib/when-idle';

interface ReadRoutes {
    readonly routes: readonly ResolvedRoute[];
    readonly fold: FoldNode;
    /** Every chain was searched: what the default's standing may be judged on. */
    readonly whole: boolean;
}

export type AccountRoutes =
    | { readonly status: 'loading' }
    | { readonly status: 'failed' }
    | ({ readonly status: 'ready' } & ReadRoutes);

/** What is read: nothing, the default's standing on the page, or the routes for the chooser. */
export type AccountRoutesNeed = 'none' | 'standing' | 'chooser';

/** How long an answer serves the standing alone before the page reads it again. */
const STANDING_FRESH_MS = 60_000;

const lastGood = new Map<string, ReadRoutes & { readonly readAt: number }>();
const reading = new Map<string, Promise<ReadRoutes | null>>();
// A custom node's session ends with its endpoint: what was read under it goes with it.
registerNetworkKeyedCaches(lastGood, reading);

export function useAccountRoutes(
    address: string | null,
    need: AccountRoutesNeed
): { readonly routes: AccountRoutes; readonly retry: () => void } {
    const { planRoute } = useAccountSigning();
    const { generation } = useNetwork();
    const { wallets } = useWallet();
    const keys = walletsSignature(wallets);
    let key: string | null = null;
    try {
        key = address
            ? networkCacheKey(captureNetworkCacheScope(), publicKeyOf(address), keys)
            : null;
    } catch {
        key = null;
    }
    const [attempt, setAttempt] = useState(0);
    const [, setHeard] = useState(0);
    const [failedFor, setFailedFor] = useState<string | null>(null);

    useEffect(() => {
        if (!address || !key || need === 'none') return undefined;
        const kept = lastGood.get(key);
        if (
            need === 'standing' &&
            attempt === 0 &&
            kept &&
            Date.now() - kept.readAt < STANDING_FRESH_MS
        )
            return undefined;
        let active = true;
        const at = key;
        const task = runWhenIdle(() => {
            let read = reading.get(at);
            if (!read) {
                read = planRoute({
                    target: address,
                    intent: ACCOUNT_ROUTES_INTENT,
                    intentSpendRao: 0n,
                    // Judged for the default itself: the stored one neither plans nor gets
                    // cleaned here.
                    preference: null,
                })
                    .then(result => chooserRoutesOf(result))
                    .catch(error => {
                        console.warn('[useAccountRoutes] could not read the routes:', error);
                        return null;
                    })
                    .then(found => {
                        if (found) lastGood.set(at, { ...found, readAt: Date.now() });
                        return found;
                    })
                    .finally(() => reading.delete(at));
                reading.set(at, read);
            }
            void read.then(found => {
                if (!active) return;
                setFailedFor(found ? null : at);
                setHeard(count => count + 1);
            });
        });
        return () => {
            active = false;
            task.cancel();
        };
        // `planRoute` follows the wallets, which are in the key; a new need, network or attempt
        // reads again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, need, generation, attempt]);
    const retry = useCallback(() => setAttempt(count => count + 1), []);

    const kept = key ? lastGood.get(key) : undefined;
    const routes: AccountRoutes = kept
        ? { status: 'ready', routes: kept.routes, fold: kept.fold, whole: kept.whole }
        : key !== null && failedFor === key
          ? { status: 'failed' }
          : { status: 'loading' };
    return { routes, retry };
}
