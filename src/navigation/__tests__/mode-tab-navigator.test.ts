/**
 * The app's five tabs (`ModeTabNavigator`), drawn with what they read stood in: every tab's
 * title keeps its own size inside the fixed tab bar, whatever the system font size.
 */
import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<any>;

jest.mock('@/src/hooks/useWindowLayout', () =>
    require('@/src/lib/__tests__/window-layout-double').windowLayoutDouble(() => ({
        width: 400,
        height: 800,
    }))
);
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useRef: (value: unknown) => mockHarness.useRef(value),
    useMemo: (fn: () => unknown, deps: unknown[]) => mockHarness.useMemo(fn, deps),
    useCallback: (fn: (...args: never[]) => unknown, deps: unknown[]) =>
        mockHarness.useCallback(fn, deps),
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => mockHarness.useEffect(fn, deps),
}));
jest.mock('@react-navigation/bottom-tabs', () => ({
    createBottomTabNavigator: () => ({ Navigator: 'TabNavigator', Screen: 'TabScreen' }),
}));
jest.mock('react-native', () => ({
    ...jest.requireActual('@/src/lib/__mocks__/react-native'),
    useWindowDimensions: () => ({ width: 400, height: 800 }),
}));
let mockReduceMotion: boolean | null = false;
jest.mock('@/src/hooks/useLiveAccessibility', () => ({
    useLiveAccessibility: () => ({ reduceMotion: mockReduceMotion, screenReader: false }),
}));
const mockSceneMotion = jest.fn((width: number, reduceMotion: boolean) => ({
    transitionSpec: { width, reduceMotion },
    arriving: 'arriving',
    leaving: 'leaving',
}));
jest.mock('../tab-motion', () => ({
    tabSceneMotion: (width: number, reduceMotion: boolean) => mockSceneMotion(width, reduceMotion),
}));
jest.mock('../TabMarker', () => ({ ModeTabBar: 'ModeTabBar', TabMarker: 'TabMarker' }));
const mockForgetSavantSubjects = jest.fn();
jest.mock('@/src/components/savant/savant-dock-state', () => ({
    forgetSavantSubjects: () => mockForgetSavantSubjects(),
    useModeTabBarStyle: () => ({ seamed: true }),
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/theme', () => ({
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('../tab-bar-styles', () => ({ modeTabBarStyles: () => ({ bar: {} }) }));
jest.mock('@/src/lib/app-surface-readiness', () => ({
    markAppSettled: jest.fn(),
    onAppSettled: () => () => undefined,
}));
jest.mock('@/src/lib/launch-reveal', () => ({
    markFirstScreenDrawn: jest.fn(),
    onLaunchRevealDone: () => () => undefined,
}));
jest.mock('../TabActivity', () => ({ TabActivity: 'TabActivity' }));
jest.mock('../MoreNavigator', () => ({ MoreNavigator: 'MoreNavigator' }));
jest.mock('../SubnetsNavigator', () => ({ SubnetsNavigator: 'SubnetsNavigator' }));
jest.mock('@/src/screens/SwapScreen', () => ({ SwapScreen: 'SwapScreen' }));
jest.mock('@/src/backendless/MetricsScreen', () => ({ MetricsTab: 'MetricsTab' }));
jest.mock('@/src/screens/MarketScreen', () => ({ MarketScreen: 'MarketScreen' }));
jest.mock('@/src/screens/WalletScreen', () => ({ WalletScreen: 'WalletScreen' }));
jest.mock('@/src/contexts/AppModeContext', () => ({ useAppMode: () => ({ isHydrated: true }) }));
jest.mock('@/src/hooks/useDefaultPage', () => ({
    useDefaultPage: () => ({ defaultPage: 'auto', isLoading: false }),
}));
jest.mock('@/src/hooks/useWallet', () => ({
    useWallet: () => ({ wallets: [], isHydrated: true }),
}));
jest.mock('@/src/hooks/usePendingAccounts', () => ({
    TAB_READS: {},
    itemKey: () => '',
    usePendingAccounts: () => ({
        views: new Map(),
        readAgain: jest.fn(),
        available: false,
        readable: false,
        pull: jest.fn(),
        pulling: false,
    }),
    useReadPendingWhenLanded: () => undefined,
}));
jest.mock('@/src/hooks/usePendingJournal', () => ({ usePendingItemChecking: () => () => false }));
jest.mock('@/src/hooks/useSigningRouteReach', () => ({ signsAtOnceBy: () => () => false }));
jest.mock('@/src/hooks/useWatchedRoutes', () => ({
    useWatchedRoutes: () => ({ reachable: new Map() }),
}));
jest.mock('@/src/lib/pending-center', () => ({
    pendingPartiesOf: () => [],
    pendingTotals: () => ({ total: 0, yours: 0 }),
}));

import { ModeTabNavigator } from '../ModeTabNavigator';
import { afterTabSwitch, tabSwitchListeners } from '../tab-switch';

/** What the navigator draws a tab with, the one in focus (`Metrics`) or another. */
function optionsOf(navigator: any, key = 'Metrics') {
    return navigator.props.screenOptions({
        route: { key },
        navigation: { getState: () => ({ index: 0, routes: [{ key: 'Metrics' }] }) },
    });
}

function walk(node: any): any[] {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(walk);
    return [node, ...walk(node.props?.children)];
}

beforeEach(() => {
    mockHarness = new ReactHookHarness();
    mockReduceMotion = false;
});
afterEach(() => mockHarness.unmount());

it('keeps every tab’s title at its own size inside the fixed tab bar', () => {
    const drawn = walk(mockHarness.render(() => ModeTabNavigator()));
    const navigator = drawn.find(node => node.type === 'TabNavigator');
    const tabs = drawn.filter(node => node.type === 'TabScreen');
    expect(tabs.map(tab => tab.props.name)).toEqual([
        'Metrics',
        'Subnets',
        'Swap',
        'Wallet',
        'More',
    ]);
    // What each tab is drawn with: the navigator's options, then the tab's own over them.
    for (const tab of tabs) {
        expect({ ...optionsOf(navigator), ...tab.props.options }).toMatchObject({
            tabBarAllowFontScaling: false,
        });
    }
});

it('moves every switch by the screen’s width and draws the marker in the bar', () => {
    const drawn = walk(mockHarness.render(() => ModeTabNavigator()));
    const navigator = drawn.find(node => node.type === 'TabNavigator');
    expect(optionsOf(navigator).transitionSpec).toEqual({
        width: 400,
        reduceMotion: false,
    });
    expect(optionsOf(navigator).tabBarBackground().type).toBe('TabMarker');
    const bar = navigator.props.tabBar({ state: {} });
    expect(bar.type).toBe('ModeTabBar');
    expect(optionsOf(navigator).tabBarStyle).toEqual({ seamed: true });
});

it('only fades under Reduce Motion, and until the system has answered', () => {
    for (const reduceMotion of [true, null]) {
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockReduceMotion = reduceMotion;
        const drawn = walk(mockHarness.render(() => ModeTabNavigator()));
        const navigator = drawn.find(node => node.type === 'TabNavigator');
        expect(optionsOf(navigator).transitionSpec).toEqual({
            width: 400,
            reduceMotion: true,
        });
    }
});

it('lets the tab in focus arrive and every other tab leave', () => {
    const drawn = walk(mockHarness.render(() => ModeTabNavigator()));
    const navigator = drawn.find(node => node.type === 'TabNavigator');
    expect(optionsOf(navigator).sceneStyleInterpolator).toBe('arriving');
    expect(optionsOf(navigator, 'Wallet').sceneStyleInterpolator).toBe('leaving');
});

it('pauses hidden tabs through one stable screenLayout and never freezes them', () => {
    // react-freeze suspends a tab on a promise that never settles; with two tabs frozen,
    // React 19 retries them without end and every JS timer on iOS stops (react-freeze#44).
    const drawn = walk(mockHarness.render(() => ModeTabNavigator()));
    const navigator = drawn.find(node => node.type === 'TabNavigator');
    const tabs = drawn.filter(node => node.type === 'TabScreen');
    expect(tabs).toHaveLength(5);
    for (const tab of tabs) {
        expect({ ...optionsOf(navigator), ...tab.props.options }.freezeOnBlur).toBe(false);
        expect({ ...optionsOf(navigator, 'Wallet'), ...tab.props.options }.freezeOnBlur).toBe(
            false
        );
    }
    // The same function on every render: a new one would remount every tab's layout.
    const layout = navigator.props.screenLayout;
    expect(typeof layout).toBe('function');
    const again = walk(mockHarness.render(() => ModeTabNavigator())).find(
        node => node.type === 'TabNavigator'
    );
    expect(again.props.screenLayout).toBe(layout);
    // The layout pauses the tab through TabActivity, keyed by the route's own key.
    const drawnLayout = layout({ route: { key: 'Swap-1' }, children: 'tab-content' });
    expect(drawnLayout.type).toBe('TabActivity');
    expect(drawnLayout.props.routeKey).toBe('Swap-1');
    expect(drawnLayout.props.children).toBe('tab-content');
});

it('hears every switch start and end for what waits on the tabs coming to rest', () => {
    // The navigator tells of a movement only to the tab arriving: read once, here.
    const drawn = walk(mockHarness.render(() => ModeTabNavigator()));
    const navigator = drawn.find(node => node.type === 'TabNavigator');
    expect(navigator.props.screenListeners).toBe(tabSwitchListeners);
});

it('lets go of what waited on the tabs, and of what their pages said, as the tabs go', () => {
    mockHarness.render(() => ModeTabNavigator());
    const waited = jest.fn();
    afterTabSwitch(waited);
    mockForgetSavantSubjects.mockClear();
    mockHarness.unmount();
    expect(waited).toHaveBeenCalledTimes(1);
    expect(mockForgetSavantSubjects).toHaveBeenCalledTimes(1);
});
