/**
 * A journalled transaction found in a block whose verdict could not be read is not a
 * failure: on resume the entry stays, its booked nonce stays, nothing is announced, and the
 * pass asks again shortly — while the other entries are still looked up in the same pass.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';

type Rendered = { props: { value: { resolveNow: () => Promise<void> } } };
let mockHarness: ReactHookHarness<Rendered>;
const mockEntries: unknown[] = [];
const mockRemove = jest.fn(async (_id: string) => undefined);
// The resume pass settles with the verdict in hand (`settlePendingTransaction`).
const mockSettle = jest.fn(async (_id: string) => undefined);
const mockRelease = jest.fn(async (_address: string, _nonce: number) => undefined);
const mockNoteUnsettled = jest.fn();
const mockToast = jest.fn();
const mockNotify = jest.fn(async () => undefined);
const mockFind = jest.fn();
let mockHead = 1_010;
const mockWait = jest.fn();
let mockAccountActive = true;
const mockWallet = { isAccountActive: () => mockAccountActive };
// What the activity registry is told of each entry it shows.
const mockBegin = jest.fn((..._args: unknown[]) => Symbol('activity'));
const mockUpdate = jest.fn();

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useContext: () => mockWallet,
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
jest.mock('@/src/contexts/WalletContext', () => ({ WalletContext: 'wallet' }));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ refresh: async () => undefined }),
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivity: () => ({
        isWatching: () => false,
        beginTransaction: (...args: unknown[]) => mockBegin(...args),
        updateTransaction: (...args: unknown[]) => mockUpdate(...args),
        finishTransaction: () => undefined,
    }),
}));
jest.mock('@/src/hooks/useAppForeground', () => ({ useAppForeground: () => undefined }));
jest.mock('@/src/lib/transaction-notifications', () => ({
    notifyTransactionOutcome: mockNotify,
    cancelFallbackNotification: async () => undefined,
    scheduleFallbackNotification: async () => undefined,
}));
// The node that keeps history; none unless a test gives one.
let mockHistorical: unknown = null;
const mockHistoricalFind = jest.fn();
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        ensureConnected: async () => undefined,
        getBlockInfo: async () => ({ blockNumber: mockHead }),
        findExtrinsicInRange: mockFind,
        waitForExtrinsicOutcome: mockWait,
    }),
    getHistoricalSubtensorClient: () => mockHistorical,
}));
jest.mock('@/src/lib/pending-transactions', () => ({
    ...jest.requireActual('@/src/lib/pending-transactions'),
    readPendingTransactions: async () => mockEntries,
    removePendingTransaction: mockRemove,
    settlePendingTransaction: mockSettle,
    releaseNonce: mockRelease,
    noteUnsettledVerdict: mockNoteUnsettled,
    subscribeToUnsettledVerdicts: () => () => undefined,
}));

const { PendingTransactionsProvider } =
    require('@/src/contexts/PendingTransactionsContext') as typeof import('@/src/contexts/PendingTransactionsContext');

const entry = (id: string) => ({
    id,
    kind: 'basket',
    address: '5Buyer',
    extrinsicHash: id,
    bookedNonce: 7,
    blockNumberAtSubmit: 1_000,
    summary: {
        operation: 'basket',
        sourceLabel: 'Available TAO',
        destLabel: 'Yuma basket',
        amountRao: '1500000000',
        amountUnit: 'τ',
        outputRao: null,
    },
    submittedAt: 1,
});

describe('resuming a journalled transaction', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockEntries.length = 0;
        mockAccountActive = true;
        mockHead = 1_010;
        jest.clearAllMocks();
    });

    it.each(['selected', 'inactive', 'foreign-network'])(
        'recovers Ledger records by network and limits presentation to the selected account: %s',
        async state => {
            const scope = captureNetworkCacheScope();
            mockAccountActive = state === 'selected';
            mockEntries.push({
                ...entry('0xledger'),
                ledgerOrigin: {
                    version: 1,
                    walletId: 'ledger-a',
                    genesisHash: state === 'foreign-network' ? 'other-genesis' : scope.genesisHash,
                    backendIdentity: scope.backendIdentity,
                    customSessionId: scope.customSessionId,
                },
            });
            mockWait.mockResolvedValue({ status: 'included', dispatchSuccess: true });
            mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
            await mockHarness.flush();
            const recovered = state !== 'foreign-network';
            expect(mockWait).toHaveBeenCalledTimes(recovered ? 1 : 0);
            expect(mockSettle).toHaveBeenCalledTimes(recovered ? 1 : 0);
            expect(mockRelease).toHaveBeenCalledTimes(recovered ? 1 : 0);
            expect(mockToast).toHaveBeenCalledTimes(state === 'selected' ? 1 : 0);
            expect(mockNotify).toHaveBeenCalledTimes(state === 'selected' ? 1 : 0);
        }
    );

    it('keeps the entry and its nonce when the verdict could not be read, and goes on', async () => {
        mockEntries.push(entry('0xunread'), entry('0xread'));
        mockWait.mockImplementation(async (hash: string) => {
            if (hash === '0xunread') {
                throw new Error('The block holds the transaction but no verdict for it');
            }
            return {
                status: 'included',
                dispatchSuccess: true,
                blockNumber: 1_002,
                blockHash: '0xb',
                extrinsicIndex: 3,
            };
        });
        mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
        await mockHarness.flush();

        // The unread one: kept, nonce kept, nothing said, asked again shortly.
        expect(mockSettle).not.toHaveBeenCalledWith(
            '0xunread',
            expect.anything(),
            expect.anything(),
            expect.anything()
        );
        expect(mockNoteUnsettled).toHaveBeenCalledTimes(1);
        // The other one in the same pass: settled, its nonce freed, its verdict said.
        // Found in a block: it goes as landed, its item held until a read reaches the head.
        expect(mockSettle).toHaveBeenCalledWith(
            '0xread',
            expect.objectContaining({ verdict: 'confirmed' }),
            expect.any(Object),
            expect.any(Function)
        );
        expect(mockRelease).toHaveBeenCalledTimes(1);
        expect(mockRelease).toHaveBeenCalledWith('5Buyer', 7, expect.any(Object));
        expect(mockToast).toHaveBeenCalledTimes(1);
        expect(String(mockToast.mock.calls[0][0])).toContain('Basket buy confirmed');
    });
});

describe('Send restart recovery after the exact signed era', () => {
    const send = () => ({
        ...entry('0xsend'),
        kind: 'send',
        blockNumberAtSubmit: 1_030,
        signedValidity: { version: 1, firstValidBlock: 1_000, lastValidBlock: 1_063 },
        bookedNonce: undefined,
    });
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockEntries.length = 0;
        jest.clearAllMocks();
        mockHead = 1_100;
        mockAccountActive = true;
    });
    it.each(['success', 'failed', 'absent', 'unknown', 'unavailable'])(
        'requires a full-era chain verdict: %s',
        async verdict => {
            mockEntries.push(send());
            if (verdict === 'unavailable')
                mockFind.mockRejectedValueOnce(new Error('pruned state'));
            else
                mockFind.mockResolvedValueOnce(
                    verdict === 'unknown' || verdict === 'absent'
                        ? { status: verdict }
                        : {
                              status: 'included',
                              dispatchSuccess: verdict === 'success',
                              blockNumber: 1_002,
                              message: 'chain refusal',
                          }
                );
            mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
            await mockHarness.flush();
            expect(mockFind).toHaveBeenCalledWith('0xsend', 1_000, 1_063);
            expect(mockWait).not.toHaveBeenCalled();
            const settled = !['unknown', 'unavailable'].includes(verdict);
            expect(mockSettle).toHaveBeenCalledTimes(settled ? 1 : 0);
            expect(mockToast).toHaveBeenCalledTimes(settled ? 1 : 0);
            expect(mockNoteUnsettled).toHaveBeenCalledTimes(settled ? 0 : 1);
            if (verdict === 'success')
                expect(String(mockToast.mock.calls[0][0])).toContain('Transfer confirmed');
        }
    );
    it('starts a still-live lookup at the signed birth, never a later publication head', async () => {
        mockHead = 1_040;
        mockEntries.push(send());
        mockWait.mockResolvedValueOnce({ status: 'included', dispatchSuccess: true });
        mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
        await mockHarness.flush();
        expect(mockWait).toHaveBeenCalledWith('0xsend', {
            fromBlockNumber: 1_000,
            timeoutMs: 60_000,
        });
        expect(mockSettle).toHaveBeenCalledTimes(1);
    });
    it('keeps a legacy Send without bounds for positive lookup rather than fabricating expiry', async () => {
        mockEntries.push({ ...send(), signedValidity: undefined });
        mockWait.mockResolvedValueOnce({ status: 'timeout' });
        mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
        await mockHarness.flush();
        expect(mockFind).not.toHaveBeenCalled();
        expect(mockRemove).not.toHaveBeenCalled();
        expect(mockWait).toHaveBeenCalledWith('0xsend', {
            fromBlockNumber: 1_030,
            timeoutMs: 60_000,
        });
    });
});

describe('a routed entry is judged by what its route left', () => {
    const layers = ['proxy', 'multisig-open'];
    const routed = (
        route: unknown = {
            v: 1,
            target: '0xt',
            leaf: '0xl',
            hops: 2,
            stage: 'open-multisig',
            layers,
        }
    ) => ({
        ...entry('0xrouted'),
        kind: 'send',
        signedValidity: { version: 1, firstValidBlock: 1_000, lastValidBlock: 1_063 },
        route,
    });
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockEntries.length = 0;
        jest.clearAllMocks();
        mockAccountActive = true;
    });
    const resume = async () => {
        mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
        await mockHarness.flush();
    };

    it('a live entry is looked up with its layers; an opened multisig is said as waiting, not confirmed', async () => {
        mockHead = 1_040;
        mockEntries.push(routed());
        mockWait.mockResolvedValueOnce({
            status: 'included',
            dispatchSuccess: true,
            routedEffect: 'opened',
        });
        await resume();
        expect(mockWait).toHaveBeenCalledWith('0xrouted', {
            fromBlockNumber: 1_000,
            timeoutMs: 60_000,
            route: layers,
        });
        // It landed: the entry and its booking go; the operation waits on the chain.
        expect(mockSettle).toHaveBeenCalledTimes(1);
        expect(mockRelease).toHaveBeenCalledTimes(1);
        expect(mockToast).toHaveBeenCalledWith(
            expect.stringMatching(/^Transfer awaits approvals: /),
            expect.objectContaining({ type: 'info' })
        );
        expect(mockNotify).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'Transfer awaits approvals', confirmed: false })
        );
    });

    it('an expired entry is found with its layers; a refusal is said in the pallet’s words', async () => {
        mockHead = 1_100;
        mockEntries.push(routed());
        mockFind.mockResolvedValueOnce({
            status: 'included',
            dispatchSuccess: false,
            message: 'raw',
            errorName: 'Proxy.NotProxy',
            blockNumber: 1_002,
        });
        await resume();
        expect(mockFind).toHaveBeenCalledWith('0xrouted', 1_000, 1_063, layers);
        expect(mockToast).toHaveBeenCalledWith(
            expect.stringContaining('This account is no longer a proxy of that account.'),
            expect.objectContaining({ type: 'error' })
        );
    });

    it('an expired entry whose events this node pruned is settled from the node that keeps history', async () => {
        mockHead = 1_100;
        mockEntries.push(routed());
        mockHistorical = {
            ensureConnected: async () => undefined,
            findExtrinsicInRange: mockHistoricalFind,
        };
        try {
            for (const answer of [
                () => mockFind.mockRejectedValueOnce(new Error('State already discarded for 0xab')),
                () => mockFind.mockRejectedValueOnce(new Error('UnknownBlock: pruned (4003)')),
            ]) {
                jest.clearAllMocks();
                mockEntries.length = 0;
                mockEntries.push(routed());
                answer();
                mockHistoricalFind.mockResolvedValueOnce({
                    status: 'included',
                    dispatchSuccess: true,
                    blockNumber: 1_002,
                });
                await resume();
                expect(mockHistoricalFind).toHaveBeenCalledWith('0xrouted', 1_000, 1_063, layers);
                expect(mockSettle).toHaveBeenCalledTimes(1);
                expect(mockNoteUnsettled).not.toHaveBeenCalled();
            }
            // Any other failure is no pruned history: kept, and asked again.
            jest.clearAllMocks();
            mockEntries.length = 0;
            mockEntries.push(routed());
            mockFind.mockRejectedValueOnce(new Error('socket closed'));
            await resume();
            expect(mockHistoricalFind).not.toHaveBeenCalled();
            expect(mockRemove).not.toHaveBeenCalled();
            expect(mockNoteUnsettled).toHaveBeenCalled();
        } finally {
            mockHistorical = null;
        }
    });

    it('an unrouted entry with its own verdict layers is looked up with them', async () => {
        mockHead = 1_100;
        mockEntries.push({ ...routed(), route: undefined, verdictLayers: ['proxy'] });
        mockFind.mockResolvedValueOnce({
            status: 'included',
            dispatchSuccess: false,
            message: 'raw',
            errorName: 'Proxy.Unannounced',
            blockNumber: 1_002,
        });
        await resume();
        expect(mockFind).toHaveBeenCalledWith('0xrouted', 1_000, 1_063, ['proxy']);
    });

    it('a route this build cannot read is left as it is: not looked up, not removed, not said', async () => {
        mockHead = 1_100;
        mockEntries.push(routed({ v: 2, hops: 1 }), routed(null));
        await resume();
        expect(mockFind).not.toHaveBeenCalled();
        expect(mockWait).not.toHaveBeenCalled();
        expect(mockRemove).not.toHaveBeenCalled();
        expect(mockToast).not.toHaveBeenCalled();
    });
});

describe('an entry found after a restart', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockEntries.length = 0;
        mockAccountActive = true;
        mockHead = 1_010;
        jest.clearAllMocks();
    });

    it.each([
        ['plain', {}],
        ['relay', { shielded: true }],
        ['shielded', { shielded: true, wrapperHash: '0xwrapper' }],
    ])('is shown as being checked, never as taken by the node: %s', async (delivery, fields) => {
        mockEntries.push({ ...entry('0xfound'), ...fields });
        // The verdict is not in yet: the entry is shown while it is waited for.
        mockWait.mockReturnValue(new Promise(() => undefined));
        mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
        await mockHarness.flush();
        expect(mockBegin).toHaveBeenCalledWith(
            'basket',
            expect.anything(),
            expect.objectContaining({ delivery })
        );
        const steps = mockUpdate.mock.calls
            .map(([, change]) => (change as { step?: string }).step)
            .filter(step => step !== undefined);
        expect(steps[0]).toBe('verifying');
        expect(steps).not.toContain('accepted');
    });

    it('a resumed verdict opens its Activity row, on screen and on the lock screen', async () => {
        mockEntries.push(entry('0xresumed'));
        mockWait.mockResolvedValue({ status: 'included', dispatchSuccess: true });
        mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
        await mockHarness.flush();
        expect(mockToast).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ activity: '0xresumed' })
        );
        expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ activity: '0xresumed' }));
    });

    it('keeps "no longer waiting" without sending Activity to itself, and says where to look elsewhere', async () => {
        mockHead = 100_000;
        mockEntries.push(entry('0xgone'));
        mockHarness.render(() => PendingTransactionsProvider({ children: null }) as never);
        await mockHarness.flush();
        expect(mockSettle).toHaveBeenCalledWith(
            '0xgone',
            { verdict: 'unknown', reason: 'The network no longer has it waiting.' },
            expect.anything(),
            undefined
        );
        expect(String(mockToast.mock.calls[0][0])).toContain(
            'The network no longer has it waiting. Check Activity before trying again.'
        );
    });
});
