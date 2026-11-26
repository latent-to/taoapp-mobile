// Import gesture handler first (required for React Navigation Stack)
import 'react-native-gesture-handler';

// Polyfills for WalletConnect
import 'react-native-get-random-values';
import 'react-native-url-polyfill/auto';

// Sentry initialization (must be early)
import * as Sentry from '@sentry/react-native';
import Constants from 'expo-constants';
import { sentryPrivacyOptions, sanitizeSentryEnvelope } from './src/lib/sentry-privacy';

// Initialize Sentry before other imports
Sentry.init({
    ...sentryPrivacyOptions,
    // Native privacy callbacks are installed before React by withSentryPrivacy.
    autoInitializeNativeSdk: false,
    dsn: Constants.expoConfig?.extra?.sentryDsn,
    environment: Constants.expoConfig?.extra?.appEnv || 'development',
    // Only enable in non-dev builds when DSN is available
    enabled: !__DEV__ && !!Constants.expoConfig?.extra?.sentryDsn,
    enableLogs: true,
    // Performance monitoring
    tracesSampleRate: 0.2,
    // Capture console logs as breadcrumbs AND as Sentry logs
    integrations: [
        Sentry.breadcrumbsIntegration({
            console: true,
            fetch: true,
            xhr: true,
        }),
        // Automatically send console.log/warn/error as Sentry logs
        Sentry.consoleLoggingIntegration({
            levels: ['warn', 'error'],
        }),
    ],
    debug: Constants.expoConfig?.extra?.appEnv === 'preview',
});
Sentry.getClient()?.on('beforeEnvelope', sanitizeSentryEnvelope);
// Drop legacy wallet identity before any diagnostics from this launch.
Sentry.setUser(null);
Sentry.setContext('wallets', null);

import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useOrientationPolicy } from './src/hooks/useOrientationPolicy';
import { TwoPaneProvider } from './src/hooks/useWindowLayout';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import {
    Onest_300Light,
    Onest_400Regular,
    Onest_500Medium,
    Onest_600SemiBold,
} from '@expo-google-fonts/onest';
import {
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
} from '@expo-google-fonts/jetbrains-mono';
import { finalizePendingWalletReset } from './src/lib/wallet-reset-pending';
import { clearReinstallLeftovers } from './src/lib/reinstall-cleanup';
import { initializeSupportIdentity } from './src/lib/support-id';
import { markAppSurfaceReady } from './src/lib/app-surface-readiness';
import { notificationNavigationQueue } from './src/lib/notification-navigation';
import { getNetworkSessionKey } from './src/lib/network-ux';
import { usdModeStore } from './src/lib/currency-preference';
import { fiatCurrencyStore } from './src/lib/fiat-preference';
import { walletPositionSortStore } from './src/lib/wallet/position-sort-preference';
import { moreViewStore } from './src/more/view-preference';
import { usePreferenceLoaded } from './src/lib/preference-store';
import { RootNavigator } from './src/navigation/RootNavigator';
import { DappRequestHost } from './src/components/dapp/DappRequestHost';
import { SheetCoveredApp, SheetHost } from './src/components/SheetHost';
import { PureIntentsHost } from './src/contexts/PureIntentsContext';
import { NetworkStatusTint } from './src/components/NetworkStatus';
import { useDeveloperModeAppIcon } from './src/hooks/useDeveloperMode';
import { useDevAccountsSync } from './src/hooks/useDevAccounts';
import { PendingTransactionsProvider } from './src/contexts/PendingTransactionsContext';
import { MevPreferenceProvider } from './src/contexts/MevPreferenceContext';
import { NetworkSwitchOverlay } from './src/components/NetworkSwitchOverlay';
import { SavantEdgeLight, SavantGlowPrewarm } from './src/components/savant/SavantGlow';
import { navigationRef } from './src/navigation/navigationRef';
import {
    WalletProvider,
    ToastProvider,
    HelpProvider,
    TransactionMonitorProvider,
    PushNotificationProvider,
    TransactionActivityProvider,
    AppModeProvider,
    AppLockProvider,
    NetworkProvider,
    ActionModalProvider,
    useAppMode,
    useNetwork,
    DeveloperNetworkSwitchProvider,
} from './src/contexts';
import { SubtensorProvider } from './src/contexts/SubtensorContext';
import { TaoUsdPriceProvider } from './src/contexts/TaoUsdPriceContext';
import { FiatCurrencyProvider } from './src/contexts/FiatCurrencyContext';
import { PortfolioProvider } from './src/contexts/PortfolioContext';
import { WatchSyncProvider } from './src/contexts/WatchSyncContext';
import { AlphaPricesProvider } from './src/contexts/AlphaPricesContext';
import { AccountsOverviewProvider } from './src/contexts/AccountsOverviewContext';
import {
    cinematicColors,
    componentSizes,
    getModeLayout,
    spacing,
    typography,
    ThemeProvider,
    useTheme,
} from './src/theme';
import { LaunchReveal, LaunchScaledRoot } from './src/components/LaunchReveal';

