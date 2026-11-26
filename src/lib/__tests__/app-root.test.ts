/**
 * The app root, drawn through the real App; the reset finalizer is the double, every provider a
 * stub. Once ready, the app hosts one help panel at its root: every screen the navigation draws
 * sits inside that host, and the host sits inside the theme its panel is painted with (sheets
 * host their own). A staged wallet reset that keeps failing at startup shows a recovery surface
 * with Retry. The splash is already gone by then, so a retry must keep the surface on screen —
 * muted and busy — until the app is really ready; an empty frame in between would be a blank
 * screen with no word.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;
type Pending = { resolve: () => void; reject: (cause: Error) => void };
const mockFinalizations: Pending[] = [];
const mockFinalizePendingWalletReset = jest.fn(
    () => new Promise<void>((resolve, reject) => mockFinalizations.push({ resolve, reject }))
);

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
        mockHarness.useCallback(callback, deps),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    useSyncExternalStore: (
        subscribe: (listener: () => void) => () => void,
        snapshot: () => unknown
    ) => mockHarness.useSyncExternalStore(subscribe, snapshot),
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (value: unknown) => value },
    Text: 'Text',
    TouchableOpacity: 'Touch',
    View: 'View',
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: 'GestureRoot' }));
jest.mock('react-native-get-random-values', () => ({}));
jest.mock('react-native-url-polyfill/auto', () => ({}));
const mockSentryInit = jest.fn();
jest.mock('@sentry/react-native', () => ({
    init: (options: unknown) => mockSentryInit(options),
    getClient: () => undefined,
    setUser: () => undefined,
    setContext: () => undefined,
    breadcrumbsIntegration: () => ({}),
    consoleLoggingIntegration: () => ({}),
    wrap: (component: unknown) => component,
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} } } }));
jest.mock('@/src/lib/sentry-privacy', () => ({
    sentryPrivacyOptions: {},
    sanitizeSentryEnvelope: () => undefined,
}));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('@react-navigation/native', () => ({ NavigationContainer: 'NavigationContainer' }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'SafeAreaProvider' }));
jest.mock('expo-splash-screen', () => ({
    preventAutoHideAsync: () => Promise.resolve(),
    hideAsync: () => Promise.resolve(),
}));
let mockFonts: [boolean, Error | null] = [true, null];
let mockLoadedFaces: string[] = [];
jest.mock('expo-font', () => ({
    useFonts: (faces: Record<string, unknown>) => {
        mockLoadedFaces = Object.keys(faces);
        return mockFonts;
    },
}));
jest.mock('@expo-google-fonts/onest', () => ({}));
jest.mock('@expo-google-fonts/jetbrains-mono', () => ({}));
jest.mock('expo-screen-orientation', () => ({
    lockAsync: () => Promise.resolve(),
    OrientationLock: { PORTRAIT_UP: 1 },
}));
jest.mock('@/src/lib/wallet-reset-pending', () => ({
    finalizePendingWalletReset: () => mockFinalizePendingWalletReset(),
}));
jest.mock('@/src/lib/reinstall-cleanup', () => ({
    clearReinstallLeftovers: () => Promise.resolve(),
}));
jest.mock('@/src/lib/support-id', () => ({ initializeSupportIdentity: () => Promise.resolve() }));
jest.mock('@/src/lib/app-surface-readiness', () => ({ markAppSurfaceReady: () => undefined }));
const mockSetNavigationReady = jest.fn();
jest.mock('@/src/lib/notification-navigation', () => ({
    notificationNavigationQueue: {
        setNavigationReady: (ready: boolean) => mockSetNavigationReady(ready),
    },
}));
jest.mock('@/src/lib/network-ux', () => ({ getNetworkSessionKey: () => 'session' }));
const mockPreferenceLoads = jest.fn();
jest.mock('@/src/lib/currency-preference', () => ({
    usdModeStore: { load: async () => mockPreferenceLoads('usd-mode') },
}));
jest.mock('@/src/lib/fiat-preference', () => ({ fiatCurrencyStore: { load: async () => 'usd' } }));
jest.mock('@/src/lib/wallet/position-sort-preference', () => ({
    walletPositionSortStore: { load: async () => 'value' },
}));
jest.mock('@/src/more/view-preference', () => ({
    moreViewStore: { load: async () => mockPreferenceLoads('more-view') },
}));
jest.mock('@/src/lib/preference-store', () => ({ usePreferenceLoaded: () => true }));
jest.mock('@/src/navigation/RootNavigator', () => ({ RootNavigator: 'RootNavigator' }));
jest.mock('@/src/components/dapp/DappRequestHost', () => ({ DappRequestHost: 'DappHost' }));
jest.mock('@/src/components/SheetHost', () => ({
    SheetHost: 'SheetHost',
    SheetCoveredApp: 'SheetCoveredApp',
}));
jest.mock('@/src/contexts/PureIntentsContext', () => ({ PureIntentsHost: 'PureIntentsHost' }));
jest.mock('@/src/components/NetworkStatus', () => ({ NetworkStatusTint: 'NetworkTint' }));
jest.mock('@/src/hooks/useDeveloperMode', () => ({ useDeveloperModeAppIcon: () => undefined }));
jest.mock('@/src/hooks/useDevAccounts', () => ({ useDevAccountsSync: () => undefined }));
jest.mock('@/src/contexts/PendingTransactionsContext', () => ({
    PendingTransactionsProvider: 'PendingTransactionsProvider',
}));
jest.mock('@/src/contexts/MevPreferenceContext', () => ({
    MevPreferenceProvider: 'MevPreferenceProvider',
}));
jest.mock('@/src/components/NetworkSwitchOverlay', () => ({
    NetworkSwitchOverlay: 'NetworkSwitchOverlay',
}));
jest.mock('@/src/components/savant/SavantGlow', () => ({
    SavantEdgeLight: 'SavantEdgeLight',
    SavantGlowPrewarm: 'SavantGlowPrewarm',
}));
jest.mock('@/src/navigation/navigationRef', () => ({ navigationRef: {} }));
jest.mock('@/src/contexts', () => ({
    WalletProvider: 'WalletProvider',
    ToastProvider: 'ToastProvider',
    HelpProvider: 'HelpProvider',
    TransactionMonitorProvider: 'TransactionMonitorProvider',
    PushNotificationProvider: 'PushNotificationProvider',
    TransactionActivityProvider: 'TransactionActivityProvider',
    AppModeProvider: 'AppModeProvider',
    AppLockProvider: 'AppLockProvider',
    NetworkProvider: 'NetworkProvider',
    ActionModalProvider: 'ActionModalProvider',
    useAppMode: () => ({ isHydrated: true }),
    useNetwork: () => ({ generation: 0 }),
    DeveloperNetworkSwitchProvider: 'DeveloperNetworkSwitchProvider',
}));
jest.mock('@/src/contexts/SubtensorContext', () => ({ SubtensorProvider: 'SubtensorProvider' }));
jest.mock('@/src/contexts/TaoUsdPriceContext', () => ({
    TaoUsdPriceProvider: 'TaoUsdPriceProvider',
}));
jest.mock('@/src/contexts/FiatCurrencyContext', () => ({
    FiatCurrencyProvider: 'FiatCurrencyProvider',
}));
jest.mock('@/src/contexts/PortfolioContext', () => ({ PortfolioProvider: 'PortfolioProvider' }));
jest.mock('@/src/contexts/WatchSyncContext', () => ({ WatchSyncProvider: 'WatchSyncProvider' }));
jest.mock('@/src/contexts/AlphaPricesContext', () => ({
    AlphaPricesProvider: 'AlphaPricesProvider',
}));
jest.mock('@/src/contexts/AccountsOverviewContext', () => ({
    AccountsOverviewProvider: 'AccountsOverviewProvider',
}));
jest.mock('@/src/theme', () => ({
    cinematicColors: {},
    componentSizes: {},
    getModeLayout: () => ({ radius: {} }),
    spacing: {},
    typography: { fontSize: {} },
    ThemeProvider: 'ThemeProvider',
    useTheme: () => ({ themeMode: 'dark', isHydrated: true }),
}));
jest.mock('@/src/components/LaunchReveal', () => ({
    LaunchReveal: 'LaunchReveal',
    LaunchScaledRoot: 'LaunchScaledRoot',
}));

// Metro defines it in the app; App reads it while it sets Sentry up.
(globalThis as { __DEV__?: boolean }).__DEV__ = true;
const App = (require('@/App') as { default: () => any }).default;

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}
const named = (nodes: any[], name: string) =>
    nodes.find(node => node.type === name || node.type?.name === name);

/** The recovery surface, drawn as its parent hands it down; null when App shows anything else. */
function surface() {
    const element = mockHarness.output;
    if (!element || typeof element.type !== 'function' || !('retrying' in element.props)) {
        return null;
    }
    const drawn = element.type(element.props);
    const retry = (function find(node: any): any {
        if (!node || typeof node !== 'object') return null;
        if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null;
        if (node.props?.testID === 'reset-recovery-retry') return node;
        return find(node.props?.children);
    })(drawn);
    return { retrying: element.props.retrying as boolean, retry: retry.props };
}

