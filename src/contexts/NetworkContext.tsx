import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import Constants from 'expo-constants';
import { AppState } from 'react-native';
import {
    getTaoNetworkProfile,
    isTaoNetworkId,
    type KnownTaoNetworkId,
    type TaoNetworkCapabilities,
    type TaoNetworkProfile,
} from '@/src/config/tao-network';
import { hydrateNetworkSelection } from '@/src/lib/network-selection';
import { getData, removeData, storeData } from '@/src/lib/storage';
import {
    TESTNET_RELAY_URL_KEY,
    parseStoredTestnetRelayUrl,
    withTestnetRelay,
} from '@/src/lib/testnet-relay';
import { loadRelayInfo, withRelayInfo, type RelayInfo } from '@/src/lib/relay-client';
import {
    initializeActiveSubtensorClient,
    SubtensorClientCoordinator,
} from '@/src/lib/subtensor-client-owner';
import {
    prefetchSubtensorErrors,
    setActiveSubtensorErrorScope,
    type DispatchErrorNetworkScope,
} from '@/src/lib/subtensor-dispatch-errors';
import { shouldStartNetworkBootstrap } from '@/src/lib/network-boundaries';
import { createCustomRpcSessionId } from '@/src/lib/custom-rpc';
import { disposeCustomWatchlistSession } from '@/src/lib/watchlist';
import {
    captureNetworkCacheScope,
    disposeCustomSessionCaches,
} from '@/src/lib/network-cache-scope';
import { syncRelationshipsDue } from '@/src/lib/proxy-relationships-store';
import { useAppForeground } from '@/src/hooks/useAppForeground';
import { useAppLock } from './AppLockContext';
import { useTransactionActivity } from './TransactionActivityContext';
import { offers } from '@/src/backendless/features';

export interface NetworkContextValue {
    readonly profile: TaoNetworkProfile;
    readonly capabilities: TaoNetworkCapabilities;
    readonly isHydrated: boolean;
    readonly generation: number;
    switchNetwork(networkId: KnownTaoNetworkId): Promise<void>;
    switchCustomRpc(endpoint: string): Promise<void>;
    /** The locally-run relay Testnet is pointed at while testing, or null for none. */
    readonly testnetRelayUrl: string | null;
    setTestnetRelay(url: string | null): Promise<void>;
}

const rawBuildNetwork = Constants.expoConfig?.extra?.taoNetwork;
const buildDefaultProfile = getTaoNetworkProfile(
    isTaoNetworkId(rawBuildNetwork) ? rawBuildNetwork : 'finney'
);

const NetworkContext = createContext<NetworkContextValue | undefined>(undefined);
const dispatchErrorScope = (
    nextProfile: TaoNetworkProfile,
    nextGeneration: number
): DispatchErrorNetworkScope => ({
    generation: nextGeneration,
    genesisHash: nextProfile.expectedGenesisHash.toLowerCase(),
    backendIdentity: nextProfile.apiBaseUrl ?? 'none',
});

/** The generation of the network read from storage at launch; every switch moves past it. */
export const LAUNCH_NETWORK_GENERATION = 1;