const RESET_STARTUP_RETRY_MS = 1_000;
const RESET_STARTUP_MAX_AUTO_ATTEMPTS = 3;

type StorageStartupState = 'pending' | 'ready' | 'failed';

/**
 * Shown when finalizing a staged wallet reset keeps failing at startup. Rendered
 * before any provider mounts, so it reads only static theme exports — the same
 * palette AppLockBoundary uses for its pre-hydration surface — and no custom
 * font, because fonts may not have loaded yet. The reset journal survives, so
 * Retry (or any later launch) finishes the reset; nothing here weakens it.
 *
 * The surface stays mounted while a retry attempt runs (`retrying`): the splash
 * was already dismissed when it first appeared, so unmounting it would leave a
 * blank screen with no status until the attempt settles. The Retry control mutes
 * with surface, never opacity, per `control-state-safety.test.ts`.
 */
function ResetRecoverySurface({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
    const painted = retrying
        ? { background: cinematicColors.surfaceMuted, ink: cinematicColors.foregroundDisabled }
        : { background: cinematicColors.accent, ink: cinematicColors.background };
    return (
        <View
            style={recoveryStyles.surface}
            onLayout={() => {
                void SplashScreen.hideAsync();
            }}
        >
            <View
                accessible
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={recoveryStyles.message}
            >
                <Text style={recoveryStyles.title}>Reset not finished</Text>
                <Text style={recoveryStyles.body}>
                    {retrying
                        ? 'Retrying the wallet reset…'
                        : 'TAOApp could not finish resetting wallet data. Your reset stays ' +
                          'pending and completes on the next successful attempt.'}
                </Text>
            </View>
            <TouchableOpacity
                style={[recoveryStyles.retryButton, { backgroundColor: painted.background }]}
                onPress={onRetry}
                disabled={retrying}
                accessibilityRole="button"
                accessibilityState={{ disabled: retrying, busy: retrying }}
                accessibilityLabel={
                    retrying ? 'Retrying the wallet reset' : 'Retry finishing the wallet reset'
                }
                testID="reset-recovery-retry"
            >
                <Text style={[recoveryStyles.retryLabel, { color: painted.ink }]}>
                    {retrying ? 'Retrying…' : 'Retry'}
                </Text>
            </TouchableOpacity>
        </View>
    );
}

const recoveryStyles = StyleSheet.create({
    surface: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        padding: spacing.xl,
        gap: spacing.lg,
        backgroundColor: cinematicColors.background,
    },
    message: {
        alignItems: 'center',
        gap: spacing.sm,
    },
    title: {
        fontSize: typography.fontSize.lg,
        color: cinematicColors.foreground,
        textAlign: 'center',
    },
    body: {
        fontSize: typography.fontSize.base,
        color: cinematicColors.foregroundMuted,
        textAlign: 'center',
    },
    // Background and ink are painted per state in the component, AppButton-style.
    retryButton: {
        minHeight: componentSizes.touchTarget,
        minWidth: componentSizes.touchTarget,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: spacing.sm,
        paddingHorizontal: spacing.xl,
        borderRadius: getModeLayout().radius.control,
    },
    retryLabel: {
        fontSize: typography.fontSize.base,
    },
});

// Component that uses theme context to set status bar style
function ThemedStatusBar() {
    const { themeMode } = useTheme();
    return <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />;
}

