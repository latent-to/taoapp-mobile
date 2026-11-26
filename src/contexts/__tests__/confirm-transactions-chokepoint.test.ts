/**
 * The executor signs through an intent only: the "Confirm transactions" chokepoint sits in the
 * intent (its rules are drawn on the provider in wallet-provider.test.ts), so no raw,
 * unconfirmed signing function may reach what sends a trade.
 */
let mockWallet: Record<string, unknown> | null;
let mockSubtensor: Record<string, unknown> | null;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        useContext: (context: { name: string }) =>
            context.name === 'wallet' ? mockWallet : mockSubtensor,
        useMemo: (compute: () => unknown) => compute(),
    };
});
jest.mock('@/src/contexts/WalletContext', () => ({ WalletContext: { name: 'wallet' } }));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: { name: 'subtensor' } }));
jest.mock('@/src/contexts/TransactionMonitorContext', () => ({
    useTransactionMonitor: () => ({
        confirmAfterSubmit: jest.fn(),
        watchExtrinsic: jest.fn(),
        showConfirming: jest.fn(),
        reportShieldOutcome: jest.fn(),
        runSubmitWithConfirmingToast: jest.fn(),
    }),
}));

const { useExecutorDependencies } =
    require('@/src/hooks/useExecutorDependencies') as typeof import('@/src/hooks/useExecutorDependencies');

/** Every value the dependencies carry, one level into nested objects. */
function carried(dependencies: object): unknown[] {
    return Object.values(dependencies).flatMap(value =>
        value && typeof value === 'object' ? [value, ...Object.values(value)] : [value]
    );
}

describe('what the executor signs with', () => {
    const raw = {
        signTransaction: jest.fn(),
        signTransactionAs: jest.fn(),
        signAsLeaf: jest.fn(),
        signPayloadForSite: jest.fn(),
        signSitePayloadOnLedger: jest.fn(),
        signBytesForSite: jest.fn(),
        signMessage: jest.fn(),
    };
    const createTransactionIntent = jest.fn();

    beforeEach(() => {
        mockWallet = { activeWallet: null, createTransactionIntent, ...raw };
        mockSubtensor = { buildTransactionPayload: jest.fn() };
    });

    it('hands the executor the intent factory and no raw signer', () => {
        const dependencies = useExecutorDependencies();
        expect(dependencies?.createTransactionIntent).toBe(createTransactionIntent);
        const values = carried(dependencies!);
        for (const signer of Object.values(raw)) expect(values).not.toContain(signer);
        expect(JSON.stringify(Object.keys(dependencies!))).not.toMatch(/"sign/);
    });
});
