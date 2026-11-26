import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import {
    portfolioScreenerCacheKey,
    portfolioWalletSnapshotCacheKey,
    serializePortfolioWalletSnapshot,
    subtensorTradeListCacheKey,
    taoUsdPriceCacheKey,
} from '@/src/lib/last-good-source-cache';
import { captureNetworkCacheScope, type NetworkCacheScope } from '@/src/lib/network-cache-scope';

type Deferred<T> = {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason: Error) => void;
};

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

const capabilities = {
    api: true,
    mcp: true,
    push: true,
    taoUsd: true,
    mev: true,
    backendAnalytics: true,
    backendTransactions: true,
    directChainTransactions: true,
};

let mockHarness: ReactHookHarness<React.ReactElement>;
let mockNetworkState = {
    generation: 1,
    profile: { id: 'finney', expectedGenesisHash: '0xfinney' },
    capabilities,
};
let mockActiveSubtensorClient: Record<string, unknown>;
let mockMetadataLaunches: Array<{
    loaded: { snapshot: Map<number, unknown>; updatedAt: number | null; error: Error | null };
    refreshed: Deferred<{
        snapshot: Map<number, unknown>;
        refreshError: Error | null;
        persistenceError: Error | null;
    }>;
}> = [];
let mockWalletHook: { activeWallet: { address: string } | null; isHydrated: boolean } = {
    activeWallet: { address: '5Wallet' },
    isHydrated: true,
};
let mockSubtensorHook: {
    getStakeInfo: (address: string) => Promise<unknown[]>;
    getBalance: (address: string) => Promise<number>;
    subnetTradeItems: unknown[];
};
let mockFetchSubnetScreener = jest.fn();
let mockMarkWalletReadSettled = jest.fn();
let mockRefreshStarts = 0;
let mockFetchCurrentTaoMetrics = jest.fn();
let mockFetchCurrentTaoMetricsStrict = jest.fn();
let mockLastGoodEntries = new Map<string, { data: unknown; observedAt: number }>();
/** Every last-good write, with the scope its cache was opened under. */
const mockCacheWrites: { key: string; scope: NetworkCacheScope; data: unknown }[] = [];
/** The backend the TAO price is asked of. */
let mockEndpoint = 'https://api.tao.app';
/** A network cache scope a test holds in place of the live one; null: the live one. */
let mockScopeOverride: NetworkCacheScope | null = null;

jest.mock('@/src/lib/when-idle', () => ({
    runWhenIdle: (task: () => void) => {
        task();
        return { cancel: () => undefined };
    },
}));
jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
        useSyncExternalStore: (
            subscribe: (onStoreChange: () => void) => () => void,
            getSnapshot: () => unknown
        ) => mockHarness.useSyncExternalStore(subscribe, getSnapshot),
    };
});

jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => mockNetworkState }));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => mockActiveSubtensorClient,
    isActiveSubtensorClientGeneration: (client: unknown, generation: number) =>
        client === mockActiveSubtensorClient && generation === mockNetworkState.generation,
}));
jest.mock('@/src/lib/subnet-metadata', () => ({
    createMemorySubnetMetadataPersistence: jest.fn(() => ({})),
    createSubnetMetadataPersistence: jest.fn(() => ({})),
    SubnetMetadataLaunchClient: jest.fn().mockImplementation(() => {
        const launch = mockMetadataLaunches.shift();
        if (!launch) throw new Error('Missing metadata launch plan');
        return {
            loadLastGood: jest.fn(async () => launch.loaded),
            refreshForLaunch: jest.fn(() => {
                mockRefreshStarts += 1;
                return launch.refreshed.promise;
            }),
        };
    }),
}));
jest.mock('@/src/lib/last-good-cache', () => ({
    createLastGoodCache: ({ key, scope }: { key: string; scope: NetworkCacheScope }) => ({
        load: jest.fn(async () => mockLastGoodEntries.get(key) ?? null),
        store: jest.fn(async (data: unknown) => {
            mockCacheWrites.push({ key, scope, data });
            mockLastGoodEntries.set(key, { data, observedAt: Date.now() });
        }),
    }),
}));
jest.mock('@/src/lib/network-cache-scope', () => {
    const actual = jest.requireActual(
        '@/src/lib/network-cache-scope'
    ) as typeof import('@/src/lib/network-cache-scope');
    return {
        ...actual,
        captureNetworkCacheScope: () => mockScopeOverride ?? actual.captureNetworkCacheScope(),
        isNetworkCacheScopeActive: (scope: NetworkCacheScope) =>
            mockScopeOverride
                ? scope === mockScopeOverride
                : actual.isNetworkCacheScopeActive(scope),
    };
});
jest.mock('@/src/lib/subtensor-ws-client', () => ({
    SubtensorGenesisMismatchError: class SubtensorGenesisMismatchError extends Error {},
    // The real one logs quietly for connection failures; these tests only need it present.
    logChainFailure: jest.fn(),
}));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWalletHook }));
// The portfolio sizes from rao; the mocks speak TAO, as the display does. One function for
// the whole file: a fresh one per render would re-run every effect that depends on it.
const mockGetBalanceRaoStrict = async (address: string): Promise<bigint> =>
    BigInt(Math.round(Number(await mockSubtensorHook.getBalance(address)) * 1e9));
const mockGetBasketValueStrict = async () => ({ redeemableRao: 0n, validators: 0 });
jest.mock('@/src/hooks/use-subtensor', () => ({
    useSubtensor: () => ({
        markWalletReadSettled: mockMarkWalletReadSettled,
        ...mockSubtensorHook,
        getStakeInfoStrict: mockSubtensorHook.getStakeInfo,
        getBalanceStrict: mockSubtensorHook.getBalance,
        getBalanceRaoStrict: mockGetBalanceRaoStrict,
        getBasketValueStrict: mockGetBasketValueStrict,
    }),
}));
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchSubnetScreener: () => mockFetchSubnetScreener(),
    fetchSubnetScreenerStrict: () => mockFetchSubnetScreener(),
    fetchCurrentTaoMetricsStrict: () => mockFetchCurrentTaoMetricsStrict(),
    resolveTaoApiEndpointIdentity: () => mockEndpoint,
}));
jest.mock('@/src/hooks/useAppForeground', () => ({ useAppForeground: jest.fn() }));
jest.mock('@/src/lib/network-boundaries', () => ({
    executeActiveNetworkCapability: (_capability: string, operation: () => unknown) => operation(),
}));

