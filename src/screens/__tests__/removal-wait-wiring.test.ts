import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { key, relation, ss58 } from '@/src/lib/__tests__/fixtures/proxy-test-kit';

/**
 * A removal signed from a page is waited for until its block is final: from the slide until the
 * verdict the slider is shut, the swipe back does not take the page (and the wait) with it, the
 * signer cannot be changed, and each relation the chain settled as ended takes its stored
 * signing defaults with it. Both pages that sign a removal are driven here.
 */

let mockHarness: ReactHookHarness<any>;
const mockSetOptions = jest.fn();
const mockGoBack = jest.fn();
const mockNavigation = {
    setOptions: mockSetOptions,
    goBack: mockGoBack,
    navigate: jest.fn(),
    setParams: jest.fn(),
};
let mockParams: Record<string, unknown> = {};
let mockWallet: any;
let mockStep: any;
let mockProxyState: any;
let mockCenters: Map<string, any>;
const mockForgetRoutes = jest.fn(async () => undefined);
const mockForgetRelationship = jest.fn(async () => undefined);
const mockFinish = jest.fn();
let mockVerdicts: { resolve: (verdict: unknown) => void }[] = [];
const mockAwaitVerdict = jest.fn(
    () =>
        new Promise(resolve => {
            mockVerdicts.push({ resolve });
        })
);
const mockAnnouncedRevoke = jest.fn();
const mockScope = { genesis: 'finney', persistence: 'persistent' };

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (v: unknown) => mockHarness.useState(v),
    useRef: (v: unknown) => mockHarness.useRef(v),
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => mockHarness.useEffect(fn, deps),
    useLayoutEffect: (fn: () => void | (() => void), deps: unknown[]) =>
        mockHarness.useEffect(fn, deps),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: () => unknown, deps: unknown[]) => mockHarness.useCallback(fn, deps),
}));
jest.mock('react-native', () => ({
    ...jest.requireActual('react-native'),
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
    StyleSheet: { create: (s: unknown) => s },
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
}));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));
jest.mock('@react-navigation/native', () => ({
    useNavigation: () => mockNavigation,
    useRoute: () => ({ params: mockParams }),
}));
jest.mock('@/src/theme', () => ({
    useTheme: () => ({
        colors: {
            background: { primary: 'ground' },
            text: { tertiary: 'muted' },
            status: { success: 'green' },
        },
    }),
    spacing: { xs: 4, sm: 8, md: 12, base: 16, lg: 20 },
    typography: { fontSize: { md: 17 } },
    componentSizes: { touchTarget: 44 },
    textStyles: () => ({}),
}));
jest.mock('@/src/theme/styles-cache', () => ({ memoStyles: () => () => ({}) }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => ({ sectionGap: 20, radius: { control: 16 } }),
}));

