import { useLedgerAutoConnectEnabled } from '@/src/lib/ledger-auto-connect';
import { isValidLedgerAccountDescriptor, type LedgerDeviceFields } from '@/src/lib/ledger-account';
/**
 * Wallet Context
 *
 * Multi-wallet state management. Supports N wallets (in-app created,
 * in-app imported, Ledger, watch-only) with labels and instant switching.
 */

import React, { useMemo, createContext, useCallback, useRef, useState, useEffect } from 'react';
import 'react-native-get-random-values';
import { AppState } from 'react-native';
import { v4 as uuidv4 } from 'uuid';
import { rowIdentity } from '@/src/lib/kept-identity';
import type {
    LedgerAccountDescriptor,
    WalletContextValue,
    WalletState,
    WalletError,
    StoredWallet,
    AddViewOnlyWalletOptions,
    KeptRowIdentity,
    TransactionIntentSigners,
    TransactionPayload,
    WalletCryptoType,
    WalletMnemonicWordCount,
} from '@/src/types/wallet';
import { createIntentConsent } from '@/src/lib/transaction-intent';
import { DEFAULT_WALLET_CRYPTO_TYPE, isInAppSource, isStoredSource } from '@/src/types/wallet';
import { WalletRegistry } from '@/src/wallets';
import { getAuthStatus, logout as authLogout } from '@/src/lib/auth-service';
import { clearAccountCaches } from '@/src/lib/account-cache-clear';
import { purgeAccountPendingTransactions } from '@/src/lib/pending-transactions';
import { cancelFallbackNotification } from '@/src/lib/transaction-notifications';
import { purgeSettledTransactionsForAccount } from '@/src/lib/settled-transactions';
import { suggestAccountName, ledgerAccountLabel } from '@/src/lib/account-name';
import {
    generateMnemonicPreview,
    importWallet,
    deleteWallet,
    deriveAddressFromSecret,
    signTransaction as inAppSignTransaction,
    signPayload as inAppSignPayload,
    signWrappedBytes as inAppSignWrappedBytes,
} from '@/src/lib/in-app-wallet';
import * as store from '@/src/lib/wallet-store';
import {
    forgetAccountRecords,
    NotKeptError,
    loadRecoveryPackage,
    loadScopedRecoveryPackage,
    renameDefinition,
    subscribeRecoveryPackage,
} from '@/src/lib/wallet-recovery-store';
import { puresKeptOn, rowsShownOn } from '@/src/lib/account-definitions';
import type { RecoveryPackage } from '@/src/lib/wallet-recovery';
import { captureNetworkCacheScope, recordPlacesOf } from '@/src/lib/network-cache-scope';
import { forgetRelationshipsNaming } from '@/src/lib/proxy-relationships-store';
import { signerDescriptorOf } from '@/src/lib/signer-descriptor';
import { SwitchSupersededError } from '@/src/lib/account-switch';
import {
    accountAfterDevAccount,
    devAccountKeeps,
    getHeldDevAccounts,
    getShownDevAccounts,
    useHeldDevAccounts,
    useShownDevAccounts,
    withShownDevAccounts,
} from '@/src/lib/dev-accounts';
import { isSameAccount } from '@/src/lib/address-format';
import { LEDGER_NOT_CONNECTED } from '@/src/lib/walletconnect/site-signers';
import { freshSiteLease } from '@/src/lib/walletconnect/site-authentication';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import {
    assertLedgerPreparedTransaction,
    ledgerSiteSignatureOf,
    revalidateLedgerPreparedTransaction,
    type LedgerPreparedTransaction,
} from '@/src/lib/ledger-transaction';
import { isValidSubstrateAddress } from '@/src/lib/subtensor-ws-client';
import { syncWalletContext, captureError } from '@/src/lib/sentry-utils';
import {
    AppLockOperationBlockedError,
    executeWithAppLockOperationLease,
    type AppLockOperationLease,
} from '@/src/lib/app-lock';
import { confirmTransactionsStore } from '@/src/lib/app-lock-preference';
import { TransactionConfirmationError } from '@/src/lib/signer-declined';
import { hasNoPersistedLocalWallet } from '@/src/lib/app-lock-onboarding';
import { isReconnectValid } from '@/src/lib/wallet-reconnect';
import { useAppLock } from './AppLockContext';
import { useNetwork } from './NetworkContext';
import { getActiveNetworkScope } from '@/src/lib/network-boundaries';
import {
    LedgerOperationError,
    normalizeLedgerError,
    type LedgerWalletOperation,
    type VerifiedLedgerAccount,
    type LedgerOperationOptions,
} from '@/src/types/ledger';

const WalletContext = createContext<WalletContextValue | undefined>(undefined);

/** The pause before a failed leave is tried again. */
const LEAVE_RETRY_MS = 3_000;

/** Two plain values read the same: a state left as it was when a read brought nothing new. */
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * A failed leave changes nothing its effect depends on, so the failure re-arms itself: the
 * counter is a dependency, bumped after the pause — one attempt at a time, never a synchronous
 * loop — until the account is really left. Each leave holds its own flight, timer and counter.
 * The effect returns `cancel`: a re-run leaves by itself, and a re-arm still pending would only
 * double it; one left over on unmount has nobody to re-run.
 */
function usePacedLeave(): {
    attempt: number;
    start: (leave: () => Promise<void>, failed: string) => void;
    cancel: () => void;
} {
    const running = useRef(false);
    const [attempt, setAttempt] = useState(0);
    const retry = useRef<ReturnType<typeof setTimeout> | null>(null);

    const start = useCallback((leave: () => Promise<void>, failed: string) => {
        if (running.current) return;
        running.current = true;
        void leave()
            .catch(error => {
                console.error(failed, error);
                retry.current = setTimeout(() => {
                    retry.current = null;
                    setAttempt(count => count + 1);
                }, LEAVE_RETRY_MS);
            })
            .finally(() => {
                running.current = false;
            });
    }, []);

    const cancel = useCallback(() => {
        if (retry.current !== null) {
            clearTimeout(retry.current);
            retry.current = null;
        }
    }, []);

    return { attempt, start, cancel };
}

/**
 * What an account is called when the user did not name it: the next number after however many
 * accounts the wallet already holds. Every path that adds an account goes through here, so a
 * created, imported, connected or watched account is named the same way.
 */
function resolveAccountLabel(label: string | undefined, existing: StoredWallet[]): string {
    return label?.trim() || suggestAccountName(existing.map(w => w.label));
}

/**
 * Claims the signing slot for one Ledger operation: the caller's options re-owned by the
 * operation (its signal, a currency that also honors the caller's), with the abort of the
 * caller's own signal wired to cancel it. The caller removes `cancel` and counts down in
 * its `finally`, around whatever teardown is its own.
 */
