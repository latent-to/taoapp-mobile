import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { resolveSpotPrices } from '@/src/lib/swap/spot-prices';

type Account = { id: string; label: string; address: string; hiddenFromPortfolio?: true };
type Row = {
    kind: string;
    valuation?: { totalRao: bigint | null };
    snapshot?: { kept?: boolean; unstakedRao: bigint };
};
type Value = {
    accounts: { wallet: Account; isActive: boolean; row: Row }[];
    total: { kind: string; totalRao?: bigint | null };
    retry: (address: string) => void;
};
type Demand = { acquire: () => void; release: () => void };
type Rendered = { props: { value: Demand; children: { props: { value: Value } } } };

const RAO = 1_000_000_000n;
let mockHarness: ReactHookHarness<Rendered>;
let mockGeneration = 1;
let mockWallets: Account[] = [];
let mockActive: Account | null = null;
let mockPortfolio: Record<string, unknown> = {};
let mockAppState = 'active';
let mockAppStateListeners: ((state: string) => void)[] = [];
const mockStake = jest.fn<Promise<unknown[]>, [string]>();
const mockBalance = jest.fn<Promise<bigint>, [string]>();
const mockStored: Record<string, unknown> = {};
/** Last good copies the cache holds, by address. */
const mockKept: Record<string, { data: unknown; observedAt: number }> = {};
const mockRefresh = jest.fn(async () => undefined);
let mockScopeActive = true;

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
    };
});
jest.mock('react-native', () => ({
    AppState: {
        get currentState() {
            return mockAppState;
        },
        addEventListener: (_event: string, listener: (state: string) => void) => {
            mockAppStateListeners.push(listener);
            return {
                remove: () => {
                    mockAppStateListeners = mockAppStateListeners.filter(item => item !== listener);
                },
            };
        },
    },
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockGeneration }),
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ wallets: mockWallets, activeWallet: mockActive, isHydrated: true }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => mockPortfolio }));
const mockBasket = async () => ({ redeemableRao: 0n, validators: 0 });
jest.mock('@/src/hooks/use-subtensor', () => ({
    useSubtensor: () => ({
        getStakeInfoStrict: mockStake,
        getBalanceRaoStrict: mockBalance,
        getBasketValueStrict: mockBasket,
    }),
}));
const mockSpot = resolveSpotPrices({}, null, false);
jest.mock('@/src/hooks/useMinStakeRao', () => ({ useMinStakeRao: () => null }));
jest.mock('@/src/hooks/useValuationInputs', () => ({
    useValuationInputs: () => ({ spot: mockSpot, chainPricesObservedAt: 1, screenerObservedAt: 1 }),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({ generation: mockGeneration }),
    isNetworkCacheScopeActive: () => mockScopeActive,
}));
jest.mock('@/src/lib/wallet-snapshot-read', () => ({
    ...jest.requireActual('@/src/lib/wallet-snapshot-read'),
    walletSnapshotCache: (_scope: unknown, address: string) => ({
        load: async () => mockKept[address] ?? null,
        store: async (data: unknown) => {
            mockStored[address] = data;
        },
    }),
}));

const { AccountsOverviewProvider } =
    require('@/src/contexts/AccountsOverviewContext') as typeof import('@/src/contexts/AccountsOverviewContext');

const account = (name: string, extra: Partial<Account> = {}): Account => ({
    id: name,
    label: name,
    address: `5${name}`,
    ...extra,
});
const overview = () => mockHarness.output.props.children.props.value;
const demand = () => mockHarness.output.props.value;
const render = async () => {
    mockHarness.render(() => AccountsOverviewProvider({ children: null }) as never);
    await mockHarness.flush();
};
const readAddresses = () => mockStake.mock.calls.map(([address]) => address);
const appStateChange = (state: string) => {
    mockAppState = state;
    [...mockAppStateListeners].forEach(listener => listener(state));
};

