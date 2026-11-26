/**
 * The routed engine wired to this device: every dependency comes from its one source, the
 * account in view is read live, and the chain's verdict closes the journal entry.
 */
jest.mock('@react-navigation/native', () => ({ NavigationContext: { testName: 'navigation' } }));
const mockRecord = jest.fn(async () => undefined);
const mockRemove = jest.fn(async () => undefined);
const mockSettle = jest.fn(async () => undefined);
const mockNotifyHandedOff = jest.fn();
const mockConfirm = jest.fn();
const mockBegin = jest.fn(() => Symbol('activity'));
const mockUpdate = jest.fn();
const mockFinish = jest.fn();
const mockSign = jest.fn();
const mockPlan = jest.fn();
const mockClient = { client: true };
const mockScope = { generation: 1, genesisHash: '0xg' };
const mockSubtensor = {
    getAccountNonce: jest.fn(async () => 3),
    getBlockNumber: jest.fn(async () => 100),
    buildTransactionPayload: jest.fn(),
    hashExtrinsic: jest.fn(),
    submitSignedExtrinsic: jest.fn(),
};
const mockWallet = {
    activeWallet: { id: 'target', address: '5Target' },
    wallets: [{ id: 'leaf' }],
    signAsLeaf: jest.fn(),
};

jest.mock('react', () => ({
    useEffect: () => {},
    useRef: (initial: unknown) => ({ current: initial }),
    useState: (initial: unknown) => [initial, jest.fn()],
    useCallback: (callback: unknown) => callback,
    useContext: (context: { testName: string }) =>
        context.testName === 'subtensor' ? mockSubtensor : mockWallet,
}));
jest.mock('@/src/contexts/SubtensorContext', () => ({
    SubtensorContext: { testName: 'subtensor' },
}));
jest.mock('@/src/contexts/WalletContext', () => ({ WalletContext: { testName: 'wallet' } }));
jest.mock('@/src/contexts/PendingTransactionsContext', () => ({
    usePendingTransactions: () => ({
        record: mockRecord,
        remove: mockRemove,
        settle: mockSettle,
        notifyHandedOff: mockNotifyHandedOff,
    }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ refresh: async () => undefined }),
}));
jest.mock('@/src/lib/background-hold', () => ({ holdBackgroundExecution: () => () => {} }));
jest.mock('@/src/contexts/TransactionMonitorContext', () => ({
    useTransactionMonitor: () => ({ confirmAfterSubmit: mockConfirm }),
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivity: () => ({
        beginTransaction: mockBegin,
        updateTransaction: mockUpdate,
        finishTransaction: mockFinish,
    }),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => mockClient,
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockScope,
    isNetworkCacheScopeActive: () => true,
}));
const mockHold = jest.fn();
jest.mock('@/src/lib/routed-signing', () => ({
    planRoutedSignature: (...args: unknown[]) => mockPlan(...args),
    signRoutedStage: (...args: unknown[]) => mockSign(...args),
    holdRoutedStage: (...args: unknown[]) => mockHold(...args),
}));
jest.mock('@/src/lib/ledger-account', () => ({
    isValidLedgerAccountDescriptor: (descriptor: unknown) => !!descriptor,
}));
const mockReadPreference = jest.fn();
const mockInvalidate = jest.fn(async () => true);
jest.mock('@/src/lib/route-preferences', () => ({
    readRoutePreference: (...args: unknown[]) => mockReadPreference(...args),
    invalidateDefault: (...args: unknown[]) => mockInvalidate(...(args as [])),
}));
jest.mock('@/src/lib/pending-transactions', () => ({
    ...jest.requireActual('@/src/lib/pending-transactions'),
    assertAccountCanSign: jest.fn(async () => undefined),
    readPendingTransactions: jest.fn(async () => []),
    reserveNonce: jest.fn(async () => undefined),
    releaseNonce: jest.fn(async () => undefined),
}));

import { useAccountSigning } from '@/src/hooks/useAccountSigning';
import type { RoutedStageDeps } from '@/src/lib/routed-signing';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pending = require('@/src/lib/pending-transactions') as {
    assertAccountCanSign: jest.Mock;
    readPendingTransactions: jest.Mock;
    reserveNonce: jest.Mock;
    releaseNonce: jest.Mock;
};

