/**
 * What holds a trade whose fate is not known: its journal entry, written before the bytes can
 * leave, on the network it was signed on, and taken back only on a verdict or when the bytes
 * provably never left. The executor is scripted here; `staking-executor.test.ts` proves its side.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { PendingSwapRecord, UseSwapSubmitParams } from '@/src/hooks/useSwapSubmit';

type Hook = ReturnType<typeof import('@/src/hooks/useSwapSubmit').useSwapSubmit>;
let mockHarness: ReactHookHarness<Hook>;
const mockExecute = jest.fn();
const mockNote = jest.fn();
let mockScope = { genesisHash: 'network-a' };
let mockRequest: Record<string, unknown> | undefined;

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
        useContext: (context: { mockValue?: unknown }) => context.mockValue,
    };
});
jest.mock('react-native', () => ({ Alert: { alert: jest.fn() } }));
jest.mock('@/src/contexts/SubtensorContext', () => ({
    SubtensorContext: {
        mockValue: {
            getAccountNonce: async () => 1,
            getBlockNumber: async () => 100,
            getBlockInfo: async () => ({ blockNumber: 100 }),
        },
    },
}));
jest.mock('@/src/contexts/WalletContext', () => ({
    WalletContext: {
        mockValue: { address: 'account', activeWallet: { id: 'wallet', source: 'created' } },
    },
}));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ profile: { relay: null } }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ refresh: jest.fn() }),
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivity: () => ({
        beginTransaction: () => 'token',
        updateTransaction: jest.fn(),
        finishTransaction: jest.fn(),
    }),
}));
jest.mock('@/src/hooks/useExecutorDependencies', () => ({ useExecutorDependencies: () => ({}) }));
jest.mock('@/src/hooks/useLedgerTransaction', () => ({
    useLedgerTransaction: () => ({ begin: () => mockRequest, cancel: jest.fn(), progress: null }),
}));
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({ holdRoute: jest.fn(), signRoute: jest.fn() }),
}));
jest.mock('@/src/hooks/useSwapFee', () => ({
    buildMethodsForPlan: () => [],
    combineMethods: () => ({ moduleName: 'M', callName: 'c', args: {} }),
}));
jest.mock('@/src/lib/wallet-trade-capability', () => ({
    getTransactionSigningProfile: () => 'standard',
}));
jest.mock('@/src/lib/swap/fee', () => ({ estimateFeeForMode: jest.fn() }));
jest.mock('@/src/lib/swap/execution', () => ({ swapDeliveryFor: () => 'plain' }));
jest.mock('@/src/lib/swap/snapshot', () => ({
    encodeSwapSnapshot: () => 'encoded',
    relayTermsMatch: () => true,
    routedRelayTermsMatch: () => true,
}));
jest.mock('@/src/lib/transaction-copy', () => ({
    describeShieldOutcome: () => 'shield',
    describeTransaction: () => 'summary',
    shieldOutcomeWord: () => 'word',
    UNCONFIRMED_WORD: 'Not confirmed yet',
    unconfirmedSentence: () => 'Not confirmed yet.',
}));
jest.mock('@/src/lib/background-hold', () => ({ holdBackgroundExecution: () => jest.fn() }));
jest.mock('@/src/lib/sentry-utils', () => ({ captureError: jest.fn() }));
jest.mock('@/src/lib/signer-declined', () => ({
    isSignerDeclined: () => false,
    TransactionConfirmationError: class extends Error {},
}));
jest.mock('@/src/lib/subtensor-dispatch-errors', () => ({
    parseSubtensorErrorFromMessage: () => null,
}));
jest.mock('@/src/lib/signing-route', () => ({
    routedRefusalSentence: jest.fn(),
    routedRefusalWord: jest.fn(),
}));
jest.mock('@/src/lib/routed-signing', () => ({
    assertAccountFree: async () => undefined,
    pendingRouteOf: jest.fn(),
}));
jest.mock('@/src/lib/pending-transactions', () => ({
    AccountSettlingError: class extends Error {},
    CHECKING_ON_CHAIN: 'Checking on chain…',
    SignatureCheckFailedError: class extends Error {},
    assertAccountCanSign: async () => undefined,
    noteUnsettledVerdict: () => mockNote(),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => mockScope,
}));
jest.mock('@/src/lib/staking-executor', () => ({
    executePreparedStakingTransaction: (input: unknown) => mockExecute(input),
    nodeRefused: (error: unknown) => String((error as Error).message).startsWith('RPC Error'),
    // The real one: the verdict the settle carries is part of what this suite pins.
    stakingSettlement: jest.requireActual('@/src/lib/staking-executor').stakingSettlement,
}));

const { useSwapSubmit } =
    require('@/src/hooks/useSwapSubmit') as typeof import('@/src/hooks/useSwapSubmit');

const snapshot = {
    address: 'account',
    actualTotalRao: 1n,
    amountRao: 1n,
    mevMode: 'off',
    source: { kind: 'freeTao' },
    dest: { kind: 'netuid', netuid: 1 },
    relay: null,
    personalRelay: null,
} as never;
const plan = [{ call: 'addStake' }] as never;
const story = { kind: 'swap', from: 'a', to: 'b' } as never;
const hash = '0xtrade';

interface Executor {
    onBeforeSubmit(record: Partial<PendingSwapRecord>): Promise<void>;
    onHandedOff(): void;
    onRejected(record: { extrinsicHash: string }): void;
}

describe('a swap’s journal entry', () => {
    let events: string[];
    let params: UseSwapSubmitParams;

    const script = (run: (executor: Executor) => Promise<unknown>) =>
        mockExecute.mockImplementationOnce(run);
    /** The executor up to the bytes leaving. */
    const sent = async (executor: Executor) => {
        await executor.onBeforeSubmit({ extrinsicHash: hash, blockNumberAtSubmit: 100 });
        events.push('sent');
        executor.onHandedOff();
    };
    const run = async () => {
        mockHarness = new ReactHookHarness();
        const hook = mockHarness.render(() => useSwapSubmit(params));
        await hook.submit(snapshot, plan, story);
        return mockHarness.flush();
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        mockRequest = undefined;
        mockScope = { genesisHash: 'network-a' };
        events = [];
        params = {
            onSuccess: () => events.push('success'),
            personalRelay: null,
            onPending: async record => {
                events.push(`written on ${(record.scope as typeof mockScope).genesisHash}`);
            },
            onSent: () => events.push('receipt'),
            onSettled: async (_hash, scope) => {
                events.push(`removed from ${(scope as typeof mockScope).genesisHash}`);
            },
        };
    });
    afterEach(() => {
        mockHarness.unmount();
        (console.error as jest.Mock).mockRestore?.();
    });

    it('is durable before the bytes leave, and the receipt starts only then', async () => {
        script(async executor => {
            await executor.onBeforeSubmit({ extrinsicHash: hash, blockNumberAtSubmit: 100 });
            expect(events).toEqual(['written on network-a']);
            events.push('sent');
            executor.onHandedOff();
            return { status: 'included', relay: false, extrinsicHash: hash };
        });
        await run();
        expect(events.slice(0, 3)).toEqual(['written on network-a', 'sent', 'receipt']);
    });

    it('is gone before the form hears the trade is over, from the network it was written on', async () => {
        script(async executor => {
            await sent(executor);
            mockScope = { genesisHash: 'network-b' };
            return { status: 'included', relay: false, extrinsicHash: hash };
        });
        await run();
        expect(events).toEqual([
            'written on network-a',
            'sent',
            'receipt',
            'removed from network-a',
            'success',
        ]);
    });

    it('stays when the answer is lost past the hand-off: the form stays shut, the journal asks', async () => {
        script(async executor => {
            await sent(executor);
            throw new Error('socket lost');
        });
        const hook = await run();
        expect(hook.unresolved).toBe(true);
        expect(events).not.toContain('removed from network-a');
        expect(mockNote).toHaveBeenCalledTimes(1);
    });

    it.each(['timeout', 'failed'] as const)(
        'stays on a %s with no verdict, and the journal asks',
        async status => {
            script(async executor => {
                await sent(executor);
                return { status };
            });
            const hook = await run();
            expect(hook.unresolved).toBe(true);
            expect(events).not.toContain('removed from network-a');
            expect(mockNote).toHaveBeenCalledTimes(1);
        }
    );

    it('goes when the bytes never left, and sliding again is right', async () => {
        script(async executor => {
            await executor.onBeforeSubmit({ extrinsicHash: hash, blockNumberAtSubmit: 100 });
            executor.onRejected({ extrinsicHash: hash });
            throw new Error('WebSocket connection closed');
        });
        const hook = await run();
        expect(hook.unresolved).toBe(false);
        expect(events).toEqual(['written on network-a', 'removed from network-a']);
        expect(mockNote).not.toHaveBeenCalled();
    });

    it('goes when the node itself refuses the bytes, and sliding again is right', async () => {
        script(async executor => {
            await sent(executor);
            executor.onRejected({ extrinsicHash: hash });
            throw new Error('RPC Error: Invalid Transaction (1010)');
        });
        const hook = await run();
        expect(hook.unresolved).toBe(false);
        expect(events).toContain('removed from network-a');
        expect(mockNote).not.toHaveBeenCalled();
    });

    it('stops the send when the write fails: no receipt, and nothing is held', async () => {
        params.onPending = async () => {
            throw new Error('disk full');
        };
        script(async executor => {
            await executor.onBeforeSubmit({ extrinsicHash: hash, blockNumberAtSubmit: 100 });
            events.push('sent');
        });
        const hook = await run();
        expect(events).toEqual([]);
        expect(hook.unresolved).toBe(false);
        expect(hook.errorWord).toBe('Swap failed');
    });

    it('leaves a Ledger’s refused bytes held as before', async () => {
        mockRequest = {
            tracking: { isVisible: () => true, scope: mockScope, origin: {} },
            attachActivity: jest.fn(),
            finish: jest.fn(),
            settle: jest.fn(async () => undefined),
        };
        script(async executor => {
            executor.onHandedOff();
            throw new Error('RPC Error: Invalid Transaction (1010)');
        });
        const hook = await run();
        expect(hook.unresolved).toBe(true);
        expect(mockNote).not.toHaveBeenCalled();
    });
});
