/**
 * Account details' gatherer across a network switch (plan T5, review focus): a coldkey swap read
 * on one genesis is never shown on another, and an account that left with the network (a Dev
 * account) leaves the page with nothing to draw — "no longer on this device".
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;

const mockReachable: ReadonlySet<string> = new Set();
jest.mock('@/src/hooks/useWatchedRoutes', () => ({
    useWatchedRoutes: () => ({
        reachable: mockReachable,
        reachableKey: [...mockReachable].sort().join(','),
        reachOf: () => 'none',
    }),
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
        useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
    };
});
jest.mock('@react-navigation/native', () => ({
    // A focus effect runs as the page shows, again whenever its callback changes.
    useFocusEffect: (effect: () => void | (() => void)) => mockHarness.useEffect(effect, [effect]),
}));

let mockGeneration = 1;
let mockGenesis = '0xaaaa';
let mockWallets: unknown[] = [];
const mockSwaps = jest.fn();
// Routed signing on, the account's proxies read: what the relations sections need.
let mockRouted = false;
let mockProxyData: unknown = null;
const mockProxyRefresh = jest.fn();
const mockPull = jest.fn();
// The relations kept for the network in view, and the store's own answers.
let mockStored: unknown[] = [];
let mockRelationsChanged: (() => void) | null = null;
const mockForget = jest.fn(async (..._args: unknown[]) => undefined);
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({
        capabilities: {},
        profile: { id: 'testnet' },
        generation: mockGeneration,
    }),
}));
jest.mock('@/src/backendless/features', () => ({
    offers: (_capabilities: unknown, feature: string) => mockRouted && feature === 'routedSigning',
    noAccessLabelOf: () => null,
}));
jest.mock('@/src/backendless/wording', () => ({
    ACCESS_NOT_PROVEN: 'Not proven',
    otherNetworkName: () => 'Testnet',
    unavailableOnNetwork: () => 'Unavailable on Testnet',
}));
jest.mock('@/src/config/tao-network', () => ({ isFinneyGenesis: () => false }));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ wallets: mockWallets, activeWallet: null }),
}));
// The page's money: τ, as a network without dollars reads it.
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({ taoUsdPrice: null }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxRatio: null,
        meta: jest.requireActual('@/src/lib/fiat-currencies').USD_META,
    }),
}));
jest.mock('@/src/hooks/useUsdToggle', () => ({
    useUsdToggle: () => ({ isUsdMode: false, setUsdMode: () => undefined }),
}));
jest.mock('@/src/contexts/AccountsOverviewContext', () => ({
    useAccountHoldings: () => ({ row: { kind: 'failed' }, retry: () => undefined }),
}));
// The pures it is creating come from their own context: none here.
jest.mock('@/src/contexts/PureIntentsContext', () => ({
    usePureIntentsOf: () => ({ intents: [], checked: new Set(), refresh: () => undefined }),
}));
jest.mock('@/src/hooks/useAccountProxyState', () => ({
    useAccountProxyState: () => ({ data: mockProxyData, failed: false, refresh: mockProxyRefresh }),
}));
jest.mock('@/src/hooks/useDefaultRoute', () => ({
    useDefaultRoute: () => ({ preference: null, removed: null, read: true }),
}));
jest.mock('@/src/hooks/usePendingAccounts', () => ({
    PENDING_ITEM_READS: {},
    itemKey: () => 'key',
    pendingCenterCacheKey: () => null,
    usePendingAccounts: () => ({
        views: new Map(),
        centers: new Map(),
        failed: false,
        refresh: () => undefined,
        pull: mockPull,
        pulling: false,
    }),
}));
jest.mock('@/src/hooks/usePendingRows', () => ({ usePendingRows: () => ({ groups: [] }) }));
jest.mock('@/src/hooks/useSigningRouteReach', () => ({
    routeSignsAlone: () => null,
    signsAtOnceBy: () => () => false,
    useSigningRouteReachOf: () => new Map(),
}));
jest.mock('@/src/hooks/useValidatorNames', () => ({ useAccountIdentityNames: () => new Map() }));
// Keyed by the genesis the page is on now; a switch drops what the last one kept.
const mockKeyed: Map<string, unknown>[] = [];
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({ genesisHash: mockGenesis }),
    networkCacheKey: (scope: { genesisHash: string }, ...parts: string[]) =>
        [scope.genesisHash, ...parts].join(':'),
    networkKeyIsFor: (key: string, genesis: string) => key.startsWith(`${genesis}:`),
    registerNetworkKeyedCaches: (...maps: Map<string, unknown>[]) => mockKeyed.push(...maps),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        getFinalizedBlockHash: async () => '0xblock',
        pinnedStateReader: async () => ({ genesisHash: mockGenesis }),
    }),
}));
jest.mock('@/src/lib/proxy-relations', () => ({
    ...jest.requireActual('@/src/lib/proxy-relations'),
    readColdkeySwaps: (...args: unknown[]) => mockSwaps(...args),
}));
jest.mock('@/src/lib/walletconnect/dapp-wallet-service', () => ({
    readmitDappRequests: () => undefined,
    requestLeftToSheet: () => null,
    getDappWalletState: () => ({ sessions: [] }),
    areDappSessionsRead: () => false,
    subscribeDappWallet: () => () => undefined,
}));
jest.mock('@/src/lib/proxy-relationships-store', () => ({
    relationsTokenOf: (scope: { genesisHash: string }) => ({
        durable: true,
        genesisHash: scope.genesisHash,
    }),
    relationshipsNow: () => mockStored,
    subscribeRelationships: (listener: () => void) => {
        mockRelationsChanged = listener;
        return () => undefined;
    },
    forgetNotFoundRelationship: (...args: unknown[]) => mockForget(...args),
}));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    loadRecoveryPackage: async () => null,
    loadScopedRecoveryPackage: async () => null,
    subscribeRecoveryPackage: () => () => undefined,
}));

const { useAccountDetails } =
    require('@/src/hooks/useAccountDetails') as typeof import('@/src/hooks/useAccountDetails');
const { publicKeyOf } =
    require('@/src/lib/proxy-relations') as typeof import('@/src/lib/proxy-relations');

const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const alice = { id: 'alice', label: 'Alice', address: ALICE, source: 'dev' };
const swapFact = (out: unknown) =>
    (out as ReturnType<typeof useAccountDetails>).model?.facts.find(
        entry => entry.role === 'Coldkey swap'
    );

describe('Account details across a network switch', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockGeneration = 1;
        mockGenesis = '0xaaaa';
        mockWallets = [alice];
        mockSwaps.mockReset();
    });
    afterEach(() => mockHarness.unmount());

    it('never shows a coldkey swap read on another genesis', async () => {
        mockSwaps.mockResolvedValue(new Map([[publicKeyOf(ALICE), 'announced']]));
        mockHarness.render(() => useAccountDetails('alice'));
        expect(swapFact(await mockHarness.flush())?.value).toBe('Announced');

        // The new network's read has not answered: nothing is said, not the old answer.
        mockSwaps.mockReturnValue(new Promise(() => undefined));
        mockGeneration = 2;
        mockGenesis = '0xbbbb';
        mockHarness.render();
        expect(swapFact(await mockHarness.flush())).toBeUndefined();
    });

    it('a read that fails says so, never "none"', async () => {
        // A genesis with nothing kept: a last good read would rightly stand in for it.
        mockGenesis = '0xcccc';
        mockSwaps.mockRejectedValue(new Error('down'));
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        mockHarness.render(() => useAccountDetails('alice'));
        expect(swapFact(await mockHarness.flush())?.value).toBe('Could not check');
    });

    it('a Dev account gone with the network leaves nothing to draw', async () => {
        mockSwaps.mockResolvedValue(new Map([[publicKeyOf(ALICE), 'none']]));
        mockHarness.render(() => useAccountDetails('alice'));
        expect((await mockHarness.flush()) as object).toMatchObject({ wallet: { id: 'alice' } });
        mockGeneration = 2;
        mockGenesis = '0xbbbb';
        mockWallets = [];
        mockHarness.render();
        expect(await mockHarness.flush()).toMatchObject({ wallet: null, model: null });
    });
});

describe('relations the chain no longer holds, on Account details', () => {
    const BOB = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
    const notFound = {
        id: 'chain-proxy:bob',
        kind: 'proxy',
        realAddress: ALICE,
        delegateAddress: BOB,
        proxyType: 'Staking',
        delay: 0,
        createdAt: '2026-10-01T00:00:00.000Z',
        verified: false,
        realPaysFee: false,
    };
    const delegates = (out: unknown) =>
        (out as ReturnType<typeof useAccountDetails>).model?.sections.find(
            entry => entry.id === 'proxy-delegates'
        );

    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockGeneration = 1;
        mockGenesis = '0xaaaa';
        mockWallets = [alice];
        mockRouted = true;
        mockProxyData = {
            proxies: { relations: [], depositRao: 0n },
            consents: new Set(),
            table: null,
            balance: { reserved: 0n, frozen: 0n },
        };
        mockStored = [];
        mockSwaps.mockReset();
        mockSwaps.mockResolvedValue(new Map());
        mockForget.mockClear();
        mockPull.mockClear();
        mockProxyRefresh.mockClear();
    });
    afterEach(() => {
        mockHarness.unmount();
        mockRouted = false;
        mockProxyData = null;
    });

    it('lists one as soon as the store marks it, and forgets it on the network in view', async () => {
        mockHarness.render(() => useAccountDetails('alice'));
        expect(delegates(await mockHarness.flush())).toBeUndefined();
        mockStored = [notFound];
        mockRelationsChanged?.();
        const out = (await mockHarness.flush()) as ReturnType<typeof useAccountDetails>;
        const row = delegates(out)?.rows[0];
        expect(row?.notFound).toEqual({
            real: ALICE,
            delegate: BOB,
            proxyType: 'Staking',
            delay: 0,
        });
        expect(out.model?.head.warnings).toEqual(['proxy-not-found']);
        await out.forget(row!.notFound!);
        expect(mockForget).toHaveBeenCalledWith({ genesisHash: '0xaaaa' }, row!.notFound);
    });

    it('a pull reads what waits on it and its proxies now', async () => {
        mockHarness.render(() => useAccountDetails('alice'));
        const out = (await mockHarness.flush()) as ReturnType<typeof useAccountDetails>;
        out.pull();
        expect(mockPull).toHaveBeenCalledTimes(1);
        expect(mockProxyRefresh).toHaveBeenCalledTimes(1);
        expect(out.pulling).toBe(false);
    });
});
