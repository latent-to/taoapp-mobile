/**
 * The swap form, rendered: what MAX and the shares wait on, which trade the review freezes
 * and the slider signs, the fee's second asking, how dust is shelved but still explained, what
 * the cards take when dollars are typed and when a price is not the pool's, a request to open
 * on everything, a limit-priced trade's guard, and the sheets under a blocked page.
 *
 * Every chain read, quote, fee and route is a stand-in held by the test; the form's own
 * decisions and the swap library under them (route, snapshot, calls, CTA, slider) are real.
 * This file is the form's one setup: a hook the form starts reading is stood in here, once.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { buildSwapRoute, getSwapRouteCapabilities } from '@/src/lib/swap/route';
import { createInitialSwapState, swapReducer, type SwapState } from '@/src/lib/swap/reducer';
import { FREE_TAO_SIDE, netuidSide } from '@/src/lib/swap/sides';
import { taoStringToRao } from '@/src/lib/swap/amount';
import { planSwapCalls } from '@/src/lib/swap/snapshot';
import type { SwapPositionEntry } from '@/src/lib/swap/positions';
import type { SpotPriceSource } from '@/src/lib/swap/spot-prices';
import type { SwapSide, SwapSnapshot } from '@/src/lib/swap/types';

let mockHarness: ReactHookHarness<any>;

const TAO = 1_000_000_000n;
// Well-known development accounts: the form reads real public keys off them.
const ACCOUNT = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const VALIDATOR_A = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const VALIDATOR_B = '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y';
const MIN_STAKE = 2_000_000n;

// Stable identities: the form keys its memos and effects on them, as it does on the real ones.
const mockFns = {
    holdPriceUpdates: jest.fn(),
    startOver: jest.fn(),
    dropReview: jest.fn(),
    noop: jest.fn(),
    feeRetry: jest.fn(),
    minBuyRetry: jest.fn(),
    spendRetry: jest.fn(),
    routeRetry: jest.fn(),
    submit: jest.fn(async () => undefined),
    record: jest.fn(),
    remove: jest.fn(),
    notifyHandedOff: jest.fn(),
};
const mockConst = {
    emptyComponents: [] as unknown[],
    names: new Map<string, string>(),
    // An in-app key: a direct shield is open to it, as it is to the account's own key.
    wallet: { id: 'w1', source: 'created', label: 'Trader', address: ACCOUNT },
    relayFunding: { funding: { status: 'none' }, recheck: jest.fn() },
    staking: { status: 'ready', disabledNetuid: null, retry: jest.fn() },
    accountHold: { known: true, busy: false, answered: true, refresh: jest.fn() },
    subtensor: { moveStakeLimitAvailable: true },
    pending: {
        record: mockFns.record,
        remove: mockFns.remove,
        notifyHandedOff: mockFns.notifyHandedOff,
    },
    routeDraft: { ready: true, back: () => false, result: () => null },
    // One object for the whole file: a fresh `reset` per render re-runs the form's draft effect.
    submit: {
        submit: mockFns.submit,
        isSubmitting: false,
        unresolved: false,
        dropError: jest.fn(),
        clearError: jest.fn(),
        cancelLedger: jest.fn(),
        reset: jest.fn(),
        error: null,
        errorWord: null,
        feeWasSpent: false,
        status: 'idle',
        leafProgress: null,
        ledgerProgress: null,
    },
};

/** The controller's state: set before a render, moved by the form's dispatches, read after. */
let mockState: SwapState;
/** Every action the form dispatched, in order. */
let mockDispatched: any[] = [];
/** What the form last asked the slider to say. */
let mockSliderInput: any = null;
/** What the fee was last priced on. */
let mockFeeCalls: any[] = [];
/** What the form last asked of the signing route, and of the submit hook. */
let mockRouteInput: any = null;
let mockSubmitInput: any = null;

/** The accounts the wallet holds: the trader alone unless a test adds one. */
let mockWallets: unknown[];
/** What the stand-ins answer, set per test. */
let mockSetup: {
    sourceHotkey: string;
    lockStatus: 'off' | 'checking' | 'ready' | 'failed';
    destHotkey: string;
    allPositions: boolean;
    /** The gear's partial fill. */
    allowPartial: boolean;
    positions: SwapPositionEntry[];
    visiblePositions: SwapPositionEntry[];
    eligibleSourcePositions: SwapPositionEntry[];
    eligibleSourceTotalRao: bigint;
    positionsStatus: 'ready' | 'loading' | 'unavailable';
    subnets: unknown[];
    alphaPricesRao: Record<string, bigint>;
    priceSources: Record<string, SpotPriceSource>;
    alphaPrices: Record<string, number>;
    chainAlphaPrices: Record<string, bigint> | null;
    limitPriceDescriptor: Record<string, unknown>;
    minStakeRao: bigint | null;
    freeTaoRao: bigint;
    /** null: what the source side holds — the free balance on free TAO, nothing elsewhere. */
    availableRao: bigint | null;
    /** null: the amount typed into the form. */
    amountRao: bigint | null;
    mevSupport: { external: boolean; direct: boolean; personal: boolean };
    relaySelection: { kind: string };
    personalRelay: { walletId: string; address: string; label: string } | null;
    routed: boolean;
    spendableRao: bigint | null;
    fee: { feeRao: bigint | null; isCurrent: boolean; loading?: boolean };
    quote: Record<string, unknown>;
    signingRoute: Record<string, unknown>;
    inFlight: unknown;
};

const mockGear = {
    slippage: true,
    allowPartial: false,
    recommendedValidator: false,
    allPositions: false,
    mevShield: false,
    relay: false,
};