// What both pages read from the app around them.
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWallet }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({ capabilities: {}, generation: 1 }),
}));
jest.mock('@/src/contexts/ToastContext', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/src/backendless/features', () => ({ offers: () => true }));
jest.mock('@/src/backendless/NetworkUnavailable', () => ({ NetworkUnavailable: 'Unavailable' }));
jest.mock('@/src/backendless/useSubnetList', () => ({ useSubnetList: () => [] }));
const mockReviewedFor = jest.fn();
jest.mock('@/src/hooks/useReviewedStep', () => ({
    useReviewedStep: (account: unknown) => {
        mockReviewedFor(account);
        return mockStep;
    },
}));
jest.mock('@/src/hooks/useAccountSigning', () => ({
    useAccountSigning: () => ({ planRoute: jest.fn() }),
}));
jest.mock('@/src/hooks/useStepRouteFace', () => ({
    // Two live ways and one chosen: the slider wears the "Change signer" icon.
    useStepRouteFace: () => ({ face: { kind: 'slider', icon: true }, stored: null }),
}));
jest.mock('@/src/hooks/useRouteDraft', () => ({
    useRouteLookups: () => ({
        thresholdOf: () => null,
        accountKindOf: () => null,
        walletOf: () => null,
    }),
    useRouteDraft: () => ({}),
}));
jest.mock('@/src/hooks/useRouteUse', () => ({ useRouteUse: () => jest.fn() }));
jest.mock('@/src/hooks/useProxyMarks', () => ({
    useProxyMarks: () => (wallet: { id: string }) => `mark of ${wallet.id}`,
}));
jest.mock('@/src/hooks/useWatchedRoutes', () => ({
    useWatchedRoutes: () => ({
        reachable: new Map(),
        reachableKey: '',
        reachOf: () => 'reached',
        readAgain: jest.fn(),
    }),
}));
jest.mock('@/src/hooks/useAccountProxyState', () => ({
    useAccountProxyState: () => ({ data: mockProxyState, failed: false, refresh: jest.fn() }),
}));
jest.mock('@/src/hooks/useChainWayOut', () => ({ useChainWayOut: () => jest.fn() }));
const mockAsAccount = jest.fn();
jest.mock('@/src/hooks/useAsAccount', () => ({ useAsAccount: () => mockAsAccount }));
jest.mock('@/src/hooks/useAddAccountEnding', () => ({ useAddAccountEnding: () => mockFinish }));
jest.mock('@/src/hooks/usePickedAccount', () => ({ usePickedAccount: () => undefined }));
jest.mock('@/src/hooks/usePendingAccounts', () => ({
    PENDING_ITEM_READS: {},
    itemKey: (item: { key: string }) => item.key,
    usePendingAccounts: () => ({
        available: true,
        centers: mockCenters,
        failed: false,
        refresh: jest.fn(),
        readNow: false,
        views: new Map(),
    }),
}));
jest.mock('@/src/hooks/useKeepAboveKeyboard', () => ({
    useKeepAboveKeyboard: () => ({
        fieldProps: {},
        lastRef: { current: null },
        onLastLayout: jest.fn(),
        onScrollLayout: jest.fn(),
    }),
}));
jest.mock('@/src/hooks/useCopyValue', () => ({ useCopyValue: () => jest.fn() }));
jest.mock('@/src/hooks/useValidatorNames', () => ({
    useValidatorNames: () => new Map(),
    useAccountIdentityNames: () => new Map(),
}));
jest.mock('@/src/hooks/useBlockCountdown', () => ({ useBlockCountdown: () => 0 }));
jest.mock('@/src/hooks/usePendingJournal', () => ({
    usePendingItemChecking: () => () => false,
    useSettlingBlocks: () => new Map(),
}));

// The chain and the stores behind the removal: its verdict is the test's to give.
jest.mock('@/src/lib/subtensor-client-owner', () => ({ getActiveSubtensorClient: () => ({}) }));
jest.mock('@/src/lib/network-cache-scope', () => ({
    ...jest.requireActual('@/src/lib/network-cache-scope'),
    captureNetworkCacheScope: () => mockScope,
}));
jest.mock('@/src/lib/removal-chain', () => ({ removalChain: (address: string) => ({ address }) }));
jest.mock('@/src/lib/removal-cleanup', () => ({
    ...jest.requireActual('@/src/lib/removal-cleanup'),
    awaitRemovalVerdict: (...args: unknown[]) => (mockAwaitVerdict as any)(...args),
    announcedRevoke: (...args: unknown[]) => mockAnnouncedRevoke(...args),
    announcedRemovals: () => [],
}));
jest.mock('@/src/lib/route-preferences', () => ({
    forgetRoutesThrough: (...args: unknown[]) => (mockForgetRoutes as any)(...args),
}));
jest.mock('@/src/lib/proxy-relationships-store', () => ({
    forgetRelationship: (...args: unknown[]) => (mockForgetRelationship as any)(...args),
    markConsentsDue: jest.fn(),
}));
jest.mock('@/src/lib/wallet-store', () => ({ attachSignerToWatched: jest.fn() }));
jest.mock('@/src/lib/wallet-recovery-store', () => ({
    readIntents: async () => [],
    recordIntent: jest.fn(),
    updateIntent: jest.fn(),
    withFullOutcome: jest.fn(),
    keepSharedCall: jest.fn(),
    loadScopedRecoveryPackage: async () => null,
    NotKeptError: class NotKeptError extends Error {},
    RecoveryPackageFullError: class RecoveryPackageFullError extends Error {},
}));
jest.mock('@/src/lib/route-cost-rows', () => ({ routeCostRows: () => [] }));
jest.mock('@/src/lib/walletconnect/dangerous-calls', () => ({ dangersIn: () => [] }));
// How an item reads out is pinned in pending-center.test.ts: here, a plain announcement.
jest.mock('@/src/lib/pending-center', () => ({
    ...jest.requireActual('@/src/lib/pending-center'),
    itemTitle: () => 'Announcement',
    itemHeadline: () => null,
    itemFacts: () => [],
    itemBadge: () => null,
    itemMark: () => null,
    itemLine: () => '',
    itemDangers: () => [],
    announcementWaitFacts: () => [],
    pendingKindOf: () => 'announcement',
    announcementOffers: () => ({
        offers: [],
        fromElsewhere: false,
        unexpected: false,
        quietRun: false,
    }),
}));

// Every drawn piece is a named element: the test reads its props.
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'ScreenWrapper' }));
jest.mock('@/src/components/SwipeToConfirm', () => ({ SwipeToConfirm: 'SwipeToConfirm' }));
jest.mock('@/src/components/ui/ScreenHeader', () => ({ ScreenHeader: 'ScreenHeader' }));
jest.mock('@/src/components/ui/ScreenFooter', () => ({ ScreenFooter: 'ScreenFooter' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/components/ui/SkeletonBox', () => ({ SkeletonBox: 'SkeletonBox' }));
jest.mock('@/src/components/ui/AccountListRow', () => ({ AccountListRow: 'AccountListRow' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ui/AppTextInput', () => ({ AppTextInput: 'AppTextInput' }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/ChoiceField', () => ({ ChoiceField: 'ChoiceField' }));
jest.mock('@/src/components/ui/InlineNotice', () => ({ InlineNotice: 'InlineNotice' }));
jest.mock('@/src/components/ui/ToggleRow', () => ({ ToggleRow: 'ToggleRow' }));
jest.mock('@/src/components/ui/AccountInline', () => ({
    AccountInline: 'AccountInline',
    inlineMarkSize: () => 16,
}));
jest.mock('@/src/components/ui/PageMessage', () => ({ PageMessage: 'PageMessage' }));
jest.mock('@/src/components/ui/PaginatedListShell', () => ({ ListErrorState: 'ListErrorState' }));
jest.mock('@/src/components/ui/AccountBadge', () => ({
    AccountBadge: 'AccountBadge',
    // Says what it is handed, so a test sees which badge the words were made from.
    accountBadgeSpeech: (badge: any) => `${badge.wallet.source} ${badge.form} ${badge.proxyMark}`,
}));
jest.mock('@/src/components/ui/CopyGlyph', () => ({
    CopyGlyph: 'CopyGlyph',
    COPY_ADDRESS_HINT: 'Copies the address',
}));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/ui/SheetBlocks', () => ({ SheetBlocks: 'SheetBlocks' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/components/swap/DetailsGroup', () => ({
    CostRowLine: 'CostRowLine',
    DetailsGroup: 'DetailsGroup',
    DetailsRow: 'DetailsRow',
}));
jest.mock('@/src/components/QRScanner', () => ({ QRScanPage: 'QRScanPage' }));
jest.mock('@/src/components/AccountAddressField', () => ({
    AccountAddressField: 'AccountAddressField',
}));
jest.mock('@/src/components/ActiveAccountField', () => ({
    ActiveAccountField: 'ActiveAccountField',
}));
jest.mock('@/src/components/proxy/ProxyTypePicker', () => ({ ProxyTypePicker: 'ProxyTypePicker' }));
jest.mock('@/src/components/proxy/DelayPicker', () => ({ DelayPicker: 'DelayPicker' }));
jest.mock('@/src/components/proxy/CallPath', () => ({ CallPath: 'CallPath' }));
jest.mock('@/src/components/proxy/RedGrantSheet', () => ({ RedGrantSheet: 'RedGrantSheet' }));
jest.mock('@/src/components/proxy/RouteChooserSheet', () => ({
    RouteChooserSheet: 'RouteChooserSheet',
}));
jest.mock('@/src/components/call/DecodedCallView', () => ({ DecodedCallView: 'DecodedCallView' }));
jest.mock('@/src/components/call/CallFace', () => ({ CallFace: 'CallFace' }));
jest.mock('@/src/components/pending/PendingItemView', () => ({
    PendingItemView: 'PendingItemView',
}));
jest.mock('@/src/components/SettingsRow', () => ({ SettingsRow: 'SettingsRow' }));
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));

const { AccountOperationScreen } = require('../AccountOperationScreen');
const { PendingItemScreen } = require('../PendingItemScreen');

const REAL = key('removal wait real');
const DELEGATE = key('removal wait delegate');
const OTHER = key('removal wait other');
const RECEIPT = { blockHash: `0x${'ab'.repeat(32)}`, extrinsicIndex: 1 };
const realRow = () => ({ id: 'real', address: ss58(REAL), label: 'Real', source: 'created' });

function walk(root: any): any[] {
    if (!root || typeof root !== 'object') return [];
    if (Array.isArray(root)) return root.flatMap(walk);
    return [root, ...walk(root.props?.children)];
}
const byType = (type: string) => walk(mockHarness.output).filter(node => node.type === type);
const slider = () => {
    const found = byType('SwipeToConfirm');
    expect(found).toHaveLength(1);
    return found[0].props;
};
const lastGesture = () => mockSetOptions.mock.calls.at(-1)?.[0].gestureEnabled;

/** The chain read back at the receipt's block: the removed relation's event, and what is left. */
const verdictFor = (
    removed: readonly ReturnType<typeof relation>[],
    left: readonly ReturnType<typeof relation>[]
) => ({
    settled: true,
    events: removed.map(entry => ({
        section: 'proxy',
        method: 'ProxyRemoved',
        data: [ss58(REAL), ss58(entry.delegate), entry.proxyType, String(entry.delay)],
    })),
    finalized: { relations: left, depositRao: 0n },
    height: 120,
});

const stepWith = (review: object) => ({
    review,
    busy: false,
    status: null,
    reading: false,
    checking: false,
    routeChoice: null,
    error: null,
    errorTone: 'error',
    repeatable: null,
    signer: null,
    stepLabel: '',
    drop: jest.fn(),
    prepare: jest.fn(),
    cancel: jest.fn(),
    setError: jest.fn(),
    // Run now and included: what the page waits on next is the removal's verdict.
    sign: jest.fn(async () => ({ outcome: 'done', review, receipt: RECEIPT })),
});

beforeEach(() => {
    jest.clearAllMocks();
    mockVerdicts = [];
    mockCenters = new Map();
    mockWallet = {
        activeWallet: realRow(),
        wallets: [realRow()],
        labelsOnDevice: [],
        reloadWallets: jest.fn(async () => undefined),
        removeWallet: jest.fn(async () => undefined),
        switchWallet: jest.fn(async () => undefined),
        isHydrated: true,
        puresKnown: true,
    };
    mockHarness = new ReactHookHarness();
});
afterEach(() => mockHarness.unmount());

describe('while a removal is waited for, Account operation', () => {
    const removed = relation(DELEGATE, 'Staking', 0);

    beforeEach(() => {
        mockParams = {
            op: 'remove-proxy',
            delegate: ss58(DELEGATE),
            proxyType: 'Staking',
            delay: 0,
        };
        mockProxyState = {
            genesisHash: `0x${'2f'.repeat(32)}`,
            blockHash: `0x${'01'.repeat(32)}`,
            account: REAL,
            proxies: { relations: [removed, relation(OTHER, 'Any', 0)], depositRao: 0n },
            consents: new Set(),
            balance: { free: 10_000_000_000n, reserved: 0n, frozen: 0n },
            openAnnouncements: 0,
            openAnnouncementsBy: new Map(),
            announcementsOpen: [],
            constants: { existentialDeposit: 500n, proxyDepositFactor: 1n },
            table: null,
        };
        mockStep = stepWith({
            kind: 'direct',
            tag: { op: 'remove-proxy', ...removed },
            costs: { lines: [], warnings: [] },
            request: {},
        });
        mockHarness.render(AccountOperationScreen);
    });

    /** Slides the reviewed removal: it signs, and the page waits on the verdict. */
    async function slide() {
        slider().onConfirm();
        await mockHarness.flush();
        expect(mockAwaitVerdict).toHaveBeenCalledTimes(1);
    }

    it('keeps the slider shut: a second slide would pay for a call the chain refuses', async () => {
        expect(slider().disabled).toBe(false);
        await slide();
        expect(slider().disabled).toBe(true);
        expect(byType('InlineNotice').map(node => node.props.testID)).toContain(
            'operation-settling'
        );
        mockVerdicts[0].resolve(verdictFor([removed], [relation(OTHER, 'Any', 0)]));
        await mockHarness.flush();
        expect(mockFinish).toHaveBeenCalledTimes(1);
    });

    it('keeps the swipe from taking the page, and the wait that removes the row, with it', async () => {
        expect(lastGesture()).toBe(true);
        // Mid-signature the swipe is off too.
        mockStep = { ...mockStep, status: 'signing' };
        mockHarness.render();
        expect(lastGesture()).toBe(false);
        mockStep = { ...mockStep, status: null };
        mockHarness.render();
        expect(lastGesture()).toBe(true);
        await slide();
        expect(lastGesture()).toBe(false);
        mockVerdicts[0].resolve(verdictFor([removed], [relation(OTHER, 'Any', 0)]));
        await mockHarness.flush();
        expect(lastGesture()).toBe(true);
    });

    it('offers no change of signer', async () => {
        expect(slider().trailingAction.disabled).toBe(false);
        mockStep = { ...mockStep, status: 'signing' };
        mockHarness.render();
        expect(slider().trailingAction.disabled).toBe(true);
        mockStep = { ...mockStep, status: null };
        mockHarness.render();
        await slide();
        expect(slider().trailingAction.disabled).toBe(true);
    });

    it('forgets the defaults through a relation the chain settled as ended', async () => {
        await slide();
        expect(mockForgetRoutes).not.toHaveBeenCalled();
        mockVerdicts[0].resolve(verdictFor([removed], [relation(OTHER, 'Any', 0)]));
        await mockHarness.flush();
        expect(mockForgetRoutes).toHaveBeenCalledTimes(1);
        expect(mockForgetRoutes).toHaveBeenCalledWith(mockScope, {
            real: ss58(REAL),
            delegate: DELEGATE,
            proxyType: 'Staking',
            delay: 0,
        });
    });

    it('keeps the defaults through a relation the chain still lists', async () => {
        await slide();
        mockVerdicts[0].resolve(verdictFor([removed], [removed, relation(OTHER, 'Any', 0)]));
        await mockHarness.flush();
        expect(mockForgetRoutes).not.toHaveBeenCalled();
    });
});

describe('while a removal is waited for, Pending item', () => {
    const removed = relation(DELEGATE, 'Any', 0);
    const ITEM = {
        kind: 'announcement',
        key: 'announcement-1',
        real: REAL,
        delegate: DELEGATE,
        callHash: `0x${'cd'.repeat(32)}`,
        height: 100,
        maturity: 100,
        ways: [{ proxyType: 'Any', delay: 0 }],
    };

    beforeEach(() => {
        mockParams = { account: ss58(REAL), key: ITEM.key };
        mockCenters = new Map([
            [
                'real',
                {
                    view: {
                        account: REAL,
                        items: [ITEM],
                        blockNumber: 110,
                        readAt: 0,
                        announcementDepositRao: 0n,
                    },
                    callData: new Map([[ITEM.key, { status: 'known', callHex: '0x0000' }]]),
                    decoded: new Map([[ITEM.key, { module: 'Proxy', call: 'remove_proxy' }]]),
                    structures: new Map([[ITEM.key, { kind: 'call' }]]),
                    summaries: new Map(),
                    announcing: new Map(),
                    withdrawals: new Map(),
                    ours: new Set(),
                    specVersion: 479,
                },
            ],
        ]);
        // The announced call, read by type, ends the real's relation to its delegate.
        mockAnnouncedRevoke.mockReturnValue({ kind: 'revoke', real: REAL, relations: [removed] });
        mockStep = stepWith({
            kind: 'direct',
            tag: 'execute-announcement',
            costs: { lines: [], warnings: [] },
            request: {},
        });
        mockHarness.render(PendingItemScreen);
    });

    /** Slides the reviewed run: it signs, and the page waits on what it removed. */
    async function slide() {
        slider().onConfirm();
        await mockHarness.flush();
        expect(mockAwaitVerdict).toHaveBeenCalledTimes(1);
    }

    it('keeps the slider shut: a second slide would pay for a call the chain refuses', async () => {
        expect(slider().disabled).toBe(false);
        await slide();
        expect(slider().disabled).toBe(true);
        expect(byType('InlineNotice').map(node => node.props.testID)).toContain('pending-settling');
        mockVerdicts[0].resolve(verdictFor([removed], []));
        await mockHarness.flush();
        expect(mockGoBack).toHaveBeenCalledTimes(1);
    });

    it('keeps the swipe from taking the page, and the wait that removes the row, with it', async () => {
        expect(lastGesture()).toBe(true);
        mockStep = { ...mockStep, status: 'signing' };
        mockHarness.render();
        expect(lastGesture()).toBe(false);
        mockStep = { ...mockStep, status: null };
        mockHarness.render();
        expect(lastGesture()).toBe(true);
        await slide();
        expect(lastGesture()).toBe(false);
        mockVerdicts[0].resolve(verdictFor([removed], []));
        await mockHarness.flush();
        expect(lastGesture()).toBe(true);
    });

    it('offers no change of signer', async () => {
        expect(slider().trailingAction.disabled).toBe(false);
        mockStep = { ...mockStep, status: 'signing' };
        mockHarness.render();
        expect(slider().trailingAction.disabled).toBe(true);
        mockStep = { ...mockStep, status: null };
        mockHarness.render();
        await slide();
        expect(slider().trailingAction.disabled).toBe(true);
    });

    it('forgets the defaults through a relation the chain settled as ended', async () => {
        await slide();
        expect(mockForgetRoutes).not.toHaveBeenCalled();
        mockVerdicts[0].resolve(verdictFor([removed], []));
        await mockHarness.flush();
        expect(mockForgetRoutes).toHaveBeenCalledTimes(1);
        expect(mockForgetRoutes).toHaveBeenCalledWith(mockScope, {
            real: ss58(REAL),
            delegate: DELEGATE,
            proxyType: 'Any',
            delay: 0,
        });
    });

    it('keeps the defaults through a relation the chain still lists', async () => {
        await slide();
        mockVerdicts[0].resolve(verdictFor([removed], [removed]));
        await mockHarness.flush();
        expect(mockForgetRoutes).not.toHaveBeenCalled();
    });
});

describe('Account operation, opened for one account', () => {
    const otherRow = () => ({
        id: 'other',
        address: ss58(OTHER),
        label: 'Other',
        source: 'created',
    });

    beforeEach(() => {
        mockWallet.wallets = [realRow(), otherRow()];
        mockProxyState = {
            account: OTHER,
            proxies: { relations: [relation(DELEGATE, 'Any', 0)], depositRao: 0n },
            consents: new Set(),
            balance: { free: 10_000_000_000n, reserved: 0n, frozen: 0n },
            openAnnouncements: 0,
            openAnnouncementsBy: new Map(),
            announcementsOpen: [],
            constants: { existentialDeposit: 500n, proxyDepositFactor: 1n },
            table: null,
        };
        mockStep = { ...stepWith(null as never), review: null };
    });

    it('changes who pays fees on the page’s own account, never the active one', () => {
        mockParams = { op: 'fee-consent', delegate: ss58(DELEGATE), on: true, walletId: 'other' };
        mockHarness.render(AccountOperationScreen);
        const header = byType('ScreenHeader')[0].props;
        // The term the chain stores it under is not the one anyone reads.
        expect(header.title).toBe('Who pays fees');
        expect(header.subtitle).toBe('Other');
        // Another account is active: nothing is reviewed or signed for this page's account.
        expect(mockReviewedFor).toHaveBeenLastCalledWith(null);
        // Once it is the active one, its own row is the one reviewed.
        mockWallet.activeWallet = otherRow();
        mockHarness.render();
        expect(mockReviewedFor).toHaveBeenLastCalledWith(otherRow());
    });

    it('says on its slider that the page is another account’s, and makes that one active from it', () => {
        mockParams = { op: 'fee-consent', delegate: ss58(DELEGATE), on: true, walletId: 'other' };
        // Reviewed while it was the active one; another account has been made active since.
        mockStep = stepWith({
            kind: 'direct',
            tag: { op: 'fee-consent', delegate: DELEGATE, on: true },
            costs: { lines: [], warnings: [] },
            request: {},
        });
        mockHarness.render(AccountOperationScreen);
        // Shut, in the slider's own word: no line above it says so.
        expect(slider()).toMatchObject({ slideLabel: 'Use Other', disabled: true });
        expect(
            walk(mockHarness.output).some(node => node.props?.text === 'This page is for Other.')
        ).toBe(false);
        slider().onBlockedPress();
        expect(mockAsAccount).toHaveBeenCalledWith('other', expect.any(Function));
        // Its own page once it is the active one: the slider no longer asks for it.
        mockWallet.activeWallet = otherRow();
        mockHarness.render();
        expect(slider().slideLabel).not.toBe('Use Other');
    });
});

describe('a multisig operation’s signatures on Pending item', () => {
    const watchedRow = () => ({
        id: 'watched',
        address: ss58(DELEGATE),
        label: 'Watched',
        source: 'viewonly',
    });
    const ITEM = {
        kind: 'multisig-op',
        key: 'multisig-1',
        multisig: REAL,
        threshold: 2,
        signatories: [DELEGATE, OTHER],
        operation: {
            callHash: `0x${'ce'.repeat(32)}`,
            when: { height: 100, index: 0 },
            depositRao: 1n,
            depositor: DELEGATE,
            approvals: [DELEGATE],
        },
    };

    beforeEach(() => {
        mockWallet.wallets = [realRow(), watchedRow()];
        mockParams = { account: ss58(REAL), key: ITEM.key };
        mockCenters = new Map([
            [
                'real',
                {
                    view: {
                        account: REAL,
                        items: [ITEM],
                        blockNumber: 110,
                        readAt: 0,
                        announcementDepositRao: 0n,
                    },
                    callData: new Map([[ITEM.key, { status: 'known', callHex: '0x0000' }]]),
                    decoded: new Map([[ITEM.key, { module: 'System', call: 'remark' }]]),
                    structures: new Map([[ITEM.key, { kind: 'call' }]]),
                    summaries: new Map(),
                    announcing: new Map(),
                    withdrawals: new Map(),
                    ours: new Set(),
                    specVersion: 479,
                },
            ],
        ]);
        mockStep = { ...stepWith(null as never), review: null };
        mockHarness.render(PendingItemScreen);
    });

    it('badges a signatory held here, says its badge in words, and leaves a stranger bare', () => {
        const head = walk(mockHarness.output).find(node => node.props?.testID === 'pending-head');
        const signers = walk(head.props.afterFacts).filter(node => node.type === 'AccountListRow');
        expect(
            signers.map(row => [
                row.props.badge?.type ?? null,
                row.props.badge?.props.wallet.id ?? null,
                row.props.accessibilityLabel,
            ])
        ).toEqual([
            ['AccountBadge', 'watched', 'Watched, viewonly icon mark of watched, Signed'],
            [null, null, `${signers[1].props.label}, Waiting`],
        ]);
    });
});
