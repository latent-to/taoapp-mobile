jest.mock('@react-navigation/native', () => ({ NavigationContext: { testName: 'navigation' } }));
const mockRecord = jest.fn(async () => undefined);
const mockRemove = jest.fn(async () => undefined);
const mockSettle = jest.fn(async () => undefined);
const mockConfirm = jest.fn();
const mockBeginTransaction = jest.fn(() => Symbol('send'));
const mockUpdateTransaction = jest.fn();
const mockFinishTransaction = jest.fn();
let mockActiveGeneration = 7;
const ED = 500n;
let mockSenderFree = 10_000_000n;
let mockRecipientFree = 0n;
let mockAccountCurrent = true;
let mockScopeCurrent = true;
let mockVerified = true;
const mockScope = {
    generation: 7,
    genesisHash: '0xtest',
    backendIdentity: 'none',
    customSessionId: null,
    persistence: 'persistent' as const,
};
const mockOperationCurrent = () => mockAccountCurrent;
const mockNotifyHandedOff = jest.fn();
const mockHandedOff = jest.fn();
const mockSubtensor = {
    getAccountNonce: jest.fn(async () => 1),
    getBlockNumber: jest.fn(async () => 100),
    getBlockInfo: jest.fn(async () => ({ blockHash: '0xhead', blockNumber: 100 })),
    getExistentialDepositRao: jest.fn(async () => ED),
    getAccountBalancesRaoStrict: jest.fn(async (address: string) => ({
        free: address === '5Sender' ? mockSenderFree : mockRecipientFree,
        reserved: 0n,
        frozen: 0n,
    })),
    buildTransferMethod: jest.fn(() => ({ method: 'transfer' })),
    estimateFeeRao: jest.fn(async (): Promise<bigint | null> => 90_000n),
    buildTransactionPayload: jest.fn(async () => ({
        nonce: '0x1',
        blockNumber: '0x64',
        era: '0x4400',
    })),
    assertLedgerPayloadCurrent: jest.fn(async () => {}),
    hashExtrinsic: () => '0xtransfer',
    submitSignedExtrinsic: jest.fn(
        async (
            _signed?: string,
            guard?: import('@/src/types/ledger').TransactionPublicationGuard
        ) => {
            await guard?.check();
            guard?.assertCurrent();
            guard?.onHandedOff?.();
            mockHandedOff();
            return '0xtransfer';
        }
    ),
};
const mockWallet = {
    address: '5Sender',
    activeWallet: { source: 'created', id: 'wallet', address: '5Sender' },
    captureLedgerOperation: () => ({
        signal: new AbortController().signal,
        isCurrent: mockOperationCurrent,
        cancel: jest.fn(),
    }),
    isAccountActive: mockOperationCurrent,
    signTransaction: jest.fn(async () => '0xsigned'),
};
const FINNEY = { profile: { kind: 'finney' }, capabilities: { directSend: true } };
let mockNetwork: { profile: { kind: string }; capabilities: Record<string, boolean> } = FINNEY;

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
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => mockNetwork }));
jest.mock('@/src/contexts/PendingTransactionsContext', () => ({
    usePendingTransactions: () => ({
        record: mockRecord,
        remove: mockRemove,
        settle: mockSettle,
        notifyHandedOff: mockNotifyHandedOff,
    }),
}));
const mockRefreshPortfolio = jest.fn(async () => undefined);
const mockReleaseHold = jest.fn();
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ refresh: mockRefreshPortfolio }),
}));
jest.mock('@/src/lib/background-hold', () => ({
    holdBackgroundExecution: () => mockReleaseHold,
}));
jest.mock('@/src/contexts/TransactionMonitorContext', () => ({
    useTransactionMonitor: () => ({ confirmAfterSubmit: mockConfirm }),
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivity: () => ({
        beginTransaction: mockBeginTransaction,
        updateTransaction: mockUpdateTransaction,
        finishTransaction: mockFinishTransaction,
    }),
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => mockSubtensor,
    getActiveSubtensorClientBoundaryState: () => ({ generation: mockActiveGeneration }),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockScope,
    isNetworkCacheScopeActive: () => mockScopeCurrent && mockActiveGeneration === 7,
    isNetworkCacheScopeVerified: () => mockVerified,
}));