function mockController() {
    const [, rerender] = mockHarness.useState(0);
    const dispatch = mockHarness.useRef<((action: any) => void) | null>(null);
    if (dispatch.current === null) {
        dispatch.current = action => {
            mockDispatched.push(action);
            const next = swapReducer(mockState, action);
            if (next !== mockState) {
                mockState = next;
                rerender(count => count + 1);
            }
        };
    }
    const state = mockState;
    const { sourceHotkey, destHotkey, allPositions, allowPartial } = mockSetup;
    const route = mockHarness.useMemo(
        () =>
            buildSwapRoute({
                source: state.source,
                dest: state.dest,
                hotkey: sourceHotkey,
                destHotkey,
                allPositions,
                moveStakeLimitAvailable: true,
            }),
        [state.source, state.dest, sourceHotkey, destHotkey, allPositions]
    );
    const capabilities = mockHarness.useMemo(
        () => (route === null ? null : getSwapRouteCapabilities(route)),
        [route]
    );
    const choices = mockHarness.useMemo(
        () => ({
            useAllPositions: allPositions,
            useRecommendedValidator: true,
            allowPartial,
        }),
        [allPositions, allowPartial]
    );
    return {
        state,
        dispatch: dispatch.current,
        active: true,
        draftEpoch: 0,
        choices,
        route,
        capabilities,
        sourceHotkey,
        destHotkey,
        destinationValidatorRequired: false,
        destinationValidatorOffered: false,
        limitPriceDescriptor: mockSetup.limitPriceDescriptor,
        slippagePercent: state.slippage,
        gear: mockGear,
        positionsStatus: mockSetup.positionsStatus,
        pairOffered: true,
        subnets: mockSetup.subnets,
        alphaPricesRao: mockSetup.alphaPricesRao,
        priceSources: mockSetup.priceSources,
        alphaPrices: mockSetup.alphaPrices,
        chainAlphaPrices: mockSetup.chainAlphaPrices,
        positions: mockSetup.positions,
        visiblePositions: mockSetup.visiblePositions,
        eligibleSourcePositions: mockSetup.eligibleSourcePositions,
        eligibleSourceTotalRao: mockSetup.eligibleSourceTotalRao,
        minStakeRao: mockSetup.minStakeRao,
        freeTaoRao: mockSetup.freeTaoRao,
        availableRao:
            mockSetup.availableRao ?? (state.source.kind === 'freeTao' ? mockSetup.freeTaoRao : 0n),
        amountRao: mockSetup.amountRao ?? taoStringToRao(state.amountInput),
        outputRao: taoStringToRao(state.outputInput),
        canSign: true,
        tradeCapability: mockSetup.routed ? 'routed' : 'ready',
        signBlockedBy: 'connect',
        noAccessLabel: null,
        signingRouteOffered: mockSetup.routed,
        needsWalletConnection: false,
        operationAvailable: true,
        setSlippage: mockFns.noop,
        holdPriceUpdates: mockFns.holdPriceUpdates,
        startOver: mockFns.startOver,
        dropReview: mockFns.dropReview,
        setUseRecommendedValidator: mockFns.noop,
        selectValidator: mockFns.noop,
        mevShieldEnabled: false,
        mevShieldAvailable: false,
        setMevShieldEnabled: mockFns.noop,
        relayEnabled: false,
        setRelayEnabled: mockFns.noop,
        relaySelection: mockSetup.relaySelection,
        personalRelay: mockSetup.personalRelay,
        mevSupport: mockSetup.mevSupport,
        lockAvailabilityStatus: mockSetup.lockStatus,
        sourceLockData: null,
        bumpSourceLocks: mockFns.noop,
    };
}

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (value: unknown) => mockHarness.useState(value),
        useRef: (value: unknown) => mockHarness.useRef(value),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
        // The one context the form reads directly is the chain client.
        useContext: () => mockConst.subtensor,
    };
});
jest.mock('react-native', () => ({
    ...jest.requireActual('@/src/lib/__mocks__/react-native'),
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    Platform: { OS: 'ios', select: (options: any) => options.ios ?? options.default },
    ScrollView: 'ScrollView',
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'TouchableOpacity',
    View: 'View',
    useWindowDimensions: () => ({ fontScale: 1, width: 390, height: 844 }),
}));
// The arrival transition is over at once in a test.
jest.mock('@/src/lib/when-idle', () => ({
    runWhenIdle: (task: () => void) => {
        task();
        return { cancel: () => undefined };
    },
}));
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'AnimatedView' },
    SlideInLeft: { duration: () => 'slide-in-left' },
    SlideInRight: { duration: () => 'slide-in-right' },
}));
jest.mock('@/src/lib/storage', () => ({
    getData: jest.fn(async () => null),
    storeData: jest.fn(async () => undefined),
    removeData: jest.fn(async () => undefined),
}));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));

