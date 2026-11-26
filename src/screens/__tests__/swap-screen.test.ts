/**
 * The Swap page.
 *
 * Under its overlay: the form stays mounted (a trade typed is not lost to a reload), but
 * cannot be touched or read while the page loads or failed; and the balances count as read
 * only when the snapshot shown is the active account's, on this network.
 *
 * Its visits: leaving the tab starts the trade over — left for another tab, only once the
 * switch's movement has carried the page away, and a request that arrives meanwhile is kept
 * for the visit it opens.
 *
 * Its money: the TAO/USD price may size an amount only while its observation is recent, and
 * that authority ends on a deadline of its own — not at the next render something else
 * causes. The swap form takes it from the same hook every amount form does.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';
import { TAO_USD_ENTRY_FRESH_MS } from '@/src/lib/swap/usd-mode';
import { USD_META } from '@/src/lib/fiat-currencies';
import type { StrictTaoUsdObservation } from '@/src/lib/watch-price-source';

let mockHarness: ReactHookHarness<any>;
const A = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const B = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
const mockPlatform = { OS: 'ios' };
let mockWallet: {
    wallets: unknown[];
    activeWallet: { address: string } | null;
    isHydrated: boolean;
};
let mockPortfolio: Record<string, unknown>;
let mockSubtensor: Record<string, unknown>;
let mockNetwork: { capabilities: Record<string, boolean>; generation: number };
let mockServesBackend = true;
let mockObservation: StrictTaoUsdObservation | null = null;
const mockRefresh = jest.fn(async () => undefined);
const mockRetryTrade = jest.fn(async () => undefined);
const mockDismiss = jest.fn();
let mockBlur: (() => void) | null = null;
/** The tab the navigator stands on: 0 is Swap. */
let mockTabIndex = 0;
let mockRouteParams: { requestId: number } | undefined;

let mockWindow = { width: 390, height: 844 };
jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (value: unknown) => mockHarness.useState(value),
        useRef: (value: unknown) => mockHarness.useRef(value),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
jest.mock('react-native', () => ({
    Keyboard: { dismiss: () => mockDismiss() },
    get Platform() {
        return mockPlatform;
    },
    StyleSheet: { create: (value: unknown) => value },
    View: 'View',
}));
jest.mock('@react-navigation/native', () => ({
    useIsFocused: () => true,
    useNavigation: () => ({
        addListener: (event: string, listener: () => void) => {
            if (event === 'blur') mockBlur = listener;
            return () => undefined;
        },
        getState: () => ({ index: mockTabIndex, routes: [{ key: 'swap' }, { key: 'wallet' }] }),
    }),
    useRoute: () => ({ key: 'swap', params: mockRouteParams }),
}));
jest.mock('@/src/hooks/useChainLoadingLabel', () => ({
    useChainLoadingLabel: (label: string) => label,
}));
jest.mock('@/src/components/AccountHeaderRow', () => ({ AccountHeaderRow: 'AccountHeaderRow' }));
jest.mock('@/src/components/ScreenWrapper', () => ({ ScreenWrapper: 'Screen' }));
jest.mock('@/src/components/AskSavantBar', () => ({ AskSavantBar: 'AskSavantBar' }));
jest.mock('@/src/components/swap/SwapForm', () => ({ SwapForm: 'SwapForm' }));
jest.mock('@/src/components/ui/LoadingState', () => ({ LoadingState: 'LoadingState' }));
jest.mock('@/src/screens/ActivityScreen', () => ({ ActivityPage: 'ActivityPage' }));
jest.mock('@/src/components/ui/TwoPane', () => ({ TwoPane: 'TwoPane' }));
jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => mockWindow)
);
jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => mockNetwork }));
jest.mock('@/src/contexts/SwapController', () => ({ SwapControllerProvider: 'Controller' }));
jest.mock('@/src/contexts/action-modals', () => ({
    useActionModals: () => ({ openAccountSheet: jest.fn(), openAddAccount: jest.fn() }),
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({ usePortfolio: () => mockPortfolio }));
jest.mock('@/src/hooks/use-subtensor', () => ({ useSubtensor: () => mockSubtensor }));
jest.mock('@/src/hooks/useWallet', () => ({ useWallet: () => mockWallet }));
jest.mock('@/src/contexts/AlphaPricesContext', () => ({ useFastAlphaPrices: jest.fn() }));
jest.mock('@/src/backendless/availability', () => ({ servesBackend: () => mockServesBackend }));
// useTaoUsdEntry runs for real; these are its own sources: the app-wide choice, the price
// feed and the exchange rate.
jest.mock('@/src/hooks/useUsdToggle', () => ({
    useUsdToggle: () => ({ isUsdMode: true, setUsdMode: jest.fn(), isHydrated: true }),
}));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    useTaoUsdPrice: () => ({
        taoUsdPrice: mockObservation?.priceUsd ?? 0,
        taoUsdPriceObservation: mockObservation,
    }),
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    useFiatCurrency: () => ({
        fxRatio: { n: 1n, d: 1n },
        fxObservedAt: null,
        meta: mockFiat,
    }),
}));
const mockFiat = USD_META;

