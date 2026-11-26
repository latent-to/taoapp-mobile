/**
 * Portfolio Context
 *
 * Provides global access to user's stake positions and portfolio data.
 * Fetches data when wallet is connected and refreshes periodically.
 */

import React, {
    createContext,
    useContext,
    useEffect,
    useMemo,
    useState,
    useCallback,
    useRef,
} from 'react';
import { useSubtensor } from '@/src/hooks/use-subtensor';
import { useWallet } from '@/src/hooks/useWallet';
import { fetchSubnetScreenerStrict } from '@/src/lib/tao-api-service';
import { publishSubnetScreenerSnapshot } from '@/src/lib/subnet-screener-snapshot';
import type { SubnetScreenerItem } from '@/src/types/api';
import type { StakeInfo } from '@/src/lib/subtensor-ws-client';
import { logChainFailure } from '@/src/lib/subtensor-ws-client';
import {
    advancePortfolioSourceObservations,
    type PortfolioSourceObservations,
} from '@/src/lib/portfolio-source-observations';
import type { SubnetTradeItem } from '@/src/lib/subnet-trade';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { servesBackend } from '@/src/backendless/availability';
import { useAppForeground } from '@/src/hooks/useAppForeground';
import { untilAppActive } from '@/src/lib/read-again-on-socket-close';
import type { BasketValue } from '@/src/lib/root-claim';
import { readWalletSnapshot, walletSnapshotCache } from '@/src/lib/wallet-snapshot-read';
import { createRerunFlight } from '@/src/lib/rerun-flight';
import { createLastGoodCache } from '@/src/lib/last-good-cache';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import {
    isPortfolioScreenerCachePayload,
    portfolioScreenerOwnerKey,
    portfolioScreenerCacheKey,
    portfolioWalletOwnerKey,
    resolveLiveBalanceStatus,
    resolveOwnedSourceList,
    resolveOwnedSourceObservedAt,
    resolveVisibleWalletSnapshot,
    serializePortfolioWalletSnapshot,
    type OwnedSourceRecord,
    type PortfolioWalletSnapshotCachePayload,
} from '@/src/lib/last-good-source-cache';

const REFRESH_INTERVAL = 120_000; // 2 minutes
/**
 * How long one screener read serves the cycles after it on the same network. The list is the
 * network's, not the account's: a cold start's second cycle (its chain readers settled after the
 * first began) or an account switch reads the wallet again, not the whole subnet list.
 */
const SCREENER_REUSE_MS = 15_000;

interface PortfolioContextType {
    stakeInfo: StakeInfo[];
    /** The free balance in rao: what amounts are sized from and every figure is stated from. */
    unstakedRao: bigint;
    /** What the root baskets would pay on a claim; null when they could not be read. */
    basket: BasketValue | null;
    subnetScreenerData: SubnetScreenerItem[];
    subnetTradeData: SubnetTradeItem[];
    isLoading: boolean;
    error: string | null;
    errorGeneration: number | null;
    screenerFailed: boolean;
    screenerError: string | null;
    /**
     * Chain-derived failure only (stake and balance reads). Backend screener failures are
     * excluded: they degrade valuation data, they do not invalidate the verified chain session.
     */
    chainError: string | null;
    chainErrorGeneration: number | null;
    snapshotAddress: string | null;
    isWalletSnapshotReady: boolean;
    isWalletSnapshotLiveReady: boolean;
    liveBalanceStatus: 'ready' | 'loading' | 'unavailable';
    liveBalanceError: string | null;
    hasVisibleWalletSnapshot: boolean;
    /**
     * The network generation whose first wallet read has answered, either way; null before.
     * Background chain reads wait for it so they do not compete with the first paint.
     */
    walletReadSettledGeneration: number | null;
    walletObservedAt: number | null;
    screenerObservedAt: number | null;
    snapshotNetworkGeneration: number | null;
    refresh: () => Promise<void>;
}

const PortfolioContext = createContext<PortfolioContextType | undefined>(undefined);

