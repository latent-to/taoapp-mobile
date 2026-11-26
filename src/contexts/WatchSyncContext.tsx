import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { AppState } from 'react-native';
import { v4 as uuidv4 } from 'uuid';
import { useWallet } from '@/src/hooks/useWallet';
import { useAccountsOverview } from './AccountsOverviewContext';
import { useNetwork } from './NetworkContext';
import { useTaoUsdPrice } from './TaoUsdPriceContext';
import { useFiatCurrency } from './FiatCurrencyContext';
import {
    getWatchPortfolioVisibility,
    setWatchPortfolioVisibility,
} from '@/src/lib/watch-privacy-preference';
import {
    WatchSyncController,
    assertWatchPrivacyClearAccepted,
    createWatchSnapshotObservation,
    isWatchPrivateDataEligible,
    publicWatchObservation,
    watchPublishShape,
    watchPublishDelay,
    watchSyncIdentityFromNativeStatus,
    shouldClearWatchOnEligibilityTransition,
    shouldPublishWatchObservation,
} from '@/src/lib/watch-sync';
import { watchSyncIdentityRepository } from '@/src/lib/watch-sync-storage';
import {
    getWatchConnectivityStatus,
    publishWatchSnapshot,
    type WatchConnectivityStatus,
} from '@/src/lib/watch-connectivity';
import { identiconGeometry, identiconHash, type IdenticonGeometry } from '@/src/lib/identicon';
import { mergeWatchStatus } from '@/src/lib/watch-sync-status';
import { sharesPortfolioWithWatch } from '@/src/backendless/features';

interface WatchSyncContextValue {
    isPreferenceHydrated: boolean;
    showPortfolio: boolean;
    privateDataEligible: boolean;
    status: WatchConnectivityStatus | null;
    setShowPortfolio: (value: boolean) => Promise<boolean>;
    clearPrivateData: () => Promise<void>;
    syncNow: () => Promise<void>;
    refreshStatus: () => Promise<void>;
}

const WatchSyncContext = createContext<WatchSyncContextValue | undefined>(undefined);

/** Asking the status again until the watch session has activated: every 3 s, for 30 s. */
const WATCH_STATUS_RETRY_MS = 3_000;
const WATCH_STATUS_RETRIES = 10;

/** The square an account's icon is recorded in: the watch scales it to its row. */
const WATCH_ICON_SIZE = 64;

