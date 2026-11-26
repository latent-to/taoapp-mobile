import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { raoToTaoString } from '@/src/lib/swap/amount';
let mockHarness: ReactHookHarness<any>;
let mockFocused = true;
let mockPrevented = false;
const mockGoBack = jest.fn();
const mockOpenAccounts = jest.fn();
const mockEstimateReads = jest.fn();
const mockSubmit = jest.fn();
const mockCancelLedger = jest.fn();
let mockCapability = 'ready';
let mockProfile = 'standard';
let mockReach = 'none';
// How the transfer would go through a route, when it does: the plan the page is shown and
// the most that route lets the account send.
let mockRoute: {
    signs: boolean;
    face: { kind: string; icon?: boolean; reason?: string | null };
    settling: boolean;
    shown: unknown;
    result?: unknown;
    maxRao: bigint | null;
} = {
    signs: false,
    face: { kind: 'slider', icon: false },
    settling: false,
    shown: null,
    maxRao: null,
};
const mockNavigate = jest.fn();
const mockSetParams = jest.fn();
let mockRouteParams: { picked?: readonly string[] } | undefined;
// The stack's events as the page listens to them: `transitionEnd`, `beforeRemove`.
const mockListeners = new Map<string, (event: any) => void>();
let mockKeyboardUp = false;
const mockPlatform = { OS: 'ios' };
const mockKeyboardListeners = new Map<string, () => void>();
const mockDismiss = jest.fn(() => {
    mockKeyboardUp = false;
});
const mockNavigation = {
    isFocused: () => mockFocused,
    goBack: mockGoBack,
    navigate: mockNavigate,
    setParams: mockSetParams,
    addListener: (name: string, listener: (event: any) => void) => {
        mockListeners.set(name, listener);
        return () => mockListeners.delete(name);
    },
};
const mockWalletContext = {};
const mockChainContext = {};
const SENDER = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER = '5D4oo3Z5VFUJtFWcK9wtfPqkGnzVubSFMnWnMKUVkDxsrWSj';
const RECIPIENT = '5FRYKhbmfXPDoHdUUDMx27E3HuMvAzwjzFMMq3rNurUhAyS9';
// An account holding more than a JS number can count to the rao.
const WHALE = '5HGjWAeFDfFCWPsjFQdVV2Msvz2XtMktvgocEZcCj68kUMaw';
const TAO = 1_000_000_000n;
const ED = 500n;
const FEE = 1_000n;
// What each account holds free: the most it can send is that, less the deposit and the fee.
const freeOf = (address: string) =>
    address === SENDER
        ? 10n * TAO
        : address === OTHER
          ? 4n * TAO
          : address === WHALE
            ? 9_000_000n * TAO
            : 0n;