// What the form draws: inert names, inspected by their props.
jest.mock('@/src/components/BottomModal', () => ({ BottomModal: 'BottomModal' }));
jest.mock('@/src/components/ui/AppButton', () => ({ AppButton: 'AppButton' }));
jest.mock('@/src/components/ConnectWalletPrompt', () => ({
    ConnectWalletPrompt: 'ConnectWalletPrompt',
}));
jest.mock('@/src/components/RelayAccountList', () => ({
    RelayAccountList: 'RelayAccountList',
    RelayAccountSheetTitle: 'RelayAccountSheetTitle',
}));
jest.mock('@/src/components/swap/SwapAmountCard', () => ({ SwapAmountCard: 'SwapAmountCard' }));
jest.mock('@/src/components/ui/AmountText', () => ({ AmountText: 'AmountText' }));
jest.mock('@/src/components/ui/NumericKeypad', () => ({ NumericKeypad: 'NumericKeypad' }));
jest.mock('@/src/components/swap/SwapGearButton', () => ({
    SwapGearButton: 'SwapGearButton',
    SWAP_DETAILS_TRANSITION: undefined,
}));
jest.mock('@/src/components/ui/AccentRingButton', () => ({
    AccentRingButton: 'AccentRingButton',
}));
jest.mock('@/src/components/swap/SwapTransactionDetails', () => ({
    SwapTransactionDetails: 'SwapTransactionDetails',
}));
jest.mock('@/src/components/swap/SwapAdvancedPanel', () => ({
    SwapAdvancedPanel: 'SwapAdvancedPanel',
}));
jest.mock('@/src/components/swap/SwapPositionPicker', () => ({
    SwapPositionPicker: 'SwapPositionPicker',
}));
jest.mock('@/src/components/swap/SwapSidePicker', () => ({ SwapSidePicker: 'SwapSidePicker' }));
jest.mock('@/src/components/swap/SwapReviewSummary', () => ({
    SwapReviewSummary: 'SwapReviewSummary',
}));
jest.mock('@/src/components/swap/SwapValidatorPicker', () => ({
    SwapValidatorPicker: 'SwapValidatorPicker',
}));
jest.mock('@/src/components/SwipeToConfirm', () => ({ SwipeToConfirm: 'SwipeToConfirm' }));
// Whether the folded Savant glyph floats over the page's foot: the one rule, stood in here.
let mockFootClearance = 12;
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    useSavantFootClearance: () => mockFootClearance,
}));
jest.mock('@/src/components/ui/AmountShares', () => ({ AmountShares: 'AmountShares' }));
jest.mock('@/src/components/ui/AmountSlot', () => ({
    AmountFaultPill: 'AmountFaultPill',
    resolveAmountSlot: (args: any) =>
        jest.requireActual('@/src/components/ui/AmountSlot').resolveAmountSlot(args),
    useAmountFaultTextStyle: () => ({}),
}));
jest.mock('@/src/components/proxy/RouteChooserSheet', () => ({
    RouteChooserSheet: 'RouteChooserSheet',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));

// The app around the form.
jest.mock('@/src/contexts/SwapController', () => ({ useSwapController: () => mockController() }));
jest.mock('@/src/contexts/AppModeContext', () => ({ useAppMode: () => ({ mode: 'lite' }) }));
jest.mock('@/src/contexts/NetworkContext', () => ({
    useNetwork: () => ({
        generation: 1,
        profile: jest.requireActual('@/src/config/tao-network').TAO_NETWORK_PROFILES.finney,
    }),
}));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorContext: {} }));
jest.mock('@/src/contexts/PendingTransactionsContext', () => ({
    usePendingTransactions: () => mockConst.pending,
}));
jest.mock('@/src/contexts/TransactionActivityContext', () => ({
    useTransactionActivityFor: () => mockSetup.inFlight,
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({
        address: ACCOUNT,
        activeWallet: mockConst.wallet,
        wallets: mockWallets,
    }),
}));
jest.mock('@/src/hooks/useValidatorNames', () => ({ useValidatorNames: () => mockConst.names }));
jest.mock('@/src/hooks/usePendingJournal', () => ({
    useAccountBusy: () => mockConst.accountHold,
}));
jest.mock('@/src/hooks/useSwapStakingAvailability', () => ({
    useSwapStakingAvailability: () => mockConst.staking,
}));
jest.mock('@/src/hooks/useSwapQuote', () => ({ useSwapQuote: () => mockSetup.quote }));
jest.mock('@/src/hooks/useRelayFunding', () => ({
    useRelayFunding: () => mockConst.relayFunding,
}));
jest.mock('@/src/hooks/useSwapFee', () => ({
    useSwapFee: (input: { calls: unknown[] }) => {
        mockFeeCalls.push(input.calls);
        return {
            feeRao: mockSetup.fee.feeRao,
            isCurrent: mockSetup.fee.isCurrent,
            loading: mockSetup.fee.loading ?? false,
            components: mockConst.emptyComponents,
            key: 'fee',
            wrapperFeeRao: null,
            retry: mockFns.feeRetry,
        };
    },
    buildMethodsForPlan: () => [],
    combineMethods: () => null,
}));
jest.mock('@/src/hooks/useSwapSubmit', () => ({
    useSwapSubmit: (input: unknown) => {
        mockSubmitInput = input;
        return mockConst.submit;
    },
}));
jest.mock('@/src/hooks/useOwnSpendable', () => ({
    useOwnSpendable: () => ({
        spendableRao: mockSetup.spendableRao,
        failed: false,
        retry: mockFns.spendRetry,
    }),
}));
jest.mock('@/src/hooks/useMinBuyRao', () => ({
    useMinBuyRao: () => ({ minimumRao: MIN_STAKE, failed: false, retry: mockFns.minBuyRetry }),
}));
// The real slider, with what the form asked it kept for the test to read.
jest.mock('@/src/hooks/useSigningSlider', () => ({
    useSigningSlider: (input: unknown) => {
        mockSliderInput = input;
        return jest.requireActual('@/src/hooks/useSigningSlider').useSigningSlider(input);
    },
}));
jest.mock('@/src/hooks/useSigningRoute', () => ({
    useSigningRoute: (input: unknown) => {
        mockRouteInput = input;
        return mockSetup.signingRoute;
    },
}));
jest.mock('@/src/hooks/useProxyMarks', () => ({ useProxyMarks: () => () => null }));
jest.mock('@/src/hooks/useRouteDraft', () => ({
    useRouteDraft: () => mockConst.routeDraft,
    walletByKey: () => () => undefined,
}));
jest.mock('@/src/hooks/useRouteUse', () => ({
    useRouteUse: () => () => undefined,
    signingPick: () => () => undefined,
}));

const { SwapForm } = require('../SwapForm') as typeof import('../SwapForm');
const { USD_META } = jest.requireActual('@/src/lib/fiat-currencies');
const { publicKeyOf } = jest.requireActual('@/src/lib/proxy-relations');

const NO_ROUTE = {
    fold: null,
    routes: [],
    stored: null,
    chosenPrefix: null,
    defaultLive: false,
    repeatHops: null,
    thresholdOf: () => null,
    accountKindOf: () => null,
    selectedKey: null,
    result: null,
    takenRoute: null,
    shown: null,
    chosenHops: null,
    face: { kind: 'slider', icon: false, reason: null },
    loading: false,
    failed: false,
    settling: false,
    retryable: false,
    retry: mockFns.routeRetry,
    repeatable: false,
    repeat: mockFns.noop,
    intent: null,
};

/** A route through a proxy whose costs are read: the account it acts for may spend `spendable`. */
const routeWithLimit = (spendable: bigint) => ({
    ...NO_ROUTE,
    selectedKey: 'proxy-route',
    shown: {
        ok: true,
        plan: {
            route: {
                hops: [{ kind: 'proxy' }],
                modes: ['immediate'],
                stages: [{ kind: 'sign' }],
            },
            costs: {
                byAccount: new Map([[publicKeyOf(ACCOUNT), { spendable, need: 0n }]]),
                lines: [],
                warnings: [],
            },
            envelope: null,
            leaf: { address: VALIDATOR_B, source: 'local' },
        },
    },
});

const settledQuote = (outputRao: bigint | null = 2n * TAO) => ({
    estimatedOutputRao: outputRao,
    estimatedInputRao: null,
    limitPriceRao: '505000000',
    limitBasis: null,
    isCurrent: true,
    loading: false,
    failed: false,
    sourceImpact: null,
    destImpact: null,
    taoLegRao: outputRao,
});

/** A quote that has priced nothing yet. */
const EMPTY_QUOTE = {
    estimatedInputRao: null,
    estimatedOutputRao: null,
    limitPriceRao: null,
    limitBasis: null,
    sourceImpact: null,
    destImpact: null,
    taoLegRao: null,
    isCurrent: true,
    loading: false,
    failed: false,
};

const position = (netuid: number, hotkey: string, alphaRao: bigint): SwapPositionEntry => ({
    netuid,
    hotkey,
    alphaRao,
    taoValueRao: (alphaRao * 500_000_000n) / TAO,
});

const formState = (source: SwapSide, dest: SwapSide, amountInput = ''): SwapState => ({
    ...createInitialSwapState({ source, dest }, 0.5, 'off'),
    amountInput,
});

