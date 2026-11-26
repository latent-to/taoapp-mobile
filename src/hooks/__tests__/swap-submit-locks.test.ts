/** Signature boundaries: a moved/unknown source never reaches an executor or route signer. */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import type { useSwapSubmit as Hook, RoutedSwap } from '../useSwapSubmit';
import type { SwapSnapshot } from '@/src/lib/swap/types';
import type { TransactionStory } from '@/src/lib/transaction-copy';
import type { SwapCallPlan } from '@/src/lib/swap/snapshot';

let mockHarness: ReactHookHarness<ReturnType<typeof Hook>>;
let mockCheck: jest.Mock;
let mockLedgerCheck: (() => Promise<void>) | undefined;
let mockProfile: 'standard' | 'ledger';
const mockBump = jest.fn(),
    mockDrop = jest.fn(),
    mockSign = jest.fn(),
    mockHold = jest.fn(),
    mockExecute = jest.fn();
const mockRefresh = jest.fn();
const mockChain = {};
const mockWallet = { address: 'owner', activeWallet: { id: 'w', source: { kind: 'local' } } };
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: 'chain' }));
jest.mock('@/src/contexts/WalletContext', () => ({ WalletContext: 'wallet' }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ profile: { relay: null } }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ refresh: mockRefresh }),
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivity: () => ({
        beginTransaction: () => 'token',
        finishTransaction: jest.fn(),
        updateTransaction: jest.fn(),
    }),
}));
jest.mock('@/src/hooks/useExecutorDependencies', () => ({ useExecutorDependencies: () => ({}) }));
jest.mock('@/src/hooks/useLedgerTransaction', () => ({
    useLedgerTransaction: () => ({
        cancel: jest.fn(),
        begin: (_id: string, check: () => Promise<void>) => {
            mockLedgerCheck = check;
            return undefined;
        },
    }),
}));
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({ holdRoute: mockHold, signRoute: mockSign }),
}));
jest.mock('@/src/lib/swap/source-locks', () => ({
    ...jest.requireActual('@/src/lib/swap/source-locks'),
    recheckLockFigures: (...args: unknown[]) => mockCheck(...args),
}));
jest.mock('@/src/lib/wallet-trade-capability', () => ({
    getTransactionSigningProfile: () => mockProfile,
}));
jest.mock('@/src/lib/staking-executor', () => ({
    executePreparedStakingTransaction: (...args: unknown[]) => mockExecute(...args),
}));
jest.mock('@/src/hooks/useSwapFee', () => ({
    buildMethodsForPlan: () => [{}],
    combineMethods: () => ({}),
}));
jest.mock('@/src/lib/background-hold', () => ({ holdBackgroundExecution: () => () => undefined }));
jest.mock('@/src/lib/transaction-copy', () => ({ describeTransaction: () => '' }));
jest.mock('@/src/lib/routed-signing', () => ({ assertAccountFree: async () => undefined }));
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useContext: (context: string) => (context === 'chain' ? mockChain : mockWallet),
    useState: (initial: unknown) => mockHarness.useState(initial),
    useRef: (initial: unknown) => mockHarness.useRef(initial),
    useCallback: (fn: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: readonly unknown[]) =>
        mockHarness.useEffect(fn, deps),
}));
const { useSwapSubmit } = require('../useSwapSubmit') as { useSwapSubmit: typeof Hook };
const { buildSwapSnapshot } =
    require('@/src/lib/swap/snapshot') as typeof import('@/src/lib/swap/snapshot');
const { buildSwapRoute } = require('@/src/lib/swap/route') as typeof import('@/src/lib/swap/route');
const source = { kind: 'netuid' as const, netuid: 7 },
    dest = { kind: 'freeTao' as const };