const maxOf = (address: string) => freeOf(address) - ED - FEE;
const mockWallet = {
    address: SENDER,
    activeWallet: { id: 'local-a', source: 'local', label: 'A' },
    wallets: [],
    isConnected: true,
};
const mockChain = { isConnected: true, buildTransferMethod: () => ({}) };
let mockPortfolio = {
    unstakedRao: 10n * TAO,
    liveBalanceStatus: 'ready' as 'ready' | 'loading' | 'unavailable',
    refresh: jest.fn(),
    hasVisibleWalletSnapshot: true,
    snapshotAddress: SENDER,
};
let mockWindow = { width: 390, height: 844 };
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
    Keyboard: {
        dismiss: () => mockDismiss(),
        isVisible: () => mockKeyboardUp,
        addListener: (name: string, listener: () => void) => {
            mockKeyboardListeners.set(name, listener);
            return { remove: () => mockKeyboardListeners.delete(name) };
        },
    },
    Platform: mockPlatform,
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    ScrollView: 'Scroll',
    Text: 'Text',
    TextInput: 'Input',
    View: 'View',
    StyleSheet: { create: (s: unknown) => s },
    useWindowDimensions: () => ({ fontScale: 1, ...mockWindow }),
}));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useIsFocused: () => mockFocused,
    useRoute: () => ({ params: mockRouteParams }),
    usePreventRemove: (blocked: boolean) => {
        mockPrevented = blocked;
    },
}));
jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('@/src/contexts/WalletContext', () => ({ WalletContext: mockWalletContext }));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: mockChainContext }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ profile: { id: 'finney', capabilities: {} }, generation: 1 }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => mockPortfolio }));
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({ openAccountSheet: mockOpenAccounts }),
}));
jest.mock('@/src/backendless/features', () => ({
    endpointBlocksSend: () => false,
    noAccessLabelOf: () => null,
}));
jest.mock('@/src/lib/account-label', () => ({ accountLabelOf: () => (a: string) => a }));
jest.mock('@/src/lib/signer-descriptor', () => ({ signerDescriptorOf: () => null }));
jest.mock('@/src/lib/wallet-trade-capability', () => ({
    getTransactionSigningProfile: () => mockProfile,
    resolveWalletTradeCapability: () => mockCapability,
}));
jest.mock('@/src/types/ledger', () => ({
    ledgerProgressLabel: () => undefined,
    ReviewMovedError: class extends Error {},
}));
jest.mock('@/src/types/wallet', () => ({ isInAppSource: () => true }));
jest.mock('@/src/lib/pending-transactions', () => ({
    AccountSettlingError: class extends Error {},
    SignatureCheckFailedError: class extends Error {},
    CHECKING_ON_CHAIN: 'Checking on chain…',
    settlingSentence: (blocks: number | null, whose: string) =>
        `The last transaction from ${whose} is still being checked on chain.${blocks === null ? ' Try again shortly.' : ''}`,
}));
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
jest.mock('@/src/lib/signer-declined', () => ({ isSignerDeclined: () => false }));
jest.mock('@/src/lib/transaction-copy', () => ({
    ...jest.requireActual('@/src/lib/transaction-copy'),
    transactionStepLabel: () => 'Sending…',
}));
jest.mock('@/src/lib/account-choices', () => ({
    accountChoices: (_purpose: string, wallets: { address: string }[], exclude: string[] = []) =>
        wallets.filter(wallet => !exclude.includes(wallet.address)),
}));
jest.mock('@/src/lib/address-format', () => ({
    isSameAccount: (a: string, b: string) => a === b,
    SS58_ADDRESS_LENGTH: 48,
    truncateAddress: (a: string) => a,
}));
jest.mock('@/src/lib/subtensor-ws-client', () => ({
    isValidSubstrateAddress: (a: string) => a.length === 48 && a.startsWith('5'),
}));
jest.mock('@/src/lib/fee-breakdown', () => ({
    resolveFeeBreakdownState: () => 'ready',
}));
// Dollars per τ while a test offers them; none otherwise.
let mockTaoUsdRate: { n: bigint; d: bigint } | null = null;
jest.mock('@/src/lib/swap/usd-mode', () => ({
    sideUsdRate: () => mockTaoUsdRate,
    headerFreeBalanceText: () => '10 τ',
    fiatEstimateText: (value: string) => (value === '' ? null : `≈ $${value}0`),
}));
jest.mock('@/src/hooks/useSendTransaction', () => ({
    TransferConditionsChangedError: class extends Error {},
    useSendTransaction: () => ({
        submitTransfer: (...args: unknown[]) => mockSubmit(...args),
        submitRoutedTransfer: jest.fn(),
        cancelLedger: mockCancelLedger,
        ledgerProgress: null,
    }),
}));
jest.mock('@/src/hooks/useSigningRouteReach', () => ({ useSigningRouteReach: () => mockReach }));
jest.mock('@/src/hooks/useSigningRoute', () => ({
    useSigningRoute: () => ({
        selectedKey: null,
        chosenHops: null,
        result: 'result' in mockRoute ? mockRoute.result : mockRoute.shown,
        shown: mockRoute.shown,
        face: mockRoute.face,
        settling: mockRoute.settling,
        repeatable: false,
        retryable: false,
        failed: false,
        intent: null,
        fold: null,
        routes: [],
        retry: jest.fn(),
    }),
}));
jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));
jest.mock('@/src/lib/signing-route', () => ({
    routeAmountWaits: jest.requireActual('@/src/lib/signing-route').routeAmountWaits,
    routedRefusalSentence: () => '',
    routedRefusalWord: () => 'Route refused',
    signingRouteKey: (hops: unknown[]) => JSON.stringify(hops),
    routeAmountLimitRao: () => null,
    routedSpendLimit: ({ plan }: { plan: { costs: unknown } | null }) => ({
        costs: plan?.costs,
        spendMaxRao: plan?.costs ? mockRoute.maxRao : null,
        maxRao: plan?.costs ? mockRoute.maxRao : null,
    }),
    routedRefusalOf: () => null,
    shortOnAccount: () => false,
    signsThroughRoute: () => mockRoute.signs,
}));
jest.mock('@/src/lib/send-details', () => ({ sendRouteDetails: () => null }));
jest.mock('@/src/lib/proxy-relations', () => ({ publicKeyOf: (a: string) => a }));
let mockUsdAvailable = false;
let mockUsdMode = false;
let mockUsdFresh = false;
let mockAmountEntryArgs: any = null;
const mockChangeUsdMode = jest.fn();
jest.mock('@/src/hooks/useTaoUsdEntry', () => ({
    useTaoUsdEntry: () => ({
        usdMode: mockUsdMode,
        usdAvailable: mockUsdAvailable,
        fresh: mockUsdFresh,
        taoUsdPrice: mockTaoUsdRate === null ? 0 : 400,
        fx: null,
        fiat: { name: 'US dollars', symbol: '$', minorUnits: 2 },
        changeUsdMode: mockChangeUsdMode,
    }),
}));
jest.mock('@/src/hooks/useUsdAmountEntry', () => ({
    useUsdAmountEntry: (args: any) => {
        mockAmountEntryArgs = args;
        return mockAmountEntry(args);
    },
}));
const mockAmountEntry = ({ tokenValue, setTokenValue }: any) => ({
    value: tokenValue,
    change: setTokenValue,
    fill: (value: string) => setTokenValue(value),
    applyKey: (key: string) => setTokenValue(tokenValue + key),
    resetDraft: () => {},
    equivalent: '',
});
// Each read answers at once for the account its key names, as a current read does.
jest.mock('@/src/hooks/useKeyedEstimate', () => ({
    useKeyedEstimate: ({ key, label, enabled }: any) => {
        mockEstimateReads({ key, label, enabled });
        const account = key.split(':')[1];
        return {
            isCurrent: enabled,
            loading: false,
            retry: jest.fn(),
            value: label.endsWith('balance')
                ? {
                      balances: { free: freeOf(account), reserved: 0n, frozen: 0n },
                      existentialDepositRao: ED,
                  }
                : label.endsWith('fee')
                  ? FEE
                  : 10n * TAO,
        };
    },
}));
jest.mock('@/src/hooks/useModeLayout', () => ({ useModeLayout: () => ({ sectionGap: 20 }) }));
jest.mock('@/src/hooks/useAccountGroundTint', () => ({ useAccountGroundTint: () => 'tint' }));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({ colors: { background: { primary: 'ground' } } }),
    spacing: { sm: 8, md: 12, lg: 20 },
    swipeTrackHeight: () => 52,
    textStyles: () => ({ label: {} }),
    amountFigures: {},
    chromeMaxFontMultiplier: 1.2,
    figureFitProps: {},
    appLayout: { screenPadding: 12 },
    componentSizes: { sheet: { heightShare: 0.85 } },
}));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'Header' }));
jest.mock('@/src/screens/ActivityScreen', () => ({ ActivityPage: 'ActivityPage' }));
jest.mock('@/src/components/ui/TwoPane', () => ({ TwoPane: 'TwoPane' }));
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => mockWindow)
);
jest.mock('@/src/components/ui/CurrencyToggleButton', () => ({
    CurrencyToggleButton: 'CurrencyToggle',
}));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/FieldLabel', () => ({ FieldLabel: 'FieldLabel' }));
jest.mock('@/src/components/AccountHeaderRow', () => ({ AccountHeaderRow: 'AccountPicker' }));
jest.mock('@/src/components/AccountAddressField', () => ({ AccountAddressField: 'Recipient' }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'Sheet' }));
jest.mock('@/src/components/QRScanner', () => ({ QRScanner: 'Scanner' }));
jest.mock('@/src/components/SwipeToConfirm', () => ({ SwipeToConfirm: 'Swipe' }));
jest.mock('@/src/components/ConnectWalletPrompt', () => ({
    ConnectWalletPrompt: 'ConnectWalletPrompt',
}));
jest.mock('@/src/components/swap/SwapAmountCard', () => ({ SwapAmountCard: 'Amount' }));
jest.mock('@/src/components/send/SendTransactionDetails', () => ({
    SendTransactionDetails: 'Details',
}));
jest.mock('@/src/components/ui/AmountShares', () => ({ AmountShares: 'Shares' }));
jest.mock('@/src/components/ui/AmountSlot', () => ({
    AmountFaultPill: 'Fault',
    resolveAmountSlot: jest.requireActual('@/src/components/ui/AmountSlot').resolveAmountSlot,
}));
jest.mock('@/src/components/ui/NumericKeypad', () => ({ NumericKeypad: 'Keypad' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'Notice' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'Button' }));
jest.mock('@/src/components/ui/SheetTitle', () => ({ SheetTitle: 'SheetTitle' }));
jest.mock('@/src/components/proxy/RouteChooserSheet', () => ({
    RouteChooserSheet: 'RouteChooserSheet',
}));
jest.mock('@/src/components/proxy/RouteChooserBody', () => ({
    RouteChooserBody: 'RouteChooserBody',
}));
jest.mock('@/src/components/proxy/RouteChooserFooter', () => ({
    RouteChooserFooter: 'RouteChooserFooter',
}));
jest.mock('@/src/hooks/useRouteDraft', () => ({
    useRouteDraft: () => mockRouteDraft,
    walletByKey: () => () => null,
    thresholdByKey: () => () => null,
    accountKindByKey: () => () => 'account',
}));
jest.mock('@/src/hooks/useProxyMarks', () => ({ useProxyMarks: () => () => null }));
jest.mock('@/src/hooks/useRouteUse', () => ({
    useRouteUse: () => (result: unknown, pick: (result: unknown) => void) => pick(result),
    signingPick: () => () => undefined,
}));
const mockRouteDraft = { ready: true, back: () => false, result: jest.fn(() => null) };
const { SendScreen } = require('../SendScreen');
/** The page as a phone draws it: the form, the list side of its two-pane frame. */
const page = (root: any) => (root?.type === 'TwoPane' ? root.props.list : root);
function find(type: string, root = page(mockHarness.output)): any {
    if (!root) return undefined;
    if (Array.isArray(root)) return root.map(n => find(type, n)).find(Boolean);
    return root.type === type ? root.props : find(type, root.props?.children ?? null);
}
function findAll(type: string, root = page(mockHarness.output), out: any[] = []): any[] {
    if (!root) return out;
    if (Array.isArray(root)) {
        root.forEach(n => findAll(type, n, out));
        return out;
    }
    if (root.type === type) out.push(root.props);
    return findAll(type, root.props?.children ?? null, out);
}
function deferred() {
    let resolve!: (v: any) => void;
    const promise = new Promise(res => {
        resolve = res;
    });
    return { promise, resolve };
}
/** MAX, as the page offers it: the last of the shares over the pad, the amount empty. */
function fillMax() {
    find('Amount').onChangeValue('');
    mockHarness.render();
    find('Shares').onFill(100);
    mockHarness.render();
}
function switchTo(address: string, id: string) {
    mockWallet.address = address;
    mockWallet.activeWallet.id = id;
    mockPortfolio = { ...mockPortfolio, unstakedRao: freeOf(address), snapshotAddress: address };
    mockHarness.render();
}
beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(mockAccountHold, { busy: false, blocks: null, address: null, known: true });
    mockUsdAvailable = false;
    mockUsdMode = false;
    mockUsdFresh = false;
    mockTaoUsdRate = null;
    mockWallet.address = SENDER;
    mockWallet.activeWallet.id = 'local-a';
    mockWallet.wallets = [];
    mockListeners.clear();
    mockKeyboardListeners.clear();
    mockKeyboardUp = false;
    mockPlatform.OS = 'ios';
    mockPortfolio = {
        unstakedRao: 10n * TAO,
        liveBalanceStatus: 'ready',
        refresh: jest.fn(),
        hasVisibleWalletSnapshot: true,
        snapshotAddress: SENDER,
    };
    mockFocused = true;
    mockPrevented = false;
    mockRouteParams = undefined;
    mockCapability = 'ready';
    mockProfile = 'standard';
    mockReach = 'none';
    mockRoute = {
        signs: false,
        face: { kind: 'slider', icon: false },
        settling: false,
        shown: null,
        maxRao: null,
    };
    mockSubmit.mockReset().mockResolvedValue(undefined);
    mockHarness = new ReactHookHarness();
    mockHarness.render(SendScreen);
    find('Recipient').onChangeText(RECIPIENT);
    find('Amount').onChangeValue('1');
    mockHarness.render();
});
afterEach(() => mockHarness.unmount());