/** The props the page hands the form; a test changes them and renders again. */
type FormProps = {
    active: boolean;
    blocked: boolean;
    usdMode: boolean;
    usdAvailable: boolean;
    taoUsdPrice: number;
    fx: { n: bigint; d: bigint } | null;
    taoUsdFresh: boolean;
};
let form: FormProps;

function renderForm(overrides: Partial<FormProps> = {}) {
    mockHarness.render(() =>
        SwapForm({
            ...form,
            ...overrides,
            usdHydrated: true,
            fiat: USD_META,
            onUsdDisplayActiveChange: mockFns.noop,
            onAskSavantSubnetChange: mockFns.noop,
            onUsdModeChange: mockFns.noop,
        } as Parameters<typeof SwapForm>[0])
    );
}

type Node = { type: unknown; props: Record<string, any> };
const flat = (node: any): Node[] =>
    node && typeof node === 'object'
        ? Array.isArray(node)
            ? node.flatMap(flat)
            : [
                  ...(node.type ? [node] : []),
                  ...[node.props?.children].flat(Infinity).flatMap(child => flat(child)),
              ]
        : [];
const all = () => flat(mockHarness.output);
const byTestID = (testID: string) => all().find(node => node.props?.testID === testID)!;
const byType = (type: string) => all().find(node => node.type === type)!;
const sourceCard = () => byTestID('swap-amount-source').props;
const destCard = () => byTestID('swap-amount-dest').props;
const detailsRow = () => byType('SwapTransactionDetails').props;
const shares = () => byType('AmountShares')?.props;
const frozen = (): SwapSnapshot[] =>
    mockDispatched
        .filter(action => action.type === 'freezeSnapshot')
        .map(action => action.snapshot);
const dispatchedTypes = () => mockDispatched.map(action => action.type);
const lastFeeCalls = () => mockFeeCalls[mockFeeCalls.length - 1];

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    jest.clearAllMocks();
    mockWallets = [mockConst.wallet];
    mockDispatched = [];
    mockFeeCalls = [];
    mockSliderInput = null;
    mockFootClearance = 12;
    mockRouteInput = null;
    mockSubmitInput = null;
    // A buy of SN5 with free TAO, nothing typed, the account's own key signing.
    mockState = formState(FREE_TAO_SIDE, netuidSide(5));
    mockSetup = {
        sourceHotkey: '',
        lockStatus: 'off',
        destHotkey: VALIDATOR_A,
        allPositions: true,
        allowPartial: false,
        positions: [],
        visiblePositions: [],
        eligibleSourcePositions: [],
        eligibleSourceTotalRao: 0n,
        positionsStatus: 'ready',
        subnets: [],
        alphaPricesRao: { '5': 500_000_000n, '7': 500_000_000n },
        priceSources: { '5': 'live', '7': 'live' },
        alphaPrices: {},
        chainAlphaPrices: null,
        limitPriceDescriptor: {
            available: true,
            currentRate: null,
            direction: 'ceiling',
            unitLabel: 'τ',
        },
        minStakeRao: MIN_STAKE,
        freeTaoRao: 10n * TAO,
        availableRao: null,
        amountRao: null,
        mevSupport: { external: false, direct: false, personal: false },
        relaySelection: { kind: 'taoapp' },
        personalRelay: null,
        routed: false,
        spendableRao: 9n * TAO,
        fee: { feeRao: TAO / 1000n, isCurrent: true },
        quote: settledQuote(),
        signingRoute: NO_ROUTE,
        inFlight: null,
    };
    form = {
        active: true,
        blocked: false,
        usdMode: false,
        usdAvailable: true,
        taoUsdPrice: 0,
        fx: null,
        taoUsdFresh: false,
    };
});
afterEach(() => mockHarness.unmount());

/** A sale of subnet 5's alpha for free TAO: its dollar rate rests on 5's spot. */
const SALE = { source: netuidSide(5), dest: FREE_TAO_SIDE };
const ALPHA_RAO = 250_000_000n; // 0.25 τ per alpha.
const saleRoute = () =>
    buildSwapRoute({
        ...SALE,
        hotkey: VALIDATOR_A,
        destHotkey: '',
        allPositions: false,
        moveStakeLimitAvailable: true,
    });

/** Forty alpha of subnet 5 held on one validator, put up for sale, nothing quoted yet. */
function sellSubnet5() {
    const held = { netuid: 5, hotkey: VALIDATOR_A, alphaRao: 40n * TAO, taoValueRao: 10n * TAO };
    mockState = createInitialSwapState(SALE);
    Object.assign(mockSetup, {
        sourceHotkey: VALIDATOR_A,
        destHotkey: '',
        allPositions: false,
        positions: [held],
        visiblePositions: [held],
        eligibleSourcePositions: [held],
        eligibleSourceTotalRao: 40n * TAO,
        subnets: [{ netuid: 5, subnetName: 'Apex', tokenSymbol: 'α' }],
        // The display map always prices subnet 5, from whichever source it has.
        alphaPricesRao: { '5': ALPHA_RAO },
        priceSources: { '5': 'live' },
        alphaPrices: { '5': 0.25 },
        chainAlphaPrices: { '5': ALPHA_RAO },
        limitPriceDescriptor: {
            available: false,
            currentRate: null,
            direction: 'floor',
            unitLabel: 'τ',
        },
        minStakeRao: 500_000n,
        availableRao: 40n * TAO,
        mevSupport: { external: false, direct: true, personal: false },
        relaySelection: { kind: 'none' },
        quote: EMPTY_QUOTE,
    });
    Object.assign(form, { taoUsdPrice: 400, fx: { n: 1n, d: 1n }, taoUsdFresh: true });
}