describe('the accounts overview', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockGeneration = 1;
        mockAppState = 'active';
        mockAppStateListeners = [];
        mockScopeActive = true;
        mockActive = account('Active');
        mockWallets = [
            mockActive,
            account('B'),
            account('C'),
            account('Hidden', { hiddenFromPortfolio: true }),
        ];
        mockPortfolio = {
            refresh: mockRefresh,
            chainErrorGeneration: null,
            walletReadSettledGeneration: 1,
            hasVisibleWalletSnapshot: true,
            snapshotAddress: '5Active',
            stakeInfo: [],
            unstakedRao: 5n * RAO,
            basket: { redeemableRao: 0n, validators: 0 },
            walletObservedAt: 1,
            isWalletSnapshotLiveReady: true,
        };
        mockStake.mockReset();
        mockBalance.mockReset();
        mockStake.mockResolvedValue([]);
        mockBalance.mockResolvedValue(RAO);
        for (const key of Object.keys(mockStored)) delete mockStored[key];
        for (const key of Object.keys(mockKept)) delete mockKept[key];
    });

    afterEach(() => mockHarness.unmount());

    it('reads nothing until something on screen asks', async () => {
        await render();
        expect(mockStake).not.toHaveBeenCalled();
        expect(overview().accounts.map(item => item.wallet.id)).toEqual(['Active', 'B', 'C']);
    });

    it('reads every shown account but the active one, once for two askers', async () => {
        await render();
        demand().acquire();
        demand().acquire();
        await render();
        expect(readAddresses().sort()).toEqual(['5B', '5C']);
        expect(overview().total).toEqual({ kind: 'ready', totalRao: 7n * RAO, knownRao: 7n * RAO });
        // The active row is the wallet page's own read.
        expect(overview().accounts[0]).toMatchObject({ isActive: true, row: { kind: 'ready' } });
        expect(Object.keys(mockStored).sort()).toEqual(['5B', '5C']);
    });

    it('marks a last good copy as kept until the live read replaces it', async () => {
        const { serializePortfolioWalletSnapshot } = jest.requireActual(
            '@/src/lib/last-good-source-cache'
        ) as typeof import('@/src/lib/last-good-source-cache');
        mockKept['5B'] = {
            data: serializePortfolioWalletSnapshot({
                stakeInfo: [],
                unstakedRao: 3n * RAO,
                basket: { redeemableRao: 0n, validators: 0 },
            }),
            observedAt: 1,
        };
        let answer: (value: unknown[]) => void = () => undefined;
        mockStake.mockImplementation(address =>
            address === '5B' ? new Promise(resolve => (answer = resolve)) : Promise.resolve([])
        );
        await render();
        demand().acquire();
        await render();
        const rowB = () => overview().accounts.find(item => item.wallet.id === 'B')!.row;
        expect(rowB()).toMatchObject({
            kind: 'ready',
            snapshot: { kept: true, unstakedRao: 3n * RAO },
        });
        // The live read lands: the same account, read here and now.
        answer([]);
        await render();
        expect(rowB().snapshot?.kept).not.toBe(true);
        expect(rowB().snapshot?.unstakedRao).toBe(RAO);
        // An account read live from the start was never a kept copy.
        const rowC = overview().accounts.find(item => item.wallet.id === 'C')!.row;
        expect(rowC.snapshot?.kept).not.toBe(true);
    });

    it('marks the active account’s figures as kept while the wallet page shows its saved copy', async () => {
        mockPortfolio = { ...mockPortfolio, isWalletSnapshotLiveReady: false };
        await render();
        expect(overview().accounts[0].row.snapshot?.kept).toBe(true);
        mockPortfolio = { ...mockPortfolio, isWalletSnapshotLiveReady: true };
        await render();
        expect(overview().accounts[0].row.snapshot?.kept).not.toBe(true);
    });

    it('waits for the wallet page’s first answer on this network', async () => {
        mockPortfolio = { ...mockPortfolio, walletReadSettledGeneration: null };
        await render();
        demand().acquire();
        await render();
        expect(mockStake).not.toHaveBeenCalled();
    });

    it('does not read again for a rename', async () => {
        await render();
        demand().acquire();
        await render();
        const before = mockStake.mock.calls.length;
        mockWallets = mockWallets.map(item =>
            item.id === 'B' ? { ...item, label: 'Renamed' } : item
        );
        await render();
        expect(mockStake.mock.calls.length).toBe(before);
    });

    it('shows loading, not zero, while the active account’s own read is not its yet', async () => {
        mockPortfolio = { ...mockPortfolio, snapshotAddress: '5Other' };
        await render();
        demand().acquire();
        await render();
        expect(overview().accounts[0].row).toEqual({ kind: 'loading' });
        expect(overview().total).toEqual({ kind: 'loading' });
    });

    it('offers Retry for an account that could not be read, and keeps nothing of it', async () => {
        mockStake.mockImplementation(async address => {
            if (address === '5B') throw new Error('timeout');
            return [];
        });
        await render();
        demand().acquire();
        await render();
        expect(overview().accounts[1].row).toEqual({ kind: 'failed' });
        expect(overview().total).toMatchObject({ kind: 'ready', totalRao: null });
        mockStake.mockResolvedValue([]);
        overview().retry('5B');
        await render();
        expect(overview().accounts[1].row.kind).toBe('ready');
    });

    it('drops every read on a network switch, late answers included', async () => {
        let answer: (value: unknown[]) => void = () => undefined;
        mockStake.mockImplementation(
            () =>
                new Promise(resolve => {
                    answer = resolve;
                })
        );
        await render();
        demand().acquire();
        await render();
        mockGeneration = 2;
        mockScopeActive = false;
        mockPortfolio = { ...mockPortfolio, walletReadSettledGeneration: 1 };
        await render();
        answer([]);
        await render();
        expect(overview().accounts[1].row).toEqual({ kind: 'loading' });
        expect(mockStored).toEqual({});
    });

    it('never shows another network’s figures, not even for one render', async () => {
        await render();
        demand().acquire();
        await render();
        expect(overview().accounts[1].row.kind).toBe('ready');
        mockGeneration = 2;
        mockPortfolio = { ...mockPortfolio, walletReadSettledGeneration: 1 };
        mockHarness.render(() => AccountsOverviewProvider({ children: null }) as never);
        expect(overview().accounts[1].row).toEqual({ kind: 'loading' });
    });

    it('keeps to three reads at once, however many ask and however often', async () => {
        mockWallets = [
            mockActive!,
            ...['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'].map(name => account(name)),
        ];
        let running = 0;
        let peak = 0;
        const answers: (() => void)[] = [];
        mockStake.mockImplementation(
            () =>
                new Promise(resolve => {
                    running += 1;
                    peak = Math.max(peak, running);
                    answers.push(() => {
                        running -= 1;
                        resolve([]);
                    });
                })
        );
        await render();
        demand().acquire();
        await render();
        // A second asker, a switch of the active account and a Retry, all mid-run.
        demand().acquire();
        mockActive = mockWallets[1];
        await render();
        overview().retry('5C');
        await render();
        expect(peak).toBe(3);
        while (answers.length > 0) {
            answers.shift()!();
            await render();
        }
        expect(peak).toBe(3);
    });

    it('keeps nothing of an account removed, hidden or made active while it was read', async () => {
        let answer: (value: unknown[]) => void = () => undefined;
        mockStake.mockImplementation(async address => {
            if (address !== '5B') return [];
            return new Promise(resolve => {
                answer = resolve;
            });
        });
        await render();
        demand().acquire();
        await render();
        mockWallets = mockWallets.filter(item => item.id !== 'B');
        await render();
        answer([]);
        await render();
        expect(mockStored['5B']).toBeUndefined();
        expect(mockStored['5C']).toBeDefined();
    });

    it.each([
        [
            'hidden',
            () =>
                (mockWallets = mockWallets.map(item =>
                    item.id === 'B' ? { ...item, hiddenFromPortfolio: true as const } : item
                )),
        ],
        ['made active', () => (mockActive = mockWallets.find(item => item.id === 'B')!)],
    ])('keeps nothing of an account %s while it was read', async (_case, change) => {
        let answer: (value: unknown[]) => void = () => undefined;
        mockStake.mockImplementation(async address => {
            if (address !== '5B') return [];
            return new Promise(resolve => {
                answer = resolve;
            });
        });
        await render();
        demand().acquire();
        await render();
        change();
        await render();
        answer([]);
        await render();
        expect(mockStored['5B']).toBeUndefined();
    });

    it('reads the new network once the old run ends, not the old one again', async () => {
        const answers: (() => void)[] = [];
        mockStake.mockImplementation(
            () =>
                new Promise(resolve => {
                    answers.push(() => resolve([]));
                })
        );
        await render();
        demand().acquire();
        await render();
        mockGeneration = 2;
        mockPortfolio = { ...mockPortfolio, walletReadSettledGeneration: 2 };
        await render();
        // The old run's answers land: they belong to network 1 and are dropped, and the run
        // owed meanwhile starts for network 2.
        mockStake.mockResolvedValue([]);
        while (answers.length > 0) {
            answers.shift()!();
            await render();
        }
        await render();
        expect(overview().accounts[1].row.kind).toBe('ready');
    });

    it('reads nothing while the app is in the background', async () => {
        mockAppState = 'background';
        await render();
        demand().acquire();
        await render();
        expect(mockStake).not.toHaveBeenCalled();
    });

    it('offers Retry for the active account the wallet page could not read, and asks it again', async () => {
        mockPortfolio = {
            ...mockPortfolio,
            chainErrorGeneration: 1,
            hasVisibleWalletSnapshot: false,
        };
        await render();
        demand().acquire();
        await render();
        expect(overview().accounts[0].row).toEqual({ kind: 'failed' });
        overview().retry('5Active');
        expect(mockRefresh).toHaveBeenCalledTimes(1);
        expect(readAddresses()).not.toContain('5Active');
    });

    it('reads again only the account a Retry names, even mid-run', async () => {
        const answers: (() => void)[] = [];
        mockStake.mockImplementation(
            () =>
                new Promise(resolve => {
                    answers.push(() => resolve([]));
                })
        );
        await render();
        demand().acquire();
        await render();
        overview().retry('5C');
        mockStake.mockClear();
        while (answers.length > 0) {
            answers.shift()!();
            await render();
        }
        expect(readAddresses()).toEqual(['5C']);
    });

    it('owes nothing once no one asks any more', async () => {
        const answers: (() => void)[] = [];
        mockStake.mockImplementation(
            () =>
                new Promise(resolve => {
                    answers.push(() => resolve([]));
                })
        );
        await render();
        demand().acquire();
        await render();
        overview().retry('5C');
        demand().release();
        await render();
        mockStake.mockClear();
        while (answers.length > 0) {
            answers.shift()!();
            await render();
        }
        expect(mockStake).not.toHaveBeenCalled();
    });

    it('reads what fell due behind Face ID the moment the app is back', async () => {
        mockAppState = 'inactive';
        await render();
        demand().acquire();
        await render();
        expect(mockStake).not.toHaveBeenCalled();
        appStateChange('active');
        await render();
        expect(readAddresses().sort()).toEqual(['5B', '5C']);
    });

    it('reads each account once on a return that both refreshes and settles what was owed', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
        try {
            await render();
            demand().acquire();
            await render();
            mockStake.mockClear();
            // Away long enough for the foreground refresh, with reads owed from while away.
            appStateChange('background');
            overview().retry('5B');
            overview().retry('5C');
            now.mockReturnValue(1_000_000 + 10 * 60_000);
            appStateChange('active');
            await render();
            expect(readAddresses().sort()).toEqual(['5B', '5C']);
        } finally {
            now.mockRestore();
        }
    });

    it('goes on from the wallet page’s newer read of an account that stops being active', async () => {
        await render();
        demand().acquire();
        await render();
        const rowB = () => overview().accounts.find(item => item.wallet.id === 'B')!.row;
        expect(rowB().valuation?.totalRao).toBe(RAO);

        // B becomes the active one and the wallet page reads it after a trade.
        mockActive = mockWallets[1];
        mockPortfolio = {
            ...mockPortfolio,
            snapshotAddress: '5B',
            unstakedRao: RAO / 4n,
            walletObservedAt: Date.now() + 1_000,
        };
        await render();
        // Back to the first account; B's read again fails.
        mockStake.mockRejectedValue(new Error('offline'));
        mockActive = mockWallets[0];
        mockPortfolio = {
            ...mockPortfolio,
            snapshotAddress: '5Active',
            unstakedRao: 5n * RAO,
            walletObservedAt: 1,
        };
        await render();
        await render();
        expect(rowB().valuation?.totalRao).toBe(RAO / 4n);
    });

    it('stops when the last asker leaves', async () => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
        try {
            await render();
            demand().acquire();
            await render();
            demand().release();
            await render();
            const before = mockStake.mock.calls.length;
            jest.advanceTimersByTime(10 * 60_000);
            await render();
            expect(mockStake.mock.calls.length).toBe(before);
        } finally {
            jest.useRealTimers();
        }
    });
});
