/**
 * The journal read on screen: Pending's waits as before, and whether a Send or Swap account is
 * held — unknown until first read, free when nothing can be read, kept while a new leaf is read.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
let mockGeneration = 1;
let mockClient: unknown = { getAccountNonce: jest.fn(), getBlockNumber: jest.fn() };
const mockBusy = jest.fn();
const mockSettle = jest.fn();
const mockListeners = new Set<() => void>();

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@react-navigation/native', () => ({
    useFocusEffect: (fn: () => void | (() => void)) => mockHarness.useEffect(fn, [fn]),
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ generation: mockGeneration }),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => {
        if (mockClient === null) throw new Error('no client');
        return mockClient;
    },
}));
jest.mock('@/src/lib/routed-signing', () => ({
    accountBusy: (...args: unknown[]) => mockBusy(...args),
}));
jest.mock('@/src/lib/pending-transactions', () => ({
    BLOCK_TIME_MS: 12_000,
    blocksUntilAccountSettles: (...args: unknown[]) => mockSettle(...args),
    isPendingItemHeld: () => false,
    pendingItemsInFlight: () => new Set(),
    readPendingTransactions: async () => [],
    subscribeToPendingTransactions: (listener: () => void) => {
        mockListeners.add(listener);
        return () => mockListeners.delete(listener);
    },
}));

const { useAccountBusy, useSettlingBlocks } = require('../usePendingJournal');

const A = '5A';
const B = '5B';

beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    mockGeneration = 1;
    mockClient = { getAccountNonce: jest.fn(), getBlockNumber: jest.fn() };
    mockBusy.mockReset();
    mockSettle.mockReset();
    mockListeners.clear();
});

afterEach(() => {
    mockHarness?.unmount();
    jest.useRealTimers();
});

describe('useAccountBusy', () => {
    const mount = (input: { targets: string[]; leaf: string | null }) => {
        mockHarness = new ReactHookHarness();
        let current = input;
        mockHarness.render(() => useAccountBusy(current));
        return {
            set(next: { targets: string[]; leaf: string | null }) {
                current = next;
                mockHarness.render();
            },
        };
    };

    it('is unknown until the account is first read, then says what was read', async () => {
        mockBusy.mockResolvedValue({ busy: true, blocks: 2, address: A });
        mount({ targets: [A], leaf: null });
        expect(mockHarness.output).toMatchObject({ known: false, busy: false });
        await mockHarness.flush();
        expect(mockHarness.output).toMatchObject({
            known: true,
            busy: true,
            blocks: 2,
            address: A,
        });
    });

    it('says free when the chain cannot be asked or the read fails', async () => {
        mockBusy.mockRejectedValue(new Error('socket'));
        mount({ targets: [A], leaf: null });
        await mockHarness.flush();
        expect(mockHarness.output).toMatchObject({ known: true, busy: false });
        mockHarness.unmount();
        mockClient = null;
        mount({ targets: [A], leaf: null });
        await mockHarness.flush();
        expect(mockHarness.output).toMatchObject({ known: true, busy: false });
    });

    it('keeps the last answer while a new leaf or relay is read, and starts over for a new account', async () => {
        mockBusy.mockResolvedValue({ busy: true, blocks: null, address: A });
        const page = mount({ targets: [A], leaf: null });
        await mockHarness.flush();
        let resolve!: (value: unknown) => void;
        mockBusy.mockReturnValue(new Promise(done => (resolve = done)));
        page.set({ targets: [A], leaf: B });
        expect(mockHarness.output).toMatchObject({ known: true, busy: true });
        // A relay beside the same account is read the same way.
        page.set({ targets: [A, B], leaf: null });
        expect(mockHarness.output).toMatchObject({ known: true, busy: true });
        page.set({ targets: [B], leaf: null });
        expect(mockHarness.output).toMatchObject({ known: false });
        resolve({ busy: false, blocks: null, address: null });
        await mockHarness.flush();
    });

    it('asks again by the block while busy, and on refresh', async () => {
        mockBusy.mockResolvedValue({ busy: true, blocks: null, address: A });
        mount({ targets: [A], leaf: null });
        await mockHarness.flush();
        expect(mockBusy).toHaveBeenCalledTimes(1);
        mockBusy.mockResolvedValue({ busy: false, blocks: null, address: null });
        jest.advanceTimersByTime(12_000);
        await mockHarness.flush();
        expect(mockBusy).toHaveBeenCalledTimes(2);
        expect(mockHarness.output).toMatchObject({ busy: false });
        mockHarness.output.refresh();
        await mockHarness.flush();
        expect(mockBusy).toHaveBeenCalledTimes(3);
    });
});

describe('useSettlingBlocks', () => {
    it('reads each account’s wait, as Pending did, and nothing with no account', async () => {
        mockSettle.mockImplementation(async (address: string) => (address === A ? 3 : 0));
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useSettlingBlocks([A, B]));
        await mockHarness.flush();
        expect([...mockHarness.output]).toEqual([[A, 3]]);
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useSettlingBlocks([]));
        await mockHarness.flush();
        expect(mockHarness.output.size).toBe(0);
        expect(mockSettle).toHaveBeenCalledTimes(2);
    });
});
