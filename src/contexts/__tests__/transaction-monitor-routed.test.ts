/**
 * The live verdict of a routed signature: looked up with its route's layers, and said as what
 * the route left — an opened multisig or an announcement is news, never a confirmation.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { TransactionStory } from '@/src/lib/transaction-copy';

type Value = {
    confirmAfterSubmit: (params: object) => Promise<unknown>;
};
type Rendered = { props: { value: Value } };
let mockHarness: ReactHookHarness<Rendered>;
const mockToast = jest.fn();
const mockNotify = jest.fn(async () => true);
const mockWait = jest.fn();

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
    };
});
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: mockToast }) }));
jest.mock('@/src/lib/transaction-notifications', () => ({
    notifyTransactionOutcome: mockNotify,
}));
jest.mock('@/src/lib/subtensor-client-owner', () => ({
    getActiveSubtensorClient: () => ({
        ensureConnected: async () => undefined,
        waitForExtrinsicOutcome: mockWait,
    }),
}));

const { TransactionMonitorProvider } =
    require('@/src/contexts/TransactionMonitorContext') as typeof import('@/src/contexts/TransactionMonitorContext');

const STORY: TransactionStory = {
    kind: 'send',
    amount: { rao: 1_500_000_000n, unit: 'τ' },
    from: 'Main',
    to: '5Abc…wxyz',
};
const LANDED = { status: 'included', blockNumber: 9, blockHash: '0xb', extrinsicIndex: 2 };

function monitor(): Value {
    mockHarness = new ReactHookHarness();
    return mockHarness.render(() => TransactionMonitorProvider({ children: null }) as never).props
        .value;
}

describe('a routed signature’s live verdict', () => {
    beforeEach(() => jest.clearAllMocks());

    it('an opened multisig is looked up with its layers and said as waiting, and handed back', async () => {
        mockWait.mockResolvedValueOnce({
            ...LANDED,
            dispatchSuccess: true,
            routedEffect: 'opened',
        });
        const route = ['proxy', 'multisig-open'];
        await expect(
            monitor().confirmAfterSubmit({ extrinsicHash: '0xh', story: STORY, route })
        ).resolves.toEqual({
            status: 'waiting',
            effect: 'opened',
            receipt: { blockHash: '0xb', extrinsicIndex: 2, blockNumber: 9 },
            // The verdict rides the outcome, so the caller records what was announced.
            settlement: { verdict: 'opened', blockNumber: 9, extrinsicIndex: 2 },
        });
        expect(mockWait).toHaveBeenCalledWith('0xh', expect.objectContaining({ route }));
        expect(mockToast).toHaveBeenLastCalledWith(
            expect.stringMatching(/^Transfer awaits approvals: /),
            expect.objectContaining({ type: 'info' })
        );
        expect(mockNotify).toHaveBeenCalledWith(
            expect.objectContaining({ title: 'Transfer awaits approvals', confirmed: false })
        );
    });

    it('a refusal inside the route is said in the pallet’s words', async () => {
        mockWait.mockResolvedValueOnce({
            ...LANDED,
            dispatchSuccess: false,
            message: 'raw',
            errorName: 'Multisig.NoTimepoint',
        });
        await expect(
            monitor().confirmAfterSubmit({
                extrinsicHash: '0xh',
                story: STORY,
                route: ['multisig'],
            })
        ).resolves.toMatchObject({
            status: 'failed',
            landed: true,
            errorName: 'Multisig.NoTimepoint',
        });
        expect(mockToast).toHaveBeenLastCalledWith(
            expect.stringContaining('The operation is already under way'),
            expect.objectContaining({ type: 'error' })
        );
    });

    it('an unrouted signature keeps its verdict, whatever a route would have read', async () => {
        mockWait.mockResolvedValueOnce({
            ...LANDED,
            dispatchSuccess: true,
            routedEffect: 'opened',
        });
        await expect(
            monitor().confirmAfterSubmit({ extrinsicHash: '0xh', story: STORY })
        ).resolves.toEqual({
            status: 'success',
            receipt: { blockHash: '0xb', extrinsicIndex: 2, blockNumber: 9 },
            settlement: { verdict: 'confirmed', blockNumber: 9, extrinsicIndex: 2 },
        });
        expect(mockWait.mock.calls[0][1]).not.toHaveProperty('route');
        expect(mockToast).toHaveBeenLastCalledWith(
            expect.stringMatching(/^Transfer confirmed: /),
            expect.objectContaining({ type: 'success' })
        );
    });
});