function AppNavigation({ onLayout }: { onLayout: () => void }) {
    const { isHydrated: isModeHydrated } = useAppMode();
    const { generation } = useNetwork();
    const { isHydrated: isThemeHydrated } = useTheme();
    // The money the app speaks is read with the theme, before the first frame: drawn from
    // the fallback, a TAO user would watch every figure start in dollars and flip — and a
    // EUR user would watch dollars turn into euros.
    const isUsdModeHydrated = usePreferenceLoaded(usdModeStore);
    const isFiatHydrated = usePreferenceLoaded(fiatCurrencyStore);
    const isCurrencyHydrated = isUsdModeHydrated && isFiatHydrated;
    // Restore the chosen position order before the first list, without a fallback-order flash.
    const isPositionSortHydrated = usePreferenceLoaded(walletPositionSortStore);
    // And More's view, so a list user never sees the tiles first.
    const isMoreViewHydrated = usePreferenceLoaded(moreViewStore);
    const preferencesHydrated =
        isModeHydrated &&
        isThemeHydrated &&
        isCurrencyHydrated &&
        isPositionSortHydrated &&
        isMoreViewHydrated;
    useEffect(() => {
        return () => notificationNavigationQueue.setNavigationReady(false);
    }, []);
    useDeveloperModeAppIcon();
    useDevAccountsSync();
    if (!preferencesHydrated) {
        return null;
    }
    return (
        <View style={{ flex: 1 }}>
            <LaunchScaledRoot onLayout={onLayout}>
                <NavigationContainer
                    ref={navigationRef}
                    onReady={() => notificationNavigationQueue.setNavigationReady(true)}
                >
                    <ActionModalProvider key={getNetworkSessionKey(generation)}>
                        <PureIntentsHost>
                            <SheetCoveredApp>
                                <RootNavigator />
                            </SheetCoveredApp>
                            <DappRequestHost />
                            {/* Every sheet, above the tabs and stack cards; the overlays
                                below the container are drawn over it. */}
                            <SheetHost />
                            <ThemedStatusBar />
                        </PureIntentsHost>
                    </ActionModalProvider>
                </NavigationContainer>
                <NetworkSwitchOverlay />
                <SavantEdgeLight />
                <SavantGlowPrewarm />
                <NetworkStatusTint />
            </LaunchScaledRoot>
            <LaunchReveal />
        </View>
    );
}

// Keep the splash screen visible while we fetch resources
SplashScreen.preventAutoHideAsync();

