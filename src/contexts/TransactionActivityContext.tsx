import React, {
    useMemo,
    createContext,
    useCallback,
    useContext,
    useRef,
    useSyncExternalStore,
} from 'react';
import {
    TransactionActivityRegistry,
    type TransactionActivity,
    type TransactionActivityKind,
    type TransactionActivityToken,
} from '@/src/lib/transaction-activity';
import { refreshWalletHistory } from '@/src/lib/history-feeds';
import { lockSnapshotFeed } from '@/src/lib/chain-feeds';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';

interface TransactionActivityContextValue {
    activeTransactionCount: number;
    isTransactionActive(): boolean;
    beginTransaction: TransactionActivityRegistry['begin'];
    updateTransaction: TransactionActivityRegistry['update'];
    finishTransaction(token: TransactionActivityToken): void;
    /** Whether a live transaction is already watching this hash. */
    isWatching(extrinsicHash: string): boolean;
    /** The registry itself, for `useTransactionActivityFor`. */
    registry: TransactionActivityRegistry;
}

const TransactionActivityContext = createContext<TransactionActivityContextValue | undefined>(
    undefined
);

export function TransactionActivityProvider({ children }: { children: React.ReactNode }) {
    const registryRef = useRef<TransactionActivityRegistry | null>(null);
    if (!registryRef.current) {
        registryRef.current = new TransactionActivityRegistry();
    }
    const registry = registryRef.current;
    const subscribe = useCallback(
        (listener: () => void) => registry.subscribe(listener),
        [registry]
    );
    const getSnapshot = useCallback(() => registry.activeCount, [registry]);
    const activeTransactionCount = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    const isTransactionActive = useCallback(() => registry.hasActiveTransactions(), [registry]);
    const beginTransaction = useCallback<TransactionActivityRegistry['begin']>(
        (kind, address, details) => registry.begin(kind, address, details),
        [registry]
    );
    const updateTransaction = useCallback<TransactionActivityRegistry['update']>(
        (token, patch) => registry.update(token, patch),
        [registry]
    );
    const isWatching = useCallback(
        (extrinsicHash: string) => registry.isWatching(extrinsicHash),
        [registry]
    );
    const finishTransaction = useCallback(
        (token: TransactionActivityToken) => {
            const finished = registry.finish(token);
            // Whatever came of it, the account's own history may have a new row: its lists
            // are read again from the newest rows (see refreshWalletHistory).
            if (finished && (!finished.tracking || finished.tracking.isVisible()))
                void refreshWalletHistory(finished.address);
            // A lock answered: its account's locks are read again at their next look, whichever
            // account is shown now (a list on screen reads them at once, `useLockSnapshot`).
            if (finished?.kind === 'lock')
                lockSnapshotFeed.expire(
                    lockSnapshotFeed.keyFor(captureNetworkCacheScope(), finished.address)
                );
        },
        [registry]
    );

    const value = useMemo(
        () => ({
            activeTransactionCount,
            isTransactionActive,
            beginTransaction,
            updateTransaction,
            finishTransaction,
            isWatching,
            registry,
        }),
        [
            activeTransactionCount,
            isTransactionActive,
            beginTransaction,
            updateTransaction,
            finishTransaction,
            isWatching,
            registry,
        ]
    );

    return (
        <TransactionActivityContext.Provider value={value}>
            {children}
        </TransactionActivityContext.Provider>
    );
}

export function useTransactionActivity(): TransactionActivityContextValue {
    const context = useContext(TransactionActivityContext);
    if (!context) {
        throw new Error('useTransactionActivity must be used within TransactionActivityProvider');
    }
    return context;
}

/**
 * The transaction of that kind the account has in the air, or null — kept current as it
 * moves from step to step, whichever screen started it and whether or not that screen is
 * still there.
 */
export function useTransactionActivityFor(
    kind: TransactionActivityKind,
    address: string | null | undefined
): TransactionActivity | null {
    const { registry } = useTransactionActivity();
    const subscribe = useCallback(
        (listener: () => void) => registry.subscribe(listener),
        [registry]
    );
    const read = useCallback(
        () => (address ? registry.latestFor(kind, address) : null),
        [registry, kind, address]
    );
    return useSyncExternalStore(subscribe, read, read);
}