const { useTaoUsdEntry } =
    require('@/src/hooks/useTaoUsdEntry') as typeof import('@/src/hooks/useTaoUsdEntry');
const { SwapScreen } = require('../SwapScreen') as typeof import('../SwapScreen');
const { forgetTabSwitches, tabSwitchListeners } =
    require('@/src/navigation/tab-switch') as typeof import('@/src/navigation/tab-switch');

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
/** The form's side of the two-pane frame (all of it on a phone). */
const nodes = () => walk(mockHarness.output?.props?.list ?? mockHarness.output);
const find = (type: string) => nodes().find(node => node.type === type)?.props;
const gate = () => {
    // The innermost view holding the form: the one the overlay gates.
    const content = nodes()
        .filter(
            node =>
                node.type === 'View' && walk(node.props.children).some(n => n.type === 'SwapForm')
        )
        .at(-1);
    return content.props;
};
const render = () => mockHarness.render(() => SwapScreen());
const advance = async (ms: number) => {
    jest.advanceTimersByTime(ms);
    await mockHarness.flush();
};

const NOW = 1_700_000_000_000;

beforeEach(() => {
    jest.clearAllMocks();
    mockPlatform.OS = 'ios';
    mockServesBackend = true;
    // A network with no dollar price, and no price observed: the page speaks τ.
    mockNetwork = { capabilities: {}, generation: 7 };
    mockObservation = null;
    mockWallet = { wallets: [{}], activeWallet: { address: A }, isHydrated: true };
    mockPortfolio = {
        unstakedRao: 5_000_000_000n,
        refresh: mockRefresh,
        hasVisibleWalletSnapshot: true,
        snapshotAddress: A,
        chainErrorGeneration: null,
        screenerFailed: false,
        screenerObservedAt: 1,
    };
    mockSubtensor = {
        hasVisibleSubnetTradeData: true,
        subnetTradeErrorGeneration: null,
        retrySubnetTradeItems: mockRetryTrade,
    };
    mockBlur = null;
    mockWindow = { width: 390, height: 844 };
    mockTabIndex = 0;
    mockRouteParams = undefined;
    mockHarness = new ReactHookHarness();
});
afterEach(() => {
    mockHarness.unmount();
    forgetTabSwitches();
});

