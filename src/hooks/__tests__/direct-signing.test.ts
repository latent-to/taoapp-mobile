/**
 * The own-key pipeline Send and the account operations share: a step that must be findable
 * later is told the signed bytes' hash and era before anything is written or sent.
 */
jest.mock('@react-navigation/native', () => ({ NavigationContext: { testName: 'navigation' } }));
const mockOrder: string[] = [];
let mockScopeActive = true;
const mockSettle = jest.fn(async (..._args: unknown[]) => undefined);
const mockRecord = jest.fn(async () => {
    mockOrder.push('record');
});
const mockRemove = jest.fn(async () => undefined);
const mockConfirm = jest.fn(async () => ({ status: 'success', receipt: {} }));
let mockLedgerRequest: unknown = undefined;
const mockSubtensor = {
    getAccountNonce: jest.fn(async () => 1),
    getBlockNumber: jest.fn(async () => 100),
    buildTransactionPayload: jest.fn(async () => ({
        nonce: '0x1',
        blockNumber: '0x64',
        era: '0x4502',
    })),
    hashExtrinsic: () => '0xhash',
    submitSignedExtrinsic: jest.fn(
        async (
            _signed: string,
            guard?: import('@/src/types/ledger').TransactionPublicationGuard
        ) => {
            await guard?.check();
            guard?.assertCurrent();
            guard?.onHandedOff?.();
            mockOrder.push('submit');
            return '0xhash';
        }
    ),
};
const mockWallet = {
    address: '5Self',
    activeWallet: { source: 'created', id: 'self', address: '5Self' },
    signTransaction: jest.fn(async () => '0xsigned'),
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
jest.mock('@/src/hooks/useLedgerTransaction', () => ({
    useLedgerTransaction: () => ({
        begin: () => {
            mockOrder.push('device');
            return mockLedgerRequest;
        },
        cancel: jest.fn(),
        progress: null,
    }),
}));
jest.mock('@/src/contexts/PendingTransactionsContext', () => ({
    usePendingTransactions: () => ({
        record: mockRecord,
        remove: mockRemove,
        settle: (...args: unknown[]) => mockSettle(...args),
        notifyHandedOff: jest.fn(),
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
        beginTransaction: () => Symbol('activity'),
        updateTransaction: jest.fn(),
        finishTransaction: jest.fn(),
    }),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => ({ generation: 1, genesisHash: '0xg' }),
    isNetworkCacheScopeActive: () => mockScopeActive,
    isNetworkCacheScopeVerified: () => true,
}));
jest.mock('@/src/lib/pending-transactions', () => ({
    ...jest.requireActual('@/src/lib/pending-transactions'),
    assertAccountCanSign: jest.fn(async () => undefined),
}));

import { useDirectSigning, type DirectSigningInput } from '@/src/hooks/useDirectSigning';

const input = (beforePublish?: DirectSigningInput['beforePublish']): DirectSigningInput => ({
    method: { moduleName: 'Proxy', callName: 'create_pure', args: {} },
    signingProfile: 'standard',
    story: {
        kind: 'identity',
        amount: null,
        from: 'Main',
        to: 'pure proxy',
        change: 'create-pure',
    },
    journal: {
        kind: 'identity',
        summary: {
            operation: 'create pure',
            sourceLabel: 'Main',
            destLabel: 'pure proxy',
            amountRao: null,
            outputRao: null,
        },
        accountChange: 'create-pure',
    },
    check: async () => undefined,
    assertCurrent: () => undefined,
    ...(beforePublish ? { beforePublish } : {}),
    detachConfirmation: false,
    onStatus: () => undefined,
});

describe('the own-key pipeline', () => {
    beforeEach(() => {
        mockOrder.length = 0;
        mockLedgerRequest = undefined;
        jest.clearAllMocks();
    });

    it('in-app: names the signed bytes before the journal and the node; journals the change', async () => {
        await useDirectSigning().signDirect(
            input(async signed => {
                mockOrder.push(
                    `before ${signed.extrinsicHash} ${signed.signedValidity.lastValidBlock}`
                );
            })
        );
        expect(mockOrder).toEqual(['device', 'before 0xhash 163', 'record', 'submit']);
        expect(mockRecord).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'identity', accountChange: 'create-pure' }),
            expect.anything(),
            { notify: false }
        );
    });

    it('a caller that checks only its account still never publishes after a network switch', async () => {
        try {
            await expect(
                useDirectSigning().signDirect(
                    input(async () => {
                        // The switch lands while the signed bytes are being named.
                        mockScopeActive = false;
                    })
                )
            ).rejects.toThrow('The network changed. Review and sign again.');
        } finally {
            mockScopeActive = true;
        }
        expect(mockRecord).not.toHaveBeenCalled();
        expect(mockSubtensor.submitSignedExtrinsic).not.toHaveBeenCalled();
    });

    it('in-app: a step that could not be recorded sends nothing', async () => {
        await expect(
            useDirectSigning().signDirect(
                input(async () => {
                    throw new Error('not kept');
                })
            )
        ).rejects.toThrow('not kept');
        expect(mockRecord).not.toHaveBeenCalled();
        expect(mockSubtensor.submitSignedExtrinsic).not.toHaveBeenCalled();
    });

    it('another account or network since review: no device is asked, nothing is read or sent', async () => {
        await expect(
            useDirectSigning().signDirect({
                ...input(),
                assertCurrent: () => {
                    throw new Error('changed');
                },
            })
        ).rejects.toThrow('changed');
        expect(mockOrder).toEqual([]);
        expect(mockSubtensor.buildTransactionPayload).not.toHaveBeenCalled();
        expect(mockWallet.signTransaction).not.toHaveBeenCalled();
        expect(mockRecord).not.toHaveBeenCalled();
        expect(mockSubtensor.submitSignedExtrinsic).not.toHaveBeenCalled();
    });

    it('in-app: a change while the step was being kept stops it before the journal and the node', async () => {
        let changed = false;
        await expect(
            useDirectSigning().signDirect({
                ...input(async () => {
                    changed = true;
                }),
                assertCurrent: () => {
                    if (changed) throw new Error('changed');
                },
            })
        ).rejects.toThrow('changed');
        // Not journaled either: nothing is left to watch for a step that never went out.
        expect(mockRecord).not.toHaveBeenCalled();
        expect(mockOrder).not.toContain('submit');
    });

    it('looks the verdict up in the layers the call names, when its own success says nothing', async () => {
        await useDirectSigning().signDirect({ ...input(), layers: ['proxy'] });
        expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ route: ['proxy'] }));
        // Kept on the journal too: after a restart it is judged the same way.
        expect(mockRecord).toHaveBeenCalledWith(
            expect.objectContaining({ verdictLayers: ['proxy'] }),
            expect.anything(),
            { notify: false }
        );
        jest.clearAllMocks();
        await useDirectSigning().signDirect(input());
        expect(mockConfirm).toHaveBeenCalledWith(
            expect.not.objectContaining({ route: expect.anything() })
        );
    });

    it('closes the entry of a step that landed and waits — a multisig opened, a call announced', async () => {
        const settlement = { verdict: 'opened' as const, blockNumber: 9 };
        mockConfirm.mockResolvedValueOnce({
            status: 'waiting',
            effect: 'opened',
            receipt: {},
            settlement,
        } as never);
        await useDirectSigning().signDirect({ ...input(), layers: ['multisig'] });
        expect(mockSettle).toHaveBeenCalledWith(expect.any(String), settlement, expect.anything(), {
            landed: true,
        });
    });

    it('Ledger: names the signed bytes before its owner publishes them', async () => {
        const submit = jest.fn(async () => {
            mockOrder.push('owner-submit');
            return { extrinsicHash: '0xhash', status: 'accepted', blockNumberAtSubmit: 100 };
        });
        mockLedgerRequest = {
            tracking: { isVisible: () => true },
            attachActivity: () => undefined,
            sign: async () => '0xsigned',
            submit,
            settle: async () => undefined,
            finish: () => undefined,
        };
        await useDirectSigning().signDirect(
            input(async signed => {
                mockOrder.push(`before ${signed.extrinsicHash}`);
            })
        );
        expect(mockOrder).toEqual(['device', 'before 0xhash', 'owner-submit']);
        mockOrder.length = 0;
        await expect(
            useDirectSigning().signDirect(
                input(async () => {
                    throw new Error('not kept');
                })
            )
        ).rejects.toThrow('not kept');
        expect(mockOrder).toEqual(['device']);
    });
});
