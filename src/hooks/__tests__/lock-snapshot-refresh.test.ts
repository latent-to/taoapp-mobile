import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;
let mockActivity: object | null = null;
const mockRefresh = jest.fn(() => Promise.resolve());

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({
        stakeInfo: [],
        snapshotAddress: 'A',
        hasVisibleWalletSnapshot: true,
        liveBalanceStatus: 'live',
    }),
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivityFor: () => mockActivity,
}));
jest.mock('@/src/hooks/use-subtensor', () => ({
    useSubtensor: () => ({ getStakeLockSnapshot: jest.fn() }),
}));
jest.mock('@/src/hooks/useCachedFeed', () => ({
    useCachedFeed: () => ({ refresh: mockRefresh }),
}));

const { useLockSnapshot } = require('../useLockSnapshot');

describe('the lock list after a lock', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockActivity = null;
        mockRefresh.mockClear();
    });

    it('is read again once the chain has answered, not when the lock is sent', () => {
        mockHarness.render(() => useLockSnapshot('A'));
        mockActivity = { kind: 'lock', address: 'A' };
        mockHarness.render();
        expect(mockRefresh).not.toHaveBeenCalled();
        mockActivity = null;
        mockHarness.render();
        expect(mockRefresh).toHaveBeenCalledTimes(1);
        mockHarness.render();
        expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it('is not read again for another account the page switched to in between', () => {
        let address = 'A';
        mockHarness.render(() => useLockSnapshot(address));
        mockActivity = { kind: 'lock', address: 'A' };
        mockHarness.render();
        address = 'B';
        mockActivity = null;
        mockHarness.render();
        expect(mockRefresh).not.toHaveBeenCalled();
    });

    it('is not read again for a page that opens with no lock in the air', () => {
        mockHarness.render(() => useLockSnapshot('A'));
        mockHarness.render();
        expect(mockRefresh).not.toHaveBeenCalled();
    });
});
