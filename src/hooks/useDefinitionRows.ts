/**
 * Once per network session, the kept definitions no row mirrors become rows where this phone
 * could have added them itself (`listDefinitionRows`): after a restore, for a pure verified on
 * this network only now, or for a write once cut off between the two stores. Only while the
 * app is unlocked, and only on a verified network — on a network not verified yet, once its node
 * has answered; a read that fails is tried again next time.
 */
import { useEffect, useState } from 'react';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useWallet } from '@/src/hooks/useWallet';
import { listDefinitionRows, proveFullControl } from '@/src/lib/definition-rows';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeVerified,
    registerNetworkKeyedCaches,
    networkCacheKey,
    WRITE_REFUSALS,
    writeRefusalOf,
} from '@/src/lib/network-cache-scope';
import { publicKeyOf, readProxies } from '@/src/lib/proxy-relations';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import { loadScopedRecoveryPackage } from '@/src/lib/wallet-recovery-store';
import { getWallets } from '@/src/lib/wallet-store';
import type { StoredWallet } from '@/src/types/wallet';

/** The sessions already listed, keyed `genesis|backend|session`. */
const listed = new Set<string>();
registerNetworkKeyedCaches(listed);

/**
 * Lists the rows on the network in view now, as the host does once per session: a restore asks
 * right after it keeps a file's definitions. Nothing on a network not verified.
 */
export async function listDefinitionRowsHere(): Promise<StoredWallet[]> {
    const scope = captureNetworkCacheScope();
    if (!isNetworkCacheScopeVerified(scope)) return [];
    const client = getActiveSubtensorClient();
    const [pkg, wallets, table] = await Promise.all([
        loadScopedRecoveryPackage(scope),
        getWallets(),
        client.getProxyFilterTable().catch(() => null),
    ]);
    const refusal = writeRefusalOf(scope, 'changes');
    if (refusal) throw new Error(WRITE_REFUSALS[refusal]);
    let reader: ReturnType<typeof client.pinnedStateReader> | null = null;
    return listDefinitionRows({
        pkg,
        wallets,
        genesis: scope.genesisHash,
        scope,
        chain: {
            controllersOf: async pure => {
                reader ??= client
                    .getFinalizedBlockHash()
                    .then(hash => client.pinnedStateReader(hash));
                const proxies = await readProxies(await reader, [pure]);
                return proxies.get(publicKeyOf(pure))?.relations ?? [];
            },
            proxyTypeIndex: name => table?.types.find(type => type.name === name)?.index ?? null,
            // A read that fails proves nothing: the account stays a definition until the next session.
            provesRoute: (target, rows, options) =>
                proveFullControl(client, target, rows, options).catch(() => false),
        },
    });
}

export function useDefinitionRows() {
    const { isHydrated, reloadWallets } = useWallet();
    const { generation } = useNetwork();
    const { state: lockState } = useAppLock();
    const unlocked =
        lockState.status === 'disabled' ||
        (lockState.status === 'enabled' && lockState.session === 'unlocked');
    // A cold start's network is verified only once its node answers, with no new generation.
    const [verifiedAfterConnect, setVerifiedAfterConnect] = useState(0);

    useEffect(() => {
        if (!isHydrated || !unlocked) return;
        let scope: ReturnType<typeof captureNetworkCacheScope>;
        try {
            scope = captureNetworkCacheScope();
        } catch {
            return;
        }
        if (!isNetworkCacheScopeVerified(scope)) {
            let live = true;
            void Promise.resolve()
                .then(() => getActiveSubtensorClient().ensureConnected())
                .then(() => {
                    if (live && isNetworkCacheScopeVerified(captureNetworkCacheScope())) {
                        setVerifiedAfterConnect(count => count + 1);
                    }
                })
                .catch(() => undefined);
            return () => {
                live = false;
            };
        }
        const key = networkCacheKey(scope);
        if (listed.has(key)) return;
        listed.add(key);
        const run = async () => {
            const rows = await listDefinitionRowsHere();
            if (rows.length > 0) await reloadWallets();
        };
        void run().catch(error => {
            listed.delete(key);
            console.warn('[useDefinitionRows] could not list:', error);
        });
    }, [generation, isHydrated, unlocked, reloadWallets, verifiedAfterConnect]);
}