describe('Send page lifecycle', () => {
    it('opens the shared account switcher beneath the header, with the free balance', () => {
        expect(find('Header').title).toBe('Send');
        expect(find('AccountPicker').balance).toBe('10 τ');
        // The account signs here: the header draws a Ledger’s state in its badge.
        expect(find('AccountPicker').signing).toBe(true);
        find('AccountPicker').onPress();
        expect(mockOpenAccounts).toHaveBeenCalledWith({ view: 'switcher' });
    });

    it('keeps every figure of the transfer behind its details row, none on the page', () => {
        const details = find('Details');
        expect(details).toMatchObject({
            state: 'ready',
            sender: SENDER,
            recipient: RECIPIENT,
            amountRao: TAO,
            route: null,
        });
        expect(details.feeRao).not.toBeNull();
        expect(find('Cost')).toBeUndefined();
        expect(find('Detail')).toBeUndefined();
    });

    it('keeps the pad on the page, with the shares over it until an amount is typed', () => {
        find('Amount').onChangeValue('');
        mockHarness.render();
        expect(find('Keypad')).toBeDefined();
        expect(find('Shares')).toBeDefined();
        expect(find('Swipe')).toBeUndefined();
        find('Keypad').onKey('2');
        mockHarness.render();
        expect(find('Amount').value).toBe('2');
        expect(find('Swipe')).toBeDefined();
    });

    it('reads balance, fee and gesture again for another account, keeping the form', () => {
        const token = find('Swipe').resetToken;
        mockEstimateReads.mockClear();
        switchTo(OTHER, 'local-b');
        expect(find('Swipe').resetToken).not.toBe(token);
        for (const label of ['SendScreen balance', 'SendScreen fee']) {
            const reads = mockEstimateReads.mock.calls
                .map(([read]) => read)
                .filter(read => read.label === label);
            expect(reads.length).toBeGreaterThan(0);
            for (const read of reads) expect(read.key).toContain(OTHER);
        }
        expect(find('Recipient').value).toBe(RECIPIENT);
        expect(find('Amount').value).toBe('1');
    });

    it('takes MAX again from the next account’s maximum, to the rao', async () => {
        fillMax();
        expect(find('Amount').value).toBe(raoToTaoString(maxOf(SENDER)));
        switchTo(OTHER, 'local-b');
        await mockHarness.flush();
        expect(find('Amount').value).toBe(raoToTaoString(maxOf(OTHER)));
    });

    it('leaves a figure typed by hand as typed, and judges it against the new account', async () => {
        fillMax();
        find('Amount').onChangeValue('9');
        switchTo(OTHER, 'local-b');
        await mockHarness.flush();
        expect(find('Amount').value).toBe('9');
        expect(find('Amount').error).toBe(true);
        expect(find('Fault')).toBeDefined();
    });

    it('blocks leaving while the transfer is in the air, then goes back only after it', async () => {
        const submission = deferred();
        mockSubmit.mockReturnValue(submission.promise);
        find('Swipe').onConfirm();
        await mockHarness.flush();
        expect(mockPrevented).toBe(true);
        expect(find('AccountPicker').disabled).toBe(true);
        expect(mockGoBack).not.toHaveBeenCalled();
        expect(mockSubmit).toHaveBeenCalledWith(
            expect.objectContaining({ recipientAddress: RECIPIENT, amountRao: TAO })
        );
        submission.resolve(undefined);
        await mockHarness.flush();
        expect(mockPrevented).toBe(false);
        expect(mockGoBack).toHaveBeenCalledTimes(1);
    });

    it('cannot start a transfer from an unfocused page', async () => {
        mockFocused = false;
        mockHarness.render();
        find('Swipe').onConfirm();
        await mockHarness.flush();
        expect(mockSubmit).not.toHaveBeenCalled();
    });

    it('keeps a transfer going under a page pushed over it, and goes back once in view', async () => {
        const submission = deferred();
        mockSubmit.mockReturnValue(submission.promise);
        find('Swipe').onConfirm();
        await mockHarness.flush();
        // A notification opened mid-transfer pushes a page over Send.
        mockFocused = false;
        mockHarness.render();
        expect(mockCancelLedger).not.toHaveBeenCalled();
        expect(mockPrevented).toBe(true);
        submission.resolve(undefined);
        await mockHarness.flush();
        expect(mockGoBack).not.toHaveBeenCalled();
        mockFocused = true;
        mockHarness.render();
        expect(mockGoBack).toHaveBeenCalledTimes(1);
    });

    it('gives up what it waits on when the page is left, and does not go back for it', async () => {
        const submission = deferred();
        mockSubmit.mockReturnValue(submission.promise);
        find('Swipe').onConfirm();
        await mockHarness.flush();
        mockHarness.unmount();
        expect(mockCancelLedger).toHaveBeenCalled();
        submission.resolve(undefined);
        await new Promise(resolve => setImmediate(resolve));
        expect(mockGoBack).not.toHaveBeenCalled();
    });

    it('sends nothing while a share is still to be taken from the new account', async () => {
        // A quarter of A's maximum fits B too: the slider would be ready on the old figure.
        find('Amount').onChangeValue('');
        mockHarness.render();
        find('Shares').onFill(25);
        mockHarness.render();
        mockReach = 'unknown';
        switchTo(OTHER, 'local-b');
        await mockHarness.flush();
        expect(find('Swipe').disabled).toBe(true);
        find('Swipe').onConfirm();
        await mockHarness.flush();
        expect(mockSubmit).not.toHaveBeenCalled();
    });

    it('keeps the pad in its place while a transfer is in the air, out of reach', async () => {
        const submission = deferred();
        mockSubmit.mockReturnValue(submission.promise);
        find('Swipe').onConfirm();
        await mockHarness.flush();
        expect(find('Keypad')).toBeDefined();
        submission.resolve(undefined);
        await mockHarness.flush();
    });

    it('waits for how the new account sends before taking MAX from its maximum', async () => {
        fillMax();
        // The new account's reach is still being read: the direct figure is not its maximum.
        mockReach = 'unknown';
        switchTo(OTHER, 'local-b');
        await mockHarness.flush();
        expect(find('Amount').value).toBe(raoToTaoString(maxOf(SENDER)));
        // It sends through a route, whose costs leave it less.
        mockReach = 'routes';
        mockRoute = {
            ...mockRoute,
            signs: true,
            shown: {
                ok: true,
                plan: {
                    costs: { byAccount: new Map(), lines: [], warnings: [] },
                    route: { stages: [{ kind: 'direct' }] },
                    leaf: { source: 'local' },
                    profile: 'standard',
                },
            },
            maxRao: 3n * TAO,
        };
        mockHarness.render();
        await mockHarness.flush();
        expect(find('Amount').value).toBe(raoToTaoString(3n * TAO));
    });

    it('puts a blocker cured elsewhere in the slider’s place at once, before any amount', () => {
        mockCapability = 'view-only';
        find('Amount').onChangeValue('');
        mockHarness.render();
        expect(find('Shares')).toBeUndefined();
        expect(find('Swipe')).toBeUndefined();
        expect(find('Fault').label).toBe('Watch-only account');
        expect(find('Fault').accessibilityHint).toBe('Opens the account switcher');
    });

    it('prepares an amount beyond holdings only on the current accepted plan', () => {
        mockReach = 'routes';
        mockRoute = {
            ...mockRoute,
            signs: true,
            maxRao: 0n,
            shown: {
                ok: true,
                plan: {
                    costs: { intentRunsNow: false, byAccount: new Map(), lines: [], warnings: [] },
                    route: { stages: [{ kind: 'open-multisig' }] },
                    leaf: { source: 'local' },
                    profile: 'standard',
                },
            },
        };
        find('Amount').onChangeValue('20');
        mockHarness.render();
        expect(find('Swipe').disabled).toBe(false);
        expect(find('Swipe').slideLabel).toBe('Slide to start approval');
        // Retained figures cannot authorize a new amount, route or network while it is read.
        mockRoute.result = null;
        mockHarness.render();
        expect(find('Swipe')?.disabled ?? true).toBe(true);
        delete mockRoute.result;
        (mockRoute.shown as any).plan.costs.intentRunsNow = true;
        mockHarness.render();
        expect(find('Fault').label).toBe('Not enough TAO');
    });

    it('offers the route choice at once, before any amount', () => {
        mockReach = 'routes';
        mockRoute = { ...mockRoute, face: { kind: 'choose', reason: null } };
        find('Amount').onChangeValue('');
        mockHarness.render();
        expect(find('Shares')).toBeUndefined();
        expect(find('Button').label).toBe('Choose signer');
        find('Button').onPress();
        mockHarness.render();
        expect(find('RouteChooserSheet').visible).toBe(true);
        // The pad is the page's: it stays under the sheet, so nothing moves as it opens.
        expect(find('Keypad')).toBeDefined();
    });

    it('does not say one account’s failure under another’s form', async () => {
        mockSubmit.mockRejectedValue(new Error('Transaction failed on A'));
        find('Swipe').onConfirm();
        await mockHarness.flush();
        // Its word on the slider, in the error's ink; its sentence in "Transaction details".
        expect(find('Swipe').slideLabel).toBe('Transfer failed');
        expect(find('Swipe').labelTone).toBe('error');
        expect(find('Notice')).toBeUndefined();
        expect(find('Details').notes[0]).toMatchObject({
            text: 'Transaction failed on A',
            tone: 'error',
        });
        switchTo(OTHER, 'local-b');
        await mockHarness.flush();
        expect(find('Swipe').slideLabel).not.toBe('Transfer failed');
        expect(find('Details').notes).toEqual([]);
        // Back on the same account and figures: the old word does not come back.
        switchTo(SENDER, 'local-a');
        await mockHarness.flush();
        expect(find('Swipe').slideLabel).not.toBe('Transfer failed');
    });

    it('switches the page between τ and the currency from its header, where dollars are offered', () => {
        expect(find('Header').actions).toBeFalsy();
        mockUsdAvailable = true;
        mockHarness.render();
        const toggle = find('Header').actions;
        expect(toggle.type).toBe('CurrencyToggle');
        expect(toggle.props.isUsd).toBe(false);
        toggle.props.onPress();
        expect(mockChangeUsdMode).toHaveBeenCalledWith(true);
    });

    it('says the amount roughly in the currency on its caption’s line while τ is spoken', () => {
        mockUsdAvailable = true;
        find('Amount').onChangeValue('2');
        mockHarness.render();
        const caption = mockHarness.output && findAll('FieldLabel').find(p => p.title === 'Amount');
        expect(caption.trailing.props.children).toBe('≈ $20');
        expect(find('Amount').showEquivalent).toBeUndefined();
    });

    it('sizes typed dollars only while the TAO/USD price has entry authority', () => {
        mockUsdAvailable = true;
        mockUsdMode = true;
        mockTaoUsdRate = { n: 400n, d: 1n };
        mockUsdFresh = true;
        mockHarness.render();
        expect(mockAmountEntryArgs).toMatchObject({
            displayActive: true,
            entryActive: true,
            entryRate: { n: 400n, d: 1n },
        });

        // Authority withdrawn: the price still explains the amount, it no longer sizes one.
        mockUsdFresh = false;
        mockHarness.render();
        expect(mockAmountEntryArgs).toMatchObject({
            displayActive: true,
            displayRate: { n: 400n, d: 1n },
            entryActive: false,
            entryRate: null,
        });
    });

    it('keeps the slider shut, in its slot, while the account’s last transaction is checked', () => {
        Object.assign(mockAccountHold, { busy: true, blocks: 3, address: SENDER });
        find('Amount').onChangeValue('');
        mockHarness.render();
        // Nothing to type for: the wait takes the slot from the shares, and opens by itself.
        expect(find('Shares')).toBeUndefined();
        expect(find('Swipe').slideLabel).toBe('Checking on chain…');
        expect(find('Swipe').disabled).toBe(true);
        expect(find('Swipe').labelTone).toBeUndefined();
        expect(find('Swipe').onBlockedPress).toBeUndefined();
        // Whose account and how long: said in the sheet, never above the slider.
        expect(find('Notice')).toBeUndefined();
        expect(find('Details').notes[0]).toMatchObject({ key: 'slider', tone: 'info' });
    });

    it('sends nothing until the account has first been read', () => {
        Object.assign(mockAccountHold, { known: false });
        mockHarness.render();
        expect(find('Swipe').disabled).toBe(true);
        expect(find('Swipe').slideLabel).toBe('Slide to send');
    });

    it('shuts the slider when the signature finds the account still waiting, and reads it again', async () => {
        const { AccountSettlingError } = jest.requireMock('@/src/lib/pending-transactions');
        mockSubmit.mockRejectedValue(
            Object.assign(new AccountSettlingError('held'), { blocks: null, address: SENDER })
        );
        find('Swipe').onConfirm();
        await mockHarness.flush();
        expect(find('Swipe').slideLabel).toBe('Checking on chain…');
        expect(mockAccountHold.refresh).toHaveBeenCalled();
        // The next reading takes over: free, the slider is the transfer's again.
        mockAccountHold.answered += 1;
        mockHarness.render();
        mockHarness.render();
        expect(find('Swipe').slideLabel).toBe('Slide to send');
    });

    it('lets the failure go once the transfer it was about changes', async () => {
        mockSubmit.mockRejectedValue(new Error('Transaction failed'));
        find('Swipe').onConfirm();
        await mockHarness.flush();
        find('Amount').onChangeValue('2');
        mockHarness.render();
        expect(find('Swipe').slideLabel).toBe('Slide to send');
    });

    it('reads nothing for the sender until the live balance is ready', () => {
        mockHarness.unmount();
        mockEstimateReads.mockClear();
        mockPortfolio = { ...mockPortfolio, liveBalanceStatus: 'loading' };
        mockHarness = new ReactHookHarness();
        mockHarness.render(SendScreen);
        const reads = mockEstimateReads.mock.calls
            .map(([read]) => read)
            .filter(read => read.label === 'SendScreen balance');
        expect(reads.length).toBeGreaterThan(0);
        for (const read of reads) {
            expect(read.enabled).toBe(false);
            expect(read.key.split(':')[2]).toBe('0');
        }
        // Nothing typed yet: the shares wait, shut, for a maximum (Swap's own rule).
        expect(find('Shares').ready).toBe(false);
    });

    it('keeps the slider shut while the live balance loads, with nothing priced behind it', () => {
        mockPortfolio = { ...mockPortfolio, liveBalanceStatus: 'loading' };
        mockHarness.render();
        expect(find('Swipe')).toMatchObject({ slideLabel: 'Loading balances…', disabled: true });
        expect(find('Details').state).toBe('idle');
    });

    it('says the live balance is unavailable in the slider’s place, and reads it again on a tap', () => {
        mockPortfolio = { ...mockPortfolio, liveBalanceStatus: 'unavailable' };
        mockHarness.render();
        expect(find('Swipe')).toBeUndefined();
        expect(find('Details').state).toBe('idle');
        const fault = find('Fault');
        expect(fault.label).toBe('Balances unavailable');
        fault.onPress();
        expect(mockPortfolio.refresh).toHaveBeenCalledTimes(1);
    });

    it('lets the page be left while a Ledger signs: its journal keeps the transfer', async () => {
        mockProfile = 'ledger';
        mockHarness.render();
        const submission = deferred();
        mockSubmit.mockReturnValue(submission.promise);
        find('Swipe').onConfirm();
        await mockHarness.flush();
        expect(mockPrevented).toBe(false);
        submission.resolve(undefined);
        await mockHarness.flush();
    });

    it('keeps the slot and the keys where they first stood, whatever appears above them', () => {
        const layout = (height: number) => ({ nativeEvent: { layout: { height } } });
        const all = (root: any): any[] =>
            !root || typeof root !== 'object'
                ? []
                : Array.isArray(root)
                  ? root.flatMap(all)
                  : [root, ...all(root.props?.children)];
        const scroll = find('Scroll');
        const nodes = () => all(page(mockHarness.output));
        const form = () => nodes().find(node => node.props?.onLayout && node.type === 'View');
        const foot = () => nodes().filter(node => node.props?.onLayout && node.type === 'View')[1];
        const gap = () =>
            nodes().find(
                node => node.type === 'View' && typeof node.props?.style?.height === 'number'
            ).props.style.height;
        scroll.onLayout(layout(1000));
        form().props.onLayout(layout(300));
        foot().props.onLayout(layout(350));
        mockHarness.render();
        const top = 300 + gap();
        // A notice, a line in another currency: the form grows, the room above the foot gives.
        form().props.onLayout(layout(340));
        mockHarness.render();
        expect(340 + gap()).toBe(top);
        // A message that wraps the slider: the foot grows upward, the keys' edge stays.
        const bottom = 340 + gap() + 350;
        foot().props.onLayout(layout(380));
        mockHarness.render();
        expect(340 + gap() + 380).toBe(bottom);
    });

    it('gives the address the typing once the page has come in, and only then', () => {
        const focus = jest.fn();
        find('Recipient').inputRef.current = { focus };
        expect(find('Recipient').autoFocus).toBeUndefined();
        mockListeners.get('transitionEnd')!({ data: { closing: false } });
        expect(focus).toHaveBeenCalledTimes(1);
        // A page over Send closing again is not an arrival.
        mockListeners.get('transitionEnd')!({ data: { closing: false } });
        expect(focus).toHaveBeenCalledTimes(1);
    });

    it('leaves the keyboard to iOS: the amount simply takes the focus', () => {
        mockKeyboardUp = true;
        find('Amount').onFocusChange(true);
        mockHarness.render();
        expect(mockDismiss).not.toHaveBeenCalled();
        expect(find('Amount').active).toBe(true);
    });

    it('puts an Android keyboard away once, then gives the amount the focus', () => {
        mockPlatform.OS = 'android';
        mockKeyboardUp = true;
        const focus = jest.fn();
        find('Amount').inputRef.current = { focus };
        find('Amount').onFocusChange(true);
        // Blurred by the dismiss and focused again while the keyboard still goes: once only.
        find('Amount').onFocusChange(true);
        expect(mockDismiss).toHaveBeenCalledTimes(1);
        expect(focus).not.toHaveBeenCalled();
        mockKeyboardListeners.get('keyboardDidHide')!();
        expect(focus).toHaveBeenCalledTimes(1);
        mockPlatform.OS = 'ios';
    });

    it('offers no picker when the sender is the only account here', () => {
        mockWallet.wallets = [{ address: SENDER }] as never;
        mockHarness.render();
        expect(find('Recipient').onPickAccounts).toBeUndefined();
    });

    it('picks one of my accounts on the account picker, the sender left out', () => {
        mockWallet.wallets = [{ address: SENDER }, { address: OTHER }] as never;
        mockHarness.render();
        find('Recipient').onPickAccounts();
        expect(mockNavigate).toHaveBeenCalledWith('PickAccounts', {
            purpose: 'recipient',
            title: 'Recipient',
            exclude: [SENDER],
        });
        mockRouteParams = { picked: [OTHER] };
        mockHarness.render();
        expect(find('Recipient').value).toBe(OTHER);
        expect(mockSetParams).toHaveBeenCalledWith({ picked: undefined });
    });

    it('keeps its figures through a trip to a page over it: nothing is read again', () => {
        const keys = () =>
            new Set(mockEstimateReads.mock.calls.map(([read]) => `${read.label}|${read.key}`));
        const before = keys();
        mockEstimateReads.mockClear();
        mockFocused = false;
        mockHarness.render();
        mockFocused = true;
        mockHarness.render();
        for (const read of mockEstimateReads.mock.calls.map(([call]) => call)) {
            expect(before.has(`${read.label}|${read.key}`)).toBe(true);
            expect(read.enabled).toBe(true);
        }
    });
});