function App() {
    const [appIsReady, setAppIsReady] = useState(false);
    const [storageState, setStorageState] = useState<StorageStartupState>('pending');
    // True once the user retried from the recovery surface. From that point the
    // splash is gone, so the surface must stay on screen (in its retrying state)
    // until the app is actually ready — rendering null would flash a blank screen.
    const [recoveryRetried, setRecoveryRetried] = useState(false);

    // Portrait on a phone-sized window, free on a large one; the one owner of the lock, from
    // the first frame, the recovery surface included.
    useOrientationPolicy();

    // The keys are the names `theme/index.tsx` resolves its roles to; nothing else may load a
    // font, and nothing else may name one.
    const [fontsLoaded, fontError] = useFonts({
        Onest_300Light,
        Onest_400Regular,
        Onest_500Medium,
        Onest_600SemiBold,
        JetBrainsMono_400Regular,
        JetBrainsMono_500Medium,
    });

    useEffect(() => {
        if (storageState !== 'pending') return;

        let active = true;
        let retryTimer: ReturnType<typeof setTimeout> | null = null;
        let attempts = 0;

        const prepareStorage = () => {
            attempts += 1;
            // What a deleted install left in the keychain goes first, before anything reads
            // it: an old App Lock, an old session, seeds no account names any more.
            void clearReinstallLeftovers()
                .then(() => finalizePendingWalletReset())
                .then(() => {
                    if (!active) return;
                    // Read once and kept in memory, so only after a pending reset has wiped
                    // the disk; started here, they still run under the fonts, not after
                    // navigation mounts.
                    void usdModeStore.load();
                    void fiatCurrencyStore.load();
                    void walletPositionSortStore.load();
                    void moreViewStore.load();
                    // After cleanup: writing an ID earlier would mask a fresh install.
                    // Diagnostic storage must never prevent the wallet from opening.
                    void initializeSupportIdentity().catch(() => {
                        console.warn('[Sentry] Support ID unavailable');
                    });
                    setStorageState('ready');
                })
                .catch(error => {
                    console.error('[App] Pending wallet reset finalization failed:', error);
                    if (!active) return;
                    // The reset journal is durable: giving the user a Retry surface
                    // instead of an endless splash loses nothing — any later attempt
                    // or launch still finishes the reset before providers mount.
                    if (attempts >= RESET_STARTUP_MAX_AUTO_ATTEMPTS) {
                        setStorageState('failed');
                        return;
                    }
                    retryTimer = setTimeout(prepareStorage, RESET_STARTUP_RETRY_MS);
                });
        };

        prepareStorage();
        return () => {
            active = false;
            if (retryTimer) clearTimeout(retryTimer);
        };
    }, [storageState]);

    useEffect(() => {
        // A font that failed to load must not hold the splash forever: the app opens on
        // the system font for this launch, and the error is reported, not waited out.
        if (fontError != null) {
            console.error('[App] Font load failed; starting on system fonts:', fontError);
        }
        if ((fontsLoaded || fontError != null) && storageState === 'ready') {
            setAppIsReady(true);
        }
    }, [fontsLoaded, fontError, storageState]);

    const onLayoutRootView = useCallback(async () => {
        if (appIsReady) {
            try {
                await SplashScreen.hideAsync();
            } finally {
                requestAnimationFrame(() => {
                    requestAnimationFrame(markAppSurfaceReady);
                });
            }
        }
    }, [appIsReady]);

    if (storageState === 'failed' || (recoveryRetried && !appIsReady)) {
        return (
            <ResetRecoverySurface
                retrying={storageState !== 'failed'}
                onRetry={() => {
                    setRecoveryRetried(true);
                    setStorageState('pending');
                }}
            />
        );
    }

    if (!appIsReady) {
        return null;
    }

    return (
        <GestureHandlerRootView style={{ flex: 1 }}>
            <SafeAreaProvider>
                <TwoPaneProvider>
                    <TransactionActivityProvider>
                        <AppModeProvider>
                            <ThemeProvider>
                                <AppLockProvider>
                                    <NetworkProvider>
                                        <PushNotificationProvider>
                                            <TaoUsdPriceProvider>
                                                <FiatCurrencyProvider>
                                                    <SubtensorProvider>
                                                        <WalletProvider>
                                                            <PortfolioProvider>
                                                                <AlphaPricesProvider>
                                                                    <AccountsOverviewProvider>
                                                                        <WatchSyncProvider>
                                                                            <DeveloperNetworkSwitchProvider>
                                                                                <ToastProvider>
                                                                                    <TransactionMonitorProvider>
                                                                                        <PendingTransactionsProvider>
                                                                                            <MevPreferenceProvider>
                                                                                                <HelpProvider>
                                                                                                    <AppNavigation
                                                                                                        onLayout={
                                                                                                            onLayoutRootView
                                                                                                        }
                                                                                                    />
                                                                                                </HelpProvider>
                                                                                            </MevPreferenceProvider>
                                                                                        </PendingTransactionsProvider>
                                                                                    </TransactionMonitorProvider>
                                                                                </ToastProvider>
                                                                            </DeveloperNetworkSwitchProvider>
                                                                        </WatchSyncProvider>
                                                                    </AccountsOverviewProvider>
                                                                </AlphaPricesProvider>
                                                            </PortfolioProvider>
                                                        </WalletProvider>
                                                    </SubtensorProvider>
                                                </FiatCurrencyProvider>
                                            </TaoUsdPriceProvider>
                                        </PushNotificationProvider>
                                    </NetworkProvider>
                                </AppLockProvider>
                            </ThemeProvider>
                        </AppModeProvider>
                    </TransactionActivityProvider>
                </TwoPaneProvider>
            </SafeAreaProvider>
        </GestureHandlerRootView>
    );
}

// Wrap the app with Sentry for error boundary and performance monitoring
export default Sentry.wrap(App);
