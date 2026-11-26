import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;
const mockExpire = jest.fn();
const mockRefreshHistory = jest.fn(() => Promise.resolve());

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useSyncExternalStore: (subscribe: (listener: () => void) => () => void, read: () => unknown) =>
        mockHarness.useSyncExternalStore(subscribe, read),
}));
jest.mock('@/src/lib/history-feeds', () => ({ refreshWalletHistory: mockRefreshHistory }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ generation: 7 }),
}));
jest.mock('@/src/lib/chain-feeds', () => ({
    lockSnapshotFeed: {
        keyFor: (scope: { generation: number }, owner: string) => `${scope.generation}:${owner}`,
        expire: mockExpire,
    },
}));

const { TransactionActivityProvider } = require('../TransactionActivityContext');

/** The provider's context value, as the screens under it read it. */
function contextValue() {
    const element = mockHarness.render(() => TransactionActivityProvider({ children: null })) as {
        props: { value: Record<string, (...args: never[]) => unknown> };
    };
    return element.props.value as {
        beginTransaction: (kind: string, address: string) => symbol;
        finishTransaction: (token: symbol) => void;
    };
}

describe('a transaction that ends', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockExpire.mockClear();
        mockRefreshHistory.mockClear();
    });

    it('leaves its account’s locks stale when it was a lock, for that account', () => {
        const value = contextValue();
        value.finishTransaction(value.beginTransaction('lock', 'A'));
        expect(mockExpire).toHaveBeenCalledWith('7:A');
        expect(mockRefreshHistory).toHaveBeenCalledWith('A');
    });

    it('leaves the locks alone for any other kind', () => {
        const value = contextValue();
        value.finishTransaction(value.beginTransaction('swap', 'A'));
        expect(mockExpire).not.toHaveBeenCalled();
        expect(mockRefreshHistory).toHaveBeenCalledWith('A');
    });

    it('does nothing for a transaction already ended', () => {
        const value = contextValue();
        const token = value.beginTransaction('lock', 'A');
        value.finishTransaction(token);
        mockExpire.mockClear();
        value.finishTransaction(token);
        expect(mockExpire).not.toHaveBeenCalled();
    });
});
