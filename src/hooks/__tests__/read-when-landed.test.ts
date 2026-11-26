/**
 * A read once the chain finalizes the block a signature of this phone landed in — for the page
 * that saw it land, and for the page opened right after it (Add account ends a proxy on the
 * account's page, mounted only once the signature has landed).
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;
const mockHeads = new Set<(number: number) => void>();
const mockJournal = new Set<(change: unknown) => void>();
let mockBest = 0;

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
}));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: () => undefined }));
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => ({ generation: 1 }) }));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        onFinalizedHead: (listener: (number: number) => void) => {
            mockHeads.add(listener);
            return () => mockHeads.delete(listener);
        },
        getBlockNumber: () => Promise.resolve(mockBest),
    }),
    getHistoricalSubtensorClient: () => null,
}));
jest.mock('@/src/lib/pending-transactions', () => ({
    ...jest.requireActual('@/src/lib/pending-transactions'),
    subscribeToPendingTransactions: (listener: (change: unknown) => void) => {
        mockJournal.add(listener);
        return () => mockJournal.delete(listener);
    },
}));

import { useReadPendingWhenLanded } from '@/src/hooks/usePendingAccounts';

const finalized = (number: number) => [...mockHeads].forEach(listener => listener(number));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
/** An account operation of this phone leaves the journal: it landed (the head read after). */
const leaves = () => {
    const entry = { route: { kind: 'direct' }, accountChange: 'add-proxy' };
    [...mockJournal].forEach(listener => listener({ entry, gone: true }));
};
const landed = async () => {
    leaves();
    await flush();
};
const page = (read: () => void) => {
    const harness = new ReactHookHarness();
    mockHarness = harness;
    harness.render(() => useReadPendingWhenLanded(read));
    return harness;
};

describe('a read once a landed signature is final', () => {
    afterEach(() => {
        // Whatever was due is final: nothing carries into the next test.
        finalized(Number.MAX_SAFE_INTEGER);
        mockHeads.clear();
        mockJournal.clear();
    });

    it('reads on the page that saw it land, once the landing block is final', async () => {
        const read = jest.fn();
        page(read);
        mockBest = 120;
        await landed();
        finalized(119);
        expect(read).not.toHaveBeenCalled();
        finalized(120);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('reads on a page opened right after the landing, once that block is final', async () => {
        // The tabs saw it land; the account's page opens after it.
        page(jest.fn());
        mockBest = 300;
        await landed();
        const read = jest.fn();
        page(read);
        finalized(299);
        expect(read).not.toHaveBeenCalled();
        finalized(300);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('reads on a page opened between the landing and the head being read', async () => {
        page(jest.fn());
        mockBest = 350;
        leaves();
        const read = jest.fn();
        page(read);
        await flush();
        finalized(349);
        expect(read).not.toHaveBeenCalled();
        finalized(350);
        expect(read).toHaveBeenCalledTimes(1);
        finalized(351);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('waits for nothing on a page opened once that block was already final', async () => {
        page(jest.fn());
        mockBest = 400;
        await landed();
        finalized(400);
        const read = jest.fn();
        page(read);
        finalized(401);
        expect(read).not.toHaveBeenCalled();
    });
});