function claimLedgerSigning<O extends { signal?: AbortSignal; isCurrent?: () => boolean }>(
    signing: React.MutableRefObject<number>,
    operation: LedgerWalletOperation,
    options: O
): { current: () => boolean; cancel: () => void; owned: O } {
    const current = () =>
        operation.isCurrent() && options.isCurrent?.() !== false && !options.signal?.aborted;
    const cancel = () => operation.cancel();
    options.signal?.addEventListener('abort', cancel, { once: true });
    signing.current += 1;
    return { current, cancel, owned: { ...options, signal: operation.signal, isCurrent: current } };
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
    const {
        acquireOperationLease,
        requireFreshAuthentication,
        getState: getAppLockState,
        state: appLockState,
    } = useAppLock();
    const { generation } = useNetwork();
    const ledgerAutoConnectEnabled = useLedgerAutoConnectEnabled();
    const autoConnectEnabledRef = useRef(ledgerAutoConnectEnabled);
    autoConnectEnabledRef.current = ledgerAutoConnectEnabled;
    const [state, setState] = useState<WalletState>({
        address: null,
        isConnected: false,
        isConnecting: false,
        error: null,
    });

    const [storedWallets, setWallets] = useState<StoredWallet[]>([]);
    // Every stored row as stored, without what a session added (`walletsDurable`).
    const [durableWallets, setDurableWallets] = useState<StoredWallet[]>([]);
    // A read that changed nothing keeps the list it had: every reader of the wallet re-renders
    // on a new one, and the sites' sync runs again.
    const keepDurableWallets = useCallback(
        (rows: StoredWallet[]) => setDurableWallets(prev => (sameJson(prev, rows) ? prev : rows)),
        []
    );
    useEffect(() => {
        let current = true;
        void store.getDurableWallets().then(
            rows => current && keepDurableWallets(rows),
            () => undefined
        );
        return () => {
            current = false;
        };
    }, [storedWallets]);
    // The pure proxies whose creation point is kept, by genesis, read from the stored package;
    // null while it has not read — unknown, never "none".
    const [keptPures, setKeptPures] = useState<Readonly<Record<string, readonly string[]>> | null>(
        null
    );
    // Whether the list has been read once: before, an empty list is a list not read.
    const [walletsRead, setWalletsRead] = useState(false);
    const shownDevAccounts = useShownDevAccounts();
    // The pure proxies kept for the network in view, read for its session; none shown until read.
    const [puresHere, setPuresHere] = useState<{
        readonly generation: number;
        readonly addresses: readonly string[];
    } | null>(null);
    const puresKnown = puresHere !== null && puresHere.generation === generation;
    // The stored rows this network shows; the dev accounts shown join them.
    const shownRows = useMemo(
        () => rowsShownOn(storedWallets, puresKnown ? puresHere.addresses : []),
        [storedWallets, puresKnown, puresHere]
    );
    const wallets = useMemo(
        () => withShownDevAccounts(shownRows, shownDevAccounts),
        [shownRows, shownDevAccounts]
    );
    const labelsOnDevice = useMemo(
        () => storedWallets.map(wallet => wallet.label),
        [storedWallets]
    );
    const [activeWallet, setActiveWalletLocal] = useState<StoredWallet | null>(null);
    const [isHydrated, setIsHydrated] = useState(false);
    const activeWalletRef = useRef(activeWallet);
    activeWalletRef.current = activeWallet;
    const walletsRef = useRef(wallets);
    walletsRef.current = wallets;

    const stateRef = useRef(state);
    stateRef.current = state;
    const providerGeneration = useRef(0);
    const mounted = useRef(true);
    const networkGeneration = useRef(generation);
    networkGeneration.current = generation;
    const ledgerOperation = useRef<LedgerWalletOperation | null>(null);
    const ledgerRegistration = useRef(false);
    const ledgerOwnerWalletId = useRef<string | undefined>(undefined);
    const ledgerBackgrounded = useRef(AppState.currentState === 'background');
    const ledgerPurpose = useRef<'import' | 'connection'>('connection');
    const [ledgerActivation, setLedgerActivation] = useState(0);
    const automaticAttempt = useRef<string | null>(null);
    const ledgerSelectionConnection = useRef<string | null>(null);
    const ledgerDiscovery = useRef<LedgerWalletOperation | null>(null);
    const ledgerAutomaticConnection = useRef<LedgerWalletOperation | null>(null);
    const ledgerRetryAfter = useRef(0);
    const ledgerAutomaticBlocked = useRef<string | null>(null);
    const ledgerSigning = useRef(0);
    /** A route's Ledger leaf signing for the account in view (`signAsLeaf`). */
    const ledgerLeafOperation = useRef<LedgerWalletOperation | null>(null);
    const accountTransitions = useRef(0);
    /** The account in view while a removal of it runs: that removal chooses where to go. */
    const removingActive = useRef<string | null>(null);
    // Counted when such a removal ends: a removal that could not move on leaves the leave to it.
    const [removalsEnded, setRemovalsEnded] = useState(0);
    const connectingLedger = useRef<{
        walletId: string;
        operation: LedgerWalletOperation;
        promise: Promise<string>;
    } | null>(null);
    const selectionPersistence = useRef<Promise<void>>(Promise.resolve());

    // Active-ID writes and removeWallet's implicit clear share one ordered owner boundary.
    const persistSelection = useCallback(<T,>(action: () => Promise<T>): Promise<T> => {
        const result = selectionPersistence.current.then(action);
        selectionPersistence.current = result.then(
            () => undefined,
            () => undefined
        );
        return result;
    }, []);

    const assertSelectionOwner = useCallback((requestGeneration: number): void => {
        if (!mounted.current || providerGeneration.current !== requestGeneration) {
            throw new LedgerOperationError('cancelled');
        }
    }, []);

    const invalidateLedgerOperation = useCallback(() => {
        providerGeneration.current += 1;
        ledgerSelectionConnection.current = null;
        ledgerLeafOperation.current?.cancel();
        ledgerOperation.current?.cancel();
    }, []);

    // Explicit selection owns all its async stages, including nested activation.
    const withAccountTransition = useCallback(
        <Args extends unknown[], Result>(action: (...args: Args) => Promise<Result>) =>
            async (...args: Args): Promise<Result> => {
                accountTransitions.current += 1;
                try {
                    return await action(...args);
                } finally {
                    accountTransitions.current -= 1;
                    if (mounted.current) setState(previous => ({ ...previous }));
                }
            },
        []
    );

    // OS pairing/permission prompts can be inactive. Only actual background revokes
    // Ledger authority, independently of optional App Lock and without loading the SDK.
    useEffect(() => {
        const subscription = AppState.addEventListener('change', next => {
            if (next === 'background') {
                ledgerBackgrounded.current = true;
                ledgerLeafOperation.current?.cancel();
                const operation = ledgerOperation.current;
                operation?.cancel();
                if (operation || activeWalletRef.current?.source === 'ledger')
                    void WalletRegistry.getLedgerAdapter()
                        .disconnect()
                        .catch(() => {});
            } else if (next === 'active' && ledgerBackgrounded.current) {
                ledgerBackgrounded.current = false;
                setLedgerActivation(value => value + 1);
            }
        });
        return () => subscription.remove();
    }, []);

    const beginLedgerOperation = useCallback(
        (purpose: 'import' | 'connection' = 'import'): LedgerWalletOperation => {
            if (ledgerBackgrounded.current) throw new LedgerOperationError('cancelled');
            if (ledgerRegistration.current) throw new LedgerOperationError('busy');
            // A route's leaf holds the device until it is done or cancelled.
            if (ledgerLeafOperation.current?.isCurrent()) throw new LedgerOperationError('busy');
            invalidateLedgerOperation();
            const lease = acquireOperationLease();
            ledgerPurpose.current = purpose;
            const ownerGeneration = providerGeneration.current;
            const ownerNetwork = networkGeneration.current;
            ledgerOwnerWalletId.current = activeWalletRef.current?.id;
            const controller = new AbortController();
            const operation: LedgerWalletOperation = {
                signal: controller.signal,
                isCurrent() {
                    if (
                        controller.signal.aborted ||
                        ledgerBackgrounded.current ||
                        !mounted.current ||
                        ledgerOperation.current !== operation ||
                        providerGeneration.current !== ownerGeneration ||
                        networkGeneration.current !== ownerNetwork ||
                        activeWalletRef.current?.id !== ledgerOwnerWalletId.current
                    )
                        return false;
                    try {
                        const currentLease = acquireOperationLease();
                        return (
                            currentLease.policy === lease.policy &&
                            currentLease.generation === lease.generation
                        );
                    } catch {
                        return false;
                    }
                },
                cancel() {
                    WalletRegistry.getLedgerAdapter().cancelOperation(
                        controller.signal,
                        ledgerOperation.current !== operation ||
                            ledgerPurpose.current === 'connection'
                    );
                    controller.abort();
                    if (ledgerOperation.current === operation) {
                        ledgerOperation.current = null;
                        const wallet = activeWalletRef.current;
                        if (mounted.current && wallet?.source === 'ledger') {
                            setState(prev => ({
                                ...prev,
                                address: wallet.address,
                                isConnected: false,
                                isConnecting: false,
                            }));
                        }
                    }
                },
            };
            ledgerOperation.current = operation;
            return operation;
        },
        [acquireOperationLease, invalidateLedgerOperation]
    );

    useEffect(() => {
        if (ledgerOperation.current && !ledgerOperation.current.isCurrent()) {
            invalidateLedgerOperation();
            if (activeWalletRef.current?.source === 'ledger') {
                setState({
                    address: activeWalletRef.current.address,
                    isConnected: false,
                    isConnecting: false,
                    error: null,
                });
            }
        }
    }, [appLockState, generation, activeWallet?.id, invalidateLedgerOperation]);

    // A route's leaf stops the moment what it signs for no longer stands: App Lock's lease, the
    // network, the account in view, the leaf itself. Its device wait is cancelled, not polled.
    useEffect(() => {
        const leafOperation = ledgerLeafOperation.current;
        if (leafOperation && !leafOperation.isCurrent()) leafOperation.cancel();
    }, [appLockState, generation, activeWallet?.id, wallets]);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            ledgerLeafOperation.current?.cancel();
            const operation = ledgerOperation.current;
            invalidateLedgerOperation();
            if (operation || activeWalletRef.current?.source === 'ledger')
                void WalletRegistry.getLedgerAdapter()
                    .disconnect()
                    .catch(() => {});
        };
    }, [invalidateLedgerOperation]);

    // ─── Diagnostic wallet categories, without account identities ─
    useEffect(() => {
        syncWalletContext(wallets.map(w => w.source));
    }, [wallets]);

    // ─── Helpers ──────────────────────────────────────────────

    const activateWallet = useCallback(
        withAccountTransition(async (wallet: StoredWallet, remember: boolean = true) => {
            invalidateLedgerOperation();
            const requestGeneration = providerGeneration.current;
            await persistSelection(async () => {
                assertSelectionOwner(requestGeneration);
                // A dev account is lent for the session, and so is a row a session added: never
                // the account a launch opens on. Nor one the app moved to on its own.
                if (remember && isStoredSource(wallet.source) && !wallet.ephemeral) {
                    await store.setActiveWalletId(wallet.id);
                }
            });
            assertSelectionOwner(requestGeneration);
            setActiveWalletLocal(wallet);
            activeWalletRef.current = wallet;

            if (wallet.source === 'ledger') {
                setLedgerActivation(value => value + 1);
                WalletRegistry.setActiveLedgerWallet(wallet);
                setState({
                    address: wallet.address,
                    isConnected: false,
                    isConnecting: false,
                    error: null,
                });
                return;
            }

            if (wallet.source === 'viewonly') {
                setState({
                    address: wallet.address,
                    isConnected: true,
                    isConnecting: false,
                    error: null,
                });
                return;
            }

            WalletRegistry.setActiveInAppWallet(wallet);
            const adapter = WalletRegistry.getAdapter(wallet.source);
            const address = await adapter.connect();
            assertSelectionOwner(requestGeneration);
            setState({ address, isConnected: true, isConnecting: false, error: null });
        }),
        [withAccountTransition, invalidateLedgerOperation, persistSelection, assertSelectionOwner]
    );

    const isAccountActive = useCallback(
        (walletId: string, address: string) =>
            mounted.current &&
            activeWalletRef.current?.id === walletId &&
            activeWalletRef.current?.address === address,
        []
    );

    const captureLedgerOperation = useCallback(
        (expectedWalletId: string): LedgerWalletOperation => {
            const wallet = activeWalletRef.current;
            const operation = ledgerOperation.current;
            if (
                wallet?.id !== expectedWalletId ||
                wallet.source !== 'ledger' ||
                !isValidLedgerAccountDescriptor(wallet.ledger, wallet.address) ||
                !stateRef.current.isConnected ||
                !operation?.isCurrent() ||
                !WalletRegistry.getLedgerAdapter().getVerifiedSessionIdentity()
            ) {
                throw new LedgerOperationError('disconnected');
            }
            const accountIdentity = () => {
                const current = activeWalletRef.current;
                return JSON.stringify([
                    current?.id,
                    current?.source,
                    current?.address,
                    current?.ledger,
                ]);
            };
            const account = accountIdentity();
            const client = getActiveSubtensorClient();
            const connection = client.getConnectionGeneration();
            const scope = JSON.stringify(getActiveNetworkScope());
            const controller = new AbortController();
            const cancel = () => {
                operation.signal.removeEventListener('abort', cancel);
                controller.abort();
                WalletRegistry.getLedgerAdapter().cancelOperation(controller.signal);
            };
            operation.signal.addEventListener('abort', cancel, { once: true });
            return {
                signal: controller.signal,
                cancel,
                isCurrent: () =>
                    !controller.signal.aborted &&
                    operation.isCurrent() &&
                    accountIdentity() === account &&
                    getActiveSubtensorClient() === client &&
                    client.getConnectionGeneration() === connection &&
                    JSON.stringify(getActiveNetworkScope()) === scope,
            };
        },
        []
    );

    const registerLedgerWallets = useCallback(
        async (
            accounts: readonly { account: VerifiedLedgerAccount; label?: string }[],
            operation: LedgerWalletOperation
        ): Promise<StoredWallet[]> => {
            if (accounts.length === 0) throw new LedgerOperationError('invalid-account');
            if (ledgerRegistration.current) throw new LedgerOperationError('busy');
            const adapter = WalletRegistry.getLedgerAdapter();
            const assertOwned = () => {
                if (
                    ledgerOperation.current !== operation ||
                    !operation.isCurrent() ||
                    !accounts.every(({ account }) =>
                        adapter.canRegisterAccount(account, operation.signal)
                    )
                )
                    throw new LedgerOperationError('cancelled');
            };
            assertOwned();
            ledgerRegistration.current = true;
            const addedWallets: StoredWallet[] = [];
            let activated = false;
            try {
                const existing = await store.getWallets();
                assertOwned();
                // The same account however its address is spelled (another ss58 prefix).
                const addresses = existing.map(wallet => wallet.address);
                for (const { account } of accounts) {
                    if (addresses.some(address => isSameAccount(address, account.address)))
                        throw new Error('This wallet is already in your wallet list.');
                    addresses.push(account.address);
                }
                for (const { account, label } of accounts) {
                    const wallet: StoredWallet = {
                        id: uuidv4(),
                        source: 'ledger',
                        address: account.address,
                        label: resolveAccountLabel(
                            label?.trim() || ledgerAccountLabel(account.descriptor.accountIndex),
                            existing
                        ),
                        createdAt: new Date().toISOString(),
                        ledger: { ...account.descriptor },
                    };
                    assertOwned();
                    await store.addWallet(wallet);
                    addedWallets.push(wallet);
                    assertOwned();
                }
                const wallet = addedWallets[0];
                await persistSelection(async () => {
                    assertOwned();
                    await store.setActiveWalletId(wallet.id);
                });
                assertOwned();
                // No awaits between the final ownership check and publishing the active account.
                adapter.completeImport(accounts[0].account, wallet, {
                    signal: operation.signal,
                    isCurrent: operation.isCurrent,
                });
                ledgerOwnerWalletId.current = wallet.id;
                ledgerPurpose.current = 'connection';
                activeWalletRef.current = wallet;
                setActiveWalletLocal(wallet);
                setWallets(prev => [...prev, ...addedWallets]);
                setState({
                    address: wallet.address,
                    isConnected: true,
                    isConnecting: false,
                    error: null,
                });
                activated = true;
                return addedWallets;
            } catch (error) {
                if (addedWallets.length && !activated) {
                    // Roll back only this insertion, never the duplicate or another operation's account.
                    const addedIds = new Set(addedWallets.map(wallet => wallet.id));
                    await persistSelection(async () => {
                        const hadOwnSelection = addedIds.has(
                            (await store.getActiveWalletId()) ?? ''
                        );
                        for (const id of addedIds) await store.removeWallet(id);
                        // removeWallet itself clears an active deleted ID. Restore while still
                        // owning the queue; a newer queued selection always runs after this.
                        if (hadOwnSelection && (await store.getActiveWalletId()) === null) {
                            const currentId = activeWalletRef.current?.id;
                            if (currentId) await store.setActiveWalletId(currentId);
                        }
                    });
                }
                operation.cancel();
                throw error;
            } finally {
                ledgerRegistration.current = false;
            }
        },
        [persistSelection]
    );

    // ─── Sync on mount ────────────────────────────────────────

    useEffect(() => {
        const sync = async () => {
            const requestGeneration = providerGeneration.current;
            try {
                const [savedWallets, durable] = await Promise.all([
                    store.getWallets(),
                    store.getDurableWallets(),
                ]);
                assertSelectionOwner(requestGeneration);
                setWallets(savedWallets);
                // Read with the list, before hydration ends: a screen opened on it never starts
                // from an empty stored list.
                keepDurableWallets(durable);
                setWalletsRead(true);

                const activeId = await store.getActiveWalletId();
                assertSelectionOwner(requestGeneration);
                if (!activeId) return;

                const wallet = savedWallets.find(w => w.id === activeId);
                if (!wallet) {
                    await persistSelection(async () => {
                        assertSelectionOwner(requestGeneration);
                        await store.clearActiveWalletId();
                    });
                    return;
                }

                await activateWallet(wallet);
            } catch (error) {
                if (mounted.current && providerGeneration.current === requestGeneration) {
                    console.error('[Wallet] Error syncing state:', error);
                    setState({
                        address: null,
                        isConnected: false,
                        isConnecting: false,
                        error: null,
                    });
                }
            } finally {
                if (mounted.current) setIsHydrated(true);
            }
        };
        sync();
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // Read again for every network session, every change of the rows and every change of the
    // pures kept: a pure is kept in the package before its row is written, so a new row never
    // waits on a stale read, and a creation point kept for a row already here shows it at once.
    const [packageChanges, setPackageChanges] = useState(0);
    useEffect(() => subscribeRecoveryPackage(() => setPackageChanges(value => value + 1)), []);
    useEffect(() => {
        let current = true;
        void (async () => {
            const scope = captureNetworkCacheScope();
            let addresses: readonly string[];
            let file: RecoveryPackage | null = null;
            try {
                const pkg = await loadScopedRecoveryPackage(scope);
                addresses = puresKeptOn(pkg, scope.genesisHash);
                // A durable network's view is the file itself; a session's is read apart.
                file =
                    scope.persistence === 'memory-only'
                        ? await loadRecoveryPackage().catch(() => null)
                        : pkg;
            } catch (error) {
                // A package that does not read hides no pure: each stays listed, to be removed.
                console.warn('[Wallet] The pure proxies kept could not be read:', error);
                addresses = storedWallets
                    .filter(wallet => signerDescriptorOf(wallet)?.kind === 'pure_proxy')
                    .map(wallet => wallet.address);
            }
            // Read on the network this render names, or not filed under it.
            if (current && scope.generation === generation) {
                setPuresHere({ generation, addresses });
                const kept: Record<string, readonly string[]> | null = file
                    ? Object.fromEntries(
                          Object.entries(file.networks).map(([genesis, slice]) => [
                              genesis,
                              Object.values(slice.pureMetas).map(meta => meta.address),
                          ])
                      )
                    : null;
                setKeptPures(prev => (sameJson(prev, kept) ? prev : kept));
            }
        })().catch(error => console.warn('[Wallet] Could not read the pure proxies kept:', error));
        return () => {
            current = false;
        };
    }, [generation, storedWallets, packageChanges]);

    // ─── Two-Phase Wallet Creation ──────────────────────────────
    // Phase 1: generate mnemonic + address (nothing stored).
    // Phase 2: persist and activate after the user confirms backup.

    const generateWalletPreview = useCallback(
        async (
            cryptoType?: WalletCryptoType,
            wordCount: WalletMnemonicWordCount = 12,
            pendingMnemonic?: string
        ): Promise<{
            id: string;
            mnemonic: string;
            address: string;
            cryptoType: WalletCryptoType;
        }> => {
            const id = uuidv4();
            const resolvedCryptoType = cryptoType ?? DEFAULT_WALLET_CRYPTO_TYPE;
            const { mnemonic, address } = await generateMnemonicPreview(
                resolvedCryptoType,
                wordCount,
                pendingMnemonic
            );

            const existingWallets = await store.getWallets();
            if (existingWallets.some(w => w.address === address)) {
                throw new Error('Address collision detected. Please try again.');
            }

            return { id, mnemonic, address, cryptoType: resolvedCryptoType };
        },
        []
    );

    const finalizeWalletCreation = useCallback(
        withAccountTransition(
            async (
                id: string,
                label: string,
                mnemonic: string,
                cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
            ): Promise<{ isFirstLocalWallet: boolean }> => {
                invalidateLedgerOperation();
                const requestGeneration = providerGeneration.current;
                setState(prev => ({ ...prev, isConnecting: true, error: null }));
                try {
                    const existingWallets = await store.getWallets();
                    const isFirstLocalWallet = hasNoPersistedLocalWallet(existingWallets);
                    const { address } = await importWallet(id, mnemonic, cryptoType);

                    const wallet: StoredWallet = {
                        id,
                        label: resolveAccountLabel(label, existingWallets),
                        source: 'created',
                        address,
                        createdAt: new Date().toISOString(),
                        cryptoType,
                    };

                    await store.addWallet(wallet);
                    setWallets(prev => [...prev, wallet]);

                    await persistSelection(async () => {
                        assertSelectionOwner(requestGeneration);
                        await store.setActiveWalletId(id);
                    });
                    assertSelectionOwner(requestGeneration);
                    WalletRegistry.setActiveInAppWallet(wallet);
                    activeWalletRef.current = wallet;
                    setActiveWalletLocal(wallet);

                    const resolvedAddress = await WalletRegistry.getAdapter('created').connect();
                    assertSelectionOwner(requestGeneration);
                    setState({
                        address: resolvedAddress ?? address,
                        isConnected: true,
                        isConnecting: false,
                        error: null,
                    });
                    return { isFirstLocalWallet };
                } catch (err) {
                    captureError(err, 'wallet', 'finalize_wallet_creation');
                    const walletError: WalletError = {
                        code: 'UNKNOWN_ERROR',
                        message: err instanceof Error ? err.message : 'Failed to create wallet',
                        details: err,
                    };
                    if (mounted.current && providerGeneration.current === requestGeneration) {
                        setState(prev => ({ ...prev, isConnecting: false, error: walletError }));
                    }
                    throw err;
                }
            }
        ),
        [withAccountTransition, invalidateLedgerOperation, persistSelection, assertSelectionOwner]
    );

    const addViewOnlyWallet = useCallback(
        withAccountTransition(
            async (
                address: string,
                label?: string,
                options: AddViewOnlyWalletOptions = {}
            ): Promise<void> => {
                // A restore adds watched addresses beside the accounts it brings: it activates one
                // only when nothing is active, and leaves a Ledger operation alone otherwise.
                const activateIfNone = options.activate === 'if-none';
                if (!activateIfNone) invalidateLedgerOperation();
                const requestGeneration = providerGeneration.current;
                const trimmed = address.trim();
                if (!isValidSubstrateAddress(trimmed)) {
                    throw new Error('Enter a valid TAO wallet address.');
                }
                const existingWallets = await store.getWallets();
                // Compared as accounts: the same key under another ss58 spelling is already here.
                const match = existingWallets.find(w => isSameAccount(w.address, trimmed));
                // A row a node's session read in, watched or restored for good from here: taken
                // over, not refused — by a watch never a pure the session proved, and
                // never into a session.
                if (
                    match &&
                    options.scope?.persistence !== 'memory-only' &&
                    match.source === 'viewonly' &&
                    store.isSessionRow(match.id) &&
                    // A restore's file row carries its identity (`kept`); a watch never does.
                    (options.kept !== undefined || signerDescriptorOf(match)?.kind !== 'pure_proxy')
                ) {
                    const others = existingWallets.filter(w => w.id !== match.id);
                    const identity = options.kept
                        ? rowIdentity(options.kept, others, () => match.id)
                        : {
                              id: match.id,
                              createdAt: match.createdAt,
                              ...(match.pinned === false ? { pinned: false as const } : {}),
                          };
                    const kept = await store.keepSessionRow(match.id, {
                        ...identity,
                        label: label?.trim() ? resolveAccountLabel(label, others) : match.label,
                    });
                    if (!kept) throw new Error('This wallet is already in your wallet list.');
                    setWallets(prev => prev.map(w => (w.id === match.id ? kept : w)));
                    // The row in view moved on to its kept self: its id is the one remembered.
                    const wasActive = activeWalletRef.current?.id === match.id;
                    if (activateIfNone && activeWalletRef.current && !wasActive) return;
                    assertSelectionOwner(requestGeneration);
                    await activateWallet(kept);
                    return;
                }
                if (match) throw new Error('This wallet is already in your wallet list.');
                const { id, createdAt, pinned } = rowIdentity(
                    options.kept,
                    existingWallets,
                    uuidv4
                );
                const wallet: StoredWallet = {
                    id,
                    label: resolveAccountLabel(label, existingWallets),
                    source: 'viewonly',
                    address: trimmed,
                    createdAt,
                    ...(pinned === false ? { pinned } : {}),
                    // A node kept until you leave holds it for its session alone.
                    ...(options.scope?.persistence === 'memory-only'
                        ? { ephemeral: true as const }
                        : {}),
                };
                await store.addWallet(wallet, { scope: options.scope });
                setWallets(prev => [...prev, wallet]);
                if (activateIfNone && activeWalletRef.current) return;
                assertSelectionOwner(requestGeneration);
                await activateWallet(wallet);
            }
        ),
        [withAccountTransition, activateWallet, invalidateLedgerOperation, assertSelectionOwner]
    );

    /**
     * A Ledger account from a backup file: added without the device, exactly as
     * stored after a device import. The file's record was checked by its reader
     * (canonical path, address encoded by the key); the device stays the
     * authority for signing — its key is compared with this record before any
     * signature, as for every stored Ledger account.
     */
    const restoreLedgerWallet = useCallback(
        withAccountTransition(
            async (
                account: { address: string; descriptor: LedgerAccountDescriptor },
                label?: string,
                kept?: KeptRowIdentity
            ): Promise<void> => {
                invalidateLedgerOperation();
                const requestGeneration = providerGeneration.current;
                const existingWallets = await store.getWallets();
                // Whatever prefix a watched address was typed in, it is the same account.
                const existing = existingWallets.find(w =>
                    isSameAccount(w.address, account.address)
                );
                if (existing && existing.source !== 'viewonly') {
                    throw new Error('This wallet is already in your wallet list.');
                }
                // A watched address keeps the name it was given unless the file names it, as a
                // key landing on it does (`importInAppWallet`).
                const resolvedLabel =
                    existing && !label?.trim()
                        ? existing.label
                        : resolveAccountLabel(
                              label?.trim() || ledgerAccountLabel(account.descriptor.accountIndex),
                              existingWallets
                          );
                let wallet: StoredWallet;
                if (existing) {
                    // Watched until now: the same account gains its device, in place.
                    const upgraded = await store.upgradeWatchedToLedger(
                        existing.id,
                        account.address,
                        account.descriptor,
                        resolvedLabel
                    );
                    if (!upgraded) throw new Error('This wallet is already in your wallet list.');
                    if (kept?.pinned === false && upgraded.pinned !== false) {
                        await store.updateWallet(existing.id, { pinned: false });
                        upgraded.pinned = false;
                    }
                    wallet = upgraded;
                    setWallets(prev => prev.map(w => (w.id === existing.id ? upgraded : w)));
                } else {
                    const { id, createdAt, pinned } = rowIdentity(kept, existingWallets, uuidv4);
                    wallet = {
                        id,
                        source: 'ledger',
                        address: account.address,
                        label: resolvedLabel,
                        createdAt,
                        ledger: { ...account.descriptor },
                        ...(pinned === false ? { pinned } : {}),
                    };
                    await store.addWallet(wallet);
                    setWallets(prev => [...prev, wallet]);
                }
                assertSelectionOwner(requestGeneration);
                await activateWallet(wallet);
            }
        ),
        [withAccountTransition, activateWallet, invalidateLedgerOperation, assertSelectionOwner]
    );

    // ─── Import In-App Wallet ─────────────────────────────────

    const importInAppWallet = useCallback(
        withAccountTransition(
            async (
                mnemonic: string,
                label: string,
                cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE,
                kept?: KeptRowIdentity
            ): Promise<{ isFirstLocalWallet: boolean }> => {
                invalidateLedgerOperation();
                const requestGeneration = providerGeneration.current;
                setState(prev => ({ ...prev, isConnecting: true, error: null }));
                try {
                    const { address: derivedAddress } = await deriveAddressFromSecret(
                        mnemonic,
                        cryptoType
                    );
                    const existingWallets = await store.getWallets();
                    const isFirstLocalWallet = hasNoPersistedLocalWallet(existingWallets);
                    const existing = existingWallets.find(w =>
                        isSameAccount(w.address, derivedAddress)
                    );

                    if (existing && existing.source !== 'viewonly') {
                        throw new Error('This wallet is already in your wallet list.');
                    }

                    const identity = rowIdentity(kept, existingWallets, uuidv4);
                    const id = existing?.id ?? identity.id;
                    const pinned = identity.pinned ?? existing?.pinned;
                    // A key landing on a watched address keeps the name given to that address,
                    // unless the import names it; a new account is named as every account is.
                    const resolvedLabel =
                        existing && !label.trim()
                            ? existing.label
                            : resolveAccountLabel(label, existingWallets);
                    const { address } = await importWallet(id, mnemonic, cryptoType);

                    let wallet: StoredWallet;

                    if (existing?.source === 'viewonly') {
                        // The key's own spelling of the address, should the watch have used another.
                        // A key now: the watched row's descriptor is not carried over.
                        // A key is kept for good: a session's row it lands on stops being one.
                        const {
                            signer: _watchedSigner,
                            ephemeral: _ephemeral,
                            ...watched
                        } = existing;
                        wallet = {
                            ...watched,
                            source: 'imported',
                            address,
                            label: resolvedLabel,
                            cryptoType,
                            ...(pinned === false ? { pinned } : {}),
                        };
                        await store.updateWallet(existing.id, {
                            source: 'imported',
                            address,
                            label: resolvedLabel,
                            cryptoType,
                            ...(pinned === false ? { pinned } : {}),
                        });
                        setWallets(prev => prev.map(w => (w.id === existing.id ? wallet : w)));
                    } else {
                        wallet = {
                            id,
                            label: resolvedLabel,
                            source: 'imported',
                            address,
                            createdAt: identity.createdAt,
                            cryptoType,
                            ...(pinned === false ? { pinned } : {}),
                        };
                        await store.addWallet(wallet);
                        setWallets(prev => [...prev, wallet]);
                    }

                    await persistSelection(async () => {
                        assertSelectionOwner(requestGeneration);
                        await store.setActiveWalletId(id);
                    });
                    assertSelectionOwner(requestGeneration);
                    WalletRegistry.setActiveInAppWallet(wallet);
                    activeWalletRef.current = wallet;
                    setActiveWalletLocal(wallet);

                    const resolvedAddress = await WalletRegistry.getAdapter('imported').connect();
                    assertSelectionOwner(requestGeneration);
                    setState({
                        address: resolvedAddress,
                        isConnected: true,
                        isConnecting: false,
                        error: null,
                    });
                    return { isFirstLocalWallet };
                } catch (err) {
                    captureError(err, 'wallet', 'import_in_app_wallet');
                    const walletError: WalletError = {
                        code: 'UNKNOWN_ERROR',
                        message: err instanceof Error ? err.message : 'Failed to import wallet',
                        details: err,
                    };
                    if (mounted.current && providerGeneration.current === requestGeneration) {
                        setState(prev => ({ ...prev, isConnecting: false, error: walletError }));
                    }
                    throw err;
                }
            }
        ),
        [withAccountTransition, invalidateLedgerOperation, persistSelection, assertSelectionOwner]
    );

    // ─── Switch Wallet ────────────────────────────────────────

    const switchWallet = useCallback(
        /** `remember: false` when the app moves on by itself: the stored active id stays. */
        withAccountTransition(async (id: string, remember: boolean = true): Promise<void> => {
            const wallet = wallets.find(w => w.id === id);
            if (!wallet) throw new Error(`Wallet ${id} not found`);
            if (wallet.source === 'ledger' && activeWalletRef.current?.id === id) return;
            invalidateLedgerOperation();
            const requestGeneration = providerGeneration.current;
            // Retain idle Ledger transport between Ledger accounts; the adapter verifies
            // the new account. Leaving Ledger closes it.
            if (
                activeWallet &&
                (isInAppSource(activeWallet.source) ||
                    (activeWallet.source === 'ledger' && wallet.source !== 'ledger'))
            ) {
                const currentAdapter = WalletRegistry.getAdapter(activeWallet.source);
                await currentAdapter.disconnect().catch(() => {});
            }

            try {
                assertSelectionOwner(requestGeneration);
                await activateWallet(wallet, remember);
            } catch (error) {
                // Another selection took over meanwhile: its own, said by it. A cancel here
                // comes from a selection-owner check, this one's or `activateWallet`'s own, which
                // moves the generation on; any other cancel stays what it is.
                if (
                    error instanceof LedgerOperationError &&
                    error.code === 'cancelled' &&
                    (!mounted.current || providerGeneration.current !== requestGeneration)
                ) {
                    throw new SwitchSupersededError();
                }
                throw error;
            }
            // Explicit selection gets one bounded attempt even with passive search off.
            if (wallet.source === 'ledger' && activeWalletRef.current?.id === wallet.id)
                ledgerSelectionConnection.current = wallet.id;
        }),
        [
            withAccountTransition,
            wallets,
            activeWallet,
            activateWallet,
            invalidateLedgerOperation,
            assertSelectionOwner,
        ]
    );

    // ─── Remove Wallet ────────────────────────────────────────

    // Several accounts at once (a Ledger device and everything connected through it): the
    // account the app moves on to is chosen once, from what is really left — one at a time
    // in a loop, each removal would still see the others and could land on one just removed.
    const removeWallets = useCallback(
        withAccountTransition(async (ids: readonly string[]): Promise<void> => {
            // Every stored row by its id — a pure kept for another network, out of view here,
            // included (a restore that replaces the phone removes them all).
            const targets = storedWallets.filter(w => ids.includes(w.id));
            if (targets.length === 0) return;
            const activeId = activeWalletRef.current?.id;
            const removesActive = targets.some(w => w.id === activeId);
            if (removesActive) invalidateLedgerOperation();
            // The account in view is moved on from here: the leave below waits for it.
            if (removesActive && activeId !== undefined) removingActive.current = activeId;
            const requestGeneration = providerGeneration.current;
            const removed: StoredWallet[] = [];
            // The removed rows that were the last stored one of their address: what is kept
            // about the account itself goes with those alone.
            const lastOfAddress = new Set<string>();
            // Boxed, so a removal that throws `undefined` still reads as one that failed.
            let removalFailure: { cause: unknown } | null = null;
            // The network in view when the removal began: a session's rows clean that session
            // alone, even if another comes into view while it runs.
            const scope = captureNetworkCacheScope();
            try {
                const listed = await store.getWallets();
                const stored = new Set((await store.getDurableWallets()).map(w => w.id));
                for (const wallet of targets) {
                    // Rows of its address still here: neither removed yet nor this one — a
                    // later one of the batch cleans up after it.
                    const left = listed.filter(
                        other =>
                            other.id !== wallet.id &&
                            !removed.some(gone => gone.id === other.id) &&
                            isSameAccount(other.address, wallet.address)
                    );
                    const sessionRow = store.isSessionRow(wallet.id);
                    const storedLeft = left.some(other => stored.has(other.id));
                    const last = !sessionRow && !storedLeft;
                    const places = recordPlacesOf({
                        sessionRow,
                        storedLeft,
                        sessionLeft: left.some(other => store.isSessionRow(other.id)),
                        devLeft: await devAccountKeeps(wallet.address),
                        scope,
                    });
                    // Its definition first: a row removed before it would be listed again from
                    // it, and a key deleted before it would leave a row without its secret.
                    // A session that ended meanwhile took its definitions with it: nothing to keep.
                    for (const where of places) {
                        await forgetAccountRecords(wallet.address, where).catch(error => {
                            if (!(error instanceof NotKeptError) || where === 'durable')
                                throw error;
                        });
                        // Its transactions go from the same places, and only from them: an
                        // in-flight entry of a row still here keeps its hold and its verdict.
                        // History, not the account: a failure here never stops the removal.
                        await purgeAccountPendingTransactions(wallet.address, where).then(
                            // Their receipts too: none may fire for an account that is gone.
                            ids => ids.forEach(id => void cancelFallbackNotification(id)),
                            error =>
                                console.warn(
                                    '[Wallet] Journal entries left after a removal:',
                                    error
                                )
                        );
                        await purgeSettledTransactionsForAccount(wallet.address, where).catch(
                            error =>
                                console.warn(
                                    '[Wallet] Activity records left after a removal:',
                                    error
                                )
                        );
                    }
                    // Delete crypto material for in-app wallets (not Ledger or watch-only).
                    if (isInAppSource(wallet.source)) {
                        await deleteWallet(wallet.id);
                    }

                    await persistSelection(() => store.removeWallet(wallet.id));
                    removed.push(wallet);
                    if (last) lastOfAddress.add(wallet.id);
                    // Its proxy records after the row (a read in between finds no account to
                    // write them back for); never in the way of a removal already done.
                    for (const where of places) {
                        await forgetRelationshipsNaming(wallet.address, where).catch(error =>
                            console.warn('[Wallet] Proxy records left after a removal:', error)
                        );
                    }

                    // Only after the wallet is really gone: end the Ledger session
                    // that belongs to THIS address (another Ledger account may own the
                    // live one) and drop the Savant token if it was issued for it —
                    // in-app wallets sign in too, so the auth check is by address, not
                    // by source. Cleanup failures must not abort a removal that already
                    // happened.
                    try {
                        if (wallet.source === 'ledger') {
                            await WalletRegistry.getLedgerAdapter().disconnectAddress(
                                wallet.address
                            );
                        }
                    } catch (error) {
                        console.error('[Wallet] Session cleanup on remove failed:', error);
                    }
                    try {
                        // Signed in as the account: only when no stored row of it is left.
                        if (last && (await getAuthStatus()).address === wallet.address) {
                            await authLogout();
                        }
                    } catch (error) {
                        console.error('[Wallet] Auth cleanup on remove failed:', error);
                    }
                }
            } catch (cause) {
                removalFailure = { cause };
            }
            // What did go is gone from the screen too, even when a later one failed.
            try {
                const gone = new Set(removed.map(w => w.id));
                if (gone.size > 0) {
                    // Compute remaining from closure for decision-making: a dev account no longer
                    // shown (switched off meanwhile) is not one to move on to.
                    const shownDev = getShownDevAccounts();
                    const remaining = wallets.filter(
                        w =>
                            !gone.has(w.id) &&
                            (w.source !== 'dev' || shownDev.some(dev => dev.id === w.id))
                    );

                    // Use functional updater for state update to handle concurrent modifications
                    setWallets(prev => prev.filter(w => !gone.has(w.id)));

                    if (
                        activeId !== undefined &&
                        gone.has(activeId) &&
                        activeWalletRef.current?.id === activeId &&
                        providerGeneration.current === requestGeneration &&
                        mounted.current
                    ) {
                        // A stored account first: a session's row is never the one a launch opens.
                        const next = remaining.find(w => !w.ephemeral) ?? remaining[0];
                        if (next) {
                            await activateWallet(next);
                        } else {
                            await persistSelection(async () => {
                                assertSelectionOwner(requestGeneration);
                                await store.clearActiveWalletId();
                            });
                            assertSelectionOwner(requestGeneration);
                            activeWalletRef.current = null;
                            setActiveWalletLocal(null);
                            setState({
                                address: null,
                                isConnected: false,
                                isConnecting: false,
                                error: null,
                            });
                        }
                    }

                    // Last, once the accounts are gone and the active one has moved on:
                    // what was cached about them goes too — snapshot and history, every
                    // network scope. Fire-and-forget: the removal is already done, and a
                    // cleanup failure must not undo it; an orphaned cache key is never
                    // read again.
                    for (const wallet of removed.filter(entry => lastOfAddress.has(entry.id))) {
                        void clearAccountCaches(wallet.address).catch(error => {
                            console.error('[Wallet] Cache cleanup on remove failed:', error);
                        });
                    }
                }
            } catch (error) {
                // After a failed removal, its own failure is the one the caller hears;
                // moving off the removed account failing as well only follows from it.
                if (!removalFailure) throw error;
                console.error('[Wallet] Moving on after a failed removal failed:', error);
            } finally {
                if (removingActive.current === activeId) {
                    removingActive.current = null;
                    if (mounted.current) setRemovalsEnded(count => count + 1);
                }
            }
            if (removalFailure) throw removalFailure.cause;
        }),
        [
            withAccountTransition,
            storedWallets,
            wallets,
            activateWallet,
            invalidateLedgerOperation,
            persistSelection,
            assertSelectionOwner,
        ]
    );

    const removeWallet = useCallback((id: string) => removeWallets([id]), [removeWallets]);

    /** No account in view: the one that was is let go, and nothing takes its place. */
    const leaveActiveWallet = useCallback(async (wallet: StoredWallet) => {
        await WalletRegistry.getAdapter(wallet.source).disconnect();
        activeWalletRef.current = null;
        setActiveWalletLocal(null);
        setState({ address: null, isConnected: false, isConnecting: false, error: null });
    }, []);

    // A pure proxy is shown only on its own network, and a session's row only in its session:
    // in view when the network changes, the app goes to the first account the new one shows, or
    // to none — once that network's pures are read, never on a guess. The stored active id
    // stays: coming back, the launch opens where the person left it.
    const pureLeave = usePacedLeave();
    useEffect(() => {
        if (
            puresKnown &&
            activeWallet &&
            // Being removed, it is moved on from by the removal itself.
            removingActive.current !== activeWallet.id &&
            (signerDescriptorOf(activeWallet)?.kind === 'pure_proxy' || activeWallet.ephemeral) &&
            !wallets.some(wallet => wallet.id === activeWallet.id)
        ) {
            const next = wallets[0] ?? null;
            const current = activeWallet;
            pureLeave.start(
                () => (next ? switchWallet(next.id, false) : leaveActiveWallet(current)),
                '[Wallet] Leaving an account this network does not show failed:'
            );
        }
        return pureLeave.cancel;
    }, [
        puresKnown,
        activeWallet,
        wallets,
        switchWallet,
        leaveActiveWallet,
        removalsEnded,
        pureLeave.attempt,
        pureLeave.start,
        pureLeave.cancel,
    ]);

    // A dev account is in the list only while Developer mode shows it: switched off or hidden
    // while active, the app goes to a stored account at its address, else back to the account
    // it was on before, or to none. It is kept while it would be listed if shown — held, and
    // no stored account at its address — and nothing is left while what is held is unknown.
    const heldDevAccounts = useHeldDevAccounts();
    const devLeave = usePacedLeave();
    useEffect(() => {
        const kept = (held: readonly StoredWallet[] | null, id: string) =>
            held === null || withShownDevAccounts(shownRows, held).some(w => w.id === id);
        if (
            activeWallet &&
            !isStoredSource(activeWallet.source) &&
            !kept(heldDevAccounts, activeWallet.id)
        ) {
            const current = activeWallet;
            devLeave.start(async () => {
                const next = accountAfterDevAccount(
                    shownRows,
                    current.address,
                    await store.getActiveWalletId()
                );
                if (activeWalletRef.current?.id !== current.id) return;
                if (kept(getHeldDevAccounts(), current.id)) return;
                if (next) return switchWallet(next.id);
                await leaveActiveWallet(current);
            }, '[Wallet] Leaving a hidden dev account failed:');
        }
        return devLeave.cancel;
    }, [
        activeWallet,
        heldDevAccounts,
        shownRows,
        switchWallet,
        leaveActiveWallet,
        devLeave.attempt,
        devLeave.start,
        devLeave.cancel,
    ]);

    // A dev account switched on with no account on the phone becomes the one in view, as an
    // account added here does when none is: the Wallet tab never reads empty beside it.
    const firstDevAccountId = shownRows.length === 0 ? (wallets[0]?.id ?? null) : null;
    useEffect(() => {
        if (!isHydrated || activeWallet !== null || firstDevAccountId === null) return;
        void switchWallet(firstDevAccountId).catch(cause =>
            captureError(cause, 'wallet', 'dev_account_activate')
        );
    }, [isHydrated, activeWallet, firstDevAccountId, switchWallet]);

    // ─── Ledger device ────────────────────────────────────────

    // The device an account just connected through, recorded on it: the device list, the
    // badge and the next automatic connection then name the device in use, not the one it
    // was imported with. Queued with the selection and removal writes of the account list,
    // so it can never bring back an account removed meanwhile; a superseded provider writes
    // nothing.
    const recordLedgerDevice = useCallback(
        async (walletId: string, requestGeneration: number): Promise<boolean> => {
            const device = WalletRegistry.getLedgerAdapter().getConnectedDevice();
            if (!device) return false;
            return persistSelection(async () => {
                if (!mounted.current || providerGeneration.current !== requestGeneration)
                    return false;
                const updated = await store.updateLedgerDevice(walletId, device);
                const ledger = updated?.ledger;
                if (!ledger) return false;
                setWallets(prev => prev.map(w => (w.id === walletId ? { ...w, ledger } : w)));
                setActiveWalletLocal(prev => (prev?.id === walletId ? { ...prev, ledger } : prev));
                const active = activeWalletRef.current;
                if (active?.id === walletId)
                    WalletRegistry.setActiveLedgerWallet({ ...active, ledger });
                return true;
            });
        },
        [persistSelection]
    );

    /**
     * Names the device of Ledger accounts that named none — restored from a backup, which
     * cannot carry a phone's Bluetooth id. The caller has just read each account's address
     * from that device at the account's own path and found the stored key: only then is
     * the device theirs. Same queue and same check as a connection's own record. Resolves
     * to how many accounts were linked: a record the check refuses, or an account gone
     * meanwhile, is not one.
     */
    const linkLedgerDevice = useCallback(
        (walletIds: readonly string[], device: LedgerDeviceFields): Promise<number> =>
            persistSelection(async () => {
                let linked = 0;
                for (const walletId of walletIds) {
                    if (!mounted.current) return linked;
                    const updated = await store.updateLedgerDevice(walletId, device);
                    const ledger = updated?.ledger;
                    if (!ledger) continue;
                    linked += 1;
                    setWallets(prev => prev.map(w => (w.id === walletId ? { ...w, ledger } : w)));
                    setActiveWalletLocal(prev =>
                        prev?.id === walletId ? { ...prev, ledger } : prev
                    );
                    const active = activeWalletRef.current;
                    if (active?.id === walletId)
                        WalletRegistry.setActiveLedgerWallet({ ...active, ledger });
                }
                return linked;
            }),
        [persistSelection]
    );

    // ─── Rename Wallet ────────────────────────────────────────

    const renameWallet = useCallback(
        async (id: string, label: string): Promise<void> => {
            await store.renameWallet(id, label);
            setWallets(prev => prev.map(w => (w.id === id ? { ...w, label } : w)));
            // So a backup carries the name shown; the row is renamed whatever this does.
            const renamed = wallets.find(w => w.id === id);
            if (renamed) {
                void renameDefinition(renamed.address, label, captureNetworkCacheScope()).catch(
                    error => console.warn('[Wallet] Could not rename the kept definition:', error)
                );
            }
            if (activeWallet?.id === id) {
                setActiveWalletLocal(prev => (prev ? { ...prev, label } : prev));
            }
        },
        [activeWallet, wallets]
    );

    // ─── Portfolio visibility ─────────────────────────────────

    const setShownInPortfolio = useCallback(async (id: string, shown: boolean): Promise<void> => {
        await store.setHiddenFromPortfolio(id, !shown);
        const apply = (wallet: StoredWallet): StoredWallet => {
            if (shown) {
                const { hiddenFromPortfolio: _hidden, ...rest } = wallet;
                return rest;
            }
            return { ...wallet, hiddenFromPortfolio: true };
        };
        setWallets(prev => prev.map(w => (w.id === id ? apply(w) : w)));
        // Read at the moment it lands: the active account may have changed meanwhile.
        setActiveWalletLocal(prev => (prev?.id === id ? apply(prev) : prev));
    }, []);

    // Rows another store wrote — a kept multisig or pure definition, a delegated row — read
    // back as they are now; the active account keeps its place, with its row's new fields.
    /** Resolves the list read, or null when it did not read (nothing changed). */
    const readList = useCallback(async (): Promise<StoredWallet[] | null> => {
        let saved: StoredWallet[];
        let durable: StoredWallet[];
        try {
            [saved, durable] = await Promise.all([store.getWallets(), store.getDurableWallets()]);
        } catch (error) {
            // Kept as it was: a list that did not read is never shown as one emptied.
            console.warn('[Wallet] The accounts could not be read again:', error);
            return null;
        }
        if (!mounted.current) return null;
        setWallets(saved);
        keepDurableWallets(durable);
        setWalletsRead(true);
        setActiveWalletLocal(prev => {
            const fresh = prev ? saved.find(w => w.id === prev.id) : undefined;
            if (fresh && activeWalletRef.current?.id === fresh.id) activeWalletRef.current = fresh;
            return fresh ?? prev;
        });
        return saved;
    }, []);
    const reloadWallets = useCallback(async (): Promise<void> => {
        await readList();
    }, [readList]);

    // Read again for every change a session makes to the list, and for every network session:
    // a node kept until you leave adds and drops its own rows.
    useEffect(() => store.subscribeWallets(() => void reloadWallets()), [reloadWallets]);
    const generationAtLaunch = useRef(generation);
    useEffect(() => {
        if (generation !== generationAtLaunch.current) void reloadWallets();
    }, [generation, reloadWallets]);

    const pureKeptOn = useCallback(
        (address: string, genesis: string) =>
            keptPures === null
                ? null
                : (keptPures[genesis.toLowerCase()] ?? []).some(kept =>
                      isSameAccount(kept, address)
                  ),
        [keptPures]
    );

    // A launch whose read failed reads again as a launch does — the list, then the account last
    // in view (2026-10-30) — when the app comes back, and when a site asks meanwhile.
    const readingAgain = useRef<Promise<void> | null>(null);
    const readWalletsAgain = useCallback((): Promise<void> => {
        // Only after the launch's own read: before, that read is still the one under way.
        if (!isHydrated) return Promise.resolve();
        if (readingAgain.current) return readingAgain.current;
        const run = (async () => {
            const requestGeneration = providerGeneration.current;
            const saved = await readList();
            if (!saved || activeWalletRef.current) return;
            const activeId = await store.getActiveWalletId();
            assertSelectionOwner(requestGeneration);
            if (!activeId) return;
            const wallet = saved.find(w => w.id === activeId);
            // An id of an account no longer here is let go, as a launch lets it go.
            if (!wallet) {
                await persistSelection(async () => {
                    assertSelectionOwner(requestGeneration);
                    await store.clearActiveWalletId();
                });
                return;
            }
            if (!activeWalletRef.current) await activateWallet(wallet);
        })()
            .catch(error => console.warn('[Wallet] Could not read the accounts again:', error))
            .finally(() => {
                readingAgain.current = null;
            });
        readingAgain.current = run;
        return run;
    }, [isHydrated, readList, assertSelectionOwner, activateWallet, persistSelection]);
    useEffect(() => {
        // Only once the launch's own read has run and failed.
        if (!isHydrated || walletsRead) return undefined;
        const subscription = AppState.addEventListener('change', next => {
            if (next === 'active') void readWalletsAgain();
        });
        return () => subscription.remove();
    }, [isHydrated, walletsRead, readWalletsAgain]);

    // ─── Disconnect ───────────────────────────────────────────

    // ─── Sign ─────────────────────────────────────────────────

    /**
     * The one "Confirm transactions" chokepoint for in-app signing: every
     * send, swap, WalletConnect transaction, proxy and multisig call funnels
     * into signTransaction/signTransactionAs. Ledger is exempt — the device
     * itself confirms. signMessage is exempt TODAY because it only serves
     * in-app SIWS/auth payloads; the moment external message-sign requests
     * (dApp connect) route through it, it must come through here too.
     * Returns a FRESH lease: the lease taken before the prompt may be a
     * generation old (the lease brand does not re-check the generation),
     * and a session that locked under the prompt must refuse to sign.
     */
    /** A fresh signing lease where consent already stands; a session locked
     *  under the way is a decline, not a failure. */
    const acquireLeaseAsConsented = useCallback((): AppLockOperationLease => {
        try {
            return acquireOperationLease();
        } catch (cause) {
            if (cause instanceof AppLockOperationBlockedError) {
                throw new TransactionConfirmationError('cancelled');
            }
            throw cause;
        }
    }, [acquireOperationLease]);

    const confirmTransactionIfRequired = useCallback(async (): Promise<AppLockOperationLease> => {
        // load() resolves the stored value (cached after the first read):
        // a WalletConnect request racing a cold start must not skip the
        // confirmation just because the store has not answered yet.
        if (await confirmTransactionsStore.load()) {
            const auth = await requireFreshAuthentication('Confirm transaction');
            if (!auth.ok) {
                throw new TransactionConfirmationError(
                    auth.reason === 'cancelled'
                        ? 'cancelled'
                        : auth.reason === 'lockout'
                          ? 'lockout'
                          : 'failed'
                );
            }
        }
        return acquireLeaseAsConsented();
    }, [acquireLeaseAsConsented, requireFreshAuthentication]);

    const signMessage = useCallback(
        async (message: string): Promise<string> => {
            const lease = acquireOperationLease();
            if (!state.isConnected || !activeWallet) throw new Error('No wallet connected');
            if (activeWallet.source === 'viewonly') {
                throw new Error('View-only wallet cannot sign messages');
            }
            const adapter = WalletRegistry.getAdapter(activeWallet.source);
            return executeWithAppLockOperationLease(lease, () => adapter.signMessage(message));
        },
        [state.isConnected, activeWallet, acquireOperationLease]
    );

    const signTransaction = useCallback(
        async (
            payload: TransactionPayload,
            options: LedgerOperationOptions = {},
            // Internal: an intent's held consent stands in for the per-call
            // chokepoint. Only createTransactionIntent passes it.
            confirm: () => Promise<AppLockOperationLease> = confirmTransactionIfRequired
        ): Promise<string> => {
            // A locked session refusing to sign is a DECLINE to every caller
            // (an intent's wrapper signature included), never a hard failure.
            const lease = acquireLeaseAsConsented();
            if (!state.isConnected || !activeWallet) throw new Error('No wallet connected');
            if (activeWallet.source === 'viewonly') {
                throw new Error('View-only wallet cannot sign transactions');
            }
            if (activeWallet.source === 'ledger') {
                // A mode0 review cannot authorize a mode1 device signature/fee silently.
                if (payload.mode !== 1)
                    throw new Error('Ledger signing requires a mode1 fee and payload review');
                const operation = captureLedgerOperation(activeWallet.id);
                const connection = ledgerOperation.current!;
                const client = getActiveSubtensorClient();
                const { current, cancel, owned } = claimLedgerSigning(
                    ledgerSigning,
                    operation,
                    options
                );
                try {
                    return await executeWithAppLockOperationLease(lease, async () => {
                        if (!current()) throw new LedgerOperationError('cancelled');
                        if (typeof __DEV__ !== 'undefined' && __DEV__)
                            console.log('[LedgerTiming]', Date.now(), 'provider:prepare-start');
                        const prepared = await client.prepareLedgerTransaction(payload, owned);
                        if (typeof __DEV__ !== 'undefined' && __DEV__)
                            console.log('[LedgerTiming]', Date.now(), 'provider:prepare-done');
                        assertLedgerPreparedTransaction(prepared, payload);
                        const signed = await WalletRegistry.getLedgerAdapter().signTransaction(
                            prepared.payload,
                            { prepared, options: owned }
                        );
                        if (!current()) throw new LedgerOperationError('cancelled');
                        if (typeof __DEV__ !== 'undefined' && __DEV__)
                            console.log(
                                '[LedgerTiming]',
                                Date.now(),
                                'provider:signature-received'
                            );
                        // Device work is complete; chain validation and publication still
                        // belong to this request, independently of the idle connection.
                        WalletRegistry.getLedgerAdapter().retainConnection({
                            signal: connection.signal,
                            isCurrent: connection.isCurrent,
                        });
                        owned.onProgress?.('validating-transaction');
                        await revalidateLedgerPreparedTransaction(prepared);
                        if (typeof __DEV__ !== 'undefined' && __DEV__)
                            console.log(
                                '[LedgerTiming]',
                                Date.now(),
                                'provider:post-sign-validation-done'
                            );
                        assertLedgerPreparedTransaction(prepared, payload);
                        if (!current()) throw new LedgerOperationError('cancelled');
                        return signed;
                    });
                } catch (error) {
                    ledgerRetryAfter.current = Date.now() + 30_000;
                    operation.cancel();
                    throw error;
                } finally {
                    options.signal?.removeEventListener('abort', cancel);
                    operation.cancel();
                    ledgerSigning.current -= 1;
                    if (mounted.current) setState(previous => ({ ...previous }));
                }
            }
            const adapter = WalletRegistry.getAdapter(activeWallet.source);
            const confirmedLease = await confirm();
            return executeWithAppLockOperationLease(confirmedLease, () =>
                adapter.signTransaction(payload)
            );
        },
        [
            state.isConnected,
            activeWallet,
            acquireLeaseAsConsented,
            captureLedgerOperation,
            confirmTransactionIfRequired,
        ]
    );

    const signTransactionAs = useCallback(
        async (
            walletId: string,
            payload: TransactionPayload,
            // Internal: see signTransaction.
            confirm: () => Promise<AppLockOperationLease> = confirmTransactionIfRequired
        ): Promise<string> => {
            // Fail-fast only: a locked session throws here, synchronously,
            // before any confirmation prompt could appear over the cover —
            // and as a decline, like every signing refusal.
            acquireLeaseAsConsented();
            const wallet = wallets.find(candidate => candidate.id === walletId);
            if (!wallet) throw new Error('Relay account is no longer on this device');
            if (!isInAppSource(wallet.source)) {
                throw new Error('Only an in-app account can sign as a relay');
            }
            const confirmedLease = await confirm();
            return executeWithAppLockOperationLease(confirmedLease, () =>
                inAppSignTransaction(
                    wallet.id,
                    payload,
                    wallet.cryptoType ?? DEFAULT_WALLET_CRYPTO_TYPE
                )
            );
        },
        [wallets, acquireLeaseAsConsented, confirmTransactionIfRequired]
    );

    /**
     * The device boundary for one signature by a Ledger row — a route's leaf or a site's
     * signer alike: contention with every other Ledger operation, one owned lifecycle,
     * and the Ledger in view connected again after. Returns the assembled extrinsic. The
     * caller owns its lease, its own world's freshness (`still`) and what is prepared for the
     * device (`prepare`).
     */
    const onLedgerRow = useCallback(
        async <T,>(input: {
            readonly leaf: StoredWallet;
            readonly lease: AppLockOperationLease;
            readonly options: LedgerOperationOptions;
            /** The caller's world beyond the device lifecycle: false ends the signature. */
            readonly still: () => boolean;
            /** What the row signs, with its device connected and its operation current. */
            readonly work: (
                adapter: ReturnType<typeof WalletRegistry.getLedgerAdapter>,
                owned: LedgerOperationOptions,
                current: () => boolean
            ) => Promise<T>;
        }): Promise<T> => {
            const { leaf, lease, options } = input;
            if (
                leaf.source !== 'ledger' ||
                !isValidLedgerAccountDescriptor(leaf.ledger, leaf.address)
            ) {
                throw new Error('This account holds no key on this device.');
            }
            // Its device is named once it has connected here; until then it cannot be reached.
            if (!leaf.ledger?.deviceId) {
                throw new Error(LEDGER_NOT_CONNECTED);
            }
            if (ledgerBackgrounded.current) throw new LedgerOperationError('cancelled');
            if (
                ledgerRegistration.current ||
                ledgerSigning.current > 0 ||
                connectingLedger.current ||
                accountTransitions.current > 0 ||
                (ledgerPurpose.current === 'import' && ledgerOperation.current?.isCurrent())
            )
                throw new LedgerOperationError('busy');
            // The device is this row's for this signature: whatever the account in view held
            // on it is let go, and is connected again once the signature is done (below).
            const viewedBefore = activeWalletRef.current;
            const viewedLedger = viewedBefore?.source === 'ledger';
            invalidateLedgerOperation();
            const adapter = WalletRegistry.getLedgerAdapter();
            const ownerGeneration = providerGeneration.current;
            const controller = new AbortController();
            const operation: LedgerWalletOperation = {
                signal: controller.signal,
                isCurrent() {
                    if (
                        controller.signal.aborted ||
                        ledgerBackgrounded.current ||
                        !mounted.current ||
                        ledgerLeafOperation.current !== operation ||
                        providerGeneration.current !== ownerGeneration ||
                        !input.still()
                    )
                        return false;
                    try {
                        const current = acquireOperationLease();
                        return (
                            current.policy === lease.policy &&
                            current.generation === lease.generation
                        );
                    } catch {
                        return false;
                    }
                },
                cancel() {
                    adapter.cancelOperation(controller.signal, false);
                    controller.abort();
                    if (ledgerLeafOperation.current === operation)
                        ledgerLeafOperation.current = null;
                },
            };
            ledgerLeafOperation.current = operation;
            const { current, cancel, owned } = claimLedgerSigning(
                ledgerSigning,
                operation,
                options
            );
            try {
                return await executeWithAppLockOperationLease(lease, async () => {
                    await adapter.connect({
                        ...owned,
                        timeoutMs: options.timeoutMs ?? 30_000,
                        account: leaf,
                    });
                    if (!current()) throw new LedgerOperationError('cancelled');
                    const signed = await input.work(adapter, owned, current);
                    if (!current()) throw new LedgerOperationError('cancelled');
                    return signed;
                });
            } finally {
                options.signal?.removeEventListener('abort', cancel);
                // Releases the row's own operation and the session it proved — nothing another
                // operation holds.
                operation.cancel();
                ledgerSigning.current -= 1;
                if (mounted.current) {
                    // A Ledger in view is connected again, as an explicit selection is, whether
                    // or not automatic connection is on.
                    const viewed = activeWalletRef.current;
                    if (
                        viewedLedger &&
                        viewed?.source === 'ledger' &&
                        viewed.id === viewedBefore?.id
                    )
                        ledgerSelectionConnection.current = viewed.id;
                    setLedgerActivation(value => value + 1);
                    setState(previous => ({ ...previous }));
                }
            }
        },
        [acquireOperationLease, invalidateLedgerOperation]
    );

    const signOnLedgerRow = useCallback(
        (input: {
            readonly leaf: StoredWallet;
            readonly payload: TransactionPayload;
            readonly lease: AppLockOperationLease;
            readonly options: LedgerOperationOptions;
            readonly still: () => boolean;
            readonly prepare: (
                client: ReturnType<typeof getActiveSubtensorClient>,
                owned: LedgerOperationOptions
            ) => Promise<LedgerPreparedTransaction>;
            /** A site's mode0 payload prepared as mode1 with the app's digest. */
            readonly metadataRewritten?: boolean;
        }): Promise<string> => {
            const { leaf, payload } = input;
            if (leaf.source === 'ledger' && payload.address !== leaf.address) {
                throw new LedgerOperationError('wrong-account');
            }
            const client = getActiveSubtensorClient();
            return onLedgerRow({
                leaf,
                lease: input.lease,
                options: input.options,
                still: input.still,
                work: async (adapter, owned, current) => {
                    const prepared = await input.prepare(client, owned);
                    assertLedgerPreparedTransaction(prepared, payload, input.metadataRewritten);
                    const signed = await adapter.signTransaction(prepared.payload, {
                        prepared,
                        options: owned,
                        account: leaf,
                    });
                    if (!current()) throw new LedgerOperationError('cancelled');
                    owned.onProgress?.('validating-transaction');
                    await revalidateLedgerPreparedTransaction(prepared);
                    assertLedgerPreparedTransaction(prepared, payload, input.metadataRewritten);
                    return signed;
                },
            });
        },
        [onLedgerRow]
    );

    const signAsLeaf = useCallback(
        async (
            route: { readonly leaf: string; readonly target: string },
            payload: TransactionPayload,
            options: LedgerOperationOptions = {},
            // Internal: an intent's held consent stands in for the per-call chokepoint, so a
            // routed shield's two signatures ask once. Only createTransactionIntent passes it.
            confirm: () => Promise<AppLockOperationLease> = confirmTransactionIfRequired
        ): Promise<string> => {
            // A locked session refuses before any prompt or device action, as a decline.
            const lease = acquireLeaseAsConsented();
            const leaf = walletsRef.current.find(candidate => candidate.id === route.leaf);
            if (!leaf) throw new Error('The signing account is no longer on this device.');
            const viewed = activeWalletRef.current;
            // The route acts for the account in view, and for no other.
            if (!viewed || !isSameAccount(viewed.address, route.target)) {
                throw new Error('The account in view is not the one this route signs for.');
            }
            const target = viewed.id;
            // A route never ends in the account it acts for: that one signs for itself.
            if (leaf.id === target) throw new Error('The account in view signs for itself.');
            const ownerNetwork = networkGeneration.current;
            if (isInAppSource(leaf.source)) {
                // The payload names its signer: a key signs only what names it.
                if (payload.address !== leaf.address) {
                    throw new Error('The transaction names another signing account.');
                }
                const confirmedLease = await confirm();
                // The prompt took time: what it was asked for must still stand.
                if (
                    !mounted.current ||
                    activeWalletRef.current?.id !== target ||
                    networkGeneration.current !== ownerNetwork ||
                    !walletsRef.current.some(candidate => candidate.id === leaf.id) ||
                    options.signal?.aborted ||
                    options.isCurrent?.() === false
                ) {
                    throw new TransactionConfirmationError('cancelled');
                }
                return executeWithAppLockOperationLease(confirmedLease, () =>
                    inAppSignTransaction(
                        leaf.id,
                        payload,
                        leaf.cryptoType ?? DEFAULT_WALLET_CRYPTO_TYPE
                    )
                );
            }
            if (
                leaf.source !== 'ledger' ||
                !isValidLedgerAccountDescriptor(leaf.ledger, leaf.address)
            ) {
                throw new Error('This account holds no key on this device.');
            }
            // A mode0 review cannot authorize a mode1 device signature/fee silently.
            if (payload.mode !== 1)
                throw new Error('Ledger signing requires a mode1 fee and payload review');
            return signOnLedgerRow({
                leaf,
                payload,
                lease,
                options,
                still: () =>
                    networkGeneration.current === ownerNetwork &&
                    activeWalletRef.current?.id === target &&
                    walletsRef.current.some(candidate => candidate.id === leaf.id),
                prepare: (client, owned) => client.prepareLedgerTransaction(payload, owned),
            });
        },
        [acquireLeaseAsConsented, confirmTransactionIfRequired, signOnLedgerRow]
    );

    const createTransactionIntent = useCallback(
        ({ deviceConfirmed }: { deviceConfirmed: boolean }): TransactionIntentSigners => {
            // The rules of the held consent live in createIntentConsent; here
            // only the wiring: the full chokepoint for the first signature,
            // the plain lease for the rest, the generation as the boundary.
            const consent = createIntentConsent<AppLockOperationLease>({
                deviceConfirmed,
                generationKey: () => {
                    const lock = getAppLockState();
                    return lock.status === 'enabled' ? lock.generation : -1;
                },
                confirmAndLease: confirmTransactionIfRequired,
                leaseOnly: acquireLeaseAsConsented,
            });
            return {
                signTransaction: (payload, options) => signTransaction(payload, options, consent),
                signTransactionAs: (walletId, payload) =>
                    signTransactionAs(walletId, payload, consent),
                signAsLeaf: (route, payload) => signAsLeaf(route, payload, {}, consent),
            };
        },
        [
            acquireLeaseAsConsented,
            confirmTransactionIfRequired,
            getAppLockState,
            signTransaction,
            signTransactionAs,
            signAsLeaf,
        ]
    );

    /** The in-app account a site's request names, or a refusal in words. */
    const siteSigner = useCallback(
        (address: string): StoredWallet => {
            const wallet = wallets.find(candidate => isSameAccount(candidate.address, address));
            if (!wallet) throw new Error('This account is not on this device.');
            if (!isInAppSource(wallet.source)) {
                throw new Error('Only an account whose key is in TAOApp can sign for a site.');
            }
            return wallet;
        },
        [wallets]
    );

    /**
     * The chokepoint for signing for a site: a locked session refuses before any prompt, then
     * the fresh check under the app's own rule, then the lease at once. A key on this phone is
     * asked for only when App Lock's "Confirm transactions" is on, as the app's own signatures
     * are; a Ledger never — its own screen is the confirmation (2026-10-23).
     */
    const leaseForSite = useCallback(
        async (prompt: string, signer: 'key' | 'ledger'): Promise<AppLockOperationLease> => {
            // Fail-fast: no prompt is drawn over the lock cover.
            acquireOperationLease();
            // load(), not the cache: a request racing a cold start must not skip the check
            // just because the store has not answered yet.
            const confirm = signer === 'key' && (await confirmTransactionsStore.load());
            return freshSiteLease(
                requireFreshAuthentication,
                acquireOperationLease,
                prompt,
                confirm
            );
        },
        [acquireOperationLease, requireFreshAuthentication]
    );

    const signPayloadForSite = useCallback(
        async (address: string, payload: TransactionPayload, prompt: string) => {
            const wallet = siteSigner(address);
            const lease = await leaseForSite(prompt, 'key');
            return executeWithAppLockOperationLease(lease, () =>
                inAppSignPayload(
                    wallet.id,
                    payload,
                    wallet.cryptoType ?? DEFAULT_WALLET_CRYPTO_TYPE
                )
            );
        },
        [siteSigner, leaseForSite]
    );

    /**
     * A site's transaction signed on a Ledger (revised 2026-10-23): the chokepoint every
     * site signature has (a locked session refuses, then the fresh check naming the site), then
     * the device's own review. The device signs only its own metadata digest (mode1), so a
     * site's mode0 payload keeps its call, nonce, era and tip and has the metadata mode
     * rewritten — like the extension signs them; a routed leaf's payload is the app's own mode1
     * review. Either way the site must take the assembled transaction back
     * (`withSignedTransaction`); the signature beside it covers those rebuilt bytes.
     */
    const signSitePayloadOnLedger = useCallback(
        async (
            address: string,
            payload: TransactionPayload,
            prompt: string,
            options: LedgerOperationOptions = {}
        ): Promise<{ signature: string; signedExtrinsic: string }> => {
            const wallet = walletsRef.current.find(candidate =>
                isSameAccount(candidate.address, address)
            );
            if (!wallet) throw new Error('This account is not on this device.');
            if (payload.address !== wallet.address) {
                throw new Error('The transaction names another signing account.');
            }
            const ownerNetwork = networkGeneration.current;
            const lease = await leaseForSite(prompt, 'ledger');
            // The payload the device really signed: a site's mode0 one comes back rewritten.
            let signedPayload: TransactionPayload = payload;
            const signedExtrinsic = await signOnLedgerRow({
                leaf: wallet,
                payload,
                lease,
                options,
                metadataRewritten: payload.mode !== 1,
                still: () =>
                    networkGeneration.current === ownerNetwork &&
                    walletsRef.current.some(candidate => candidate.id === wallet.id),
                prepare: async (client, owned) => {
                    const prepared =
                        payload.mode === 1
                            ? await client.prepareLedgerTransaction(payload, owned)
                            : await client.prepareLedgerSiteTransaction(payload, owned);
                    signedPayload = prepared.payload;
                    return prepared;
                },
            });
            return {
                signature: ledgerSiteSignatureOf(signedPayload, signedExtrinsic),
                signedExtrinsic,
            };
        },
        [leaseForSite, signOnLedgerRow]
    );

    const signBytesForSite = useCallback(
        async (
            address: string,
            bytes: Uint8Array,
            prompt: string,
            options: LedgerOperationOptions = {}
        ) => {
            const held = walletsRef.current.find(candidate =>
                isSameAccount(candidate.address, address)
            );
            // Its own screen is the confirmation; the device shows what it signs.
            if (held?.source === 'ledger') {
                const ownerNetwork = networkGeneration.current;
                return onLedgerRow({
                    leaf: held,
                    lease: await leaseForSite(prompt, 'ledger'),
                    options,
                    still: () =>
                        networkGeneration.current === ownerNetwork &&
                        walletsRef.current.some(candidate => candidate.id === held.id),
                    work: (adapter, owned) =>
                        adapter.signMessageBytes(bytes, { account: held, options: owned }),
                });
            }
            const wallet = siteSigner(address);
            const lease = await leaseForSite(prompt, 'key');
            return executeWithAppLockOperationLease(lease, () =>
                inAppSignWrappedBytes(
                    wallet.id,
                    wallet.address,
                    bytes,
                    wallet.cryptoType ?? DEFAULT_WALLET_CRYPTO_TYPE
                )
            );
        },
        [siteSigner, leaseForSite, onLedgerRow]
    );

    // ─── Utility ──────────────────────────────────────────────

    const clearError = useCallback(() => {
        setState(prev => ({ ...prev, error: null }));
    }, []);

    const reconnect = useCallback(
        async (
            options?: LedgerOperationOptions & {
                deviceId?: string;
                operation?: LedgerWalletOperation;
            }
        ): Promise<string> => {
            if (!activeWallet) throw new Error('No active wallet');
            if (activeWallet.source === 'ledger') {
                if (activeWalletRef.current?.id !== activeWallet.id)
                    throw new LedgerOperationError('cancelled');
                const pending = connectingLedger.current;
                if (
                    !options?.operation &&
                    pending?.walletId === activeWallet.id &&
                    pending.operation.isCurrent()
                ) {
                    ledgerAutomaticConnection.current = null;
                    return pending.promise;
                }
                if (
                    ledgerSigning.current > 0 ||
                    accountTransitions.current > 0 ||
                    (ledgerPurpose.current === 'import' &&
                        ledgerOperation.current?.isCurrent() &&
                        options?.operation !== ledgerOperation.current)
                )
                    throw new LedgerOperationError('busy');
                const operation = options?.operation ?? beginLedgerOperation('connection');
                const externalSignal = options?.signal;
                if (externalSignal && externalSignal !== operation.signal) {
                    const abort = () => operation.cancel();
                    externalSignal.addEventListener('abort', abort, { once: true });
                    operation.signal.addEventListener(
                        'abort',
                        () => externalSignal.removeEventListener('abort', abort),
                        { once: true }
                    );
                    if (externalSignal.aborted) operation.cancel();
                }
                if (ledgerOperation.current !== operation || !operation.isCurrent())
                    throw new LedgerOperationError('cancelled');
                const wallet = activeWallet;
                const requestGeneration = providerGeneration.current;
                ledgerAutomaticBlocked.current = null;
                let found = false;
                setState({
                    address: wallet.address,
                    isConnected: false,
                    isConnecting: true,
                    error: null,
                });
                const attempt = (async () => {
                    try {
                        WalletRegistry.setActiveLedgerWallet(wallet);
                        const address = await WalletRegistry.getLedgerAdapter().connect({
                            ...options,
                            signal: operation.signal,
                            isCurrent: operation.isCurrent,
                            onProgress: progress => {
                                if (progress !== 'scanning') found = true;
                                options?.onProgress?.(progress);
                            },
                        });
                        if (!operation.isCurrent()) throw new LedgerOperationError('cancelled');
                        ledgerPurpose.current = 'connection';
                        ledgerRetryAfter.current = 0;
                        const recording = recordLedgerDevice(wallet.id, requestGeneration);
                        if (options?.deviceId && !wallet.ledger?.deviceId) {
                            // A restored account's first manual connection completes only
                            // once its device is saved, before offering auto-connect.
                            if (!(await recording)) throw new LedgerOperationError('device-error');
                            if (!operation.isCurrent()) throw new LedgerOperationError('cancelled');
                        } else {
                            void recording.catch(error => {
                                console.error('[Wallet] Ledger device not recorded:', error);
                            });
                        }
                        // The subscription publishes readiness. A device event may have
                        // arrived since connect resolved; never overwrite it with `true`.
                        return address;
                    } catch (error) {
                        if (
                            mounted.current &&
                            providerGeneration.current === requestGeneration &&
                            activeWalletRef.current?.id === wallet.id
                        ) {
                            const normalized = normalizeLedgerError(error);
                            if (found) ledgerRetryAfter.current = Date.now() + 30_000;
                            if (
                                !['timeout', 'disconnected', 'device-error'].includes(
                                    normalized.code
                                )
                            )
                                ledgerAutomaticBlocked.current = automaticAttempt.current;
                            setState({
                                ledgerConnection:
                                    WalletRegistry.getLedgerAdapter().getConnectionState(),
                                address: wallet.address,
                                isConnected: false,
                                isConnecting: false,
                                error: {
                                    code:
                                        normalized.code === 'rejected'
                                            ? 'CONNECTION_REJECTED'
                                            : 'CONNECTION_FAILED',
                                    message: normalized.message,
                                },
                            });
                        }
                        operation.cancel();
                        throw normalizeLedgerError(error);
                    }
                })();
                const entry = { walletId: wallet.id, operation, promise: attempt };
                connectingLedger.current = entry;
                try {
                    return await attempt;
                } finally {
                    if (connectingLedger.current === entry) {
                        connectingLedger.current = null;
                        // Reconcile only after the native attempt relinquishes ownership.
                        if (mounted.current) setState(previous => ({ ...previous }));
                    }
                }
            }
            if (activeWallet.source === 'viewonly') {
                return activeWallet.address;
            }
            setState({ address: null, isConnected: false, isConnecting: true, error: null });
            try {
                // Only an in-app account is left here: its key is on the phone and never declines.
                const adapter = WalletRegistry.getAdapter(activeWallet.source);
                await adapter.disconnect();
                WalletRegistry.setActiveInAppWallet(activeWallet);
                const address = await adapter.connect();
                if (
                    !isReconnectValid({
                        returnedAddress: address,
                        expectedAddress: activeWallet.address,
                    })
                ) {
                    throw new Error('Reconnect failed');
                }
                setState({
                    address,
                    isConnected: true,
                    isConnecting: false,
                    error: null,
                });
                return address;
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : '';
                setState({
                    address: null,
                    isConnected: false,
                    isConnecting: false,
                    error: {
                        code: 'CONNECTION_FAILED',
                        message: errorMessage || 'Failed to reconnect wallet',
                        details: error,
                    },
                });
                throw error;
            }
        },
        [activeWallet, beginLedgerOperation, recordLedgerDevice]
    );

    // The adapter owns connection truth; consumers never poll or operate the transport.
    useEffect(() => {
        if (activeWallet?.source !== 'ledger') return;
        const adapter = WalletRegistry.getLedgerAdapter();
        const sync = () => {
            const wallet = activeWalletRef.current;
            const connection = adapter.getConnectionState();
            if (wallet?.source !== 'ledger' || connection.accountId !== wallet.id) return;
            const connected =
                connection.status === 'ready' && ledgerOperation.current?.isCurrent() === true;
            setState(previous => ({
                ...previous,
                address: wallet.address,
                isConnected: connected,
                isConnecting: ['scanning', 'connecting', 'checking-app'].includes(
                    connection.status
                ),
                ledgerConnection: connection,
            }));
        };
        const unsubscribe = adapter.subscribeConnection(sync);
        sync();
        return unsubscribe;
    }, [activeWallet?.id, activeWallet?.source]);

    useEffect(() => {
        if (!ledgerAutoConnectEnabled) {
            automaticAttempt.current = null;
            ledgerDiscovery.current?.cancel();
            ledgerDiscovery.current = null;
            const automatic = ledgerAutomaticConnection.current;
            ledgerAutomaticConnection.current = null;
            if (
                automatic?.isCurrent() &&
                !ledgerSigning.current &&
                WalletRegistry.getLedgerAdapter().getConnectionState().status !== 'ready'
            )
                automatic.cancel();
        }
        if (!isHydrated || activeWallet?.source !== 'ledger' || ledgerBackgrounded.current) return;
        // An account that has never connected here names no device to reach: it is connected
        // by hand from its account (Connect Ledger), which records the device for next time; a
        // selection made for it is dropped, so it cannot fire once that connect saves the device.
        if (!activeWallet.ledger?.deviceId) {
            if (ledgerSelectionConnection.current === activeWallet.id)
                ledgerSelectionConnection.current = null;
            return;
        }
        const selected = ledgerSelectionConnection.current === activeWallet.id;
        if (!ledgerAutoConnectEnabled && !selected) return;
        let lease;
        try {
            lease = acquireOperationLease();
        } catch {
            return;
        }
        const key = JSON.stringify([
            activeWallet.id,
            generation,
            lease.policy,
            lease.generation,
            ledgerActivation,
        ]);
        const adapter = WalletRegistry.getLedgerAdapter();
        if (
            accountTransitions.current ||
            ledgerSigning.current ||
            connectingLedger.current ||
            ledgerRegistration.current ||
            (ledgerPurpose.current === 'import' && ledgerOperation.current?.isCurrent()) ||
            adapter.getConnectionState().status !== 'disconnected'
        )
            return;
        const connect = (fromSelection = false) => {
            if (!fromSelection && !autoConnectEnabledRef.current) return;
            const work = reconnect({ timeoutMs: 15_000 });
            const operation = connectingLedger.current?.operation ?? null;
            if (!fromSelection) ledgerAutomaticConnection.current = operation;
            void work
                .catch(() => {})
                .finally(() => {
                    if (ledgerAutomaticConnection.current === operation)
                        ledgerAutomaticConnection.current = null;
                });
        };
        if (selected || automaticAttempt.current !== key) {
            ledgerSelectionConnection.current = null;
            automaticAttempt.current = key;
            ledgerRetryAfter.current = 0;
            ledgerAutomaticBlocked.current = null;
            connect(selected);
            return;
        }
        if (
            ledgerAutomaticBlocked.current === key ||
            ledgerDiscovery.current?.isCurrent() ||
            !activeWallet.ledger?.deviceId ||
            !isValidLedgerAccountDescriptor(activeWallet.ledger, activeWallet.address)
        )
            return;
        const operation = beginLedgerOperation('connection');
        ledgerDiscovery.current = operation;
        adapter.watchSavedDevice(
            () => {
                if (!operation.isCurrent()) return;
                ledgerDiscovery.current = null;
                if (!autoConnectEnabledRef.current) {
                    operation.cancel();
                    return;
                }
                if (accountTransitions.current) {
                    operation.cancel();
                    return;
                }
                connect();
            },
            () => {
                // Native discovery errors (including permissions) require a lifecycle/manual retry.
                if (!operation.isCurrent()) return;
                ledgerAutomaticBlocked.current = key;
                operation.cancel();
            },
            { signal: operation.signal, isCurrent: operation.isCurrent },
            ledgerRetryAfter.current
        );
    }, [
        ledgerAutoConnectEnabled,
        isHydrated,
        activeWallet,
        generation,
        appLockState,
        ledgerActivation,
        acquireOperationLease,
        beginLedgerOperation,
        reconnect,
        state,
    ]);

    // ─── Value ────────────────────────────────────────────────

    // Twenty-nine files read this. Rebuilt on every render it would re-render all of them,
    // even when nothing about the wallet changed. Every function below is already
    // stable, so the memo actually holds.
    const value: WalletContextValue = useMemo(
        () => ({
            ...state,
            isHydrated,
            activeWallet,
            wallets,
            walletsDurable: durableWallets,
            puresKnown,
            pureKeptOn,
            walletsRead,
            readWalletsAgain,
            labelsOnDevice,
            generateWalletPreview,
            finalizeWalletCreation,
            importInAppWallet,
            addViewOnlyWallet,
            restoreLedgerWallet,
            linkLedgerDevice,
            beginLedgerOperation,
            captureLedgerOperation,
            isAccountActive,
            registerLedgerWallets,
            switchWallet,
            removeWallet,
            removeWallets,
            renameWallet,
            setShownInPortfolio,
            reconnect,
            signMessage,
            signTransaction,
            signTransactionAs,
            signAsLeaf,
            reloadWallets,
            createTransactionIntent,
            signPayloadForSite,
            signSitePayloadOnLedger,
            signBytesForSite,
            clearError,
        }),
        [
            state,
            isHydrated,
            activeWallet,
            wallets,
            durableWallets,
            puresKnown,
            pureKeptOn,
            walletsRead,
            readWalletsAgain,
            labelsOnDevice,
            generateWalletPreview,
            finalizeWalletCreation,
            importInAppWallet,
            addViewOnlyWallet,
            restoreLedgerWallet,
            linkLedgerDevice,
            beginLedgerOperation,
            captureLedgerOperation,
            isAccountActive,
            registerLedgerWallets,
            switchWallet,
            removeWallet,
            removeWallets,
            renameWallet,
            setShownInPortfolio,
            reconnect,
            signMessage,
            signTransaction,
            signTransactionAs,
            signAsLeaf,
            reloadWallets,
            createTransactionIntent,
            signPayloadForSite,
            signSitePayloadOnLedger,
            signBytesForSite,
            clearError,
        ]
    );

    return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export { WalletContext };