describe('MAX and the shares on a showing form', () => {
    it('keep their place while the staking check runs: a wait is not a blocker', () => {
        // Every visit reads the selected subnet again; the shares must not give way to the
        // slider for that read and come back a moment later.
        mockConst.staking.status = 'checking';
        try {
            renderForm();
            expect(shares()).toBeDefined();
        } finally {
            mockConst.staking.status = 'ready';
        }
    });

    it('are live for the own key once what stays and the fee are both read', () => {
        renderForm();
        expect(sourceCard().maxDisabled).toBe(false);
        expect(shares().ready).toBe(true);
    });

    it('wait while what the account can spend is not read yet', () => {
        mockSetup.spendableRao = null;
        renderForm();
        expect(sourceCard().maxDisabled).toBe(true);
        expect(shares().ready).toBe(false);
    });

    it('wait while the fee for this trade is not priced, or priced for another shape', () => {
        mockSetup.fee = { feeRao: null, isCurrent: true };
        renderForm();
        expect(sourceCard().maxDisabled).toBe(true);
        expect(shares().ready).toBe(false);

        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockState = formState(FREE_TAO_SIDE, netuidSide(5));
        mockSetup.fee = { feeRao: TAO / 1000n, isCurrent: false };
        renderForm();
        expect(sourceCard().maxDisabled).toBe(true);
        expect(shares().ready).toBe(false);
    });

    it('wait while the balance is still the saved one, whatever else is read', () => {
        mockSetup.positionsStatus = 'loading';
        renderForm();
        expect(sourceCard().maxDisabled).toBe(true);
        expect(shares().ready).toBe(false);
    });

    it('wait for nothing on stake being sold: the fee is not taken from it', () => {
        mockState = formState(netuidSide(5), FREE_TAO_SIDE);
        mockSetup.positions = [position(5, VALIDATOR_A, 3n * TAO)];
        mockSetup.visiblePositions = mockSetup.positions;
        mockSetup.eligibleSourcePositions = mockSetup.positions;
        mockSetup.availableRao = 3n * TAO;
        mockSetup.sourceHotkey = VALIDATOR_A;
        mockSetup.spendableRao = null;
        mockSetup.fee = { feeRao: null, isCurrent: false };
        renderForm();
        expect(sourceCard().maxDisabled).toBe(false);
        expect(shares().ready).toBe(true);
    });

    it('rest on stake whose locks could not be read, and stay live while they are read', () => {
        mockState = formState(netuidSide(5), FREE_TAO_SIDE);
        mockSetup.positions = [position(5, VALIDATOR_A, 3n * TAO)];
        mockSetup.visiblePositions = mockSetup.positions;
        mockSetup.eligibleSourcePositions = mockSetup.positions;
        mockSetup.sourceHotkey = VALIDATOR_A;
        mockSetup.lockStatus = 'failed';
        renderForm();
        expect(sourceCard().maxDisabled).toBe(true);
        sourceCard().onMax();
        expect(mockDispatched).toEqual([]);

        // A read still running takes the tap and fills once it lands.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockSetup.lockStatus = 'checking';
        renderForm();
        expect(sourceCard().maxDisabled).toBe(false);
        expect(shares().ready).toBe(true);
        shares().onFill(50);
        expect(mockDispatched).toContainEqual({
            type: 'requestFill',
            account: ACCOUNT,
            percent: 50,
        });

        // Not on a balance that is still the saved one.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockSetup.positionsStatus = 'loading';
        renderForm();
        expect(sourceCard().maxDisabled).toBe(true);
        expect(shares().ready).toBe(false);
    });
});

describe('MAX on a hidden form', () => {
    it('is not held back: a fade set out of sight would stay on return', () => {
        mockSetup.spendableRao = null;
        mockSetup.fee = { feeRao: null, isCurrent: false };
        renderForm({ active: false });
        expect(sourceCard().maxDisabled).toBe(false);
    });

    it('follows the balance alone', () => {
        mockSetup.positionsStatus = 'loading';
        renderForm({ active: false });
        expect(sourceCard().maxDisabled).toBe(true);
    });
});

describe('MAX through a route', () => {
    it('waits until the route counts what the account may spend', () => {
        mockSetup.routed = true;
        // The own key's figures are known and do not matter here.
        renderForm();
        expect(sourceCard().maxDisabled).toBe(true);
        expect(shares().ready).toBe(false);
    });

    it('is live once the route counted it, whatever the own key has read', () => {
        mockSetup.routed = true;
        mockSetup.spendableRao = null;
        mockSetup.fee = { feeRao: null, isCurrent: false };
        mockSetup.signingRoute = routeWithLimit(4n * TAO);
        renderForm();
        expect(sourceCard().maxDisabled).toBe(false);
        expect(shares().ready).toBe(true);
        // And it fills exactly what the route counted.
        sourceCard().onMax();
        expect(mockDispatched).toContainEqual({ type: 'setAmount', value: '4' });
    });

    it('fills what the one routed spend limit says, the rule Send’s MAX reads too', () => {
        const signingRoute = jest.requireActual('@/src/lib/signing-route');
        const rule = signingRoute.routedSpendLimit;
        const limit = jest.spyOn(signingRoute, 'routedSpendLimit');
        // Whatever the rule decides is what MAX fills, to the rao: no second copy of it here.
        limit.mockImplementation((input: unknown) => ({ ...rule(input), maxRao: 3n * TAO + 7n }));
        try {
            mockSetup.routed = true;
            mockSetup.signingRoute = routeWithLimit(4n * TAO);
            renderForm();
            expect(limit).toHaveBeenCalledWith(
                expect.objectContaining({ spendableRao: mockSetup.freeTaoRao })
            );
            sourceCard().onMax();
            expect(mockDispatched).toContainEqual({ type: 'setAmount', value: '3.000000007' });
        } finally {
            limit.mockRestore();
        }
    });
});

describe('the review the form freezes', () => {
    it('is frozen from the trade’s own calls once the quote and the fee are in', () => {
        mockState = formState(FREE_TAO_SIDE, netuidSide(5), '1');
        renderForm();
        const snapshots = frozen();
        expect(snapshots).toHaveLength(1);
        expect(planSwapCalls(snapshots[0], snapshots[0].route)).toEqual([
            {
                call: 'addStakeLimit',
                hotkey: VALIDATOR_A,
                netuid: 5,
                amountRao: TAO,
                limitPriceRao: '505000000',
                allowPartial: false,
            },
        ]);
        expect(byTestID('swap-confirm-slider')).toBeDefined();
    });

    it('is never frozen from a stand-in: a buy with no validator prices its fee and waits', () => {
        mockState = formState(FREE_TAO_SIDE, netuidSide(5), '1');
        mockSetup.destHotkey = '';
        renderForm();
        // The fee is priced on the account standing in for the validator...
        expect(lastFeeCalls()).toEqual([
            expect.objectContaining({ call: 'addStakeLimit', hotkey: ACCOUNT, netuid: 5 }),
        ]);
        // ...and nothing it could sign is frozen from that.
        expect(frozen()).toEqual([]);
        expect(byTestID('swap-confirm-slider').props.disabled).toBe(true);
    });

    it('is what the slider signs, planned again from the frozen review, not from the form', async () => {
        mockState = formState(FREE_TAO_SIDE, netuidSide(5), '1');
        renderForm();
        const [snapshot] = frozen();
        // A finger on the slider holds the review still; the validator resolves anew meanwhile.
        byTestID('swap-confirm-slider').props.onHoldChange(true);
        mockSetup.destHotkey = VALIDATOR_B;
        mockHarness.render();
        expect(frozen()).toHaveLength(1);
        byTestID('swap-confirm-slider').props.onConfirm();

        expect(mockFns.submit).toHaveBeenCalledTimes(1);
        const [signed, calls] = mockFns.submit.mock.calls[0] as unknown as [
            SwapSnapshot,
            unknown[],
        ];
        expect(signed).toBe(snapshot);
        expect(calls).toEqual([
            expect.objectContaining({ call: 'addStakeLimit', hotkey: VALIDATOR_A, amountRao: TAO }),
        ]);
    });
});