describe('the Swap page’s visits', () => {
    it('starts the trade over at once when a page is pushed over the tabs', () => {
        render();
        expect(find('Controller').visitEpoch).toBe('0:0');
        mockBlur?.();
        mockHarness.render();
        expect(find('Controller').visitEpoch).toBe('1:0');
    });

    it('starts it over only as the switch ends: the page going away is still in view', () => {
        render();
        // The tabs stand on another tab, and the page hears it is left before anything is
        // told of the movement: the trade waits for its end all the same.
        mockTabIndex = 1;
        mockBlur?.();
        mockHarness.render();
        expect(find('Controller').visitEpoch).toBe('0:0');
        tabSwitchListeners.transitionStart();
        mockHarness.render();
        expect(find('Controller').visitEpoch).toBe('0:0');
        tabSwitchListeners.transitionEnd();
        mockHarness.render();
        expect(find('Controller').visitEpoch).toBe('1:0');
    });

    it('keeps a request that arrives while the page is moving away for the visit it opens', () => {
        mockRouteParams = { requestId: 1 };
        render();
        expect(find('Controller').prefill).toBe(mockRouteParams);
        tabSwitchListeners.transitionStart();
        mockTabIndex = 1;
        mockBlur?.();
        // A Buy tapped on the tab arrived at, before the movement has ended.
        mockRouteParams = { requestId: 2 };
        mockTabIndex = 0;
        mockHarness.render();
        tabSwitchListeners.transitionEnd();
        mockHarness.render();
        // The request served is the one the page was left on, so the new one still prefills.
        expect(find('Controller')).toMatchObject({ visitEpoch: '1:2', prefill: mockRouteParams });
        // Left again and come back to by hand, the page opens clean.
        mockBlur?.();
        mockHarness.render();
        expect(find('Controller').visitEpoch).toBe('2:2');
        expect(find('Controller').prefill).toBeUndefined();
    });
});

describe('the Swap page’s overlay gate', () => {
    it('lets the form be used once everything it needs is read', () => {
        render();
        expect(find('SwapForm').blocked).toBe(false);
        expect(gate()).toMatchObject({
            pointerEvents: 'auto',
            accessibilityElementsHidden: false,
            importantForAccessibility: 'auto',
        });
        expect(find('LoadingState')).toMatchObject({ mode: 'overlay', status: 'ready' });
        expect(find('AccountHeaderRow').balance).toBe('5 τ');
        // The account signs here: the header draws a Ledger’s state in its badge.
        expect(find('AccountHeaderRow').signing).toBe(true);
    });

    it('keeps the form mounted, untouchable and hidden from VoiceOver while it loads', () => {
        mockWallet = { ...mockWallet, isHydrated: false };
        render();
        expect(find('Controller')).toBeDefined();
        expect(find('SwapForm').blocked).toBe(true);
        expect(gate()).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });
        expect(find('LoadingState')).toMatchObject({
            mode: 'overlay',
            status: 'loading',
            loadingLabel: 'Loading balances…',
        });
        expect(find('AccountHeaderRow').balance).toBeNull();
    });

    it('hides the form from TalkBack the Android way', () => {
        mockPlatform.OS = 'android';
        mockWallet = { ...mockWallet, isHydrated: false };
        render();
        expect(gate()).toMatchObject({
            pointerEvents: 'none',
            accessibilityElementsHidden: undefined,
            importantForAccessibility: 'no-hide-descendants',
        });
    });

    it('puts the keyboard away when the page becomes blocked', () => {
        render();
        expect(mockDismiss).not.toHaveBeenCalled();
        mockWallet = { ...mockWallet, isHydrated: false };
        render();
        expect(mockDismiss).toHaveBeenCalledTimes(1);
    });
});