export function WatchSyncProvider({ children }: { children: React.ReactNode }) {
    const wallet = useWallet();
    const { profile } = useNetwork();
    const { taoUsdPriceObservation } = useTaoUsdPrice();
    const { code: fiatCode, fxRatio: fx, isHydrated: isFiatHydrated } = useFiatCurrency();
    const fiat = useMemo(() => ({ code: fiatCode, fx }), [fiatCode, fx]);
    const [isPreferenceHydrated, setIsPreferenceHydrated] = useState(false);
    const [showPortfolio, setShowPortfolioState] = useState(false);
    const [status, setStatus] = useState<WatchConnectivityStatus | null>(null);

    const controllerRef = useRef<WatchSyncController | null>(null);
    if (!controllerRef.current) {
        controllerRef.current = new WatchSyncController({
            identityRepository: watchSyncIdentityRepository,
            createPublisherId: uuidv4,
            publish: publishWatchSnapshot,
            // A publish answers about the transfer, not always the pairing: keep what is known.
            onStatus: next => setStatus(previous => mergeWatchStatus(previous, next)),
            onPersistenceError: error => {
                console.error('[WatchSync] Failed to persist sync identity:', error);
            },
        });
    }
    const controller = controllerRef.current;

    const privateDataEligible = isWatchPrivateDataEligible({
        isFinneyNetwork: sharesPortfolioWithWatch(profile),
        isWalletHydrated: wallet.isHydrated,
        hasAccounts: wallet.wallets.length > 0,
    });
    // Every shown account, read by the one overview the portfolio screen reads too — only
    // while the portfolio is going to a watch that is there to receive it.
    const { accounts, total } = useAccountsOverview({
        enabled:
            isPreferenceHydrated &&
            showPortfolio &&
            privateDataEligible &&
            status?.isPaired === true &&
            status?.isWatchAppInstalled === true,
    });
    // An account's icon depends on its address alone: drawn once, kept for the session.
    const icons = useRef(new Map<string, IdenticonGeometry | null>());
    const iconOf = useCallback((address: string) => {
        if (!icons.current.has(address)) {
            icons.current.set(address, identiconGeometry(identiconHash(address), WATCH_ICON_SIZE));
        }
        return icons.current.get(address) ?? null;
    }, []);
    const observation = useMemo(
        () =>
            createWatchSnapshotObservation({
                showPortfolio,
                privateDataEligible,
                accounts: accounts.map(account => ({
                    id: account.wallet.id,
                    label: account.wallet.label,
                    address: account.wallet.address,
                    row: account.row,
                })),
                total,
                taoPriceObservation: taoUsdPriceObservation,
                fiat,
                iconOf,
            }),
        [showPortfolio, privateDataEligible, accounts, total, taoUsdPriceObservation, fiat, iconOf]
    );
    const observationRef = useRef(observation);
    observationRef.current = observation;

    const priceRef = useRef(taoUsdPriceObservation);
    priceRef.current = taoUsdPriceObservation;
    const fiatRef = useRef(fiat);
    fiatRef.current = fiat;
    // The publish waiting its turn, and when a private snapshot last went.
    const pendingPublish = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastPrivatePublish = useRef(0);
    /** What the watch was last shown (`watchPublishShape`); null once cleared. */
    const lastPublishedShape = useRef<string | null>(null);
    const clearPrivateData = useCallback(async () => {
        // A private snapshot still waiting must not land after the clear.
        if (pendingPublish.current !== null) clearTimeout(pendingPublish.current);
        pendingPublish.current = null;
        lastPublishedShape.current = null;
        const result = await controller.publish(
            publicWatchObservation(priceRef.current, fiatRef.current),
            {
                force: true,
            }
        );
        assertWatchPrivacyClearAccepted(result);
    }, [controller]);

    const publishClear = useCallback(() => {
        void clearPrivateData();
    }, [clearPrivateData]);

    useEffect(() => {
        let active = true;
        void Promise.all([
            getWatchPortfolioVisibility(),
            getWatchConnectivityStatus(),
            watchSyncIdentityRepository.load(),
        ]).then(async ([visibility, currentStatus, storedIdentity]) => {
            if (!active) return;
            const nativeIdentity = watchSyncIdentityFromNativeStatus(currentStatus);
            if (
                nativeIdentity &&
                (storedIdentity?.publisherId !== nativeIdentity.publisherId ||
                    storedIdentity.revision < nativeIdentity.revision)
            ) {
                try {
                    await watchSyncIdentityRepository.save(nativeIdentity);
                } catch (error) {
                    console.error('[WatchSync] Failed to recover native identity:', error);
                }
                if (!active) return;
            }
            setShowPortfolioState(visibility);
            setStatus(currentStatus);
            setIsPreferenceHydrated(true);
        });
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (
            !shouldPublishWatchObservation({
                isPreferenceHydrated,
                isWalletHydrated: wallet.isHydrated,
                isFiatHydrated,
            })
        ) {
            return;
        }
        const shape = watchPublishShape(observation);
        const wait = watchPublishDelay({
            observation,
            lastPublishedShape: lastPublishedShape.current,
            sinceLastPrivateMs: Date.now() - lastPrivatePublish.current,
        });
        pendingPublish.current = setTimeout(() => {
            pendingPublish.current = null;
            if (observation.privacyMode === 'private') lastPrivatePublish.current = Date.now();
            lastPublishedShape.current = shape;
            void controller.publish(observation);
        }, wait);
        return () => {
            if (pendingPublish.current !== null) clearTimeout(pendingPublish.current);
            pendingPublish.current = null;
        };
    }, [controller, isPreferenceHydrated, wallet.isHydrated, isFiatHydrated, observation]);

    const previousEligibilityRef = useRef(false);
    useEffect(() => {
        const previous = previousEligibilityRef.current;
        previousEligibilityRef.current = privateDataEligible;
        if (
            shouldClearWatchOnEligibilityTransition({
                isPreferenceHydrated,
                showPortfolio,
                wasEligible: previous,
                isEligible: privateDataEligible,
            })
        ) {
            publishClear();
        }
    }, [isPreferenceHydrated, privateDataEligible, publishClear, showPortfolio]);

    const setShowPortfolio = useCallback(
        async (value: boolean): Promise<boolean> => {
            try {
                await setWatchPortfolioVisibility(value);
                setShowPortfolioState(value);
                if (!value) publishClear();
                return true;
            } catch (error) {
                console.error('[WatchSync] Failed to save portfolio visibility:', error);
                return false;
            }
        },
        [publishClear]
    );

    const syncNow = useCallback(async () => {
        await controller.publish(observationRef.current, { force: true });
    }, [controller]);

    const refreshStatus = useCallback(async () => {
        setStatus(await getWatchConnectivityStatus());
    }, []);

    // WatchConnectivity reports no pairing until its session has activated: until it has,
    // the status is asked again a few times rather than left saying "no watch".
    const activated = status?.activationState === 2;
    useEffect(() => {
        if (!isPreferenceHydrated || activated) return;
        let attempts = 0;
        const timer = setInterval(() => {
            attempts += 1;
            void refreshStatus();
            if (attempts >= WATCH_STATUS_RETRIES) clearInterval(timer);
        }, WATCH_STATUS_RETRY_MS);
        return () => clearInterval(timer);
    }, [isPreferenceHydrated, activated, refreshStatus]);

    // A watch paired, or its app installed, while the phone app was running: the status is
    // asked again on every return, so the portfolio starts reaching it without a restart.
    useEffect(() => {
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'active') void refreshStatus();
        });
        return () => subscription.remove();
    }, [refreshStatus]);

    const value = useMemo(
        () => ({
            isPreferenceHydrated,
            showPortfolio,
            privateDataEligible,
            status,
            setShowPortfolio,
            clearPrivateData,
            syncNow,
            refreshStatus,
        }),
        [
            isPreferenceHydrated,
            showPortfolio,
            privateDataEligible,
            status,
            setShowPortfolio,
            clearPrivateData,
            syncNow,
            refreshStatus,
        ]
    );

    return <WatchSyncContext.Provider value={value}>{children}</WatchSyncContext.Provider>;
}

export function useWatchSync(): WatchSyncContextValue {
    const context = useContext(WatchSyncContext);
    if (!context) throw new Error('useWatchSync must be used within WatchSyncProvider');
    return context;
}