describe('a fee that could not be priced', () => {
    it('is asked again by a press on the slot that says so, and holds MAX meanwhile', () => {
        mockState = formState(FREE_TAO_SIDE, netuidSide(5), '1');
        mockSetup.fee = { feeRao: null, isCurrent: true };
        renderForm();
        const pill = byTestID('swap-shares-fault');
        expect(pill.props.label).toBe('Fee unavailable');
        pill.props.onPress();
        expect(mockFns.feeRetry).toHaveBeenCalledTimes(1);
        expect(mockFns.minBuyRetry).not.toHaveBeenCalled();
        expect(sourceCard().maxDisabled).toBe(true);
    });
});

describe('the minimum, tapped in dollars', () => {
    it('puts the minimum in the amount to the rao, and a plain figure in the field', () => {
        // $1,000,000 per τ: the 0.002 τ minimum is $2,000.00, past a thousand.
        mockState = formState(FREE_TAO_SIDE, netuidSide(5), '0.000001');
        renderForm({
            usdMode: true,
            taoUsdPrice: 1_000_000,
            fx: { n: 1n, d: 1n },
            taoUsdFresh: true,
        });
        const minimum = byTestID('swap-fill-minimum');
        // The figure that is read groups its thousands…
        expect(minimum.props.accessibilityLabel).toBe('Use the minimum stake, $2,000.00');
        minimum.props.onPress();
        mockHarness.render();
        // …and what the field holds, and the amount sized from it, never do.
        expect(mockDispatched).toContainEqual({ type: 'setAmount', value: '0.002' });
        expect(sourceCard().value).toBe('2000.00');
    });
});

describe('dust on the form', () => {
    // SN5: a real holding. SN7: one position of dust, worth less than the chain minimum.
    const real = position(5, VALIDATOR_A, 3n * TAO);
    const dust = position(7, VALIDATOR_B, 1_000n);
    beforeEach(() => {
        mockSetup.positions = [real, dust];
        mockSetup.visiblePositions = [real];
    });

    it('keeps dust off the pickers’ shelf: a subnet held only in dust reads as not held', () => {
        renderForm();
        const picker = byType('SwapSidePicker').props;
        expect(picker.getStakeRaoForNetuid(5)).toBe(3n * TAO);
        expect(picker.getStakeRaoForNetuid(7)).toBe(0n);
    });

    it('flips only onto a side the account can stand on', () => {
        renderForm();
        byTestID('swap-direction-button').props.onPress();
        const flip = mockDispatched.find(action => action.type === 'flip');
        expect(flip.positions).toEqual([{ netuid: 5, stake: Number(3n * TAO) }]);
    });

    it('explains a source held only in dust, rather than calling it short', () => {
        mockState = formState(netuidSide(7), FREE_TAO_SIDE, '0.000001');
        mockSetup.sourceHotkey = VALIDATOR_B;
        mockSetup.availableRao = 0n;
        renderForm();
        expect(byTestID('swap-shares-fault').props.label).toBe('Position below minimum');
    });

    it('still shows what is held in dust on the receiving card, to the rao', () => {
        mockState = formState(FREE_TAO_SIDE, netuidSide(7));
        renderForm();
        expect(destCard().balanceText).toContain('0.000001');
    });

    it('lets the pair stand in Simple on a subnet held only in dust, to say why it cannot go', () => {
        mockState = formState(FREE_TAO_SIDE, netuidSide(7));
        renderForm();
        expect(byType('SwapSidePicker').props.hiddenNetuid).toBeNull();
    });
});

// "You pay" takes dollars only on the pool's live spot (the controller's chain prices), never
// on the display fallback; "You receive" is always counted in its own tokens; typed dollars
// outlive a moment without entry authority; and the details row wears the price warning while
// any price the trade is figured from is not live.
describe('the swap form’s dollars and its price warning', () => {
    beforeEach(() => {
        sellSubnet5();
        form.usdMode = true;
    });

    it('takes dollars on “You pay” at the pool’s live spot', () => {
        renderForm();
        expect(sourceCard()).toMatchObject({ unit: '$', unitName: USD_META.name, maxDecimals: 2 });
        // $100 at $400 per τ and 0.25 τ per alpha is one alpha.
        sourceCard().onChangeValue('100');
        renderForm();
        expect(mockState.amountInput).toBe('1');
        expect(sourceCard().value).toBe('100');
    });

    it('does not take dollars on the display fallback while the chain spot is not live', () => {
        mockSetup.chainAlphaPrices = null;
        mockSetup.priceSources = { '5': 'backend' };
        renderForm();
        // The page still speaks dollars about it, but the field is counted in alpha.
        expect(sourceCard().unit).not.toBe('$');
        expect(sourceCard().showEquivalent).toBe(true);
        sourceCard().onChangeValue('100');
        renderForm();
        expect(mockState.amountInput).toBe('100');
    });

    it('counts “You receive” in its own tokens, even while “You pay” takes dollars', () => {
        renderForm();
        expect(sourceCard().unit).toBe('$');
        expect(destCard().unit).toBe('τ');
        destCard().onChangeValue('3');
        renderForm();
        expect(mockState.outputInput).toBe('3');
        expect(mockState.lastEditedField).toBe('output');
    });

    it('keeps typed dollars through a moment without entry authority', () => {
        renderForm();
        sourceCard().onChangeValue('100');
        renderForm();
        expect(sourceCard().value).toBe('100');

        form.taoUsdFresh = false;
        renderForm();
        // The field falls back to the tokens the dollars sized; the amount does not move.
        expect(sourceCard().unit).not.toBe('$');
        expect(sourceCard().value).toBe('1');
        expect(mockState.amountInput).toBe('1');

        form.taoUsdFresh = true;
        renderForm();
        expect(sourceCard()).toMatchObject({ unit: '$', value: '100' });
    });

    it('wears the price warning on the details row while a price is not the pool’s, read now', () => {
        renderForm();
        expect(detailsRow().priceWarning).toBe(false);
        mockSetup.priceSources = { '5': 'backend' };
        renderForm();
        expect(detailsRow().priceWarning).toBe(true);
    });

    it('wears it on a frozen review by the prices it froze with, not by the spot now', () => {
        const review = (live: boolean) =>
            ({
                operation: 'unstake',
                route: saleRoute(),
                ...SALE,
                amountRao: 1_000_000_000n,
                actualTotalRao: 1_000_000_000n,
                outputRao: 249_000_000n,
                limitPriceRao: '0',
                limitPriceUnit: 'τ/α',
                slippagePercent: 0.5,
                sourceImpact: null,
                destImpact: null,
                priceRows: [{ key: 'source', label: 'Apex', value: '0.25 τ', live }],
                allowPartial: false,
                mevMode: 'off',
                address: ACCOUNT,
                hotkey: VALIDATOR_A,
                destHotkey: '',
                batchEntries: [{ hotkey: VALIDATOR_A, amountRao: 1_000_000_000n }],
                fullExit: false,
                feeRao: 1_000_000n,
                feeComponents: [],
                feeKey: 'fee',
                relay: null,
                personalRelay: null,
                quoteKey: 'quote',
                takenAt: 1,
            }) as never;
        mockState = { ...mockState, amountInput: '1', snapshot: review(false) };
        renderForm();
        expect(detailsRow().priceWarning).toBe(true);

        mockState = { ...mockState, snapshot: review(true) };
        mockSetup.priceSources = { '5': 'backend' };
        renderForm();
        expect(detailsRow().priceWarning).toBe(false);
    });
});