jest.mock('@/src/lib/pending-transactions', () => ({
    ...jest.requireActual('@/src/lib/pending-transactions'),
    assertAccountCanSign: jest.fn(async () => undefined),
    reserveNonce: jest.fn(async () => undefined),
    releaseNonce: jest.fn(async () => undefined),
}));

const mockSignRouted = jest.fn();
jest.mock('@/src/lib/routed-signing', () => ({
    ...jest.requireActual('@/src/lib/routed-signing'),
    signRoutedStage: (...args: unknown[]) => mockSignRouted(...args),
}));

import { SignatureCheckFailedError } from '@/src/lib/pending-transactions';
import {
    TransferConditionsChangedError,
    useSendTransaction,
    type SubmitTransferInput,
} from '@/src/hooks/useSendTransaction';

const FEE = 100_000n;
const input = (over: Partial<SubmitTransferInput> = {}): SubmitTransferInput => ({
    recipientAddress: '5Recipient',
    amountRao: 1_000_000n,
    reviewedFeeRao: FEE,
    networkGeneration: 7,
    labels: { from: 'Main', to: '5Rec…ient' },
    detachConfirmation: false,
    onStatus: jest.fn(),
    ...over,
});

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('sending TAO', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockWallet.activeWallet.source = 'created';
        mockSenderFree = 10_000_000n;
        mockRecipientFree = 0n;
        mockActiveGeneration = 7;
        mockAccountCurrent = true;
        mockScopeCurrent = true;
        mockVerified = true;
        mockConfirm.mockResolvedValue({ status: 'success', settlement: { verdict: 'confirmed' } });
    });

    it('signs what was reviewed, keeps a trail, and takes it back on the verdict', async () => {
        const { submitTransfer } = useSendTransaction();
        await expect(submitTransfer(input())).resolves.toEqual({
            status: 'success',
            settlement: { verdict: 'confirmed' },
        });
        await flush();

        expect(mockSubtensor.buildTransferMethod).toHaveBeenCalledWith({
            dest: '5Recipient',
            amount: 1_000_000n,
        });
        expect(mockRecord).toHaveBeenCalledWith(
            expect.objectContaining({
                id: '0xtransfer',
                kind: 'send',
                address: '5Sender',
                extrinsicHash: '0xtransfer',
                blockNumberAtSubmit: 100,
                summary: {
                    operation: 'transfer',
                    sourceLabel: 'Main',
                    destLabel: '5Rec…ient',
                    amountRao: '1000000',
                    amountUnit: 'τ',
                    outputRao: null,
                    // The recipient rides the entry, so Activity can draw and copy it.
                    recipient: '5Recipient',
                },
            }),
            mockScope,
            { notify: false }
        );
        expect(mockConfirm).toHaveBeenCalledWith(
            expect.objectContaining({
                story: {
                    kind: 'send',
                    amount: { rao: 1_000_000n, unit: 'τ' },
                    from: 'Main',
                    to: '5Rec…ient',
                },
            })
        );
        expect(mockSettle).toHaveBeenCalledWith(
            '0xtransfer',
            expect.objectContaining({ verdict: expect.any(String) }),
            mockScope,
            { landed: true }
        );
        expect(mockBeginTransaction).toHaveBeenCalledWith('send', '5Sender', {
            summary: '0.001 τ from Main to 5Rec…ient',
        });
        expect(mockFinishTransaction).toHaveBeenCalledTimes(1);
        // The hold ends with the transfer, and the balance on screen is read again.
        expect(mockReleaseHold).toHaveBeenCalledTimes(1);
        expect(mockRefreshPortfolio).toHaveBeenCalledTimes(1);
    });

    it('ends a detached transfer only once its verdict is in', async () => {
        let settle: (outcome: unknown) => void = () => undefined;
        mockConfirm.mockReturnValueOnce(new Promise(resolve => (settle = resolve)));
        const { submitTransfer } = useSendTransaction();
        await expect(submitTransfer(input({ detachConfirmation: true }))).resolves.toEqual({
            status: 'submitted',
            extrinsicHash: '0xtransfer',
        });
        expect(mockFinishTransaction).not.toHaveBeenCalled();
        expect(mockReleaseHold).not.toHaveBeenCalled();

        settle({ status: 'success', settlement: { verdict: 'confirmed' } });
        await flush();
        expect(mockFinishTransaction).toHaveBeenCalledTimes(1);
        expect(mockReleaseHold).toHaveBeenCalledTimes(1);
        expect(mockRefreshPortfolio).toHaveBeenCalledTimes(1);
        // The trail was taken back before the watch let go.
        expect(mockSettle.mock.invocationCallOrder[0]).toBeLessThan(
            mockFinishTransaction.mock.invocationCallOrder[0]
        );
    });

    it('still lets go when the trail cannot be taken back', async () => {
        mockSettle.mockRejectedValueOnce(new Error('storage'));
        const { submitTransfer } = useSendTransaction();
        await expect(submitTransfer(input())).resolves.toEqual({
            status: 'success',
            settlement: { verdict: 'confirmed' },
        });
        expect(mockFinishTransaction).toHaveBeenCalledTimes(1);
        expect(mockReleaseHold).toHaveBeenCalledTimes(1);
    });

    it('marks the transfer watched before its trail is written, and lets go only after the trail is gone', async () => {
        const order: string[] = [];
        mockUpdateTransaction.mockImplementation(() => void order.push('watched'));
        mockRecord.mockImplementation(async () => void order.push('recorded'));
        mockSettle.mockImplementation(async () => void order.push('removed'));
        mockFinishTransaction.mockImplementation(() => void order.push('finished'));
        const { submitTransfer } = useSendTransaction();
        await submitTransfer(input());
        await flush();

        expect(mockUpdateTransaction).toHaveBeenCalledWith(expect.any(Symbol), {
            extrinsicHash: '0xtransfer',
        });
        // Watched first, so a resume pass leaves it alone; unwatched last, so a pass never
        // finds a settled entry still on file and announces it again.
        expect(order).toEqual(['watched', 'recorded', 'removed', 'finished']);
    });

    it('keeps the trail when no verdict came, for the next launch to chase', async () => {
        mockConfirm.mockResolvedValue({ status: 'timeout' });
        const { submitTransfer } = useSendTransaction();
        await submitTransfer(input());
        await flush();
        expect(mockRecord).toHaveBeenCalled();
        expect(mockRemove).not.toHaveBeenCalled();
    });

    it('signs nothing when the balance moved since the review', async () => {
        // Spendable is free − ED; the amount and the reviewed fee no longer fit.
        mockSenderFree = 1_000_000n + FEE + ED - 1n;
        const { submitTransfer } = useSendTransaction();
        await expect(submitTransfer(input())).rejects.toBeInstanceOf(
            TransferConditionsChangedError
        );
        expect(mockWallet.signTransaction).not.toHaveBeenCalled();
        expect(mockBeginTransaction).not.toHaveBeenCalled();
    });

    it('signs nothing when the recipient would be left below the existential deposit', async () => {
        const { submitTransfer } = useSendTransaction();
        await expect(submitTransfer(input({ amountRao: ED - 1n }))).rejects.toBeInstanceOf(
            TransferConditionsChangedError
        );
        expect(mockWallet.signTransaction).not.toHaveBeenCalled();
    });

    it('signs nothing when the network was switched while the review was being checked', async () => {
        mockSubtensor.getExistentialDepositRao.mockImplementationOnce(async () => {
            mockActiveGeneration = 8;
            return ED;
        });
        const { submitTransfer } = useSendTransaction();
        await expect(submitTransfer(input())).rejects.toThrow('The network changed');
        expect(mockWallet.signTransaction).not.toHaveBeenCalled();
        expect(mockBeginTransaction).not.toHaveBeenCalled();
    });

    it('signs nothing when the fee for this transfer is now above the one reviewed', async () => {
        mockSubtensor.estimateFeeRao.mockResolvedValueOnce(FEE + 1n);
        const { submitTransfer } = useSendTransaction();
        await expect(submitTransfer(input())).rejects.toThrow('The network fee changed');
        expect(mockSubtensor.estimateFeeRao).toHaveBeenCalledWith(
            '5Sender',
            { method: 'transfer' },
            'standard'
        );
        expect(mockSubtensor.buildTransferMethod).toHaveBeenCalledWith({
            dest: '5Recipient',
            amount: 1_000_000n,
        });
        expect(mockWallet.signTransaction).not.toHaveBeenCalled();
    });

    it('reads a check it could not make as a check to make again, not as a change', async () => {
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { submitTransfer } = useSendTransaction();

        mockSubtensor.getExistentialDepositRao.mockResolvedValueOnce(null as never);
        await expect(submitTransfer(input())).rejects.toBeInstanceOf(SignatureCheckFailedError);
        mockSubtensor.estimateFeeRao.mockResolvedValueOnce(null);
        await expect(submitTransfer(input())).rejects.toBeInstanceOf(SignatureCheckFailedError);
        mockSubtensor.getAccountBalancesRaoStrict.mockRejectedValueOnce(new Error('socket'));
        await expect(submitTransfer(input())).rejects.toThrow('Could not check the transfer');
        expect(mockWallet.signTransaction).not.toHaveBeenCalled();
    });
});

