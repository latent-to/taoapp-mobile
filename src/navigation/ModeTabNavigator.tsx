import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { Icon } from '@/src/components/icons';
import { typography, useTheme } from '@/src/theme';
import { modeTabBarStyles } from './tab-bar-styles';
import {
    forgetSavantSubjects,
    useModeTabBarStyle,
} from '@/src/components/savant/savant-dock-state';
import { TAB_BAR_ICONS } from './tab-icons';
import { tabSceneMotion } from './tab-motion';
import { ModeTabBar, TabMarker } from './TabMarker';
import { useLiveAccessibility } from '@/src/hooks/useLiveAccessibility';
import { markAppSettled, onAppSettled } from '@/src/lib/app-surface-readiness';
import { markFirstScreenDrawn, onLaunchRevealDone } from '@/src/lib/launch-reveal';
import { MoreNavigator } from './MoreNavigator';
import { SubnetsNavigator } from './SubnetsNavigator';
import { SwapScreen } from '@/src/screens/SwapScreen';
import { MetricsTab } from '@/src/backendless/MetricsScreen';
import { MarketScreen } from '@/src/screens/MarketScreen';
import { WalletScreen } from '@/src/screens/WalletScreen';
import { useAppMode } from '@/src/contexts/AppModeContext';
import { useDefaultPage } from '@/src/hooks/useDefaultPage';
import { useWallet } from '@/src/hooks/useWallet';
import {
    TAB_READS,
    itemKey,
    usePendingAccounts,
    useReadPendingWhenLanded,
} from '@/src/hooks/usePendingAccounts';
import { usePendingItemChecking } from '@/src/hooks/usePendingJournal';
import { signsAtOnceBy } from '@/src/hooks/useSigningRouteReach';
import { useWatchedRoutes } from '@/src/hooks/useWatchedRoutes';
import { PendingTotalsContext } from '@/src/contexts/PendingTotalsContext';
import { TabActivity } from './TabActivity';
import { focusedTabKey, forgetTabSwitches, tabSwitchListeners } from './tab-switch';
import { groupThousands } from '@/src/lib/group-thousands';
import { pendingPartiesOf, pendingTotals } from '@/src/lib/pending-center';
import { resolveStartTab } from '@/src/lib/default-page';
import type { SwapSide } from '@/src/lib/swap/types';
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { MoreStackParamList } from './MoreNavigator';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';

/**
 * A tap on Buy, Sell or the wallet's Swap tile lands here: the pair it names rides
 * the route as params, stamped with a request id so one request prefills one visit
 * and a later return to the tab starts clean.
 */
export type SwapTabParams = {
    requestId: number;
    source?: SwapSide;
    dest?: SwapSide;
    fillMaxFor?: string;
};

export type ModeTabParamList = {
    Metrics: undefined;
    Subnets: undefined;
    Swap: SwapTabParams | undefined;
    Wallet: undefined;
    More: NavigatorScreenParams<MoreStackParamList> | undefined;
};

const Tab = createBottomTabNavigator<ModeTabParamList>();
/** No accounts to read for, until the app has settled. */
const NO_WALLETS: readonly never[] = [];

interface TabConfig {
    name: keyof ModeTabParamList;
    component: React.ComponentType<any>;
    testId: string;
}

/**
 * Every tab waits behind the current one paused by `<Activity>`, never frozen: react-freeze
 * suspends a tab on a promise that never settles, and with two tabs frozen React 19 retries
 * them without end (react-freeze#44), a thousand empty commits a second that stop every JS
 * timer on iOS. Module-level, so the navigator hands every render the same function.
 */
function pausedTabLayout({
    route,
    children,
}: {
    route: { key: string };
    children: React.ReactElement;
}) {
    return <TabActivity routeKey={route.key}>{children}</TabActivity>;
}

/** Which Metrics a network gets is decided in `src/backendless`. */
function BackendMarketTab() {
    return <MetricsTab Market={MarketScreen} />;
}

/**
 * The app's five places. One set for everyone: what a person can do is decided
 * inside these screens, by what the network offers and by the advanced-controls
 * switch, never by living in a different shell from someone else.
 */
const TABS: TabConfig[] = [
    { name: 'Metrics', component: BackendMarketTab, testId: 'MetricsTab' },
    { name: 'Subnets', component: SubnetsNavigator, testId: 'SubnetsTab' },
    { name: 'Swap', component: SwapScreen, testId: 'SwapTab' },
    { name: 'Wallet', component: WalletScreen, testId: 'WalletTab' },
    { name: 'More', component: MoreNavigator, testId: 'MoreTab' },
];

const renderTabBar = (props: BottomTabBarProps) => <ModeTabBar {...props} />;
const renderTabMarker = () => <TabMarker />;