// Filled for the account that asked once what sizes it has landed, dropped otherwise.
describe('a request to open the form on everything', () => {
    beforeEach(sellSubnet5);

    it('fills the whole balance for the account that asked, once it is live', () => {
        mockState = { ...mockState, fill: { account: ACCOUNT, percent: 100 } };
        renderForm();
        expect(mockDispatched).toEqual([
            { type: 'fillMax', account: ACCOUNT, source: SALE.source, value: '40' },
        ]);
        expect(mockState.amountInput).toBe('40');
    });

    it('waits while the balance or the minimum stake is unread, then fills', () => {
        mockState = { ...mockState, fill: { account: ACCOUNT, percent: 100 } };
        // An unread balance reads as nothing yet: that is a wait, not an empty source.
        mockSetup.positionsStatus = 'loading';
        mockSetup.availableRao = 0n;
        renderForm();
        mockSetup.positionsStatus = 'ready';
        mockSetup.availableRao = 40n * TAO;
        mockSetup.minStakeRao = null;
        renderForm();
        expect(mockDispatched).toEqual([]);
        expect(mockState.fill?.account).toBe(ACCOUNT);
        mockSetup.minStakeRao = 500_000n;
        renderForm();
        expect(dispatchedTypes()).toEqual(['fillMax']);
    });

    it('drops a request another account made, and fills nothing', () => {
        mockState = { ...mockState, fill: { account: VALIDATOR_B, percent: 100 } };
        renderForm();
        expect(dispatchedTypes()).toEqual(['dropFillMax']);
        expect(mockState.fill).toBeNull();
        expect(mockState.amountInput).toBe('');
    });

    it('drops it under a trade in the air, and with nothing to spend', () => {
        mockState = { ...mockState, fill: { account: ACCOUNT, percent: 100 } };
        mockSetup.inFlight = { kind: 'swap' };
        renderForm();
        expect(dispatchedTypes()).toEqual(['dropFillMax']);

        mockDispatched.length = 0;
        mockSetup.inFlight = null;
        mockState = { ...mockState, fill: { account: ACCOUNT, percent: 100 } };
        mockSetup.availableRao = 0n;
        renderForm();
        expect(dispatchedTypes()).toEqual(['dropFillMax']);
        expect(mockState.amountInput).toBe('');
    });
});

describe('a limit-priced trade', () => {
    const priced = { estimatedOutputRao: 249_000_000n, taoLegRao: 250_000_000n };
    beforeEach(() => {
        sellSubnet5();
        // One alpha of subnet 5 sold, on a network whose shield modes all exist.
        mockSetup.amountRao = TAO;
        mockSetup.mevSupport = { external: true, direct: true, personal: true };
    });

    it('is refused while its limit price is missing, or is the no-floor sentinel', () => {
        for (const limitPriceRao of [null, '0']) {
            mockSetup.quote = { ...EMPTY_QUOTE, ...priced, limitPriceRao };
            renderForm();
            expect(mockSliderInput.issue).toMatchObject({
                word: 'Price unavailable',
                cause: 'blocker',
            });
        }
    });

    it('waits, not refused, while the quote that brings its limit price is on its way', () => {
        // The amount just filled: the quote not asked for yet, then being read.
        for (const onItsWay of [{ loading: false }, { loading: true }]) {
            mockSetup.quote = { ...EMPTY_QUOTE, isCurrent: false, ...onItsWay };
            renderForm();
            expect(mockSliderInput.issue).toMatchObject({ word: 'Getting quote…', cause: 'wait' });
        }
    });

    it('waits, not refused, while the fee is being read for the figures as they are', () => {
        mockSetup.quote = { ...EMPTY_QUOTE, ...priced, limitPriceRao: '240000000' };
        mockSetup.fee = { feeRao: null, isCurrent: true, loading: true };
        renderForm();
        expect(mockSliderInput.issue).toMatchObject({ word: 'Estimating fee…', cause: 'wait' });
    });

    it('slides once the quote carries a price guard', () => {
        mockSetup.quote = { ...EMPTY_QUOTE, ...priced, limitPriceRao: '240000000' };
        renderForm();
        expect(mockSliderInput.issue).toBeNull();
    });
});

describe('the relay the gear shows', () => {
    beforeEach(sellSubnet5);

    it('hands the gear the account behind a relay of the user’s own, for its badge', () => {
        const relayWallet = { id: 'w2', source: 'imported', label: 'Relay', address: VALIDATOR_B };
        mockWallets = [mockConst.wallet, relayWallet];
        mockSetup.relaySelection = { kind: 'account' };
        mockSetup.personalRelay = { walletId: 'w2', address: VALIDATOR_B, label: 'Relay' };
        renderForm();
        expect(byType('SwapAdvancedPanel').props.relay).toEqual({
            label: 'Relay',
            address: VALIDATOR_B,
            isTaoApp: false,
            wallet: relayWallet,
        });
    });
});

