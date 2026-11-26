/**
 * A custom endpoint's session is ephemeral by the Network Cache Invariant: when the client
 * coordinator retires it, every cache of that session and its watchlist go with it. A known
 * network retired keeps its caches, which outlive a switch away and back.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockRetire: ((profile: { customSession?: { sessionId: string } }) => void) | null = null;
const mockDisposeCaches = jest.fn();
const mockDisposeWatchlist = jest.fn();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
        mockHarness.useMemo(compute, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('react-native', () => ({
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
}));
// The real coordinator, built as the provider builds it: the retire callback is caught by the
// name the coordinator keeps it under, not by where it stands among the arguments.
jest.mock('@/src/lib/subtensor-client-owner', () => {
    const actual = jest.requireActual('@/src/lib/subtensor-client-owner');
    return {
        ...actual,
        initializeActiveSubtensorClient: jest.fn(),
        SubtensorClientCoordinator: class extends actual.SubtensorClientCoordinator {
            constructor(...args: unknown[]) {
                super(...args);
                mockRetire = (this as unknown as { onRetireProfile: typeof mockRetire })
                    .onRetireProfile;
            }
        },
    };
});
jest.mock('@/src/lib/network-selection', () => ({
    hydrateNetworkSelection: async (profile: unknown) => profile,
}));
jest.mock('@/src/lib/storage', () => ({
    getData: async () => null,
    removeData: async () => undefined,
    storeData: async () => undefined,
}));
jest.mock('@/src/hooks/useAppForeground', () => ({ useAppForeground: jest.fn() }));
jest.mock('@/src/contexts/AppLockContext', () => ({
    useAppLock: () => ({ state: { status: 'disabled' }, getState: () => ({ status: 'disabled' }) }),
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivity: () => ({ isTransactionActive: () => false }),
}));
jest.mock('@/src/backendless/features', () => ({ offers: () => false }));
jest.mock('@/src/lib/relay-client', () => ({
    loadRelayInfo: async () => null,
    withRelayInfo: (profile: unknown) => profile,
}));
jest.mock('@/src/lib/subtensor-dispatch-errors', () => ({
    prefetchSubtensorErrors: jest.fn(),
    setActiveSubtensorErrorScope: jest.fn(),
}));
jest.mock('@/src/lib/network-boundaries', () => ({ shouldStartNetworkBootstrap: () => true }));
jest.mock('@/src/lib/custom-rpc', () => ({ createCustomRpcSessionId: () => 'session-1' }));
jest.mock('@/src/lib/watchlist', () => ({
    disposeCustomWatchlistSession: (id: string) => mockDisposeWatchlist(id),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({}),
    disposeCustomSessionCaches: (id: string) => mockDisposeCaches(id),
}));
jest.mock('@/src/lib/proxy-relationships-store', () => ({ syncRelationshipsDue: jest.fn() }));

const { NetworkProvider } = require('../NetworkContext') as typeof import('../NetworkContext');

beforeEach(async () => {
    jest.clearAllMocks();
    mockRetire = null;
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => NetworkProvider({ children: null }));
    await mockHarness.flush();
});
afterEach(() => mockHarness.unmount());

describe('retiring a network session', () => {
    it('drops every cache and the watchlist of a custom endpoint’s session', () => {
        mockRetire!({ customSession: { sessionId: 'session-7' } });
        expect(mockDisposeCaches.mock.calls).toEqual([['session-7']]);
        expect(mockDisposeWatchlist.mock.calls).toEqual([['session-7']]);
    });

    it('keeps the caches of a known network it leaves', () => {
        mockRetire!({});
        expect(mockDisposeCaches).not.toHaveBeenCalled();
        expect(mockDisposeWatchlist).not.toHaveBeenCalled();
    });
});