describe('the Swap page’s balances', () => {
    it('waits while the snapshot shown is another account’s', () => {
        mockPortfolio = { ...mockPortfolio, snapshotAddress: B };
        render();
        expect(find('SwapForm').blocked).toBe(true);
        expect(find('LoadingState').status).toBe('loading');
        expect(find('AccountHeaderRow').balance).toBeNull();
    });

    it('fails only on this network’s live read, and retries the portfolio', () => {
        mockPortfolio = {
            ...mockPortfolio,
            hasVisibleWalletSnapshot: false,
            chainErrorGeneration: 6,
        };
        render();
        expect(find('LoadingState').status).toBe('loading');

        mockPortfolio = { ...mockPortfolio, chainErrorGeneration: 7 };
        render();
        expect(find('LoadingState')).toMatchObject({
            status: 'failed',
            failedLabel: 'Could not load balances.',
        });
        find('LoadingState').onRetry();
        expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it('needs no balances without an account, once the wallet store has been read', () => {
        mockWallet = { ...mockWallet, activeWallet: null };
        mockPortfolio = {
            ...mockPortfolio,
            hasVisibleWalletSnapshot: false,
            snapshotAddress: null,
        };
        render();
        expect(find('SwapForm').blocked).toBe(false);
        expect(find('AccountHeaderRow').balance).toBeNull();
        // Before the store is read, no account yet says nothing: the page waits for it.
        mockWallet = { ...mockWallet, isHydrated: false };
        render();
        expect(find('SwapForm').blocked).toBe(true);
        expect(find('LoadingState')).toMatchObject({
            status: 'loading',
            loadingLabel: 'Loading balances…',
        });
        expect(find('AccountHeaderRow').balance).toBeNull();
    });

    it('reads the subnet list from the chain where no backend serves it, and retries that', () => {
        mockServesBackend = false;
        mockPortfolio = { ...mockPortfolio, screenerObservedAt: null };
        mockSubtensor = {
            ...mockSubtensor,
            hasVisibleSubnetTradeData: false,
            subnetTradeErrorGeneration: 7,
        };
        render();
        expect(find('LoadingState')).toMatchObject({
            status: 'failed',
            failedLabel: 'Could not load subnets.',
        });
        find('LoadingState').onRetry();
        expect(mockRetryTrade).toHaveBeenCalledTimes(1);
        expect(mockRefresh).not.toHaveBeenCalled();
    });
});

describe('the TAO/USD price’s authority to size an amount', () => {
    beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
        jest.setSystemTime(NOW);
        mockNetwork = { capabilities: { taoUsd: true, backendAnalytics: true }, generation: 1 };
        mockObservation = { priceUsd: 400, change24hPercent: 0, observedAt: NOW };
    });
    afterEach(() => {
        // Its timers are cleared while they are still the fake ones.
        mockHarness.unmount();
        jest.useRealTimers();
    });

    it('ends at the observation’s deadline by itself, with no other render', async () => {
        mockHarness.render(() => useTaoUsdEntry());
        expect(mockHarness.output.fresh).toBe(true);

        jest.advanceTimersByTime(TAO_USD_ENTRY_FRESH_MS);
        mockHarness.render();
        expect(mockHarness.output.fresh).toBe(true);

        await advance(1);
        expect(mockHarness.output.fresh).toBe(false);
        // The price still explains an amount; it no longer sizes one.
        expect(mockHarness.output.taoUsdPrice).toBe(400);
        expect(mockHarness.output.usdMode).toBe(true);
    });

    it('never has authority from an observation already past its deadline', () => {
        mockObservation = {
            priceUsd: 400,
            change24hPercent: 0,
            observedAt: NOW - TAO_USD_ENTRY_FRESH_MS - 1,
        };
        mockHarness.render(() => useTaoUsdEntry());
        expect(mockHarness.output.fresh).toBe(false);
    });

    it('takes it from the swap form at the deadline without another provider render', async () => {
        render();
        expect(find('SwapForm')).toMatchObject({
            usdMode: true,
            taoUsdPrice: 400,
            taoUsdFresh: true,
        });

        await advance(TAO_USD_ENTRY_FRESH_MS + 1);
        expect(find('SwapForm')).toMatchObject({
            usdMode: true,
            taoUsdPrice: 400,
            taoUsdFresh: false,
        });
    });

    it('gives it back to the swap form with the next recent observation', async () => {
        render();
        await advance(TAO_USD_ENTRY_FRESH_MS + 1);
        expect(find('SwapForm').taoUsdFresh).toBe(false);

        mockObservation = { priceUsd: 410, change24hPercent: 0, observedAt: Date.now() };
        mockHarness.render();
        expect(find('SwapForm')).toMatchObject({ taoUsdPrice: 410, taoUsdFresh: true });
    });
});

describe('Swap on a window with room', () => {
    it('keeps the form a small phone wide, the account’s own swaps beside it', () => {
        mockWindow = { width: 852, height: 883 };
        render();
        const frame = mockHarness.output;
        expect(frame.type).toBe('TwoPane');
        expect(frame.props.twoPane).toBe(true);
        expect(frame.props.detail.type).toBe('ActivityPage');
        expect(frame.props.detail.props.only.kinds).toEqual(['swap']);
        expect(frame.props.detail.props.foot).toBe('savant');
    });
});
