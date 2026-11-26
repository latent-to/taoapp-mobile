import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { WalletHistory } from '@/src/hooks/useWalletHistory';
import type { SubnetTransaction } from '@/src/types/api';

let mockHarness: ReactHookHarness<WalletHistory<SubnetTransaction>>;

const finney = {
    generation: 1,
    verifiedGenesisHash: 'genesis-finney',
    expectedGenesisHash: 'genesis-finney',
    apiBaseUrl: 'https://api.tao.app',
    customSessionId: null,
    persistence: 'persistent',
};
const testnet = { ...finney, generation: 2, verifiedGenesisHash: 'genesis-test' };
let mockNetwork = finney;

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
        // A store change renders again, as React does.
        useSyncExternalStore: (
            subscribe: (listener: () => void) => () => void,
            read: () => unknown
        ) => {
            const [, rendered] = mockHarness.useState(0);
            mockHarness.useEffect(
                () => subscribe(() => rendered((count: number) => count + 1)),
                [subscribe]
            );
            return read();
        },
    };
});

// The screen is in view: the focus effect runs as an effect of its callback.
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (callback: () => void) => mockHarness.useEffect(() => callback(), [callback]),
}));

jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockNetwork.generation }),
}));

jest.mock('@/src/lib/network-boundaries', () => ({
    getActiveNetworkScope: () => mockNetwork,
}));

// What the disk kept from an earlier run, read back at a cold start.
let mockKept: { data: unknown; observedAt: number } | null = null;
jest.mock('@/src/lib/last-good-cache', () => ({
    createLastGoodCache: () => ({ load: async () => mockKept, store: async () => undefined }),
}));

jest.mock('@/src/lib/tao-api-service', () => ({
    fetchColdkeyTransactionsPage: jest.fn(),
    fetchColdkeyTransfersPage: jest.fn(),
    fetchSubnetHolders: jest.fn(),
    fetchSubnetTransactions: jest.fn(),
}));

const api = require('@/src/lib/tao-api-service') as { fetchColdkeyTransactionsPage: jest.Mock };
const { useWalletTrades } =
    require('@/src/hooks/useWalletHistory') as typeof import('@/src/hooks/useWalletHistory');
const { walletTradesFeed } =
    require('@/src/lib/history-feeds') as typeof import('@/src/lib/history-feeds');
const { captureNetworkCacheScope } =
    require('@/src/lib/network-cache-scope') as typeof import('@/src/lib/network-cache-scope');

const trade = (eventId: number) => ({ event_id: eventId }) as unknown as SubnetTransaction;

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(ok => {
        resolve = ok;
    });
    return { promise, resolve };
}