describe('Ledger Send validation boundaries', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockWallet.activeWallet.source = 'ledger';
        mockSenderFree = 10_000_000n;
        mockRecipientFree = 0n;
        mockActiveGeneration = 7;
        mockAccountCurrent = true;
        mockScopeCurrent = true;
        mockVerified = true;
        mockConfirm.mockResolvedValue({ status: 'success', settlement: { verdict: 'confirmed' } });
        mockSubtensor.estimateFeeRao.mockReset().mockResolvedValue(90_000n);
    });
    afterEach(() => {
        mockWallet.activeWallet.source = 'created';
    });
    it('does exactly two live fee/amount checks, preserves the amount and publishes after both', async () => {
        const { submitTransfer } = useSendTransaction();
        await expect(
            submitTransfer(input({ reviewedProfile: 'ledger', reviewedWalletId: 'wallet' }))
        ).resolves.toEqual({ status: 'success', settlement: { verdict: 'confirmed' } });
        expect(mockSubtensor.estimateFeeRao).toHaveBeenCalledTimes(2);
        expect(mockSubtensor.getAccountBalancesRaoStrict).toHaveBeenCalledTimes(4);
        expect(mockSubtensor.buildTransferMethod).toHaveBeenCalledWith({
            dest: '5Recipient',
            amount: 1_000_000n,
        });
        expect(mockSubtensor.assertLedgerPayloadCurrent).toHaveBeenCalledTimes(1);
        expect(mockHandedOff).toHaveBeenCalledTimes(1);
    });
    it('blocks publication when the reviewed fee rises after device approval', async () => {
        mockSubtensor.estimateFeeRao.mockResolvedValueOnce(90_000n).mockResolvedValueOnce(FEE + 1n);
        const { submitTransfer } = useSendTransaction();
        await expect(submitTransfer(input({ reviewedProfile: 'ledger' }))).rejects.toThrow(
            'The network fee changed'
        );
        expect(mockWallet.signTransaction).toHaveBeenCalledTimes(1);
        expect(mockHandedOff).not.toHaveBeenCalled();
        expect(mockRemove).toHaveBeenCalled();
    });
});