export function NetworkProvider({ children }: { children: React.ReactNode }) {
    const { state: appLockState, getState: getAppLockState } = useAppLock();
    const { isTransactionActive } = useTransactionActivity();
    const [profile, setStoredProfile] = useState(buildDefaultProfile);
    /**
     * Where a locally-run relay lives, when someone is testing against one.
     *
     * Kept out of the shipped profile and applied over it, so Testnet gains the external
     * mode only while a URL is set and loses it the moment it is cleared. Finney is never
     * touched by this — its relay is deployed, and a typed address must not be able to
     * redirect real trades.
     */
    const [testnetRelayUrl, setTestnetRelayUrl] = useState<string | null>(null);
    const [isHydrated, setIsHydrated] = useState(false);
    const [generation, setGeneration] = useState(0);
    const coordinatorRef = useRef<SubtensorClientCoordinator | null>(null);
    if (!coordinatorRef.current) {
        coordinatorRef.current = new SubtensorClientCoordinator(
            {
                isForeground: () => AppState.currentState === 'active',
                isUnlocked: () => {
                    const state = getAppLockState();
                    return (
                        state.status === 'disabled' ||
                        (state.status === 'enabled' && state.session === 'unlocked')
                    );
                },
                isTransactionIdle: () => !isTransactionActive(),
            },
            undefined,
            undefined,
            undefined,
            retiredProfile => {
                if (retiredProfile.customSession) {
                    disposeCustomWatchlistSession(retiredProfile.customSession.sessionId);
                    disposeCustomSessionCaches(retiredProfile.customSession.sessionId);
                }
            }
        );
    }

    // The selection is one private disk read: it starts at mount and runs UNDER the App
    // Lock hydration instead of after it. Only APPLYING the network waits for the gate —
    // the boundary the pinned bootstrap test states (tao-network.test.ts).
    const selectionReadRef = useRef<Promise<TaoNetworkProfile> | null>(null);
    useEffect(() => {
        selectionReadRef.current ??= hydrateNetworkSelection(buildDefaultProfile);
    }, []);

    useEffect(() => {
        if (isHydrated) return;
        if (!shouldStartNetworkBootstrap(appLockState)) return;
        let cancelled = false;
        void (selectionReadRef.current ??= hydrateNetworkSelection(buildDefaultProfile)).then(
            hydratedProfile => {
                if (cancelled) return;
                initializeActiveSubtensorClient(hydratedProfile);
                setActiveSubtensorErrorScope(dispatchErrorScope(hydratedProfile, 1));
                setStoredProfile(hydratedProfile);
                setGeneration(LAUNCH_NETWORK_GENERATION);
                setIsHydrated(true);
            }
        );
        return () => {
            cancelled = true;
        };
    }, [appLockState.status, isHydrated]);

    const publishSwitch = useCallback(
        (switched: { readonly profile: TaoNetworkProfile; readonly generation: number }) => {
            setActiveSubtensorErrorScope(dispatchErrorScope(switched.profile, switched.generation));
            setStoredProfile(switched.profile);
            setGeneration(switched.generation);
        },
        []
    );

    const switchNetwork = useCallback(
        async (networkId: KnownTaoNetworkId) => {
            const switched = await coordinatorRef.current!.switchNetwork(
                getTaoNetworkProfile(networkId)
            );
            publishSwitch(switched);
        },
        [publishSwitch]
    );

    const switchCustomRpc = useCallback(
        async (endpoint: string) => {
            const switched = await coordinatorRef.current!.switchCustomRpc({
                endpoint,
                sessionId: createCustomRpcSessionId(),
            });
            publishSwitch(switched);
        },
        [publishSwitch]
    );

    const relayProfile = useMemo(
        () => withTestnetRelay(profile, testnetRelayUrl),
        [profile, testnetRelayUrl]
    );

    /**
     * The relay's own terms, asked for at launch and cached for a day; the shipped
     * constants stand in until the first answer and whenever the endpoint is down.
     * Tagged with the URL they were fetched for, so an answer that lands after a
     * network switch cannot price another relay's envelope.
     */
    const [relayInfo, setRelayInfo] = useState<{ forUrl: string; info: RelayInfo } | null>(null);
    const relaySubmitUrl = relayProfile.relay?.url ?? null;
    useEffect(() => {
        if (!relaySubmitUrl) return;
        let live = true;
        const refresh = () =>
            void loadRelayInfo(relaySubmitUrl).then(info => {
                if (!live || !info) return;
                // loadRelayInfo memoizes its promise for the cache TTL, so within a day every
                // foregrounding hands back the SAME info object: keep the previous state and
                // the provider does not re-run for nothing. After the TTL a fresh object with
                // equal values costs one render, and withRelayInfo keeps the profile anyway.
                setRelayInfo(previous =>
                    previous && previous.forUrl === relaySubmitUrl && previous.info === info
                        ? previous
                        : { forUrl: relaySubmitUrl, info }
                );
            });
        refresh();
        // Coming back to the foreground is the moment a long-lived session can find its
        // day-old cache expired; the load no-ops until then, so this costs nothing.
        const foreground = AppState.addEventListener('change', state => {
            if (state === 'active') refresh();
        });
        return () => {
            live = false;
            foreground.remove();
        };
    }, [relaySubmitUrl]);

    const effectiveProfile = useMemo(
        () => withRelayInfo(relayProfile, relayInfo?.info ?? null, relayInfo?.forUrl ?? null),
        [relayProfile, relayInfo]
    );

    useEffect(() => {
        void getData<unknown>(TESTNET_RELAY_URL_KEY).then(raw =>
            setTestnetRelayUrl(parseStoredTestnetRelayUrl(raw))
        );
    }, []);

    /**
     * Owned here rather than read back from storage, so choosing a relay in Settings takes
     * effect on the next render instead of on the next return to the app.
     */
    const setTestnetRelay = useCallback(async (url: string | null) => {
        if (url === null) {
            await removeData(TESTNET_RELAY_URL_KEY);
        } else {
            await storeData(TESTNET_RELAY_URL_KEY, url);
        }
        setTestnetRelayUrl(url);
    }, []);

    const value = useMemo(
        () => ({
            profile: effectiveProfile,
            capabilities: effectiveProfile.capabilities,
            isHydrated,
            generation,
            switchNetwork,
            switchCustomRpc,
            testnetRelayUrl,
            setTestnetRelay,
        }),
        [
            generation,
            isHydrated,
            effectiveProfile,
            switchCustomRpc,
            switchNetwork,
            testnetRelayUrl,
            setTestnetRelay,
        ]
    );

    useEffect(() => {
        const scope = dispatchErrorScope(profile, generation);
        setActiveSubtensorErrorScope(scope);
        if (isHydrated && offers(profile.capabilities, 'dispatchErrorNames')) {
            void prefetchSubtensorErrors(profile.capabilities, scope);
        }
    }, [generation, isHydrated, profile]);

    // The proxy relations synced on a new network and on the app's return, once their clock ran
    // out: through a Pending reader in view.
    useEffect(() => {
        if (isHydrated) syncRelationshipsDue(captureNetworkCacheScope());
    }, [generation, isHydrated]);
    useAppForeground(() => syncRelationshipsDue(captureNetworkCacheScope()));

    // No child provider may run a selected-network side effect until local hydration completes.
    if (!isHydrated) return null;

    return <NetworkContext.Provider value={value}>{children}</NetworkContext.Provider>;
}

export function useNetwork(): NetworkContextValue {
    const value = useContext(NetworkContext);
    if (!value) throw new Error('useNetwork must be used within NetworkProvider');
    return value;
}
