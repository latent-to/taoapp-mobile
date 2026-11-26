/**
 * The watch provider, rendered: what reaches a paired watch is every shown account as the one
 * accounts overview reads it — the portfolio screen's own rows, valued from rao — never a
 * figure of the active account's balance alone.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { accountRow, portfolioTotal } from '@/src/lib/accounts-overview';

import { resolveSpotPrices } from '@/src/lib/swap/spot-prices';
import type { StakeInfo } from '@/src/lib/subtensor-ws-client';

type Rendered = { props: { value: { syncNow: () => Promise<void> } } };
let mockHarness: ReactHookHarness<Rendered>;
const RAO = 1_000_000_000n;
const mockFx = { n: 1n, d: 1n };
const mockPublish = jest.fn(async (_snapshot: Record<string, unknown>) => ({
    state: 'delivered',
    updatedAt: 0,
}));
const mockWallet = { id: 'a', label: 'Alice', address: '5A', source: 'created' };
let mockOverviewArgs: { enabled: boolean } | null = null;
/** The watch as the phone sees it. */
const mockWatch = { isPaired: true, isWatchAppInstalled: true };
const mockOverview = (() => {
    const row = accountRow({
        minStakeRao: null,
        snapshot: {
            stakeInfo: [{ netuid: 1, hotkey: 'h', stakeRao: 4n * RAO } as StakeInfo],
            unstakedRao: 2n * RAO,
            basket: { redeemableRao: 0n, validators: 0 },
            observedAt: 1_000,
        },
        failed: false,
        spot: resolveSpotPrices({ '1': 0.5 }, null, false),
        chainPricesObservedAt: 950,
        screenerObservedAt: 900,
    });
    return { accounts: [{ wallet: mockWallet, row }], total: portfolioTotal([row]) };
})();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('uuid', () => ({ v4: () => 'publisher' }));
jest.mock('react-native', () => ({
    AppState: { addEventListener: () => ({ remove: () => undefined }) },
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ isHydrated: true, wallets: [mockWallet], activeWallet: mockWallet }),
}));
jest.mock('@/src/contexts/AccountsOverviewContext', () => ({
    useAccountsOverview: (args: { enabled: boolean }) => {
        mockOverviewArgs = args;
        return mockOverview;
    },
}));
// The active account's own balance, which is not what the watch is sent.
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ unstakedRao: 999n * RAO, unstakedBalance: 999, stakeInfo: [] }),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ profile: { id: 'finney' } }),
}));
jest.mock('@/src/backendless/features', () => ({ sharesPortfolioWithWatch: () => true }));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({
        taoUsdPriceObservation: { priceUsd: 400, change24hPercent: 0, observedAt: 800 },
    }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({ code: 'usd', fxRatio: mockFx, isHydrated: true }),
}));
jest.mock('@/src/lib/watch-privacy-preference', () => ({
    getWatchPortfolioVisibility: async () => true,
    setWatchPortfolioVisibility: async () => undefined,
}));
jest.mock('@/src/lib/watch-sync-storage', () => ({
    watchSyncIdentityRepository: { load: async () => null, save: async () => undefined },
}));
jest.mock('@/src/lib/watch-connectivity', () => ({
    getWatchConnectivityStatus: async () => ({
        state: 'idle',
        updatedAt: 0,
        activationState: 2,
        ...mockWatch,
    }),
    publishWatchSnapshot: (snapshot: Record<string, unknown>) => mockPublish(snapshot),
}));

const { WatchSyncProvider } =
    require('@/src/contexts/WatchSyncContext') as typeof import('@/src/contexts/WatchSyncContext');

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'], now: 1_500 });
    jest.clearAllMocks();
    mockOverviewArgs = null;
    mockWatch.isPaired = true;
    mockWatch.isWatchAppInstalled = true;
    mockHarness = new ReactHookHarness();
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
});

describe('what a paired watch is sent', () => {
    it('is every shown account as the accounts overview values it, and their sum', async () => {
        mockHarness.render(() => WatchSyncProvider({ children: null }) as unknown as Rendered);
        await mockHarness.flush();
        // The overview is read only for a watch that is paired and has the app.
        expect(mockOverviewArgs).toEqual({ enabled: true });
        await mockHarness.output.props.value.syncNow();
        await mockHarness.flush();
        const sent = mockPublish.mock.calls[mockPublish.mock.calls.length - 1][0];
        const value = (metric: unknown) => (metric as { value: number } | undefined)?.value;
        // Alice: 2 τ free and 4 α at 0.5 τ — 4 τ in all, read off the overview's row.
        expect(sent.privacyMode).toBe('private');
        expect(
            ['freeBalanceTao', 'stakedValueTao', 'portfolioTao', 'portfolioUsd'].map(key =>
                value(sent[key])
            )
        ).toEqual([2, 2, 4, 1_600]);
        const [alice] = sent.accounts as Record<string, unknown>[];
        expect(alice.id).toBe('a');
        expect([value(alice.freeBalanceTao), value(alice.portfolioTao)]).toEqual([2, 4]);
    });
});

describe('a watch not there to receive the portfolio', () => {
    it.each([
        ['no watch is paired', { isPaired: false, isWatchAppInstalled: false }],
        ['the paired watch lacks the app', { isPaired: true, isWatchAppInstalled: false }],
    ])('leaves the accounts overview unread when %s', async (_case, watch) => {
        Object.assign(mockWatch, watch);
        mockHarness.render(() => WatchSyncProvider({ children: null }) as unknown as Rendered);
        await mockHarness.flush();
        expect(mockOverviewArgs).toEqual({ enabled: false });
    });
});