/** One startup attempt answered; failures wait out the app's own retry delay. */
async function answer(outcome: 'fail' | 'finish') {
    const attempt = mockFinalizations.shift()!;
    if (outcome === 'finish') attempt.resolve();
    else attempt.reject(new Error('keychain busy'));
    await mockHarness.flush();
    jest.advanceTimersByTime(1_000);
    await mockHarness.flush();
}
async function failStartup() {
    for (let attempt = 0; attempt < 3; attempt += 1) await answer('fail');
}

beforeEach(async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockFinalizations.length = 0;
    mockFinalizePendingWalletReset.mockClear();
    mockPreferenceLoads.mockClear();
    mockSetNavigationReady.mockClear();
    mockFonts = [true, null];
    mockHarness = new ReactHookHarness();
    mockHarness.render(() => App());
    await mockHarness.flush();
});
afterEach(() => {
    mockHarness.unmount();
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('the preference reads at start', () => {
    it('wait for a pending reset to wipe the disk: read before it, they would keep the old values', async () => {
        expect(mockPreferenceLoads).not.toHaveBeenCalled();
        await answer('finish');
        expect(mockPreferenceLoads).toHaveBeenCalledWith('usd-mode');
        expect(mockPreferenceLoads).toHaveBeenCalledWith('more-view');
    });
});

describe('the reset recovery surface', () => {
    it('appears with an active Retry once the startup attempts are spent', async () => {
        expect(surface()).toBeNull();
        await failStartup();
        expect(mockFinalizePendingWalletReset).toHaveBeenCalledTimes(3);
        const shown = surface()!;
        expect(shown.retrying).toBe(false);
        expect(shown.retry.disabled).toBe(false);
        expect(shown.retry.accessibilityState).toEqual({ disabled: false, busy: false });
    });

    it('stays on screen, muted and busy, while a retry attempt runs', async () => {
        await failStartup();
        surface()!.retry.onPress();
        await mockHarness.flush();
        expect(mockFinalizations).toHaveLength(1);

        const shown = surface();
        expect(shown).not.toBeNull();
        expect(shown!.retrying).toBe(true);
        expect(shown!.retry.disabled).toBe(true);
        expect(shown!.retry.accessibilityState).toEqual({ disabled: true, busy: true });
    });

    it('gives way to the app once the retry finishes the reset', async () => {
        await failStartup();
        surface()!.retry.onPress();
        await mockHarness.flush();
        await answer('finish');
        expect(surface()).toBeNull();
        expect(mockHarness.output).not.toBeNull();
    });

    it('offers Retry again when the retry attempts fail too', async () => {
        await failStartup();
        surface()!.retry.onPress();
        await mockHarness.flush();
        await failStartup();
        const shown = surface()!;
        expect(shown.retrying).toBe(false);
        expect(shown.retry.disabled).toBe(false);
    });
});

describe('the app root’s help panel', () => {
    it('hosts one help panel at the root, around every screen and inside the theme', async () => {
        await answer('finish');
        const app = walk(mockHarness.output);
        const hosts = app.filter(node => node.type === 'HelpProvider');
        expect(hosts).toHaveLength(1);
        // The root host is no sheet's: nothing hands it a back handle.
        expect(hosts[0].props.backRef).toBeUndefined();

        expect(named(walk(hosts[0].props.children), 'AppNavigation')).toBeDefined();
        expect(named(walk(named(app, 'ThemeProvider').props.children), 'HelpProvider')).toBe(
            hosts[0]
        );
    });
});

describe('the app navigation and the notification queue', () => {
    it('says navigation is ready once the container is, and no longer once the navigation is gone', async () => {
        await answer('finish');
        const navigation = named(walk(mockHarness.output), 'AppNavigation');
        const root = mockHarness;
        const drawn = new ReactHookHarness<any>();
        mockHarness = drawn;
        try {
            drawn.render(() => navigation.type(navigation.props));
            expect(mockSetNavigationReady).not.toHaveBeenCalled();
            named(walk(drawn.output), 'NavigationContainer').props.onReady();
            expect(mockSetNavigationReady.mock.calls).toEqual([[true]]);
            drawn.render();
            expect(mockSetNavigationReady.mock.calls).toEqual([[true]]);
            drawn.unmount();
            expect(mockSetNavigationReady.mock.calls).toEqual([[true], [false]]);
        } finally {
            mockHarness = root;
        }
    });
});

describe('Sentry at the app root', () => {
    it('starts the JS side by hand, leaving the native start to the privacy plugin', () => {
        expect(mockSentryInit).toHaveBeenCalledTimes(1);
        expect(mockSentryInit).toHaveBeenCalledWith(
            expect.objectContaining({ autoInitializeNativeSdk: false })
        );
    });
});

describe('the app root’s fonts', () => {
    /** Starts the app again with the fonts in the given state, the reset finished. */
    async function start(fonts: [boolean, Error | null]) {
        mockHarness.unmount();
        mockFinalizations.length = 0;
        mockFonts = fonts;
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => App());
        await mockHarness.flush();
        await answer('finish');
    }

    it('loads exactly the faces the theme resolves its roles to', () => {
        const { fontFaces } = jest.requireActual('@/src/theme') as typeof import('@/src/theme');
        const named = Object.values(fontFaces).flatMap(family => Object.values(family) as string[]);
        // Every face the theme can hand out is loaded, or text falls back to the system font;
        // and nothing is loaded that no role points at.
        expect([...mockLoadedFaces].sort()).toEqual([...new Set(named)].sort());
    });

    it('waits for the fonts before it opens', async () => {
        await start([false, null]);
        expect(mockHarness.output).toBeNull();
    });

    it('opens on the system font when a font fails, never holding the splash', async () => {
        await start([false, new Error('font file missing')]);
        expect(named(walk(mockHarness.output), 'AppNavigation')).toBeDefined();
        expect(console.error).toHaveBeenCalledWith(
            '[App] Font load failed; starting on system fonts:',
            expect.any(Error)
        );
    });
});
