/**
 * The recovery package as the network in view sees it (`loadScopedRecoveryPackage`) — the pure
 * proxies' creation points among it — read on focus and again whenever it changes, and forgotten
 * on a network switch. One reader for the account's page and its menu, so the two never disagree
 * on what is kept for a network held until you leave.
 */
import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import type { RecoveryPackage } from '@/src/lib/wallet-recovery';
import {
    loadScopedRecoveryPackage,
    subscribeRecoveryPackage,
} from '@/src/lib/wallet-recovery-store';

export interface RecoveryPackageRead {
    /**
     * Undefined until it is read, and when it could not be: a package not read is not a package
     * without the account (no "Not on this phone").
     */
    readonly pkg: RecoveryPackage | undefined;
    /** The last read failed: what it would have said is left unsaid. */
    readonly failed: boolean;
}

export function useRecoveryPackage(): RecoveryPackageRead {
    const { generation } = useNetwork();
    const [read, setRead] = useState<{ generation: number } & RecoveryPackageRead>({
        generation,
        pkg: undefined,
        failed: false,
    });
    const [changes, setChanges] = useState(0);
    useEffect(() => subscribeRecoveryPackage(() => setChanges(count => count + 1)), []);
    useFocusEffect(
        useCallback(() => {
            let active = true;
            let scope: ReturnType<typeof captureNetworkCacheScope>;
            try {
                scope = captureNetworkCacheScope();
            } catch (error) {
                console.warn('[useRecoveryPackage] no network to read it for:', error);
                setRead({ generation, pkg: undefined, failed: true });
                return;
            }
            loadScopedRecoveryPackage(scope)
                .then(pkg => {
                    if (active) setRead({ generation, pkg, failed: false });
                })
                .catch(error => {
                    console.warn('[useRecoveryPackage] package not read:', error);
                    if (active) setRead({ generation, pkg: undefined, failed: true });
                });
            return () => {
                active = false;
            };
        }, [generation, changes])
    );
    // Another network's read is never shown for this one.
    return read.generation === generation
        ? { pkg: read.pkg, failed: read.failed }
        : { pkg: undefined, failed: false };
}