export function PortfolioProvider({ children }: { children: React.ReactNode }) {
    const { capabilities, generation: networkGeneration } = useNetwork();
    const backendServed = servesBackend(capabilities);
    const { activeWallet, isHydrated } = useWallet();
    const address = activeWallet?.address ?? null;
    const {
        getStakeInfoStrict,
        getBalanceRaoStrict,
        getBasketValueStrict,
        subnetTradeItems,
        markWalletReadSettled,
    } = useSubtensor();

    const [stakeInfo, setStakeInfo] = useState<StakeInfo[]>([]);
    const [unstakedRao, setUnstakedRao] = useState(0n);
    const [basket, setBasket] = useState<BasketValue | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [errorGeneration, setErrorGeneration] = useState<number | null>(null);
    const [screenerFailed, setScreenerFailed] = useState(false);
    const [screenerError, setScreenerError] = useState<string | null>(null);
    const [screenerFailureOwnerKey, setScreenerFailureOwnerKey] = useState<string | null>(null);
    const [chainError, setChainError] = useState<string | null>(null);
    const [chainErrorGeneration, setChainErrorGeneration] = useState<number | null>(null);
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
    /**
     * Whether this address-and-network cycle has ever put data on screen. The first fetch
     * announces itself — skeletons, cleared errors; every later one is a background cycle
     * that must leave what is visible alone until it has an answer to replace it with.
     */
    const hasDeliveredRef = useRef(false);
    const walletGenerationRef = useRef(0);
    const snapshotAddressRef = useRef<string | null>(address ?? null);
    const latestAddressRef = useRef<string | null>(address ?? null);
    const latestNetworkGenerationRef = useRef(networkGeneration);
    latestAddressRef.current = address ?? null;
    latestNetworkGenerationRef.current = networkGeneration;
    const [snapshotAddress, setSnapshotAddress] = useState<string | null>(address ?? null);
    const [isWalletSnapshotReady, setIsWalletSnapshotReady] = useState(!address);
    const [sourceObservations, setSourceObservations] = useState<PortfolioSourceObservations>({
        walletObservedAt: null,
        screenerObservedAt: null,
    });
    const [liveWalletOwnerKey, setLiveWalletOwnerKey] = useState<string | null>(null);
    const [liveScreenerRecord, setLiveScreenerRecord] = useState<OwnedSourceRecord<
        SubnetScreenerItem[]
    > | null>(null);
    const [restoredWalletRecord, setRestoredWalletRecord] =
        useState<OwnedSourceRecord<PortfolioWalletSnapshotCachePayload> | null>(null);
    const [restoredScreenerRecord, setRestoredScreenerRecord] = useState<OwnedSourceRecord<
        SubnetScreenerItem[]
    > | null>(null);
    const walletRestoreOwnerRef = useRef(0);
    const screenerRestoreOwnerRef = useRef(0);
    const isWalletSnapshotReadyRef = useRef(!address);
    const [snapshotNetworkGeneration, setSnapshotNetworkGeneration] = useState<number | null>(
        networkGeneration
    );

    useEffect(() => {
        walletGenerationRef.current += 1;
        snapshotAddressRef.current = address ?? null;
        setSnapshotAddress(address ?? null);
        setStakeInfo([]);
        setUnstakedRao(0n);
        setBasket(null);
        setError(null);
        setErrorGeneration(null);
        setScreenerFailed(false);
        setScreenerError(null);
        setScreenerFailureOwnerKey(null);
        setChainError(null);
        setChainErrorGeneration(null);
        setIsWalletSnapshotReady(!address);
        setSourceObservations({ walletObservedAt: null, screenerObservedAt: null });
        setLiveWalletOwnerKey(null);
        setLiveScreenerRecord(null);
        setRestoredWalletRecord(null);
        setRestoredScreenerRecord(null);
        isWalletSnapshotReadyRef.current = !address;
        setSnapshotNetworkGeneration(null);
        hasDeliveredRef.current = false;
        const restoreAddress = address ?? null;
        const restoreGeneration = networkGeneration;
        const restoreScope = captureNetworkCacheScope();
        const restoreWalletOwnerKey = restoreAddress
            ? portfolioWalletOwnerKey(restoreScope, restoreAddress)
            : null;
        const restoreScreenerOwnerKey = portfolioScreenerOwnerKey(restoreScope);
        const walletRestoreOwner = ++walletRestoreOwnerRef.current;
        const screenerRestoreOwner = ++screenerRestoreOwnerRef.current;

        if (restoreAddress) {
            const walletCache = walletSnapshotCache(restoreScope, restoreAddress);
            void walletCache
                .load()
                .then(restored => {
                    if (
                        walletRestoreOwnerRef.current !== walletRestoreOwner ||
                        latestAddressRef.current !== restoreAddress ||
                        latestNetworkGenerationRef.current !== restoreGeneration ||
                        restoreWalletOwnerKey === null ||
                        !isNetworkCacheScopeActive(restoreScope)
                    ) {
                        return;
                    }
                    setRestoredWalletRecord(
                        restored
                            ? {
                                  ownerKey: restoreWalletOwnerKey,
                                  data: restored.data,
                                  observedAt: restored.observedAt,
                              }
                            : null
                    );
                })
                .catch(error => {
                    console.warn('[Portfolio] Wallet cache restore failed:', error);
                });
        }

        if (backendServed) {
            const screenerCache = createLastGoodCache({
                key: portfolioScreenerCacheKey(restoreScope),
                scope: restoreScope,
                isData: isPortfolioScreenerCachePayload,
            });
            void screenerCache
                .load()
                .then(restored => {
                    if (
                        screenerRestoreOwnerRef.current !== screenerRestoreOwner ||
                        latestNetworkGenerationRef.current !== restoreGeneration ||
                        !isNetworkCacheScopeActive(restoreScope)
                    ) {
                        return;
                    }
                    setRestoredScreenerRecord(
                        restored
                            ? {
                                  ownerKey: restoreScreenerOwnerKey,
                                  data: restored.data,
                                  observedAt: restored.observedAt,
                              }
                            : null
                    );
                })
                .catch(error => {
                    console.warn('[Portfolio] Screener cache restore failed:', error);
                });
        }
    }, [address, backendServed, networkGeneration]);

    // The newest screener read, in flight or done; a failed one is never served again.
    const screenerReadRef = useRef<{
        ownerKey: string;
        startedAt: number;
        read: Promise<SubnetScreenerItem[]>;
    } | null>(null);
    const readScreener = useCallback((ownerKey: string): Promise<SubnetScreenerItem[]> => {
        const recent = screenerReadRef.current;
        if (
            recent !== null &&
            recent.ownerKey === ownerKey &&
            Date.now() - recent.startedAt < SCREENER_REUSE_MS
        )
            return recent.read;
        const read = fetchSubnetScreenerStrict();
        const entry = { ownerKey, startedAt: Date.now(), read };
        screenerReadRef.current = entry;
        read.catch(() => {
            if (screenerReadRef.current === entry) screenerReadRef.current = null;
        });
        return read;
    }, []);

    const runRefresh = useCallback(async () => {
        const requestAddress = address ?? null;
        const requestNetworkGeneration = networkGeneration;
        const requestScope = captureNetworkCacheScope();
        const requestWalletOwnerKey = requestAddress
            ? portfolioWalletOwnerKey(requestScope, requestAddress)
            : null;
        const requestScreenerOwnerKey = portfolioScreenerOwnerKey(requestScope);
        const requestScreenerFailureOwnerKey = `${requestNetworkGeneration}:${requestAddress ?? ''}`;
        if (latestAddressRef.current !== requestAddress) return;
        const hadCurrentSnapshot =
            isWalletSnapshotReadyRef.current && snapshotAddressRef.current === requestAddress;
        const generation = ++walletGenerationRef.current;
        const isCurrentWalletRequest = () =>
            walletGenerationRef.current === generation &&
            latestNetworkGenerationRef.current === requestNetworkGeneration &&
            latestAddressRef.current === requestAddress &&
            snapshotAddressRef.current === requestAddress &&
            isNetworkCacheScopeActive(requestScope);
        // A background cycle keeps the screen as it is: no loading flag — fourteen
        // consumers turn it into skeletons and spinners over live data — and no blanked
        // error, which would make "out of date" notices flicker every two minutes.
        // Errors move only when an answer arrives: set on failure below, cleared on
        // a fully successful cycle at the end.
        const isFirstDelivery = !hasDeliveredRef.current;
        if (isFirstDelivery) {
            setIsLoading(true);
            setError(null);
            setErrorGeneration(null);
            setChainError(null);
            setChainErrorGeneration(null);
        }

        const requiresScreener = backendServed;
        const results = await Promise.allSettled([
            requiresScreener ? readScreener(requestScreenerOwnerKey) : Promise.resolve(null),
            requestAddress
                ? readWalletSnapshot(
                      { getStakeInfoStrict, getBalanceRaoStrict, getBasketValueStrict },
                      requestAddress,
                      { untilActive: untilAppActive, stillWanted: isCurrentWalletRequest }
                  )
                : Promise.resolve(null),
        ]);

        const [screenerResult, walletResult] = results;

        if (screenerResult.status === 'fulfilled') {
            if (isCurrentWalletRequest()) {
                const screenerData = screenerResult.value ?? [];
                const observedAt = Date.now();
                setScreenerFailed(false);
                setScreenerError(null);
                setScreenerFailureOwnerKey(requestScreenerFailureOwnerKey);
                setLiveScreenerRecord({
                    ownerKey: requestScreenerOwnerKey,
                    data: screenerData,
                    observedAt,
                });
                if (requiresScreener) {
                    setSourceObservations(current =>
                        advancePortfolioSourceObservations(
                            current,
                            { walletSucceeded: false, screenerSucceeded: true },
                            observedAt
                        )
                    );
                    const screenerCache = createLastGoodCache({
                        key: portfolioScreenerCacheKey(requestScope),
                        scope: requestScope,
                        isData: isPortfolioScreenerCachePayload,
                    });
                    void screenerCache.store(screenerData).catch(error => {
                        console.warn('[Portfolio] Screener cache store failed:', error);
                    });
                }
            }
        } else {
            console.error('[Portfolio] Screener fetch failed:', screenerResult.reason);
            if (isCurrentWalletRequest()) {
                // Backend-only degradation: prices are missing, the chain session stays valid,
                // so this never becomes a chain error and never fails a network switch.
                setScreenerFailed(true);
                setScreenerError(
                    screenerResult.reason instanceof Error
                        ? screenerResult.reason.message
                        : 'Failed to load subnet data'
                );
                setScreenerFailureOwnerKey(requestScreenerFailureOwnerKey);
                setError('Failed to load subnet data');
                setErrorGeneration(requestNetworkGeneration);
            }
        }

        if (walletResult.status === 'fulfilled') {
            if (!isCurrentWalletRequest()) return;
            const wallet = walletResult.value;
            // Not asked again because a newer read owns the answer; that read says it.
            if (wallet?.status === 'superseded') return;
            if (wallet && requestAddress) {
                const [stakeData, balanceRao, basketValue] = wallet.value;
                setStakeInfo(stakeData);
                setUnstakedRao(balanceRao);
                setBasket(basketValue);
                setLiveWalletOwnerKey(requestWalletOwnerKey);
                setSourceObservations(current =>
                    advancePortfolioSourceObservations(
                        current,
                        { walletSucceeded: true, screenerSucceeded: false },
                        Date.now()
                    )
                );
                const walletCache = walletSnapshotCache(requestScope, requestAddress);
                void walletCache
                    .store(
                        serializePortfolioWalletSnapshot({
                            stakeInfo: stakeData,
                            unstakedRao: balanceRao,
                            basket: basketValue,
                        })
                    )
                    .catch(error => {
                        console.warn('[Portfolio] Wallet cache store failed:', error);
                    });
            } else {
                setStakeInfo([]);
                setUnstakedRao(0n);
                setBasket(null);
                setLiveWalletOwnerKey(requestWalletOwnerKey);
            }
            setIsWalletSnapshotReady(true);
            isWalletSnapshotReadyRef.current = true;
            setSnapshotNetworkGeneration(requestNetworkGeneration);
            setChainError(null);
            setChainErrorGeneration(null);
        } else {
            logChainFailure('[Portfolio] Wallet data fetch failed:', walletResult.reason);
            if (isCurrentWalletRequest()) {
                if (!hadCurrentSnapshot) {
                    setIsWalletSnapshotReady(false);
                    isWalletSnapshotReadyRef.current = false;
                }
                const message = hadCurrentSnapshot
                    ? 'Failed to refresh wallet data'
                    : 'Failed to load wallet data';
                setError(message);
                setErrorGeneration(requestNetworkGeneration);
                setChainError(message);
                setChainErrorGeneration(requestNetworkGeneration);
            }
        }

        if (isCurrentWalletRequest()) {
            const screenerOk = screenerResult.status === 'fulfilled';
            const walletOk = walletResult.status === 'fulfilled';
            if (screenerOk || walletOk) hasDeliveredRef.current = true;
            if (screenerOk && walletOk) {
                setError(null);
                setErrorGeneration(null);
                setChainError(null);
                setChainErrorGeneration(null);
            }
            setIsLoading(false);
        }
    }, [
        address,
        backendServed,
        getStakeInfoStrict,
        getBalanceRaoStrict,
        getBasketValueStrict,
        networkGeneration,
        readScreener,
    ]);

    // One network cycle per (generation, address) at a time: startup settles those one
    // after another, each settles this callback's identity, and the mount effect then ran two
    // full cycles in parallel. A request made while one is under way is not dropped: the
    // caller waits for that cycle, and exactly one more runs after it — a transfer that lands
    // mid-cycle must be read after it, not before. That cycle reads the wallet again; the
    // screener it shares with the one before (`readScreener`), so a cold start downloads it once.
    const refreshFlightRef = useRef(createRerunFlight());
    const refresh = useCallback(
        (): Promise<void> =>
            refreshFlightRef.current(`${networkGeneration}:${address ?? ''}`, runRefresh),
        [address, networkGeneration, runRefresh]
    );

    // The first answer on this network, either way — the chain's background refreshes may
    // take the JS thread now. Only once the saved wallet is restored: before that "no
    // address" means "not loaded yet", not "no wallet to read".
    const walletReadSettled =
        isHydrated &&
        ((isWalletSnapshotReady &&
            snapshotAddress === address &&
            snapshotNetworkGeneration === networkGeneration) ||
            chainErrorGeneration === networkGeneration);
    // Held once reached, so a later account switch does not take it back.
    const [walletReadSettledGeneration, setWalletReadSettledGeneration] = useState<number | null>(
        null
    );
    useEffect(() => {
        if (!walletReadSettled) return;
        markWalletReadSettled(networkGeneration);
        setWalletReadSettledGeneration(networkGeneration);
    }, [walletReadSettled, networkGeneration, markWalletReadSettled]);

    const snapshotMatchesSelectedWallet = snapshotAddress === address;
    const currentScope = captureNetworkCacheScope();
    const currentWalletOwnerKey = address ? portfolioWalletOwnerKey(currentScope, address) : null;
    const currentScreenerOwnerKey = portfolioScreenerOwnerKey(currentScope);
    const currentScreenerFailureOwnerKey = `${networkGeneration}:${address ?? ''}`;
    const liveWalletSnapshotReady =
        snapshotMatchesSelectedWallet &&
        isWalletSnapshotReady &&
        snapshotNetworkGeneration === networkGeneration &&
        currentWalletOwnerKey !== null &&
        liveWalletOwnerKey === currentWalletOwnerKey;
    const restoredWalletSnapshot =
        currentWalletOwnerKey !== null && restoredWalletRecord?.ownerKey === currentWalletOwnerKey
            ? restoredWalletRecord.data
            : null;
    // Memoised because the resolver returns a fresh object (and copies stakeInfo) on
    // every call: unmemoised it defeated the context value's own memo, so EVERY provider
    // render re-rendered all consumers of this context whether anything changed or not.
    const restoredSnapshotForWallet = snapshotMatchesSelectedWallet ? restoredWalletSnapshot : null;
    const visibleWalletSnapshot = useMemo(
        () =>
            resolveVisibleWalletSnapshot({
                liveReady: liveWalletSnapshotReady,
                liveStakeInfo: stakeInfo,
                liveUnstakedRao: unstakedRao,
                liveBasket: basket,
                restoredSnapshot: restoredSnapshotForWallet,
            }),
        [liveWalletSnapshotReady, stakeInfo, unstakedRao, basket, restoredSnapshotForWallet]
    );
    const hasVisibleWalletSnapshot =
        snapshotMatchesSelectedWallet && visibleWalletSnapshot.hasVisibleWalletSnapshot;
    const liveBalanceStatus = resolveLiveBalanceStatus({
        snapshotMatchesSelectedWallet: snapshotMatchesSelectedWallet,
        liveWalletSnapshotReady,
        chainErrorGeneration,
        networkGeneration,
    });
    // Memoised: an empty list built afresh on every render would re-price every page that
    // values holdings from it (useValuationInputs) on every render.
    const visibleScreenerData = useMemo(
        () =>
            backendServed
                ? resolveOwnedSourceList({
                      liveRecord: liveScreenerRecord,
                      restoredRecord: restoredScreenerRecord,
                      currentOwnerKey: currentScreenerOwnerKey,
                  })
                : [],
        [backendServed, liveScreenerRecord, restoredScreenerRecord, currentScreenerOwnerKey]
    );
    // Held for one-off lookups outside this provider's tree (a notification tap, a
    // Savant subnet link): the list is already on the phone — no re-download per tap.
    useEffect(() => {
        publishSubnetScreenerSnapshot(visibleScreenerData);
    }, [visibleScreenerData]);
    const visibleScreenerObservedAt = backendServed
        ? resolveOwnedSourceObservedAt({
              liveRecord: liveScreenerRecord,
              restoredRecord: restoredScreenerRecord,
              currentOwnerKey: currentScreenerOwnerKey,
          })
        : null;

    const visibleScreenerFailed =
        screenerFailureOwnerKey === currentScreenerFailureOwnerKey && screenerFailed;
    const visibleScreenerError =
        screenerFailureOwnerKey === currentScreenerFailureOwnerKey ? screenerError : null;

    // Fetch on mount and when address/connection changes
    useEffect(() => {
        refresh();

        intervalRef.current = setInterval(refresh, REFRESH_INTERVAL);

        return () => {
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
            }
        };
    }, [capabilities, refresh]);

    // A real return to the app, not every glance at Control Centre or a permission
    // dialog: each of those reports "active" too, and each would cost a full screener
    // fetch plus two chain reads. The threshold lives in the hook the journal already uses.
    useAppForeground(refresh);

    // Fourteen files read this, and two timers plus every wallet change move it. Held
    // steady, a tick only reaches the consumers whose own numbers changed.
    const value = useMemo(
        () => ({
            stakeInfo: visibleWalletSnapshot.stakeInfo,
            unstakedRao: visibleWalletSnapshot.unstakedRao,
            basket: visibleWalletSnapshot.basket,
            subnetScreenerData: visibleScreenerData,
            subnetTradeData: subnetTradeItems,
            isLoading: (isLoading && !hasVisibleWalletSnapshot) || !snapshotMatchesSelectedWallet,
            error: snapshotMatchesSelectedWallet ? error : null,
            errorGeneration: snapshotMatchesSelectedWallet ? errorGeneration : null,
            screenerFailed: visibleScreenerFailed,
            screenerError: visibleScreenerError,
            chainError: snapshotMatchesSelectedWallet ? chainError : null,
            chainErrorGeneration: snapshotMatchesSelectedWallet ? chainErrorGeneration : null,
            snapshotAddress,
            isWalletSnapshotReady: liveWalletSnapshotReady,
            isWalletSnapshotLiveReady: liveWalletSnapshotReady,
            liveBalanceStatus,
            liveBalanceError: chainErrorGeneration === networkGeneration ? chainError : null,
            hasVisibleWalletSnapshot,
            walletReadSettledGeneration,
            walletObservedAt: liveWalletSnapshotReady
                ? sourceObservations.walletObservedAt
                : resolveOwnedSourceObservedAt({
                      liveRecord: null,
                      restoredRecord: restoredWalletRecord,
                      currentOwnerKey: currentWalletOwnerKey ?? '',
                  }),
            screenerObservedAt: visibleScreenerObservedAt,
            snapshotNetworkGeneration,
            refresh,
        }),
        [
            visibleWalletSnapshot,
            visibleScreenerData,
            subnetTradeItems,
            liveScreenerRecord,
            isLoading,
            hasVisibleWalletSnapshot,
            walletReadSettledGeneration,
            snapshotMatchesSelectedWallet,
            error,
            errorGeneration,
            visibleScreenerFailed,
            visibleScreenerError,
            chainError,
            chainErrorGeneration,
            snapshotAddress,
            liveWalletSnapshotReady,
            liveBalanceStatus,
            sourceObservations,
            restoredWalletRecord,
            currentWalletOwnerKey,
            visibleScreenerObservedAt,
            snapshotNetworkGeneration,
            refresh,
        ]
    );

    return <PortfolioContext.Provider value={value}>{children}</PortfolioContext.Provider>;
}

export function usePortfolio() {
    const context = useContext(PortfolioContext);
    if (!context) {
        throw new Error('usePortfolio must be used within PortfolioProvider');
    }
    return context;
}