const story = { kind: 'identity' as const, amount: null, from: 'Treasury', to: 'Staking proxy' };
const input = {
    request: { target: '5Target', intent: {} as never, preference: null, intentSpendRao: 0n },
    reviewed: { leaf: { address: '5Leaf' } } as never,
    journal: {
        kind: 'identity' as const,
        summary: {} as never,
        accountChange: 'add-proxy' as const,
    },
    story,
    onStatus: jest.fn(),
};
const entry = {
    id: '0xe',
    extrinsicHash: '0xe',
    signedValidity: { version: 1, firstValidBlock: 90, lastValidBlock: 153 },
    route: { layers: ['proxy'] },
};

describe('signing for an account through a route', () => {
    beforeEach(() => jest.clearAllMocks());

    it('wires every dependency to its one source, and reads the account in view live', async () => {
        mockSign.mockResolvedValueOnce({ ok: true, status: 'accepted', entry });
        mockConfirm.mockResolvedValueOnce({ status: 'success', receipt: {} });
        await useAccountSigning().signRoute(input);
        const deps = mockSign.mock.calls[0][0] as RoutedStageDeps;
        expect(deps.chain).toBe(mockClient);
        expect(deps.scope).toBe(mockScope);
        expect(deps.signAsLeaf).toBe(mockWallet.signAsLeaf);
        expect(deps.buildPayload).toBe(mockSubtensor.buildTransactionPayload);
        expect(deps.submit).toBe(mockSubtensor.submitSignedExtrinsic);
        expect(deps.hashExtrinsic).toBe(mockSubtensor.hashExtrinsic);
        expect(deps.headBlockNumber).toBe(mockSubtensor.getBlockNumber);
        expect(deps.reserveNonce).toBe(pending.reserveNonce);
        expect(deps.releaseNonce).toBe(pending.releaseNonce);
        expect(deps.onHandedOff).toBe(mockNotifyHandedOff);
        await deps.accountCanSign('5Leaf');
        expect(pending.assertAccountCanSign).toHaveBeenCalledWith('5Leaf', {
            accountNonce: mockSubtensor.getAccountNonce,
            headBlockNumber: mockSubtensor.getBlockNumber,
        });
        await deps.pending(mockScope as never);
        expect(pending.readPendingTransactions).toHaveBeenCalledWith(mockScope, { strict: true });
        await deps.record(entry as never, mockScope as never);
        expect(mockRecord).toHaveBeenCalledWith(entry, mockScope, { notify: false });
        expect(deps.accountInView()).toBe('5Target');
        // Shown under the account it acts for, never the leaf that signs it.
        expect((mockBegin.mock.calls[0] as unknown[])[1]).toBe('5Target');
        // The request is this device's: its wallets, whatever the caller left out.
        expect(mockSign.mock.calls[0][1]).toMatchObject({ wallets: mockWallet.wallets });
        expect(mockSign.mock.calls[0][3]).toBe(input.journal);
    });

    it('claims the hash before the bytes leave, then asks the flow (no double verdict)', async () => {
        const order: string[] = [];
        mockUpdate.mockImplementation((_token: unknown, patch: { extrinsicHash?: string }) => {
            if (patch.extrinsicHash) order.push(`claim ${patch.extrinsicHash}`);
        });
        mockSign.mockImplementationOnce(async (deps: RoutedStageDeps) => {
            // As `publishRouted` calls it, right before the bytes go out.
            await deps.beforePublish!(entry as never);
            order.push('sent');
            return { ok: true, status: 'accepted', entry };
        });
        mockConfirm.mockResolvedValueOnce({ status: 'success', receipt: {} });
        const flow = jest.fn(async () => {
            order.push('flow');
        });
        await useAccountSigning().signRoute({ ...input, beforePublish: flow });
        expect(order.slice(0, 3)).toEqual(['claim 0xe', 'flow', 'sent']);
        expect(flow).toHaveBeenCalledWith(entry);
        mockUpdate.mockReset();
    });

    it('looks up the verdict with the route’s layers; a waiting route closes its entry too', async () => {
        mockSign.mockResolvedValueOnce({ ok: true, status: 'uncertain', entry });
        mockConfirm.mockResolvedValueOnce({
            status: 'waiting',
            effect: 'opened',
            receipt: {},
            settlement: { verdict: 'opened', blockNumber: 9 },
        });
        await expect(useAccountSigning().signRoute(input)).resolves.toMatchObject({
            status: 'waiting',
        });
        expect(mockConfirm).toHaveBeenCalledWith({
            extrinsicHash: '0xe',
            story,
            fromBlockNumber: 90,
            route: ['proxy'],
        });
        expect(input.onStatus).toHaveBeenLastCalledWith('verifying');
        // Settled with the verdict the monitor computed: the record is Activity's.
        expect(mockSettle).toHaveBeenCalledWith(
            '0xe',
            { verdict: 'opened', blockNumber: 9 },
            mockScope,
            { landed: true }
        );
        expect(mockFinish).toHaveBeenCalledTimes(1);
    });

    it('a refusal is handed back as it is, with nothing watched; no verdict keeps the entry', async () => {
        const refused = { ok: false, refusal: { kind: 'in-flight' } };
        mockSign.mockResolvedValueOnce(refused);
        await expect(useAccountSigning().signRoute(input)).resolves.toEqual({
            status: 'refused',
            result: refused,
        });
        expect(mockConfirm).not.toHaveBeenCalled();
        mockSign.mockResolvedValueOnce({ ok: true, status: 'accepted', entry });
        mockConfirm.mockResolvedValueOnce({ status: 'timeout' });
        await useAccountSigning().signRoute(input);
        expect(mockRemove).not.toHaveBeenCalled();
        expect(mockSettle).not.toHaveBeenCalled();
        expect(mockFinish).toHaveBeenCalledTimes(2);
    });

    it('plans with this device’s wallets on the active client', async () => {
        mockPlan.mockResolvedValueOnce({ ok: false, refusal: { kind: 'direct' } });
        await useAccountSigning().planRoute(input.request);
        expect(mockPlan).toHaveBeenCalledWith(mockClient, {
            ...input.request,
            wallets: mockWallet.wallets,
        });
    });
});

