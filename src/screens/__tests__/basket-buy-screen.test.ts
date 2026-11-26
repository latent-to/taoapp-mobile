import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
let mockHarness: ReactHookHarness<any>;
let mockCapability = 'ready';
let mockFocused = true;
let mockGeneration = 1;
let mockPrevented = false;
const mockGoBack = jest.fn();
const mockOpenAccounts = jest.fn();
const mockEstimateReads = jest.fn();
const mockExecute = jest.fn();
const mockCheck = jest.fn();
const mockNavigation = { isFocused: () => mockFocused, goBack: mockGoBack };
const mockWalletContext = {};
const mockChainContext = {};
const ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const HOTKEY = '5D4oo3Z5VFUJtFWcK9wtfPqkGnzVubSFMnWnMKUVkDxsrWSj';
const mockFee = { totalRao: 1n, wrapperRao: 0n, components: [] };
const mockBasket = { summary: { holdings: [] }, queue: [], deferredRows: 0 };
/** The share of a buy that comes back, as `basketCoverage` reads it at each call. */
let mockCoverage = { num: 1n, den: 1n };
const mockBuyer = { balances: {}, existentialDepositRao: 1n, chainMinimumRao: 1n };
const mockWallet = {
    address: ADDRESS,
    activeWallet: { id: 'local-a', source: 'local' },
    isConnected: true,
};
const mockChain = {
    isConnected: true,
    getBasketBuyCheck: mockCheck,
    getAccountBalancesRaoStrict: jest.fn(async () => ({})),
    getExistentialDepositRao: jest.fn(async () => 1n),
    getMinStakeRao: jest.fn(async () => 1n),
    getBlockInfo: jest.fn(async () => ({ blockNumber: 100 })),
};
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
    useContext: (context: unknown) => (context === mockWalletContext ? mockWallet : mockChain),
}));
jest.mock('react-native', () => ({
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    Pressable: 'Pressable',
    ScrollView: 'Scroll',
    Text: 'Text',
    TextInput: 'Input',
    View: 'View',
    StyleSheet: { create: (s: unknown) => s },
    useWindowDimensions: () => ({ fontScale: 1 }),
}));
// Its words are `ownKeyRefusal`'s, pinned in wallet-store-signer.test.ts.
jest.mock('@/src/lib/signer-descriptor', () => ({
    ownKeyRefusal: (_wallet: unknown, watchOnly: string) => watchOnly,
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: { hotkey: HOTKEY, validatorName: 'Test validator' } }),
    useIsFocused: () => mockFocused,
    usePreventRemove: (blocked: boolean) => {
        mockPrevented = blocked;
    },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('@/src/contexts/WalletContext', () => ({ WalletContext: mockWalletContext }));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: mockChainContext }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({
        profile: { relay: null },
        generation: mockGeneration,
    }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/contexts/AppModeContext', () => ({ useAppMode: () => ({ mode: 'advanced' }) }));
jest.mock('@/src/contexts/MevPreferenceContext', () => ({
    useMevPreference: () => ({ preference: { mode: 'direct' } }),
}));
const mockLedgerCancel = jest.fn();
jest.mock('@/src/hooks/useLedgerTransaction', () => ({
    useLedgerTransaction: () => ({
        begin: () => undefined,
        cancel: mockLedgerCancel,
        progress: null,
    }),
}));
jest.mock('@/src/hooks/useExecutorDependencies', () => ({ useExecutorDependencies: () => ({}) }));
jest.mock('@/src/contexts/PortfolioContext', () => ({
    usePortfolio: () => ({ refresh: jest.fn() }),
}));
jest.mock('@/src/contexts/PendingTransactionsContext', () => ({
    usePendingTransactions: () => ({ record: jest.fn(), remove: jest.fn() }),
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivity: () => ({
        beginTransaction: () => Symbol('basket'),
        updateTransaction: jest.fn(),
        finishTransaction: jest.fn(),
    }),
}));
jest.mock('@/src/lib/staking-executor', () => ({
    executePreparedStakingTransaction: (...args: unknown[]) => mockExecute(...args),
}));
jest.mock('@/src/lib/basket-buy-outcome', () => ({
    basketBuyOutcome: ({ outcome }: any) => ({ outcome, settled: true, unresolved: false }),
}));
jest.mock('@/src/lib/background-hold', () => ({ holdBackgroundExecution: () => () => {} }));
jest.mock('@/src/hooks/useMevSetup', () => ({ useMevSetup: () => ({ support: {} }) }));
jest.mock('@/src/hooks/useRelayFunding', () => ({
    useRelayFunding: () => ({ funding: { status: 'known', wrapperFeeRao: 0n } }),
}));
jest.mock('@/src/hooks/useTaoUsdEntry', () => ({
    useTaoUsdEntry: () => ({ usdMode: false, fiat: { name: 'US dollars' } }),
}));
jest.mock('@/src/lib/swap/usd-mode', () => ({ sideUsdRate: () => null }));
jest.mock('@/src/hooks/useUsdAmountEntry', () => ({
    useUsdAmountEntry: ({ tokenValue, setTokenValue }: any) => ({
        value: tokenValue,
        change: setTokenValue,
    }),
}));
jest.mock('@/src/hooks/useKeyedEstimate', () => ({
    useKeyedEstimate: ({ key, label, enabled }: any) => (
        mockEstimateReads({ key, label, enabled }),
        {
            isCurrent: enabled,
            loading: false,
            value: label.endsWith('check')
                ? mockBasket
                : label.endsWith('balance')
                  ? mockBuyer
                  : mockFee,
        }
    ),
}));
jest.mock('@/src/lib/swap/mev-mode', () => ({
    resolvePreferredMevMode: () => 'direct',
    applyRelayFunding: () => ({ mode: 'direct', gate: 'none' }),
    isMevModeSupported: () => true,
}));
jest.mock('@/src/lib/swap/fee', () => ({ estimateFeeForMode: async () => mockFee }));
jest.mock('@/src/lib/fee-breakdown', () => ({
    resolveFeeBreakdownState: () => 'ready',
    feeBreakdownValue: () => '0.0001 τ',
}));
jest.mock('@/src/lib/basket-buy', () => ({
    ...jest.requireActual('@/src/lib/basket-buy'),
    buyAdmission: () => ({ block: null }),
    buyMinimumRao: () => 1n,
    buyMaximumForMode: () => 10_000_000_000n,
    basketCoverage: () => mockCoverage,
}));
jest.mock('@/src/lib/pending-transactions', () => ({
    AccountSettlingError: class extends Error {},
    SignatureCheckFailedError: class extends Error {},
    CHECKING_ON_CHAIN: 'Checking on chain…',
    settlingSentence: (_blocks: number | null, whose: string) =>
        `The last transaction from ${whose} is still being checked on chain.`,
    assertAccountCanSign: jest.fn(),
    readPendingTransactions: async () => [],
}));
jest.mock('@/src/lib/routed-signing', () => ({ assertAccountFree: jest.fn() }));
const mockAccountHold = {
    busy: false as boolean,
    blocks: null as number | null,
    address: null as string | null,
    known: true,
    answered: 1,
    refresh: jest.fn(),
};
jest.mock('@/src/hooks/usePendingJournal', () => ({ useAccountBusy: () => mockAccountHold }));
jest.mock('@/src/lib/sentry-utils', () => ({ captureError: jest.fn() }));
jest.mock('@/src/lib/wallet-trade-capability', () => ({
    ...jest.requireActual('@/src/lib/wallet-trade-capability'),
    resolveWalletTradeCapability: () => mockCapability,
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { background: { primary: 'ground' } } }),
    getModeLayout: () => ({ sectionGap: 20 }),
    spacing: { md: 12, lg: 20 },
    swipeTrackHeight: () => 52,
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/ConnectWalletPrompt', () => ({
    ConnectWalletPrompt: 'ConnectWalletPrompt',
}));
jest.mock('@/src/components/AccountHeaderRow', () => ({ AccountHeaderRow: 'AccountPicker' }));
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({ openAccountSheet: mockOpenAccounts }),
}));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/SwipeToConfirm', () => ({ SwipeToConfirm: 'Swipe' }));
jest.mock('@/src/components/swap/SwapAmountCard', () => ({ SwapAmountCard: 'Amount' }));
jest.mock('@/src/components/swap/DetailsGroup', () => ({ DetailsRow: 'Detail' }));
jest.mock('@/src/components/ui/AmountShares', () => ({ AmountShares: 'Shares' }));
jest.mock('@/src/components/ui/AmountSlot', () => ({
    AmountFaultPill: 'Fault',
    resolveAmountSlot: () => 'slider',
}));
jest.mock('@/src/components/ui/NumericKeypad', () => ({ NumericKeypad: 'Keypad' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/ui/CommandCapsule', () => ({ CommandCapsule: 'Capsule' }));
const { BasketBuyScreen } = require('../BasketBuyScreen');
function find(type: string, root = mockHarness.output): any {
    if (!root) return undefined;
    if (Array.isArray(root)) return root.map(n => find(type, n)).find(Boolean);
    return root.type === type ? root.props : find(type, root.props?.children ?? null);
}
function deferred() {
    let resolve!: (v: any) => void;
    const promise = new Promise(res => {
        resolve = res;
    });
    return { promise, resolve };
}
beforeEach(() => {
    Object.assign(mockAccountHold, { busy: false, blocks: null, address: null, known: true });
    jest.clearAllMocks();
    mockCapability = 'ready';
    mockWallet.address = ADDRESS;
    mockWallet.activeWallet.id = 'local-a';
    mockGeneration = 1;
    mockFocused = true;
    mockPrevented = false;
    mockCoverage = { num: 1n, den: 1n };
    mockCheck.mockReset().mockResolvedValue(mockBasket);
    mockExecute.mockReset();
    mockHarness = new ReactHookHarness();
    mockHarness.render(BasketBuyScreen);
    find('Amount').onChangeValue('1');
    mockHarness.render();
});
afterEach(() => mockHarness.unmount());

describe('Basket buy page lifecycle', () => {
    it('opens the shared account switcher beneath the header', () => {
        expect(mockHarness.output.props.children[2].props.children.type).toBe('AccountPicker');
        // The account signs here: the header draws a Ledger’s state in its badge.
        expect(find('AccountPicker').signing).toBe(true);
        find('AccountPicker').onPress();
        expect(mockOpenAccounts).toHaveBeenCalledWith({ view: 'switcher' });
    });
    it.each(['connect', 'reconnect'])(
        'offers the shared account prompt instead of the slot while %s',
        capability => {
            mockCapability = capability;
            mockHarness.render();
            expect(find('ConnectWalletPrompt')).toBeDefined();
            expect(find('Swipe')).toBeUndefined();
            expect(find('Fault')).toBeUndefined();
            expect(find('Shares')).toBeUndefined();
        }
    );
    it('names the missing account on the slider while the account in view cannot buy, as Swap and Send do', () => {
        const { ACCOUNT_NEEDED_LABEL } = jest.requireActual('@/src/lib/connect-wallet-prompt');
        mockCapability = 'routed';
        mockHarness.render();
        expect(find('Swipe')).toMatchObject({
            slideLabel: ACCOUNT_NEEDED_LABEL,
            labelTone: 'error',
            disabled: true,
        });
        expect(find('ConnectWalletPrompt')).toBeUndefined();
    });
    it('invalidates the gesture and rereads balance, fee and basket for the selected account', () => {
        const token = find('Swipe').resetToken;
        mockEstimateReads.mockClear();
        mockWallet.address = HOTKEY;
        mockHarness.render();
        expect(find('Swipe').resetToken).not.toBe(token);
        for (const label of ['BasketBuy check', 'BasketBuy balance', 'BasketBuy fee']) {
            const reads = mockEstimateReads.mock.calls
                .map(([read]) => read)
                .filter(read => read.label === label);
            expect(reads.length).toBeGreaterThan(0);
            for (const read of reads) {
                expect(read.key.split(':')[1]).toBe(HOTKEY);
            }
        }
    });

    it('blocks route removal through preflight and submit, then returns only after success', async () => {
        const preflight = deferred(),
            submission = deferred();
        mockCheck.mockReturnValue(preflight.promise);
        mockExecute.mockReturnValue(submission.promise);
        find('Swipe').onConfirm();
        mockHarness.render();
        expect(mockPrevented).toBe(true);
        expect(find('AccountPicker').disabled).toBe(true);
        find('AccountPicker').onPress();
        expect(mockOpenAccounts).not.toHaveBeenCalled();
        expect(mockGoBack).not.toHaveBeenCalled();
        preflight.resolve(mockBasket);
        await mockHarness.flush();
        expect(mockExecute).toHaveBeenCalledWith(
            expect.objectContaining({
                address: ADDRESS,
                method: expect.objectContaining({
                    args: expect.objectContaining({ amount_staked: '1000000000' }),
                }),
            }),
            expect.any(Object)
        );
        expect(mockPrevented).toBe(true);
        submission.resolve({ status: 'bought' });
        await mockHarness.flush();
        expect(mockPrevented).toBe(false);
        expect(mockGoBack).toHaveBeenCalledTimes(1);
    });
    it.each(['failed', 'unknown'])(
        'keeps the page and entered amount after %s outcome',
        async status => {
            mockExecute.mockResolvedValue({ status, message: 'Outcome message' });
            find('Swipe').onConfirm();
            await mockHarness.flush();
            expect(mockGoBack).not.toHaveBeenCalled();
            expect(find('Amount').value).toBe('1');
            if (status === 'failed') {
                // A failure is the slider's red word; the line above stays the basket's.
                expect(find('Notice').text).not.toBe('Outcome message');
                expect(find('Swipe').slideLabel).toBe('Buy failed');
                expect(find('Swipe').labelTone).toBe('error');
            } else {
                // It may still land: the slider waits for the chain, shut, and says so.
                // What may still have landed is the line above, over the chain's wait.
                expect(find('Notice').text).toBe('Outcome message');
                expect(find('Swipe').slideLabel).toBe('Checking on chain…');
                expect(find('Swipe').disabled).toBe(true);
                expect(mockAccountHold.refresh).toHaveBeenCalled();
            }
            expect(mockPrevented).toBe(false);
        }
    );
    it.each(['account', 'wallet', 'network'])(
        'does not submit a stale review when the %s changes during preflight',
        async scope => {
            const preflight = deferred();
            mockCheck.mockReturnValue(preflight.promise);
            find('Swipe').onConfirm();
            mockHarness.render();
            const token = find('Swipe').resetToken;
            if (scope === 'account') mockWallet.address = HOTKEY;
            if (scope === 'wallet') mockWallet.activeWallet.id = 'local-b';
            if (scope === 'network') mockGeneration += 1;
            mockHarness.render();
            expect(find('Swipe').resetToken).not.toBe(token);
            preflight.resolve(mockBasket);
            await mockHarness.flush();
            expect(mockExecute).not.toHaveBeenCalled();
            expect(mockGoBack).not.toHaveBeenCalled();
            expect(mockPrevented).toBe(false);
            expect(find('Amount').value).toBe('1');
        }
    );
    it.each([
        ['stops', { num: 972n, den: 1_000n }, false],
        ['signs', { num: 973n, den: 1_000n }, true],
    ])(
        '%s when the share read before signing moved against the one shown',
        async (_verdict, fresh, signs) => {
            // Shown 98.2%: 99% of it is 97.218%. Below that the person signs nothing.
            mockCoverage = { num: 982n, den: 1_000n };
            mockHarness.unmount();
            mockHarness = new ReactHookHarness();
            mockHarness.render(BasketBuyScreen);
            find('Amount').onChangeValue('1');
            mockHarness.render();
            const preflight = deferred();
            mockCheck.mockReturnValue(preflight.promise);
            mockExecute.mockResolvedValue({ status: 'bought' });
            const checkKey = () =>
                mockEstimateReads.mock.calls
                    .map(([read]) => read)
                    .filter(read => read.label === 'BasketBuy check')
                    .at(-1)?.key;
            const keyBefore = checkKey();
            find('Swipe').onConfirm();
            mockCoverage = fresh;
            preflight.resolve(mockBasket);
            await mockHarness.flush();
            mockHarness.render();
            if (signs) {
                expect(mockExecute).toHaveBeenCalledTimes(1);
            } else {
                // Nothing is signed; the page reads the basket again (a new read key) to show
                // the share as it is now.
                expect(mockExecute).not.toHaveBeenCalled();
                expect(checkKey()).not.toBe(keyBefore);
            }
        }
    );
    it('cannot start a buy from an unfocused page', async () => {
        mockFocused = false;
        mockHarness.render();
        find('Swipe').onConfirm();
        await mockHarness.flush();
        expect(mockCheck).not.toHaveBeenCalled();
        expect(mockExecute).not.toHaveBeenCalled();
    });
    it('does not sign after leaving during preflight', async () => {
        const preflight = deferred();
        mockCheck.mockReturnValue(preflight.promise);
        find('Swipe').onConfirm();
        mockFocused = false;
        mockHarness.unmount();
        preflight.resolve(mockBasket);
        await new Promise(resolve => setImmediate(resolve));
        expect(mockExecute).not.toHaveBeenCalled();
        expect(mockGoBack).not.toHaveBeenCalled();
    });
});