describe('ordinary Send publication and recovery ownership', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockWallet.activeWallet.source = 'created';
        mockActiveGeneration = 7;
        mockAccountCurrent = mockScopeCurrent = mockVerified = true;
        mockSenderFree = 10_000_000n;
        mockRecipientFree = 0n;
        mockConfirm.mockResolvedValue({ status: 'success', settlement: { verdict: 'confirmed' } });
        mockRecord.mockImplementation(async () => undefined);
        mockRemove.mockImplementation(async () => undefined);
    });

    it('persists exact signed bounds before the only publication, owns the hash first and scans from birth', async () => {
        const order: string[] = [];
        mockUpdateTransaction.mockImplementation(() => void order.push('owned'));
        mockRecord.mockImplementation(async () => void order.push('persisted'));
        mockSubtensor.submitSignedExtrinsic.mockImplementationOnce(async (_, guard) => {
            order.push('publication');
            expect(order).toEqual(['owned', 'persisted', 'publication']);
            await guard!.check();
            guard!.assertCurrent();
            guard!.onHandedOff!();
            return '0xtransfer';
        });
        await useSendTransaction().submitTransfer(input());
        expect(mockRecord).toHaveBeenCalledWith(
            expect.objectContaining({
                signedValidity: { version: 1, firstValidBlock: 100, lastValidBlock: 131 },
                blockNumberAtSubmit: 100,
            }),
            mockScope,
            { notify: false }
        );
        expect(mockNotifyHandedOff).toHaveBeenCalledTimes(1);
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ fromBlockNumber: 100 }));
        expect(mockSubtensor.getBlockInfo).not.toHaveBeenCalled();
        expect(mockWallet.signTransaction).toHaveBeenCalledTimes(1);
        expect(mockSubtensor.submitSignedExtrinsic).toHaveBeenCalledTimes(1);
    });

    it('publishes nothing when persistence fails', async () => {
        mockRecord.mockRejectedValueOnce(new Error('disk full'));
        await expect(useSendTransaction().submitTransfer(input())).rejects.toThrow('disk full');
        expect(mockSubtensor.submitSignedExtrinsic).not.toHaveBeenCalled();
        expect(mockConfirm).not.toHaveBeenCalled();
        expect(mockNotifyHandedOff).not.toHaveBeenCalled();
        expect(mockRemove).toHaveBeenCalledWith('0xtransfer', mockScope);
        expect(mockFinishTransaction).toHaveBeenCalledTimes(1);
    });

    it.each(['account', 'network', 'verification'])(
        'blocks a stale %s after the journal wait and cleans the captured scope',
        async change => {
            mockRecord.mockImplementationOnce(async () => {
                if (change === 'account') mockAccountCurrent = false;
                if (change === 'network') mockScopeCurrent = false;
                if (change === 'verification') mockVerified = false;
            });
            await expect(useSendTransaction().submitTransfer(input())).rejects.toBeInstanceOf(
                TransferConditionsChangedError
            );
            expect(mockSubtensor.submitSignedExtrinsic).not.toHaveBeenCalled();
            expect(mockRemove).toHaveBeenCalledWith('0xtransfer', mockScope);
        }
    );

    it('rechecks ownership in the deferred RPC dispatch, not just before calling it', async () => {
        mockSubtensor.submitSignedExtrinsic.mockImplementationOnce(async (_, guard) => {
            await guard!.check();
            mockAccountCurrent = false;
            guard!.assertCurrent();
            return '0xtransfer';
        });
        await expect(useSendTransaction().submitTransfer(input())).rejects.toThrow(
            'signing account changed'
        );
        expect(mockNotifyHandedOff).not.toHaveBeenCalled();
        expect(mockConfirm).not.toHaveBeenCalled();
        expect(mockRemove).toHaveBeenCalledWith('0xtransfer', mockScope);
    });

    it('keeps the locally calculated hash and follows it after ambiguous handoff without re-signing', async () => {
        const { ExtrinsicSubmissionUncertainError } = require('@/src/types/ledger');
        mockSubtensor.submitSignedExtrinsic.mockImplementationOnce(async (_, guard) => {
            await guard!.check();
            guard!.assertCurrent();
            guard!.onHandedOff!();
            throw new ExtrinsicSubmissionUncertainError('0xtransfer');
        });
        mockConfirm.mockResolvedValueOnce({ status: 'timeout' });
        const review = input({ detachConfirmation: true });
        await expect(useSendTransaction().submitTransfer(review)).resolves.toEqual({
            status: 'submitted',
            extrinsicHash: '0xtransfer',
        });
        await flush();
        expect(review.onStatus).toHaveBeenCalledWith('verifying');
        expect(mockConfirm).toHaveBeenCalledWith(
            expect.objectContaining({ extrinsicHash: '0xtransfer', fromBlockNumber: 100 })
        );
        expect(mockRemove).not.toHaveBeenCalled();
        expect(mockWallet.signTransaction).toHaveBeenCalledTimes(1);
        expect(mockSubtensor.submitSignedExtrinsic).toHaveBeenCalledTimes(1);
        expect(mockFinishTransaction).toHaveBeenCalledTimes(1);
    });

    it('cleans a definitive initial node rejection rather than leaving a false pending payment', async () => {
        mockSubtensor.submitSignedExtrinsic.mockImplementationOnce(async (_, guard) => {
            await guard!.check();
            guard!.assertCurrent();
            guard!.onHandedOff!();
            throw new Error('RPC Error: Invalid Transaction (1010)');
        });
        await expect(useSendTransaction().submitTransfer(input())).rejects.toThrow(
            'Invalid Transaction'
        );
        expect(mockRemove).toHaveBeenCalledWith('0xtransfer', mockScope);
        expect(mockConfirm).not.toHaveBeenCalled();
    });

    it('retains recovery ownership when the live lookup fails without an inclusion verdict', async () => {
        mockConfirm.mockResolvedValueOnce({ status: 'failed', message: 'RPC unavailable' });
        await useSendTransaction().submitTransfer(input());
        expect(mockRemove).not.toHaveBeenCalled();
    });

    it('settles a landed dispatch failure and leaves an independent new Send available', async () => {
        mockConfirm.mockResolvedValueOnce({
            status: 'failed',
            landed: true,
            message: 'InsufficientBalance',
            settlement: { verdict: 'did_not_happen', reason: 'InsufficientBalance' },
        });
        await useSendTransaction().submitTransfer(input());
        expect(mockSettle).toHaveBeenCalledWith(
            '0xtransfer',
            expect.objectContaining({ verdict: expect.any(String) }),
            mockScope,
            { landed: true }
        );
        await useSendTransaction().submitTransfer(input());
        expect(mockWallet.signTransaction).toHaveBeenCalledTimes(2);
        expect(mockSubtensor.submitSignedExtrinsic).toHaveBeenCalledTimes(2);
    });
});

