/**
 * Every toast about a transaction whose journal entry exists opens its Activity row — the
 * "Confirming …", the verdict, the "could not check" — and so does the lock-screen note. A
 * toast about a hand-over that failed, whose entry is taken back, opens nothing.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { TransactionStory } from '@/src/lib/transaction-copy';

type Value = {
    confirmAfterSubmit: (params: object) => Promise<unknown>;
    reportShieldOutcome: (outcome: object, story: TransactionStory, about?: object) => void;
    runSubmitWithConfirmingToast: (params: object) => Promise<void>;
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
jest.mock('@/src/lib/subtensor-ws-client', () => ({ logChainFailure: jest.fn() }));

const { TransactionMonitorProvider } =
    require('@/src/contexts/TransactionMonitorContext') as typeof import('@/src/contexts/TransactionMonitorContext');

const STORY: TransactionStory = {
    kind: 'send',
    amount: { rao: 1_500_000_000n, unit: 'τ' },
    from: 'Main',
    to: '5Abc…wxyz',
};
const HASH = `0x${'5e'.repeat(32)}`;
const LANDED = { status: 'included', blockNumber: 9, blockHash: '0xb', extrinsicIndex: 2 };

function monitor(): Value {
    mockHarness = new ReactHookHarness();
    return mockHarness.render(() => TransactionMonitorProvider({ children: null }) as never).props
        .value;
}
const linkedToasts = () =>
    mockToast.mock.calls.map(([, options]) => (options as { activity?: string }).activity);

describe('a transaction toast opens its Activity row', () => {
    beforeEach(() => jest.clearAllMocks());

    it('Confirming and the verdict both open it, and the lock screen is told the row', async () => {
        mockWait.mockResolvedValueOnce({ ...LANDED, dispatchSuccess: true });
        await monitor().confirmAfterSubmit({ extrinsicHash: HASH, story: STORY });
        expect(linkedToasts()).toEqual([HASH, HASH]);
        expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ activity: HASH }));
    });

    it('a landed refusal opens it too', async () => {
        mockWait.mockResolvedValueOnce({
            ...LANDED,
            dispatchSuccess: false,
            message: 'Not enough balance',
        });
        await monitor().confirmAfterSubmit({ extrinsicHash: HASH, story: STORY });
        expect(linkedToasts()).toEqual([HASH, HASH]);
    });

    it('"not confirmed yet" and "could not check" open it: the row stays CHECKING', async () => {
        mockWait.mockResolvedValueOnce({ status: 'timeout' });
        await monitor().confirmAfterSubmit({ extrinsicHash: HASH, story: STORY });
        expect(linkedToasts()).toEqual([HASH, HASH]);

        jest.clearAllMocks();
        mockWait.mockRejectedValueOnce(new Error('socket closed'));
        await monitor().confirmAfterSubmit({ extrinsicHash: HASH, story: STORY });
        expect(linkedToasts()).toEqual([HASH, HASH]);
    });

    it("an encrypted trade's verdict opens the row it was given, and none without one", () => {
        const value = monitor();
        value.reportShieldOutcome({ status: 'executed' }, STORY, { activity: HASH });
        value.reportShieldOutcome({ status: 'wrapper_never_landed' }, STORY, {});
        expect(linkedToasts()).toEqual([HASH, undefined]);
        expect(mockNotify).toHaveBeenNthCalledWith(1, expect.objectContaining({ activity: HASH }));
        expect((mockNotify.mock.calls[1] as unknown[])[0]).not.toHaveProperty('activity');
    });

    it("a failed hand-over's error opens nothing: its entry is taken back", async () => {
        await expect(
            monitor().runSubmitWithConfirmingToast({
                story: STORY,
                activity: HASH,
                submit: async () => {
                    throw new Error('Relay unreachable');
                },
            })
        ).rejects.toThrow('Relay unreachable');
        expect(linkedToasts()).toEqual([HASH, undefined]);
    });
});