// The amount invariant (AGENTS.md): what is checked and signed is the field read as rao, against
// what the chain says the account can spend — never a display figure.
describe('the amount Send checks and signs', () => {
    it('signs the amount typed to the rao, also where a JS number cannot hold it', async () => {
        switchTo(WHALE, 'local-w');
        await mockHarness.flush();
        find('Amount').onChangeValue('8819910.274216733');
        mockHarness.render();
        find('Swipe').onConfirm();
        await mockHarness.flush();
        expect(mockSubmit).toHaveBeenCalledWith(
            expect.objectContaining({ amountRao: 8_819_910_274_216_733n })
        );
    });

    it('lets through exactly what the chain says the account can send, fee included, and not a rao more', () => {
        // The wallet's shown balance is not the ceiling: the chain's spendable figure is.
        mockPortfolio = { ...mockPortfolio, unstakedRao: 100n * TAO };
        find('Amount').onChangeValue(raoToTaoString(maxOf(SENDER)));
        mockHarness.render();
        expect(find('Amount').error).toBe(false);
        expect(find('Swipe').disabled).toBe(false);
        find('Amount').onChangeValue(raoToTaoString(maxOf(SENDER) + 1n));
        mockHarness.render();
        expect(find('Amount').error).toBe(true);
        expect(find('Fault')).toBeDefined();
    });

    it('fills a share as that part of the maximum, to the rao', () => {
        find('Amount').onChangeValue('');
        mockHarness.render();
        find('Shares').onFill(25);
        mockHarness.render();
        expect(find('Amount').value).toBe(raoToTaoString((maxOf(SENDER) * 25n) / 100n));
    });
});