export function ModeTabNavigator() {
    const { colors } = useTheme();
    // A switch moves toward the tab chosen (`tab-motion.ts`); under Reduce Motion it only fades.
    const { width } = useWindowLayout();
    const reduceMotion = useLiveAccessibility().reduceMotion !== false;
    const sceneMotion = useMemo(() => tabSceneMotion(width, reduceMotion), [width, reduceMotion]);
    // The bar, seamed while the Ask Savant dock rides on it (`SavantDock`).
    const barStyle = useModeTabBarStyle();
    const { isHydrated } = useAppMode();
    const { defaultPage, isLoading } = useDefaultPage();
    const { wallets, isHydrated: walletsHydrated } = useWallet();
    const hasRenderedRef = useRef(false);

    // What waits on chain, read once for the tabs: the More badge counts this phone's moves, the
    // hub's Pending door everything. Not before the app has settled — the first tab draws first.
    // A move of this phone's on Pending asks for a read once its block is final; one under way is
    // never cut short, and another follows it.
    const [settled, setSettled] = useState(false);
    useEffect(() => onAppSettled(() => setSettled(true)), []);
    const pending = usePendingAccounts(settled ? wallets : NO_WALLETS, TAB_READS);
    useReadPendingWhenLanded(pending.readAgain);
    // A signatory is this phone's as Pending says it (`signsAtOnceBy`), of the same rows read: those
    // something waits on. An item whose signature from here is still being checked is no longer
    // this phone's move.
    const views = [...pending.views.values()];
    const { reachable } = useWatchedRoutes(
        wallets,
        views.flatMap(view =>
            view.items.length > 0 ? [view.account, ...pendingPartiesOf(view.items)] : []
        ),
        false
    );
    const checking = usePendingItemChecking();
    const counted = pendingTotals(views, signsAtOnceBy(wallets, reachable), (item, readBlock) =>
        checking(itemKey(item), readBlock)
    );
    const pull = pending.readable ? pending.pull : null;
    const totals = useMemo(
        () => ({
            ...(pending.available
                ? { total: counted.total, yours: counted.yours }
                : { total: 0, yours: 0 }),
            pull,
            pulling: pending.pulling,
        }),
        [pending.available, counted.total, counted.yours, pull, pending.pulling]
    );

    // A cold start must wait for everything the first tab is decided from: the
    // saved start page, and — for `Auto` — whether any account exists at all.
    // Drawn a frame early, the app would open somewhere nobody chose. Once
    // mounted, never bail out again: that would unmount live screens.
    const isDrawn = hasRenderedRef.current || (isHydrated && !isLoading && walletsHydrated);
    // The tabs have no entrance of their own: the launch reveal opens onto them once they
    // are drawn, and the app has settled when it is done. (Opened through Welcome, Welcome
    // has said so already.)
    useEffect(() => {
        if (!isDrawn) return undefined;
        markFirstScreenDrawn();
        return onLaunchRevealDone(markAppSettled);
    }, [isDrawn]);
    // With the tabs gone no movement is left to end: what waited for one runs now. And no page
    // is left to say what Savant asks about.
    useEffect(
        () => () => {
            forgetTabSwitches();
            forgetSavantSubjects();
        },
        []
    );
    if (!isDrawn) {
        return null;
    }
    hasRenderedRef.current = true;

    // Read once, at mount. Adding an account or coming back from the background
    // must never move someone off the tab they are on.
    const initialRouteName = resolveStartTab(defaultPage, wallets.length > 0);

    return (
        <PendingTotalsContext.Provider value={totals}>
            <Tab.Navigator
                initialRouteName={initialRouteName}
                tabBar={renderTabBar}
                // A tab stays mounted once visited, which keeps its state but also keeps it
                // rendering: the portfolio, price and swap-quote timers would repaint the
                // subnet table while the user looks at the wallet. So a left tab is paused
                // (`TabActivity`), half a second after the tabs come to rest — so the tab
                // leaving is drawn until it is gone — and never frozen, which is what the
                // wrapper's note explains.
                screenLayout={pausedTabLayout}
                // When the tabs move and come to rest (`tab-switch.ts`): what a leave resets
                // waits for the rest, and so does the pause.
                screenListeners={tabSwitchListeners}
                screenOptions={({ route, navigation }) => ({
                    headerShown: false,
                    // The tab in focus arrives; the others leave (`tab-motion.ts`).
                    transitionSpec: sceneMotion.transitionSpec,
                    sceneStyleInterpolator:
                        route.key === focusedTabKey(navigation.getState())
                            ? sceneMotion.arriving
                            : sceneMotion.leaving,
                    sceneStyle: modeTabBarStyles(colors).scene,
                    // The rule under the active tab, travelling with the switch.
                    tabBarBackground: renderTabMarker,
                    freezeOnBlur: false,
                    tabBarActiveTintColor: colors.accent.primary,
                    tabBarInactiveTintColor: colors.text.tertiary,
                    tabBarStyle: barStyle,
                    // Below the icon on every window: the library would set titles beside the
                    // icons on a wide window, and the bar looks the same everywhere.
                    tabBarLabelPosition: 'below-icon',
                    // Tab titles keep their size, as iOS draws them; Android would otherwise
                    // grow them inside the fixed bar.
                    tabBarAllowFontScaling: false,
                    tabBarLabelStyle: {
                        fontFamily: typography.fontFamily.medium,
                        fontSize: typography.fontSize.xs,
                    },
                })}
            >
                {TABS.map(({ name, component, testId }) => (
                    <Tab.Screen
                        key={name}
                        name={name}
                        component={component}
                        options={{
                            tabBarIcon: ({ focused }) => (
                                <Icon
                                    name={TAB_BAR_ICONS[name]}
                                    role="tab"
                                    tone={focused ? 'accent' : 'quiet'}
                                    selected={focused}
                                />
                            ),
                            tabBarButtonTestID: testId,
                            ...(name === 'More' && totals.yours > 0
                                ? {
                                      tabBarBadge: groupThousands(String(totals.yours)),
                                      tabBarBadgeStyle: {
                                          backgroundColor: colors.accent.primary,
                                          color: colors.accent.on,
                                          fontFamily: typography.fontFamily.semiBold,
                                          fontSize: typography.fontSize.xs,
                                      },
                                      tabBarAccessibilityLabel: `More, ${groupThousands(String(totals.yours))} ${totals.yours === 1 ? 'needs' : 'need'} you`,
                                  }
                                : {}),
                        }}
                    />
                ))}
            </Tab.Navigator>
        </PendingTotalsContext.Provider>
    );
}