const { SubtensorProvider } =
    require('@/src/contexts/SubtensorContext') as typeof import('@/src/contexts/SubtensorContext');
const { PortfolioProvider } =
    require('@/src/contexts/PortfolioContext') as typeof import('@/src/contexts/PortfolioContext');
const { TaoUsdPriceProvider } =
    require('@/src/contexts/TaoUsdPriceContext') as typeof import('@/src/contexts/TaoUsdPriceContext');

function contextValue<T>(output: React.ReactElement): T {
    return (output.props as { value: T }).value;
}

describe('network provider lifecycle transitions', () => {
    const consoleError = console.error;

    beforeEach(() => {
        mockNetworkState = {
            generation: 1,
            profile: { id: 'finney', expectedGenesisHash: '0xfinney' },
            capabilities,
        };
        mockMetadataLaunches = [];
        mockMarkWalletReadSettled = jest.fn();
        mockRefreshStarts = 0;
        mockFetchSubnetScreener = jest.fn(async () => []);
        mockFetchCurrentTaoMetrics = jest.fn(async () => ({ price: 0 }));
        mockFetchCurrentTaoMetricsStrict = jest.fn(async () => ({ price: 0 }));
        mockLastGoodEntries = new Map();
        mockCacheWrites.length = 0;
        mockEndpoint = 'https://api.tao.app';
        mockScopeOverride = null;
        mockWalletHook = { activeWallet: { address: '5Wallet' }, isHydrated: true };
        mockSubtensorHook = {
            getStakeInfo: jest.fn(async () => []),
            getBalance: jest.fn(async () => 0),
            subnetTradeItems: [],
        };
        mockHarness = new ReactHookHarness();
        console.error = jest.fn();
    });

    afterEach(() => {
        mockHarness.unmount();
        console.error = consoleError;
    });

    it('routes delegate-take reads through the active client after a generation switch', async () => {
        const pendingRefresh = () =>
            deferred<{
                snapshot: Map<number, unknown>;
                refreshError: Error | null;
                persistenceError: Error | null;
            }>();
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: pendingRefresh(),
            },
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: pendingRefresh(),
            },
        ];
        const makeClient = (take: number) => ({
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            ensureConnected: jest.fn(async () => undefined),
            getDelegateTake: jest.fn(async () => take),
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        });
        const finneyClient = makeClient(18);
        const testnetClient = makeClient(9);
        mockActiveSubtensorClient = finneyClient;

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        await expect(observed.getDelegateTake('5Hotkey')).resolves.toBe(18);
        expect(finneyClient.getDelegateTake).toHaveBeenCalledWith('5Hotkey');

        mockNetworkState = {
            generation: 2,
            profile: { id: 'testnet', expectedGenesisHash: '0xtestnet' },
            capabilities,
        };
        mockActiveSubtensorClient = testnetClient;
        mockHarness.render();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        await expect(observed.getDelegateTake('5Hotkey')).resolves.toBe(9);
        expect(testnetClient.getDelegateTake).toHaveBeenCalledWith('5Hotkey');
        expect(finneyClient.getDelegateTake).toHaveBeenCalledTimes(1);
    });

    it('publishes cached metadata, live-refresh failure, and only current-generation errors', async () => {
        const cache = new Map<number, unknown>([[1, { name: 'cached' }]]);
        const firstRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        const secondRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        mockMetadataLaunches = [
            { loaded: { snapshot: cache, updatedAt: 10, error: null }, refreshed: firstRefresh },
            { loaded: { snapshot: cache, updatedAt: 20, error: null }, refreshed: secondRefresh },
        ];
        const makeClient = () => ({
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        });
        mockActiveSubtensorClient = makeClient();

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        expect(observed.isConnected).toBe(true);
        expect(observed.subnetMetadataStatus).toBe('offline-cache');
        expect(observed.subnetMetadata.size).toBe(1);
        expect(observed.subnetMetadataErrorGeneration).toBeNull();
        observed.markWalletReadSettled(1);

        firstRefresh.resolve({
            snapshot: cache,
            refreshError: new Error('finney live refresh failed'),
            persistenceError: null,
        });
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetMetadataStatus).toBe('offline-cache');
        expect(observed.subnetMetadataError).toBe('finney live refresh failed');
        expect(observed.subnetMetadataErrorGeneration).toBe(1);
        expect(observed.readyGeneration).toBeNull();

        mockNetworkState = {
            generation: 2,
            profile: { id: 'testnet', expectedGenesisHash: '0xtestnet' },
            capabilities,
        };
        mockActiveSubtensorClient = makeClient();
        mockHarness.render();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetMetadataError).toBeNull();
        expect(observed.subnetMetadataErrorGeneration).toBeNull();
        expect(observed.readyGeneration).toBeNull();
        observed.markWalletReadSettled(2);

        secondRefresh.resolve({
            snapshot: cache,
            refreshError: new Error('testnet live refresh failed'),
            persistenceError: null,
        });
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetMetadataStatus).toBe('offline-cache');
        expect(observed.subnetMetadataError).toBe('testnet live refresh failed');
        expect(observed.subnetMetadataErrorGeneration).toBe(2);
        expect(observed.readyGeneration).toBeNull();
    });

    it('publishes a current-generation Custom trade refresh failure when direct trade is unavailable', async () => {
        const metadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        metadataRefresh.resolve({
            snapshot: new Map([[1, { name: 'Subnet One' }]]),
            refreshError: null,
            persistenceError: null,
        });
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: metadataRefresh,
            },
        ];
        const getSubnetTradeItems = jest.fn(async () => {
            throw new Error('custom discover refresh failed');
        });
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems,
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        mockNetworkState = {
            generation: 7,
            profile: {
                id: 'custom',
                kind: 'custom',
                persistence: 'memory-only',
                expectedGenesisHash: '0xcustom',
                customSession: { sessionId: 'custom-session-7' },
            },
            capabilities: {
                ...capabilities,
                backendAnalytics: false,
                directTrade: false,
            },
        } as unknown as typeof mockNetworkState;
        const consoleWarn = jest.spyOn(console, 'warn').mockImplementation();

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();

        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        observed.markWalletReadSettled(7);
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(getSubnetTradeItems).toHaveBeenCalledTimes(1);
        expect(observed.subnetTradeItems).toEqual([]);
        expect(observed.hasVisibleSubnetTradeData).toBe(false);
        expect(observed.subnetTradeError).toBe('custom discover refresh failed');
        expect(observed.subnetTradeErrorGeneration).toBe(7);
        expect(observed.readyGeneration).toBeNull();
        expect(consoleWarn).toHaveBeenCalledWith(
            '[Subtensor] Trade data unavailable:',
            expect.any(Error)
        );
        consoleWarn.mockRestore();
    });

    it('retries chain-only trade fetches with loading, error reset, and cache write', async () => {
        const metadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        metadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const firstFetch = deferred<unknown[]>();
        const retryFetch = deferred<unknown[]>();
        let fetchAttempt = 0;
        const getSubnetTradeItems = jest.fn(() => {
            fetchAttempt += 1;
            return fetchAttempt === 1 ? firstFetch.promise : retryFetch.promise;
        });
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: metadataRefresh,
            },
        ];
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems,
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        mockNetworkState = {
            generation: 8,
            profile: {
                id: 'custom',
                kind: 'custom',
                persistence: 'memory-only',
                expectedGenesisHash: '0xcustom-retry',
                customSession: { sessionId: 'custom-retry-8' },
            },
            capabilities: {
                ...capabilities,
                backendAnalytics: false,
            },
        } as unknown as typeof mockNetworkState;
        const consoleWarn = jest.spyOn(console, 'warn').mockImplementation();

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        expect(observed.isSubnetTradeLoading).toBe(true);
        observed.markWalletReadSettled(8);
        await mockHarness.flush();

        firstFetch.reject(new Error('first trade load failed'));
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.isSubnetTradeLoading).toBe(false);
        expect(observed.subnetTradeError).toBe('first trade load failed');
        expect(observed.subnetTradeErrorGeneration).toBe(8);

        const retry = observed.retrySubnetTradeItems();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(getSubnetTradeItems).toHaveBeenCalledTimes(2);
        expect(observed.isSubnetTradeLoading).toBe(true);
        expect(observed.subnetTradeError).toBeNull();
        expect(observed.subnetTradeErrorGeneration).toBeNull();

        const refreshedItems = [
            {
                netuid: 9,
                subnetName: 'Retry subnet',
                tokenSymbol: 'RTR',
                price: 0.9,
                alphaLiquidity: 99,
            },
        ];
        retryFetch.resolve(refreshedItems);
        await retry;
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.isSubnetTradeLoading).toBe(false);
        expect(observed.subnetTradeItems).toEqual(refreshedItems);
        expect(observed.hasVisibleSubnetTradeData).toBe(true);
        expect(observed.subnetTradeError).toBeNull();
        expect(observed.subnetTradeErrorGeneration).toBeNull();
        const cacheKey = subtensorTradeListCacheKey(captureNetworkCacheScope());
        expect(mockLastGoodEntries.get(cacheKey)?.data).toEqual(refreshedItems);
        consoleWarn.mockRestore();
    });

    it('queues chain-only retry behind wallet settlement before fetching', async () => {
        const metadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        metadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const latestFetch = deferred<unknown[]>();
        const getSubnetTradeItems = jest.fn(() => latestFetch.promise);
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: metadataRefresh,
            },
        ];
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems,
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        mockNetworkState = {
            generation: 14,
            profile: {
                id: 'custom',
                kind: 'custom',
                persistence: 'memory-only',
                expectedGenesisHash: '0xcustom14',
                customSession: { sessionId: 'custom-session-14' },
            },
            capabilities: {
                ...capabilities,
                backendAnalytics: false,
            },
        } as unknown as typeof mockNetworkState;

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        expect(getSubnetTradeItems).not.toHaveBeenCalled();

        const queuedRetry = observed.retrySubnetTradeItems();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.isSubnetTradeLoading).toBe(true);
        expect(getSubnetTradeItems).not.toHaveBeenCalled();

        observed.markWalletReadSettled(14);
        await mockHarness.flush();
        expect(getSubnetTradeItems).toHaveBeenCalledTimes(1);

        latestFetch.resolve([
            {
                netuid: 14,
                subnetName: 'Queued settle result',
                tokenSymbol: 'Q14',
                price: 1.4,
                alphaLiquidity: 140,
            },
        ]);
        await queuedRetry;
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetTradeItems).toMatchObject([{ netuid: 14 }]);
        expect(observed.subnetTradeError).toBeNull();
        expect(observed.isSubnetTradeLoading).toBe(false);
    });

    it('treats restored direct-trade cache as visible source even when empty', async () => {
        const metadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        metadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const pendingFetch = deferred<unknown[]>();
        const getSubnetTradeItems = jest.fn(() => pendingFetch.promise);
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: metadataRefresh,
            },
        ];
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems,
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        mockNetworkState = {
            generation: 9,
            profile: {
                id: 'custom',
                kind: 'custom',
                persistence: 'memory-only',
                expectedGenesisHash: '0xcustom-cache-9',
                customSession: { sessionId: 'custom-cache-9' },
            },
            capabilities: {
                ...capabilities,
                backendAnalytics: false,
            },
        } as unknown as typeof mockNetworkState;
        mockLastGoodEntries.set(subtensorTradeListCacheKey(captureNetworkCacheScope()), {
            data: [],
            observedAt: 333,
        });

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();

        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        observed.markWalletReadSettled(9);
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetTradeItems).toEqual([]);
        expect(observed.hasVisibleSubnetTradeData).toBe(true);
        expect(observed.isSubnetTradeLoading).toBe(true);
        expect(getSubnetTradeItems).toHaveBeenCalledTimes(1);
    });

    it('keeps subnet trade retry as a settled no-op on backend analytics networks', async () => {
        const metadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        metadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const getSubnetTradeItems = jest.fn(async () => []);
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: metadataRefresh,
            },
        ];
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems,
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        expect(getSubnetTradeItems).not.toHaveBeenCalled();
        expect(observed.isSubnetTradeLoading).toBe(false);
        expect(observed.subnetTradeError).toBeNull();

        await observed.retrySubnetTradeItems();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(getSubnetTradeItems).not.toHaveBeenCalled();
        expect(observed.isSubnetTradeLoading).toBe(false);
        expect(observed.subnetTradeError).toBeNull();
        expect(observed.subnetTradeErrorGeneration).toBeNull();
    });

    it('does not publish stale trade retry results after a generation switch', async () => {
        const firstMetadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        firstMetadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const secondMetadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        secondMetadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const staleRetry = deferred<unknown[]>();
        const firstNetworkItems = [
            {
                netuid: 1,
                subnetName: 'First network',
                tokenSymbol: 'ONE',
                price: 1,
                alphaLiquidity: 10,
            },
        ];
        const secondNetworkItems = [
            {
                netuid: 2,
                subnetName: 'Second network',
                tokenSymbol: 'TWO',
                price: 2,
                alphaLiquidity: 20,
            },
        ];
        let firstClientFetchCount = 0;
        const firstClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems: jest.fn(() => {
                firstClientFetchCount += 1;
                return firstClientFetchCount === 1
                    ? Promise.resolve(firstNetworkItems)
                    : staleRetry.promise;
            }),
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        const secondClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems: jest.fn(async () => secondNetworkItems),
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: firstMetadataRefresh,
            },
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: secondMetadataRefresh,
            },
        ];
        mockNetworkState = {
            ...mockNetworkState,
            generation: 1,
            profile: { id: 'finney', expectedGenesisHash: '0xfinney' },
            capabilities: { ...capabilities, backendAnalytics: false },
        };
        mockActiveSubtensorClient = firstClient;

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        observed.markWalletReadSettled(1);
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetTradeItems).toEqual(firstNetworkItems);
        expect(firstClient.getSubnetTradeItems).toHaveBeenCalledTimes(1);

        const retry = observed.retrySubnetTradeItems();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.isSubnetTradeLoading).toBe(true);
        expect(firstClient.getSubnetTradeItems).toHaveBeenCalledTimes(2);

        mockNetworkState = {
            ...mockNetworkState,
            generation: 2,
            profile: { id: 'testnet', expectedGenesisHash: '0xtestnet' },
            capabilities: { ...capabilities, backendAnalytics: false },
        };
        mockActiveSubtensorClient = secondClient;
        mockHarness.render();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        observed.markWalletReadSettled(2);
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetTradeItems).toEqual(secondNetworkItems);
        expect(secondClient.getSubnetTradeItems).toHaveBeenCalledTimes(1);

        staleRetry.resolve([
            {
                netuid: 99,
                subnetName: 'Stale response',
                tokenSymbol: 'OLD',
                price: 99,
                alphaLiquidity: 1,
            },
        ]);
        await retry;
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetTradeItems).toEqual(secondNetworkItems);
        expect(observed.subnetTradeErrorGeneration).toBeNull();
    });

    it('keeps newer same-generation trade success when an older request resolves later', async () => {
        const metadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        metadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const olderRequest = deferred<unknown[]>();
        const newerRequest = deferred<unknown[]>();
        let call = 0;
        const getSubnetTradeItems = jest.fn(() => {
            call += 1;
            return call === 1 ? olderRequest.promise : newerRequest.promise;
        });
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: metadataRefresh,
            },
        ];
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems,
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        mockNetworkState = {
            ...mockNetworkState,
            generation: 11,
            profile: { id: 'custom', expectedGenesisHash: '0xcustom11' },
            capabilities: { ...capabilities, backendAnalytics: false },
        };

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        const firstView = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        firstView.markWalletReadSettled(11);
        await mockHarness.flush();
        const retryPromise = firstView.retrySubnetTradeItems();
        await mockHarness.flush();

        const newerItems = [
            {
                netuid: 110,
                subnetName: 'Newer result',
                tokenSymbol: 'NEW',
                price: 11,
                alphaLiquidity: 11,
            },
        ];
        newerRequest.resolve(newerItems);
        await retryPromise;
        await mockHarness.flush();
        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        expect(observed.subnetTradeItems).toEqual(newerItems);
        const cacheKey = subtensorTradeListCacheKey(captureNetworkCacheScope());
        expect(mockLastGoodEntries.get(cacheKey)?.data).toEqual(newerItems);

        olderRequest.resolve([
            {
                netuid: 111,
                subnetName: 'Older result',
                tokenSymbol: 'OLD',
                price: 1,
                alphaLiquidity: 1,
            },
        ]);
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.subnetTradeItems).toEqual(newerItems);
        expect(mockLastGoodEntries.get(cacheKey)?.data).toEqual(newerItems);
    });

    it('ignores older same-generation trade errors after newer success', async () => {
        const metadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        metadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const olderRequest = deferred<unknown[]>();
        const newerRequest = deferred<unknown[]>();
        let call = 0;
        const getSubnetTradeItems = jest.fn(() => {
            call += 1;
            return call === 1 ? olderRequest.promise : newerRequest.promise;
        });
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: metadataRefresh,
            },
        ];
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems,
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        mockNetworkState = {
            ...mockNetworkState,
            generation: 12,
            profile: { id: 'custom', expectedGenesisHash: '0xcustom12' },
            capabilities: { ...capabilities, backendAnalytics: false },
        };
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        const firstView = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        firstView.markWalletReadSettled(12);
        await mockHarness.flush();
        const retryPromise = firstView.retrySubnetTradeItems();
        await mockHarness.flush();

        const newerItems = [
            {
                netuid: 120,
                subnetName: 'Newer success',
                tokenSymbol: 'N12',
                price: 12,
                alphaLiquidity: 12,
            },
        ];
        newerRequest.resolve(newerItems);
        await retryPromise;
        await mockHarness.flush();

        olderRequest.reject(new Error('older request failed'));
        await mockHarness.flush();
        const observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        expect(observed.subnetTradeItems).toEqual(newerItems);
        expect(observed.subnetTradeError).toBeNull();
        expect(observed.subnetTradeErrorGeneration).toBeNull();
        warnSpy.mockRestore();
    });

    it('keeps loading true while the latest trade request is still pending', async () => {
        const metadataRefresh = deferred<{
            snapshot: Map<number, unknown>;
            refreshError: Error | null;
            persistenceError: Error | null;
        }>();
        metadataRefresh.resolve({
            snapshot: new Map(),
            refreshError: null,
            persistenceError: null,
        });
        const olderRequest = deferred<unknown[]>();
        const newerRequest = deferred<unknown[]>();
        let call = 0;
        const getSubnetTradeItems = jest.fn(() => {
            call += 1;
            return call === 1 ? olderRequest.promise : newerRequest.promise;
        });
        mockMetadataLaunches = [
            {
                loaded: { snapshot: new Map(), updatedAt: null, error: null },
                refreshed: metadataRefresh,
            },
        ];
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(
                (callback: ((connected: boolean) => void) | null) => callback?.(true)
            ),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            getSubnetTradeItems,
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };
        mockNetworkState = {
            ...mockNetworkState,
            generation: 13,
            profile: { id: 'custom', expectedGenesisHash: '0xcustom13' },
            capabilities: { ...capabilities, backendAnalytics: false },
        };

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        observed.markWalletReadSettled(13);
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        const retryPromise = observed.retrySubnetTradeItems();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.isSubnetTradeLoading).toBe(true);

        olderRequest.resolve([
            {
                netuid: 130,
                subnetName: 'Older success',
                tokenSymbol: 'OLD13',
                price: 13,
                alphaLiquidity: 13,
            },
        ]);
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.isSubnetTradeLoading).toBe(true);

        newerRequest.resolve([
            {
                netuid: 131,
                subnetName: 'Newer success',
                tokenSymbol: 'NEW13',
                price: 13.1,
                alphaLiquidity: 131,
            },
        ]);
        await retryPromise;
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.isSubnetTradeLoading).toBe(false);
        expect(observed.subnetTradeItems).toMatchObject([{ netuid: 131 }]);
    });

    it('clears stale Portfolio errors and tags the next terminal failure to its generation', async () => {
        const firstStake = deferred<unknown[]>();
        const firstBalance = deferred<number>();
        const secondStake = deferred<unknown[]>();
        const secondBalance = deferred<number>();
        const requests = new Map([
            [1, { stake: firstStake, balance: firstBalance }],
            [2, { stake: secondStake, balance: secondBalance }],
        ]);
        mockSubtensorHook = {
            getStakeInfo: jest.fn(() => requests.get(mockNetworkState.generation)!.stake.promise),
            getBalance: jest.fn(() => requests.get(mockNetworkState.generation)!.balance.promise),
            subnetTradeItems: [],
        };

        mockHarness.render(() => PortfolioProvider({ children: null }));
        await mockHarness.flush();
        expect(mockMarkWalletReadSettled).not.toHaveBeenCalled();
        firstStake.reject(new Error('finney portfolio failed'));
        firstBalance.resolve(1);
        await mockHarness.flush();
        let observed = contextValue<{
            error: string | null;
            errorGeneration: number | null;
            chainError: string | null;
            chainErrorGeneration: number | null;
            snapshotNetworkGeneration: number | null;
        }>(mockHarness.output);
        expect(observed.error).toBe('Failed to load wallet data');
        expect(observed.errorGeneration).toBe(1);
        expect(observed.chainError).toBe('Failed to load wallet data');
        expect(observed.chainErrorGeneration).toBe(1);
        expect(mockMarkWalletReadSettled).toHaveBeenLastCalledWith(1);

        mockNetworkState = { ...mockNetworkState, generation: 2 };
        mockHarness.render();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.error).toBeNull();
        expect(observed.errorGeneration).toBeNull();
        expect(observed.chainError).toBeNull();
        expect(observed.chainErrorGeneration).toBeNull();
        expect(observed.snapshotNetworkGeneration).toBeNull();

        secondStake.reject(new Error('testnet portfolio failed'));
        secondBalance.resolve(2);
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.error).toBe('Failed to load wallet data');
        expect(observed.errorGeneration).toBe(2);
        expect(observed.chainErrorGeneration).toBe(2);
        expect(mockMarkWalletReadSettled).toHaveBeenLastCalledWith(2);
    });

    it('serves one screener read to the cycles right after it, and reads again once it is old', async () => {
        let now = 1_000_000;
        const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
        try {
            mockFetchSubnetScreener = jest.fn(async () => []);
            mockHarness.render(() => PortfolioProvider({ children: null }));
            await mockHarness.flush();
            const observed = contextValue<{ refresh: () => Promise<void> }>(mockHarness.output);
            // A second cycle a moment later (a cold start's, an account switch's) reads the
            // wallet again, not the whole subnet list.
            await observed.refresh();
            await mockHarness.flush();
            expect(mockFetchSubnetScreener).toHaveBeenCalledTimes(1);

            now += 16_000;
            await observed.refresh();
            await mockHarness.flush();
            expect(mockFetchSubnetScreener).toHaveBeenCalledTimes(2);
        } finally {
            clock.mockRestore();
        }
    });

    it('tracks screener failures separately from wallet failures and clears after success', async () => {
        let screenerAttempt = 0;
        mockFetchSubnetScreener = jest.fn(async () => {
            screenerAttempt += 1;
            if (screenerAttempt === 1) {
                throw new Error('finney screener failed');
            }
            return [];
        });
        let walletShouldFail = false;
        mockSubtensorHook = {
            getStakeInfo: jest.fn(async () => {
                if (walletShouldFail) throw new Error('wallet refresh failed');
                return [];
            }),
            getBalance: jest.fn(async () => 0),
            subnetTradeItems: [],
        };

        mockHarness.render(() => PortfolioProvider({ children: null }));
        await mockHarness.flush();

        let observed = contextValue<{
            error: string | null;
            errorGeneration: number | null;
            screenerFailed: boolean;
            screenerError: string | null;
            chainError: string | null;
            chainErrorGeneration: number | null;
            isWalletSnapshotReady: boolean;
            snapshotNetworkGeneration: number | null;
            refresh: () => Promise<void>;
        }>(mockHarness.output);
        expect(observed.isWalletSnapshotReady).toBe(true);
        expect(observed.error).toBe('Failed to load subnet data');
        expect(observed.errorGeneration).toBe(1);
        expect(observed.screenerFailed).toBe(true);
        expect(observed.screenerError).toBe('finney screener failed');
        expect(observed.chainError).toBeNull();
        expect(observed.chainErrorGeneration).toBeNull();
        expect(observed.snapshotNetworkGeneration).toBe(1);
        expect(mockMarkWalletReadSettled).toHaveBeenCalledWith(1);

        walletShouldFail = true;
        await observed.refresh();
        await mockHarness.flush();

        observed = contextValue(mockHarness.output);
        expect(observed.screenerFailed).toBe(false);
        expect(observed.screenerError).toBeNull();
        expect(observed.error).toBe('Failed to refresh wallet data');
        expect(observed.errorGeneration).toBe(1);
        expect(observed.chainError).toBe('Failed to refresh wallet data');
        expect(observed.chainErrorGeneration).toBe(1);
    });

    it('clears chain error after wallet recovery even when screener still fails', async () => {
        let walletShouldFail = true;
        mockSubtensorHook = {
            getStakeInfo: jest.fn(async () => {
                if (walletShouldFail) throw new Error('wallet failed once');
                return [];
            }),
            getBalance: jest.fn(async () => 0),
            subnetTradeItems: [],
        };
        mockFetchSubnetScreener = jest.fn(async () => {
            throw new Error('screener still failing');
        });

        mockHarness.render(() => PortfolioProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<{
            error: string | null;
            chainError: string | null;
            chainErrorGeneration: number | null;
            screenerFailed: boolean;
            screenerError: string | null;
            refresh: () => Promise<void>;
        }>(mockHarness.output);
        expect(observed.chainError).toBe('Failed to load wallet data');
        expect(observed.chainErrorGeneration).toBe(1);
        expect(observed.screenerFailed).toBe(true);

        walletShouldFail = false;
        await observed.refresh();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.error).toBe('Failed to load subnet data');
        expect(observed.screenerFailed).toBe(true);
        expect(observed.screenerError).toBe('screener still failing');
        expect(observed.chainError).toBeNull();
        expect(observed.chainErrorGeneration).toBeNull();
    });

    it('owner-qualifies screener failure signal and keeps cache-visible screener data', async () => {
        const scope = captureNetworkCacheScope();
        mockLastGoodEntries.set(portfolioScreenerCacheKey(scope), {
            data: [{ netuid: 55, price: 2.5, subnetName: 'Cached', tokenSymbol: 'CAC' }],
            observedAt: 1234,
        });
        mockFetchSubnetScreener = jest.fn(async () => {
            throw new Error('screener down');
        });

        mockHarness.render(() => PortfolioProvider({ children: null }));
        await mockHarness.flush();
        let observed = contextValue<{
            subnetScreenerData: Array<{ netuid: number }>;
            screenerFailed: boolean;
            screenerError: string | null;
        }>(mockHarness.output);
        expect(observed.subnetScreenerData).toMatchObject([{ netuid: 55 }]);
        expect(observed.screenerFailed).toBe(true);
        expect(observed.screenerError).toBe('screener down');

        mockNetworkState = { ...mockNetworkState, generation: 2 };
        mockHarness.render();
        observed = contextValue(mockHarness.output);
        expect(observed.screenerFailed).toBe(false);
        expect(observed.screenerError).toBeNull();

        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.screenerFailed).toBe(true);
        expect(observed.screenerError).toBe('screener down');
    });

    it("does not release a new network on the previous network's wallet snapshot", async () => {
        const secondStake = deferred<unknown[]>();
        mockSubtensorHook = {
            getStakeInfo: jest.fn(async () =>
                mockNetworkState.generation === 1 ? [] : secondStake.promise
            ),
            getBalance: jest.fn(async () => 0),
            subnetTradeItems: [],
        };

        mockHarness.render(() => PortfolioProvider({ children: null }));
        await mockHarness.flush();
        expect(mockMarkWalletReadSettled).toHaveBeenLastCalledWith(1);

        mockNetworkState = { ...mockNetworkState, generation: 2 };
        mockHarness.render();
        await mockHarness.flush();
        expect(mockMarkWalletReadSettled).not.toHaveBeenCalledWith(2);

        secondStake.resolve([]);
        await mockHarness.flush();
        expect(mockMarkWalletReadSettled).toHaveBeenLastCalledWith(2);
    });

    it('lets the chain refreshes run at once when there is no wallet to read', async () => {
        mockWalletHook = { activeWallet: null, isHydrated: true };

        mockHarness.render(() => PortfolioProvider({ children: null }));

        expect(mockMarkWalletReadSettled).toHaveBeenCalledWith(1);
        expect(mockSubtensorHook.getStakeInfo).not.toHaveBeenCalled();
    });

    it('waits for the saved wallet to be restored before treating a missing address as none', async () => {
        const stake = deferred<unknown[]>();
        mockSubtensorHook = {
            getStakeInfo: jest.fn(() => stake.promise),
            getBalance: jest.fn(async () => 0),
            subnetTradeItems: [],
        };
        mockWalletHook = { activeWallet: null, isHydrated: false };

        mockHarness.render(() => PortfolioProvider({ children: null }));
        await mockHarness.flush();
        expect(mockMarkWalletReadSettled).not.toHaveBeenCalled();

        // Restored in one step: the address arrives with the hydration flag, while the
        // snapshot state still describes "no address".
        mockWalletHook = { activeWallet: { address: '5Wallet' }, isHydrated: true };
        mockHarness.render();
        await mockHarness.flush();
        expect(mockMarkWalletReadSettled).not.toHaveBeenCalled();

        stake.resolve([]);
        await mockHarness.flush();
        expect(mockMarkWalletReadSettled).toHaveBeenCalledWith(1);
    });

    it('shows restored wallet cache without publishing live wallet readiness', async () => {
        const pendingStake = deferred<unknown[]>();
        const pendingBalance = deferred<number>();
        mockSubtensorHook = {
            getStakeInfo: jest.fn(() => pendingStake.promise),
            getBalance: jest.fn(() => pendingBalance.promise),
            subnetTradeItems: [],
        };
        const walletKey = portfolioWalletSnapshotCacheKey(captureNetworkCacheScope(), '5Wallet');
        mockLastGoodEntries.set(walletKey, {
            data: serializePortfolioWalletSnapshot({
                stakeInfo: [
                    {
                        hotkey: '5Hotkey',
                        coldkey: '5Wallet',
                        netuid: 1,
                        stake: 4,
                        stakeRao: 4_000_000_000n,
                        locked: 0,
                        emission: 0,
                        taoEmission: 0,
                        drain: 0,
                        isRegistered: true,
                        validator: 'TAOApp',
                    },
                ],
                unstakedRao: 3_000_000_000n,
                basket: null,
            }),
            observedAt: 777,
        });

        mockHarness.render(() => PortfolioProvider({ children: null }));
        await mockHarness.flush();
        const observed = contextValue<{
            stakeInfo: Array<{ netuid: number }>;
            unstakedRao: bigint;
            hasVisibleWalletSnapshot: boolean;
            isWalletSnapshotReady: boolean;
            isWalletSnapshotLiveReady: boolean;
            snapshotNetworkGeneration: number | null;
        }>(mockHarness.output);
        expect(observed.hasVisibleWalletSnapshot).toBe(true);
        expect(observed.stakeInfo).toHaveLength(1);
        expect(observed.stakeInfo[0]).toMatchObject({ netuid: 1 });
        expect(observed.unstakedRao).toBe(3_000_000_000n);
        expect(observed.isWalletSnapshotReady).toBe(false);
        expect(observed.isWalletSnapshotLiveReady).toBe(false);
        expect(observed.snapshotNetworkGeneration).toBeNull();
        expect(mockMarkWalletReadSettled).not.toHaveBeenCalled();

        pendingStake.resolve([]);
        pendingBalance.resolve(0);
        await mockHarness.flush();
        const afterLive = contextValue<{
            isWalletSnapshotReady: boolean;
            snapshotNetworkGeneration: number | null;
        }>(mockHarness.output);
        expect(afterLive.isWalletSnapshotReady).toBe(true);
        expect(afterLive.snapshotNetworkGeneration).toBe(1);
        expect(mockMarkWalletReadSettled).toHaveBeenCalledWith(1);
    });

    it('starts the logo refresh only after the wallet read of its own generation settles', async () => {
        const refresh = () =>
            deferred<{
                snapshot: Map<number, unknown>;
                refreshError: Error | null;
                persistenceError: Error | null;
            }>();
        const cache = new Map<number, unknown>([[1, { name: 'cached' }]]);
        mockMetadataLaunches = [
            { loaded: { snapshot: cache, updatedAt: 10, error: null }, refreshed: refresh() },
            { loaded: { snapshot: cache, updatedAt: 10, error: null }, refreshed: refresh() },
        ];
        mockActiveSubtensorClient = {
            setConnectionChangeCallback: jest.fn(),
            chainSetupPhase: jest.fn(() => null),
            setSetupPhaseCallback: jest.fn(),
            hasChainCall: jest.fn(async () => true),
            prewarmMetadata: jest.fn(),
        };

        mockHarness.render(() => SubtensorProvider({ children: null }));
        await mockHarness.flush();
        const observed = contextValue<
            import('@/src/contexts/SubtensorContext').SubtensorContextValue
        >(mockHarness.output);
        // The cached logos are on screen; the live refresh has not taken the thread.
        expect(observed.subnetMetadataStatus).toBe('offline-cache');
        expect(mockRefreshStarts).toBe(0);

        observed.markWalletReadSettled(2);
        await mockHarness.flush();
        expect(mockRefreshStarts).toBe(0);

        observed.markWalletReadSettled(1);
        await mockHarness.flush();
        expect(mockRefreshStarts).toBe(1);

        // Re-run on the same generation (a profile field changed): the settled read is
        // remembered, so the new refresh does not wait for an answer that already came.
        mockNetworkState = {
            ...mockNetworkState,
            profile: { ...mockNetworkState.profile, id: 'finney-renamed' },
        };
        mockHarness.render();
        await mockHarness.flush();
        expect(mockRefreshStarts).toBe(2);
    });

    it.each([
        ['testnet', 2],
        ['custom', 3],
    ])(
        'publishes direct Discover items and makes zero backend screener requests on %s',
        async (networkId, generation) => {
            const directItems = [
                {
                    netuid: 1,
                    subnetName: 'Direct subnet',
                    tokenSymbol: 'DIR',
                    price: 0.25,
                    alphaLiquidity: 10,
                },
            ];
            mockNetworkState = {
                generation,
                profile: { id: networkId, expectedGenesisHash: `0x${networkId}` },
                capabilities: { ...capabilities, backendAnalytics: false },
            };
            mockSubtensorHook = {
                getStakeInfo: jest.fn(async () => []),
                getBalance: jest.fn(async () => 0),
                subnetTradeItems: directItems,
            };

            mockHarness.render(() => PortfolioProvider({ children: null }));
            await mockHarness.flush();

            const observed = contextValue<{
                subnetScreenerData: unknown[];
                subnetTradeData: unknown[];
                error: string | null;
                snapshotNetworkGeneration: number | null;
            }>(mockHarness.output);
            expect(observed.subnetScreenerData).toEqual([]);
            expect(observed.subnetTradeData).toEqual(directItems);
            expect(observed.error).toBeNull();
            expect(observed.snapshotNetworkGeneration).toBe(generation);
            expect(mockFetchSubnetScreener).not.toHaveBeenCalled();
        }
    );

    it('clears stale TAO USD errors and tags the next terminal failure to its generation', async () => {
        const firstMetrics = deferred<{ price: number }>();
        const secondMetrics = deferred<{ price: number }>();
        const fetchMetrics = jest.fn(() =>
            mockNetworkState.generation === 1 ? firstMetrics.promise : secondMetrics.promise
        );
        mockFetchCurrentTaoMetrics = fetchMetrics;
        mockFetchCurrentTaoMetricsStrict = fetchMetrics;

        mockHarness.render(() => TaoUsdPriceProvider({ children: null }));
        await mockHarness.flush();
        firstMetrics.reject(new Error('finney price failed'));
        await mockHarness.flush();
        let observed = contextValue<{
            error: string | null;
            errorGeneration: number | null;
            readyGeneration: number | null;
        }>(mockHarness.output);
        expect(observed.error).toBe('finney price failed');
        expect(observed.errorGeneration).toBe(1);

        mockNetworkState = { ...mockNetworkState, generation: 2 };
        mockHarness.render();
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.error).toBeNull();
        expect(observed.errorGeneration).toBeNull();
        expect(observed.readyGeneration).toBeNull();

        secondMetrics.reject(new Error('testnet price failed'));
        await mockHarness.flush();
        observed = contextValue(mockHarness.output);
        expect(observed.error).toBe('testnet price failed');
        expect(observed.errorGeneration).toBe(2);
        expect(observed.readyGeneration).toBeNull();
    });

    it('uses the strict TAO metrics path so a fail-soft zero cannot publish Finney readiness', async () => {
        mockFetchCurrentTaoMetrics = jest.fn(async () => ({ price: 0 }));
        mockFetchCurrentTaoMetricsStrict = jest.fn(async () => {
            throw new Error('TAO metrics transport failed');
        });

        mockHarness.render(() => TaoUsdPriceProvider({ children: null }));
        await mockHarness.flush();

        const observed = contextValue<{
            taoUsdPrice: number;
            error: string | null;
            errorGeneration: number | null;
            readyGeneration: number | null;
        }>(mockHarness.output);
        expect(mockFetchCurrentTaoMetricsStrict).toHaveBeenCalledTimes(1);
        expect(mockFetchCurrentTaoMetrics).not.toHaveBeenCalled();
        expect(observed.taoUsdPrice).toBe(0);
        expect(observed.error).toBe('TAO metrics transport failed');
        expect(observed.errorGeneration).toBe(1);
        expect(observed.readyGeneration).toBeNull();
    });

    it.each([
        ['testnet', 2],
        ['custom', 3],
    ])(
        'publishes zero TAO USD readiness without a backend request on %s',
        async (networkId, generation) => {
            mockNetworkState = {
                generation,
                profile: { id: networkId, expectedGenesisHash: `0x${networkId}` },
                capabilities: { ...capabilities, taoUsd: false },
            };

            mockHarness.render(() => TaoUsdPriceProvider({ children: null }));
            await mockHarness.flush();

            const observed = contextValue<{
                taoUsdPrice: number;
                error: string | null;
                readyGeneration: number | null;
            }>(mockHarness.output);
            expect(observed.taoUsdPrice).toBe(0);
            expect(observed.error).toBeNull();
            expect(observed.readyGeneration).toBe(generation);
            expect(mockFetchCurrentTaoMetricsStrict).not.toHaveBeenCalled();
            expect(mockFetchCurrentTaoMetrics).not.toHaveBeenCalled();
        }
    );

    /**
     * The TAO price belongs to the network scope and backend it was asked on: a price that lands
     * after the scope moved is kept under the scope it was read for — on disk and on screen — and
     * never shown, or cached, as the new scope's.
     */
    describe('the TAO price’s network scope', () => {
        const scope = (genesisHash: string): NetworkCacheScope => ({
            generation: 1,
            genesisHash,
            backendIdentity: 'none',
            customSessionId: null,
            persistence: 'persistent',
        });
        const keyFor = (base: NetworkCacheScope, endpoint: string) =>
            taoUsdPriceCacheKey({ ...base, backendIdentity: endpoint });
        const price = () => contextValue<{ taoUsdPrice: number }>(mockHarness.output).taoUsdPrice;
        let metrics: Deferred<unknown>;

        beforeEach(() => {
            mockScopeOverride = scope('0xaaa');
            mockEndpoint = 'https://api-a';
            metrics = deferred();
            mockFetchCurrentTaoMetricsStrict = jest.fn(() => metrics.promise);
        });
        const answer = async (usd: number) => {
            metrics.resolve({
                price: usd,
                percent_change_24h: 0,
                timestamp: '2026-11-06T00:00:00.000Z',
            });
            await mockHarness.flush();
        };

        it('shows and caches a price under the scope and backend it was read on', async () => {
            mockHarness.render(() => TaoUsdPriceProvider({ children: null }));
            await answer(420);
            expect(price()).toBe(420);
            expect(mockCacheWrites.map(write => [write.key, write.scope])).toEqual([
                [keyFor(scope('0xaaa'), 'https://api-a'), scope('0xaaa')],
            ]);
        });

        it('keeps a price that lands after the scope moved under the scope it was asked on', async () => {
            const asked = mockScopeOverride!;
            mockHarness.render(() => TaoUsdPriceProvider({ children: null }));
            mockScopeOverride = scope('0xbbb');
            mockEndpoint = 'https://api-b';
            await answer(420);
            expect(mockCacheWrites).toHaveLength(1);
            expect(mockCacheWrites[0].key).toBe(keyFor(asked, 'https://api-a'));
            expect(mockCacheWrites[0].scope).toBe(asked);
            // Not the new scope's price: nothing is shown for it.
            expect(price()).toBe(0);

            mockScopeOverride = asked;
            mockEndpoint = 'https://api-a';
            mockHarness.render();
            expect(price()).toBe(420);
        });
    });
});