describe('Send on a window with room', () => {
    afterEach(() => {
        mockWindow = { width: 390, height: 844 };
    });

    it('places its keys again after a fold, from the page as drawn there, then keeps them', () => {
        const laidOut = (part: any, height: number) => {
            part.onLayout({ nativeEvent: { layout: { height } } });
            mockHarness.render();
        };
        const scroll = () => findAll('Scroll').find(node => node.scrollEnabled === false);
        const form = () => findAll('View').find(node => node.onLayout && !node.pointerEvents);
        const foot = () => findAll('View').find(node => node.onLayout && node.pointerEvents);
        const gap = () =>
            findAll('View').find(
                node => node.style?.height !== undefined && Object.keys(node.style).length === 1
            ).style.height;
        const drawn = (viewport: number, formHeight: number, footHeight: number) => {
            laidOut(scroll(), viewport);
            laidOut(form(), formHeight);
            laidOut(foot(), footHeight);
            return gap();
        };
        mockHarness.render();
        const folded = drawn(700, 300, 200);
        // A keyboard shrinking the page moves nothing.
        laidOut(scroll(), 400);
        expect(gap()).toBe(folded);
        // Unfolded: another page, measured anew; 300 more room is 150 more on each side.
        mockWindow = { width: 852, height: 883 };
        mockHarness.render();
        expect(drawn(900, 250, 150) - folded).toBe(150);
    });

    it('keeps the form a small phone wide, the account’s own transfers beside it', () => {
        mockWindow = { width: 852, height: 883 };
        mockHarness.render();
        const frame = mockHarness.output;
        expect(frame.type).toBe('TwoPane');
        expect(frame.props.twoPane).toBe(true);
        expect(frame.props.detail.type).toBe('ActivityPage');
        expect(frame.props.detail.props.only).toMatchObject({
            kinds: ['send'],
            empty: 'No transfers yet.',
        });
    });
});