describe('the form under a blocked page', () => {
    beforeEach(sellSubnet5);
    const sheets = () => ({
        side: byType('SwapSidePicker').props.visible,
        gear: all().find(
            node =>
                node.type === 'BottomModal' &&
                flat(node.props.children).some(child => child.type === 'SwapAdvancedPanel')
        )!.props.visible,
    });

    it('closes the token sheet when the page is blocked, and keeps it shut once free', () => {
        renderForm();
        sourceCard().token.onPress();
        renderForm();
        expect(sheets().side).toBe(true);
        form.blocked = true;
        renderForm();
        expect(sheets().side).toBe(false);
        form.blocked = false;
        renderForm();
        expect(sheets().side).toBe(false);
    });

    it('closes the settings sheet the same way', () => {
        renderForm();
        byType('SwapGearButton').props.onToggle();
        renderForm();
        expect(sheets().gear).toBe(true);
        form.blocked = true;
        renderForm();
        expect(sheets().gear).toBe(false);
        form.blocked = false;
        renderForm();
        expect(sheets().gear).toBe(false);
    });

    it('hands the block to its details row, and opens no sheet while blocked', () => {
        form.blocked = true;
        renderForm();
        expect(detailsRow().blocked).toBe(true);
        sourceCard().token.onPress();
        renderForm();
        expect(sheets()).toEqual({ side: false, gear: false });
        form.blocked = false;
        renderForm();
        expect(detailsRow().blocked).toBe(false);
    });
});

describe('the trade’s journal entry', () => {
    it('holds the send until the journal has written it, and hands a failed write back as a stop', async () => {
        mockState = formState(FREE_TAO_SIDE, netuidSide(5), '1');
        renderForm();
        const [snapshot] = frozen();
        const record = {
            scope: { genesisHash: 'g' },
            extrinsicHash: '0xtrade',
            shielded: false,
            bookedNonce: 3,
            blockNumberAtSubmit: 100,
            address: ACCOUNT,
            snapshot,
        };
        let finishWrite!: () => void;
        mockFns.record.mockReturnValueOnce(
            new Promise<void>(resolve => {
                finishWrite = resolve;
            })
        );
        let written = false;
        const held = (mockSubmitInput.onPending(record) as Promise<void>).then(() => {
            written = true;
        });
        expect(mockFns.record).toHaveBeenCalledWith(
            expect.objectContaining({ id: '0xtrade', kind: 'swap', address: ACCOUNT }),
            record.scope,
            { notify: false }
        );
        await new Promise(resolve => setImmediate(resolve));
        expect(written).toBe(false);
        finishWrite();
        await held;
        expect(written).toBe(true);

        mockFns.record.mockRejectedValueOnce(new Error('disk full'));
        await expect(mockSubmitInput.onPending(record)).rejects.toThrow('disk full');
    });
});

describe('a route that waits', () => {
    const { SWAP_LATE_REFUSAL } = jest.requireActual('@/src/lib/signing-route');
    const waiting = { hops: [{ kind: 'multisig' }], modes: ['collect'] };

    it('is not refused for a trade that has no calls yet', () => {
        // A sale with nothing typed: nothing stands in for it, so there is no call to judge.
        sellSubnet5();
        mockSetup.routed = true;
        renderForm();
        expect(mockRouteInput.intent).toBeNull();
        expect(mockRouteInput.refuse(waiting)).toBeNull();
    });

    it('is refused for a buy that fills in part, judged on the call that stands in for it', () => {
        mockSetup.routed = true;
        mockSetup.allowPartial = true;
        renderForm();
        expect(mockRouteInput.refuse(waiting)).toBe(SWAP_LATE_REFUSAL);
        mockSetup.allowPartial = false;
        renderForm();
        expect(mockRouteInput.refuse(waiting)).toBeNull();
    });

    it('opens the swap settings from the slider when partial fill is what refuses it', () => {
        mockState = formState(FREE_TAO_SIDE, netuidSide(5), '1');
        mockSetup.routed = true;
        mockSetup.allowPartial = true;
        mockSetup.signingRoute = {
            ...routeWithLimit(4n * TAO),
            takenRoute: { ...waiting, stages: [{ kind: 'open-multisig' }] },
        };
        renderForm();
        const gear = () =>
            all().find(
                node =>
                    node.type === 'BottomModal' &&
                    flat(node.props.children).some(child => child.type === 'SwapAdvancedPanel')
            )!.props.visible;
        expect(mockSliderInput.issue).toMatchObject({ word: 'Turn off partial fill' });
        expect(gear()).toBe(false);
        byTestID('swap-confirm-slider').props.onBlockedPress();
        renderForm();
        expect(gear()).toBe(true);
    });
});

describe('the form over a trade in flight', () => {
    /** A buy of SN5 reviewed on validator A, receiving 2 α, and the flight it went out as. */
    function flightOfABuy() {
        mockState = formState(FREE_TAO_SIDE, netuidSide(5), '1');
        renderForm();
        const [snapshot] = frozen();
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockDispatched = [];
        mockState = formState(FREE_TAO_SIDE, netuidSide(5));
        return snapshot;
    }

    it('names the signed trade’s validator and receives its output, not the form’s now', async () => {
        const snapshot = flightOfABuy();
        // Since then the form would land on validator B, and the pool would quote 3 α.
        mockSetup.destHotkey = VALIDATOR_B;
        mockSetup.quote = settledQuote(3n * TAO);
        mockSetup.inFlight = { kind: 'swap', snapshot, summary: null, step: 'verifying' };
        renderForm();
        await mockHarness.flush();
        expect(destCard().validator).toMatchObject({ hotkey: VALIDATOR_A });
        expect(destCard().value).toBe('2');
    });

    it('shows the form as it stands under a flight it does not hold', async () => {
        const snapshot = flightOfABuy();
        mockSetup.destHotkey = VALIDATOR_B;
        mockSetup.quote = settledQuote(3n * TAO);
        // Another account's trade: the form is not restored onto it.
        mockSetup.inFlight = {
            kind: 'swap',
            snapshot: { ...snapshot, address: VALIDATOR_B },
            summary: null,
            step: 'verifying',
        };
        renderForm();
        await mockHarness.flush();
        // The pool's quote now, and no validator row: this form does not offer one, and the
        // trade it would name elsewhere is not its own.
        expect(destCard().value).toBe('3');
        expect(destCard().validator).toBeUndefined();
    });
});

describe('the form’s foot', () => {
    /** The room under the keys: the foot's bottom padding, the slot and the keys above it. */
    const footRoom = (): number => {
        const foot = all().find(
            node => Array.isArray(node.props?.style) && node.props.style[0]?.marginTop === 'auto'
        )!;
        return foot.props.style[1].paddingBottom;
    };

    it('leaves under the keys the room every page leaves the floating glyph', () => {
        renderForm();
        expect(footRoom()).toBe(12);
        mockFootClearance = 54;
        renderForm();
        expect(footRoom()).toBe(54);
    });
});