describe('sending TAO through a route', () => {
    const hops = [
        { kind: 'proxy' as const, real: '0xr', delegate: '0xd', proxyType: 'Transfer', delay: 0 },
    ];
    const intent = { moduleName: 'Balances', callName: 'transfer_keep_alive', args: {} };
    const routed = (over: object = {}) => ({
        recipientAddress: '5Recipient',
        amountRao: 1_000_000n,
        intent,
        reviewed: { route: { hops }, leaf: { address: '5Leaf' } } as never,
        reviewedWalletId: 'wallet',
        networkGeneration: 7,
        labels: { from: 'Main', to: '5Rec…ient' },
        signal: new AbortController().signal,
        onStatus: jest.fn(),
        ...over,
    });

    beforeEach(() => {
        jest.clearAllMocks();
        mockActiveGeneration = 7;
        mockRecipientFree = 0n;
        mockSignRouted.mockResolvedValue({ ok: false, refusal: { kind: 'in-flight' } });
    });

    it('asks the route for the very rao it sends, along the route reviewed', async () => {
        await useSendTransaction().submitRoutedTransfer(routed());
        const request = mockSignRouted.mock.calls[0][1];
        expect(request).toMatchObject({
            target: '5Sender',
            intent,
            intentSpendRao: 1_000_000n,
            chosen: hops,
            preference: null,
        });
        expect(mockSignRouted.mock.calls[0][3]).toMatchObject({
            kind: 'send',
            summary: { amountRao: '1000000' },
        });
    });

    it('signs nothing for a new recipient left below the existential deposit', async () => {
        await expect(
            useSendTransaction().submitRoutedTransfer(routed({ amountRao: ED - 1n }))
        ).rejects.toBeInstanceOf(TransferConditionsChangedError);
        expect(mockSignRouted).not.toHaveBeenCalled();
    });

    it('signs nothing once the account or the network changed', async () => {
        await expect(
            useSendTransaction().submitRoutedTransfer(routed({ reviewedWalletId: 'another' }))
        ).rejects.toBeInstanceOf(TransferConditionsChangedError);
        mockActiveGeneration = 8;
        await expect(useSendTransaction().submitRoutedTransfer(routed())).rejects.toBeInstanceOf(
            TransferConditionsChangedError
        );
        expect(mockSignRouted).not.toHaveBeenCalled();
    });
});

describe('Custom direct transaction capability boundaries', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockNetwork = {
            profile: { kind: 'custom' },
            capabilities: {
                directSend: false,
                directStake: false,
                directTrade: false,
                mev: false,
            },
        };
    });
    afterEach(() => {
        mockNetwork = FINNEY;
    });

    it('rejects Send before acquiring a transaction lease or constructing a call', async () => {
        const { submitTransfer } = useSendTransaction();

        await expect(
            submitTransfer({
                recipientAddress: '5Recipient',
                amountRao: 1n,
                reviewedFeeRao: 0n,
                networkGeneration: 0,
                labels: { from: 'Main', to: '5Recipient' },
                detachConfirmation: false,
                onStatus: jest.fn(),
            })
        ).rejects.toThrow(
            'Send is unavailable: this Custom Network runtime does not expose a supported Balances transfer call.'
        );
        expect(mockBeginTransaction).not.toHaveBeenCalled();
        expect(mockSubtensor.buildTransferMethod).not.toHaveBeenCalled();
    });

    // The same boundary for swaps is gated by `getSwapCtaState`, which returns
    // `operation_unavailable` before anything is built — covered by swap-cta.test.ts.
});