function snapshot(): SwapSnapshot {
    return buildSwapSnapshot({
        source,
        dest,
        route: buildSwapRoute({ source, dest })!,
        address: 'owner',
        signingProfile: mockProfile,
        amountRao: 7n,
        actualTotalRao: 7n,
        outputRao: 7n,
        limitPriceRao: '1',
        slippagePercent: 0,
        allowPartial: false,
        mevMode: 'off',
        hotkey: 'h',
        destHotkey: '',
        batchEntries: [{ hotkey: 'h', amountRao: 7n, fullExit: false }],
        lockPlan: {
            positions: [{ netuid: 7, hotkey: 'h', alphaRao: 7n, taoValueRao: 7n }],
            minStakeRao: null,
        },
        feeRao: 0n,
        quoteKey: 'q',
    });
}
const calls: SwapCallPlan[] = [
    {
        call: 'removeStakeLimit',
        hotkey: 'h',
        netuid: 7,
        amountRao: 7n,
        limitPriceRao: '1',
        allowPartial: false,
    },
];
const story = { from: 'a', to: 'b' } as TransactionStory;
function routed(shield: boolean): RoutedSwap {
    return {
        intent: {} as RoutedSwap['intent'],
        intentSpendRao: 0n,
        labelOf: () => '',
        plan: {
            leaf: { address: 'leaf' },
            route: { hops: [], stages: [{ method: {} }] },
            envelope: shield ? { kind: 'direct' } : null,
        },
    } as unknown as RoutedSwap;
}
const render = () =>
    mockHarness.render(() =>
        useSwapSubmit({
            onSuccess: jest.fn(),
            personalRelay: null,
            onLockFiguresMoved: mockBump,
            onReviewMoved: mockDrop,
        })
    );
beforeEach(() => {
    jest.clearAllMocks();
    mockHarness = new ReactHookHarness();
    mockProfile = 'standard';
    mockLedgerCheck = undefined;
    mockCheck = jest.fn(async () => false);
});
afterEach(() => mockHarness.unmount());
it.each(['plain', 'routed', 'shielded-route'] as const)(
    'drops review and bumps source figures before %s signs',
    async path => {
        render();
        await mockHarness.output.submit(
            snapshot(),
            calls,
            story,
            path === 'plain' ? undefined : routed(path === 'shielded-route')
        );
        expect(mockBump).toHaveBeenCalledTimes(1);
        expect(mockDrop).toHaveBeenCalledTimes(1);
        expect(mockSign).not.toHaveBeenCalled();
        expect(mockHold).not.toHaveBeenCalled();
        expect(mockExecute).not.toHaveBeenCalled();
        expect((await mockHarness.flush()).status).toBe('idle');
    }
);
it('rechecks again at the Ledger review boundary', async () => {
    mockProfile = 'ledger';
    render();
    await mockHarness.output.submit(snapshot(), calls, story);
    mockBump.mockClear();
    await expect(mockLedgerCheck!()).rejects.toThrow('Stake or locked stake changed');
    expect(mockBump).toHaveBeenCalledTimes(1);
});
it('uses the silent-once idiom, then says the repeated move', async () => {
    render();
    const frozen = snapshot();
    await mockHarness.output.submit(frozen, calls, story);
    await mockHarness.flush();
    await mockHarness.output.submit(frozen, calls, story);
    expect(mockBump).toHaveBeenCalledTimes(2);
    expect(mockDrop).toHaveBeenCalledTimes(1);
    expect((await mockHarness.flush()).status).toBe('failed');
});
it.each([false, true])('fails closed on read failure (routed=%s)', async route => {
    mockCheck.mockRejectedValue(new Error('offline'));
    render();
    await mockHarness.output.submit(snapshot(), calls, story, route ? routed(false) : undefined);
    expect(await mockHarness.flush()).toMatchObject({
        status: 'failed',
        errorWord: 'Locks unavailable',
        errorTone: 'warning',
    });
    expect(mockDrop).not.toHaveBeenCalled();
    expect(mockBump).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockExecute).not.toHaveBeenCalled();
});
