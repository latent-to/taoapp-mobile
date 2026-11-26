/**
 * A custom node that came back with another genesis ends its old sites' sessions — only for the
 * network still in view: a slow resume for one switched away from ends nothing, or it would end
 * the sessions of the network that replaced it.
 */
import { useEffect } from 'react';
import { runWhenIdle } from '@/src/lib/when-idle';
import type { TaoNetworkProfile } from '@/src/config/tao-network';
import {
    endSessionsOfReplacedGenesis,
    resumeDappWalletIfConnected,
} from '@/src/lib/walletconnect/dapp-wallet-service';

export function useReplacedGenesisCleanup(
    /** The network in view is settled (hydrated): before, there is nothing to compare with. */
    ready: boolean,
    profile: Pick<TaoNetworkProfile, 'kind' | 'caip2'>
): void {
    useEffect(() => {
        if (!ready) return undefined;
        let live = true;
        // The relay socket and store reads matter only when a connected site calls:
        // deferred to idle so they never compete with the first screen's own work.
        const task = runWhenIdle(() => {
            void resumeDappWalletIfConnected().then(() => {
                if (live) return endSessionsOfReplacedGenesis(profile);
            });
        });
        return () => {
            live = false;
            task.cancel();
        };
    }, [ready, profile]);
}