describe('the remembered route, read in one place', () => {
    beforeEach(() => jest.clearAllMocks());
    const remembered = {
        v: 2,
        prefix: [{ kind: 'proxy', real: '0xr', delegate: '0xd', proxyType: 'Staking', delay: 0 }],
        updatedAt: 1,
    };
    const ownKey = { v: 2, prefix: [], mode: 'own-key', updatedAt: 1 };
    const ALICE = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

    it('is read for the account when a flow names none, and planned with', async () => {
        mockReadPreference.mockResolvedValueOnce(remembered);
        mockPlan.mockResolvedValueOnce({ ok: false, refusal: { kind: 'direct' } });
        const { preference: _none, ...request } = input.request;
        await useAccountSigning().planRoute(request);
        expect(mockReadPreference).toHaveBeenCalledWith('5Target');
        expect(mockPlan.mock.calls[0][1]).toMatchObject({ preference: remembered });
    });

    it('removes the default when a complete read proves the last route gone', async () => {
        const { preference: _none, ...request } = input.request;
        mockReadPreference.mockResolvedValueOnce(remembered);
        mockPlan.mockResolvedValueOnce({
            ok: false,
            refusal: { kind: 'resolve', refusal: 'no-route' },
            routes: [],
            fold: { edges: [] },
        });
        await useAccountSigning().planRoute(request);
        expect(mockInvalidate).toHaveBeenCalledWith('5Target', remembered, 'gone');
        mockInvalidate.mockClear();
        mockReadPreference.mockResolvedValueOnce(remembered);
        mockPlan.mockResolvedValueOnce({
            ok: false,
            refusal: { kind: 'resolve', refusal: 'search-truncated' },
            routes: [],
            fold: { edges: [] },
        });
        await useAccountSigning().planRoute(request);
        expect(mockInvalidate).not.toHaveBeenCalled();
    });

    it('keeps the own key as the default while its key is here, whatever the call', async () => {
        const { preference: _none, ...request } = input.request;
        mockWallet.wallets.push({ id: 'own', address: ALICE, source: 'imported' } as never);
        try {
            mockReadPreference.mockResolvedValueOnce(ownKey);
            // A call the own key cannot sign, another route can: the default only waits.
            mockPlan.mockResolvedValueOnce({
                ok: true,
                plan: { routes: [{ hops: [{ kind: 'proxy' }], block: null }], truncated: false },
            });
            await useAccountSigning().planRoute({ ...request, target: ALICE });
            expect(mockInvalidate).not.toHaveBeenCalled();
        } finally {
            mockWallet.wallets.pop();
        }
    });

    it('keeps it for a Ledger never connected on this phone: the resolver counts it too', async () => {
        const { preference: _none, ...request } = input.request;
        mockWallet.wallets.push({
            id: 'own',
            address: ALICE,
            source: 'ledger',
            ledger: { accountIndex: 0 },
        } as never);
        try {
            mockReadPreference.mockResolvedValueOnce(ownKey);
            mockPlan.mockResolvedValueOnce({ ok: false, refusal: { kind: 'direct' } });
            await useAccountSigning().planRoute({ ...request, target: ALICE });
            expect(mockInvalidate).not.toHaveBeenCalled();
        } finally {
            mockWallet.wallets.pop();
        }
    });

    it('keeps it while any row of the account holds the key, a watched one before it', async () => {
        const { preference: _none, ...request } = input.request;
        mockWallet.wallets.push(
            { id: 'watched', address: ALICE, source: 'watch' } as never,
            { id: 'own', address: ALICE, source: 'ledger', ledger: { accountIndex: 0 } } as never
        );
        try {
            mockReadPreference.mockResolvedValueOnce(ownKey);
            mockPlan.mockResolvedValueOnce({ ok: false, refusal: { kind: 'direct' } });
            await useAccountSigning().planRoute({ ...request, target: ALICE });
            expect(mockInvalidate).not.toHaveBeenCalled();
        } finally {
            mockWallet.wallets.splice(-2, 2);
        }
    });

    it('removes the own key as the default once its key is no longer on this phone', async () => {
        const { preference: _none, ...request } = input.request;
        mockReadPreference.mockResolvedValueOnce(ownKey);
        mockPlan.mockResolvedValueOnce({ ok: false, refusal: { kind: 'direct' } });
        await useAccountSigning().planRoute({ ...request, target: ALICE });
        expect(mockInvalidate).toHaveBeenCalledWith(ALICE, ownKey, 'gone');
    });

    it('is left alone when a flow names one, none included', async () => {
        mockPlan.mockResolvedValueOnce({ ok: false, refusal: { kind: 'direct' } });
        await useAccountSigning().planRoute(input.request);
        expect(mockReadPreference).not.toHaveBeenCalled();
        expect(mockPlan.mock.calls[0][1]).toMatchObject({ preference: null });
    });
});

describe('a route held for a signature made elsewhere', () => {
    it('is held through the same checks a routed signature passes', async () => {
        mockHold.mockResolvedValueOnce({ ok: true, plan: {}, release: () => {} });
        await useAccountSigning().holdRoute(input.request, input.reviewed);
        const [deps, request, reviewed] = mockHold.mock.calls[0] as [
            RoutedStageDeps,
            unknown,
            unknown,
        ];
        expect(deps.chain).toBe(mockClient);
        expect(deps.scope).toBe(mockScope);
        expect(deps.accountInView()).toBe('5Target');
        await deps.pending(mockScope as never);
        expect(pending.readPendingTransactions).toHaveBeenCalledWith(mockScope, { strict: true });
        await deps.accountCanSign('5Leaf');
        expect(pending.assertAccountCanSign).toHaveBeenCalledWith('5Leaf', expect.anything());
        expect(request).toMatchObject({ wallets: mockWallet.wallets, target: '5Target' });
        expect(reviewed).toBe(input.reviewed);
    });
});