describe('a wallet list paged by "Load more"', () => {
    afterEach(() => {
        mockHarness.unmount();
        mockNetwork = finney;
        mockKept = null;
        api.fetchColdkeyTransactionsPage.mockReset();
    });

    it('drops an older page whose network went away on its way, and keeps the control', async () => {
        api.fetchColdkeyTransactionsPage.mockResolvedValueOnce({ data: [trade(9)], next_page: 2 });
        mockHarness = new ReactHookHarness();
        let shown = mockHarness.render(() => useWalletTrades('5Alice', true));
        shown = await mockHarness.flush();
        expect(shown.items).toEqual([trade(9)]);

        const older = deferred<{ data: SubnetTransaction[]; next_page: number | null }>();
        api.fetchColdkeyTransactionsPage.mockReturnValueOnce(older.promise);
        const loading = shown.loadMore();
        await mockHarness.flush();

        // Testnet, then back to Finney, while the older Finney page is still on its way.
        api.fetchColdkeyTransactionsPage.mockResolvedValue({ data: [], next_page: null });
        mockNetwork = testnet;
        mockHarness.render();
        await mockHarness.flush();
        mockNetwork = { ...finney, generation: 3 };
        mockHarness.render();
        await mockHarness.flush();

        older.resolve({ data: [trade(8)], next_page: 3 });
        await loading;
        shown = await mockHarness.flush();

        expect(shown.items).toEqual([trade(9)]);
        expect(shown).toMatchObject({ moreLoading: false, error: null, nextPage: 2 });
    });
    it('says a first page failed, and that it is loading again at once on Retry', async () => {
        api.fetchColdkeyTransactionsPage.mockRejectedValueOnce(new Error('offline'));
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useWalletTrades('5Carol', true));
        let shown = await mockHarness.flush();
        // A failure, never an empty wallet.
        expect(shown).toMatchObject({
            items: [],
            firstLoading: false,
            error: 'Could not load trades.',
        });

        const answer = deferred<{ data: SubnetTransaction[]; next_page: number | null }>();
        api.fetchColdkeyTransactionsPage.mockReturnValueOnce(answer.promise);
        const retrying = shown.retry();
        shown = await mockHarness.flush();
        expect(shown.firstLoading).toBe(true);

        answer.resolve({ data: [trade(5)], next_page: null });
        await retrying;
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ items: [trade(5)], firstLoading: false, error: null });
    });
    it('waits with "Load more" while a stale first page from disk is replaced, then pages the new one', async () => {
        // A cold start: yesterday's first page is on disk, and stale.
        mockKept = {
            data: { items: [trade(7)], nextPage: 2, windowEnd: 'yesterday' },
            observedAt: Date.now() - 86_400_000,
        };
        const refreshed = deferred<{ data: SubnetTransaction[]; next_page: number | null }>();
        api.fetchColdkeyTransactionsPage.mockReturnValueOnce(refreshed.promise);
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useWalletTrades('5Dave', true));
        let shown = await mockHarness.flush();
        // The kept rows show at once; the control reads as loading while they are replaced.
        expect(shown).toMatchObject({ items: [trade(7)], moreLoading: true, nextPage: 2 });
        await shown.loadMore();
        expect(api.fetchColdkeyTransactionsPage).toHaveBeenCalledTimes(1);

        refreshed.resolve({ data: [trade(9), trade(8)], next_page: 2 });
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ items: [trade(9), trade(8)], moreLoading: false });
        const [{ end: windowEnd }] = api.fetchColdkeyTransactionsPage.mock.calls[0];

        api.fetchColdkeyTransactionsPage.mockResolvedValueOnce({
            data: [trade(7)],
            next_page: null,
        });
        await shown.loadMore();
        shown = await mockHarness.flush();
        // The older page continues the new window, and stays.
        expect(api.fetchColdkeyTransactionsPage).toHaveBeenLastCalledWith(
            expect.objectContaining({ page: 2, end: windowEnd })
        );
        expect(shown.items).toEqual([trade(9), trade(8), trade(7)]);
    });
    it('shows no dead Retry for a failed older page while its first page is replaced', async () => {
        api.fetchColdkeyTransactionsPage.mockResolvedValueOnce({ data: [trade(9)], next_page: 2 });
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useWalletTrades('5Erin', true));
        let shown = await mockHarness.flush();
        api.fetchColdkeyTransactionsPage.mockRejectedValueOnce(new Error('offline'));
        await shown.loadMore();
        shown = await mockHarness.flush();
        expect(shown.error).toBe('Could not load trades.');

        // A quiet refresh of the first page starts, as on a return to the screen.
        const scope = captureNetworkCacheScope();
        const newer = deferred<{
            items: SubnetTransaction[];
            nextPage: number;
            windowEnd: string;
        }>();
        const refreshing = walletTradesFeed.sync({
            key: walletTradesFeed.keyFor(scope, '5Erin'),
            scope,
            fetch: () => newer.promise,
            force: true,
        });
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ error: null, moreLoading: true, nextPage: 2 });

        newer.resolve({ items: [trade(10)], nextPage: 2, windowEnd: 'now' });
        await refreshing;
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ items: [trade(10)], error: null, moreLoading: false });
    });
    it('keeps the older pages when a pull fails, and shows its Retry as loading at once', async () => {
        api.fetchColdkeyTransactionsPage.mockResolvedValueOnce({ data: [trade(9)], next_page: 2 });
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useWalletTrades('5Fay', true));
        let shown = await mockHarness.flush();
        api.fetchColdkeyTransactionsPage.mockResolvedValueOnce({ data: [trade(8)], next_page: 3 });
        await shown.loadMore();
        shown = await mockHarness.flush();
        expect(shown.items).toEqual([trade(9), trade(8)]);

        // Offline: the pull fails, and the list stays as it was.
        api.fetchColdkeyTransactionsPage.mockRejectedValueOnce(new Error('offline'));
        await shown.restart();
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({
            items: [trade(9), trade(8)],
            error: 'Could not load trades.',
            retrying: false,
            nextPage: 3,
        });

        // Retry: it reads as loading at once, and the list starts over when it lands.
        const answer = deferred<{ data: SubnetTransaction[]; next_page: number | null }>();
        api.fetchColdkeyTransactionsPage.mockReturnValueOnce(answer.promise);
        const retrying = shown.retry();
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({ items: [trade(9), trade(8)], retrying: true });
        answer.resolve({ data: [trade(10), trade(9)], next_page: 2 });
        await retrying;
        shown = await mockHarness.flush();
        expect(shown).toMatchObject({
            items: [trade(10), trade(9)],
            error: null,
            retrying: false,
            nextPage: 2,
        });
    });
});
