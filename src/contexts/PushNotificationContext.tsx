import React, {
    createContext,
    useContext,
    useState,
    useEffect,
    useCallback,
    useMemo,
    useRef,
} from 'react';
import { Platform, AppState, AppStateStatus } from 'react-native';
import type * as NotificationsTypes from 'expo-notifications';
import Constants from 'expo-constants';
import * as Sentry from '@sentry/react-native';
import { registerMobileDevice, fetchSubnetScreener } from '@/src/lib/tao-api-service';
import { heldSubnetScreenerSnapshot } from '@/src/lib/subnet-screener-snapshot';
import {
    notificationsServiceConfigured,
    registerNotificationsInstallation,
} from '@/src/lib/notifications-registration';
import { isExpoGo, isPhysicalDevice } from '@/src/lib/environment';
import { navigationRef } from '@/src/navigation/navigationRef';
import { openActivity } from '@/src/navigation/open-activity';
import {
    flushPendingNotificationNavigation,
    notificationNavigationQueue,
    NotificationNavigationRetryScheduler,
    type NotificationDestination,
} from '@/src/lib/notification-navigation';
import type { SubnetScreenerItem } from '@/src/types/api';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    assertActiveNetworkCapability,
    executeActiveNetworkCapability,
} from '@/src/lib/network-boundaries';
import { getActiveNotificationPresentation } from '@/src/lib/push-network-boundaries';

// The same pace the rest of the app's foreground work keeps (useAppForeground):
// an Expo token survives far longer than five minutes.
const TOKEN_REFETCH_MIN_MS = 5 * 60_000;
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';
import { offers } from '@/src/backendless/features';
import { useNotificationPermission } from '@/src/hooks/useNotificationPermission';
import {
    askNotificationPermission,
    type NotificationPermission,
    type NotificationPermissionStatus,
} from '@/src/lib/notification-permission';

// Native builds support physical devices and push-capable Android/iOS simulators.
const canUsePushNotifications = !isExpoGo && (Platform.OS === 'android' || Platform.OS === 'ios');

const SENTRY_PUSH_TAG = { area: 'push_notifications' } as const;

/** Grouped, low-noise messages for expected failure modes (no PII). */
function capturePushMessage(message: string, extra?: Record<string, unknown>) {
    if (__DEV__) return;
    Sentry.captureMessage(message, {
        level: 'warning',
        tags: SENTRY_PUSH_TAG,
        fingerprint: ['push_notifications', message],
        extra: extra && Object.keys(extra).length > 0 ? extra : undefined,
    });
}

function capturePushException(error: unknown, context: string) {
    if (__DEV__) return;
    const err = error instanceof Error ? error : new Error(String(error));
    Sentry.captureException(err, {
        tags: { ...SENTRY_PUSH_TAG, context },
    });
}

interface PushNotificationContextValue {
    deviceId: string | null;
    expoPushToken: string | null;
    /** The system's answer, from `notification-permission.ts`; null where push is not offered. */
    permissionStatus: NotificationPermissionStatus | null;
    /** Whether the system will still ask; false leaves only system settings. */
    canAskAgain: boolean;
    requestPermission: () => Promise<boolean>;
    lastNotification: NotificationsTypes.Notification | null;
}

const PushNotificationContext = createContext<PushNotificationContextValue | null>(null);

/**
 * Get the native device ID.
 * - iOS: Uses identifierForVendor (persists across reinstalls while any app from same vendor exists)
 * - Android: Uses androidId (persists across reinstalls, reset on factory reset)
 */
async function getNativeDeviceId(): Promise<string | null> {
    try {
        const Application = require('expo-application') as typeof import('expo-application');
        if (Platform.OS === 'ios') {
            return await Application.getIosIdForVendorAsync();
        } else if (Platform.OS === 'android') {
            return Application.getAndroidId();
        }
        return null;
    } catch (error) {
        console.error('[PushNotification] Failed to get native device ID:', error);
        capturePushException(error, 'get_native_device_id');
        return null;
    }
}

async function registerForPushNotifications(): Promise<string | null> {
    if (!canUsePushNotifications) {
        return null;
    }

    try {
        const Notifications = require('expo-notifications') as typeof NotificationsTypes;

        const projectId = Constants.expoConfig?.extra?.eas?.projectId;
        if (!projectId) {
            console.error('[PushNotification] Missing EAS project ID');
            capturePushMessage('push_missing_eas_project_id');
            return null;
        }

        const token = await Notifications.getExpoPushTokenAsync({ projectId });
        return token.data;
    } catch (error) {
        // Native module not available on simulator/Expo Go
        console.warn('[PushNotification] Failed to get push token:', error);
        capturePushException(error, 'get_expo_push_token');
        return null;
    }
}

/** A destination made ready to navigate to. */
type ResolvedDestination =
    | { screen: 'SubnetDetail'; subnetData: SubnetScreenerItem }
    | { screen: 'Activity'; extrinsicHash: string };

async function resolveNotificationDestination(
    destination: NotificationDestination
): Promise<ResolvedDestination | null> {
    // The row is read by Activity itself, on the network in view.
    if (destination.screen === 'Activity') return destination;
    const subnetData = await resolveSubnetDestination(destination.netuid);
    return subnetData ? { screen: 'SubnetDetail', subnetData } : null;
}

function navigateToDestination(destination: ResolvedDestination): void {
    if (destination.screen === 'Activity') openActivity(destination.extrinsicHash);
    else navigationRef.navigate('SubnetDetail', { subnetData: destination.subnetData });
}

async function resolveSubnetDestination(netuid: number): Promise<SubnetScreenerItem | null> {
    try {
        const scope = captureNetworkCacheScope();
        assertActiveNetworkCapability('push');
        assertActiveNetworkCapability('backendAnalytics');
        // The app usually holds the screener already; the download is the miss path.
        const heldSubnet = heldSubnetScreenerSnapshot().find(s => s.netuid === netuid);
        if (heldSubnet) return heldSubnet;
        const subnets = await fetchSubnetScreener();
        if (!isNetworkCacheScopeActive(scope)) return null;
        assertActiveNetworkCapability('push');
        assertActiveNetworkCapability('backendAnalytics');
        return subnets.find(s => s.netuid === netuid) ?? null;
    } catch (error) {
        console.error('[PushNotification] Failed to navigate from notification:', error);
        capturePushException(error, 'notification_navigation');
    }
    return null;
}

export function PushNotificationProvider({ children }: { children: React.ReactNode }) {
    const { capabilities, generation, isHydrated } = useNetwork();
    const [deviceId, setDeviceId] = useState<string | null>(null);
    const [expoPushToken, setExpoPushToken] = useState<string | null>(null);
    // Read and asked for in one place for the whole app: a grant made anywhere — after a
    // transaction, in Settings, in system settings — reaches registration below.
    const permission: NotificationPermission | null = useNotificationPermission();
    const permissionStatus = offers(capabilities, 'push') ? (permission?.status ?? null) : null;
    const canAskAgain = permission?.canAskAgain ?? false;
    const [lastNotification, setLastNotification] =
        useState<NotificationsTypes.Notification | null>(null);

    const notificationListener = useRef<NotificationsTypes.EventSubscription | null>(null);
    const responseListener = useRef<NotificationsTypes.EventSubscription | null>(null);
    const appState = useRef(AppState.currentState);
    const generationRef = useRef(generation);
    const lastTokenFetchAtRef = useRef(0);
    generationRef.current = generation;
    // Read when a tap is followed, not when the listener was set up — and only once the
    // network in view is known: before that, whether it offers push is a default's guess.
    const capabilitiesRef = useRef(capabilities);
    capabilitiesRef.current = capabilities;
    const isHydratedRef = useRef(isHydrated);
    isHydratedRef.current = isHydrated;
    const notificationNavigationInFlight = useRef(false);
    const flushNotificationNavigationRef = useRef<() => void>(() => undefined);
    const notificationNavigationRetry = useRef<NotificationNavigationRetryScheduler | null>(null);

    useEffect(() => {
        const scheduler = new NotificationNavigationRetryScheduler(() =>
            flushNotificationNavigationRef.current()
        );
        notificationNavigationRetry.current = scheduler;
        return () => {
            scheduler.dispose();
            if (notificationNavigationRetry.current === scheduler) {
                notificationNavigationRetry.current = null;
            }
        };
    }, []);

    const flushNotificationNavigation = useCallback(async () => {
        if (notificationNavigationInFlight.current || !isHydratedRef.current) return;
        const pending = notificationNavigationQueue.readyItem();
        if (!pending || !navigationRef.isReady()) return;

        notificationNavigationInFlight.current = true;
        try {
            await flushPendingNotificationNavigation({
                queue: notificationNavigationQueue,
                isNavigationReady: () => navigationRef.isReady(),
                // A transaction's own notification leads on every network; a push only
                // where push is offered.
                accepts: destination =>
                    destination.screen === 'Activity' || offers(capabilitiesRef.current, 'push'),
                resolve: resolveNotificationDestination,
                navigate: navigateToDestination,
                scheduleRetry: identifier => {
                    notificationNavigationRetry.current?.schedule(identifier);
                },
                resetRetry: () => notificationNavigationRetry.current?.reset(),
            });
        } finally {
            notificationNavigationInFlight.current = false;
        }
    }, []);
    flushNotificationNavigationRef.current = () => {
        void flushNotificationNavigation();
    };

    const enqueueNotificationResponse = useCallback(
        (response: NotificationsTypes.NotificationResponse) => {
            const identifier = response.notification.request.identifier;
            const enqueued = notificationNavigationQueue.enqueue(
                identifier,
                response.notification.request.content.data as Record<string, unknown>
            );
            // A new tap, or the same one again while it waits: either is tried at once.
            if (enqueued || notificationNavigationQueue.isCurrent(identifier))
                notificationNavigationRetry.current?.reset();
            void flushNotificationNavigation();
        },
        [flushNotificationNavigation]
    );

    useEffect(
        () =>
            notificationNavigationQueue.subscribe(() => {
                void flushNotificationNavigation();
            }),
        [flushNotificationNavigation]
    );
    // A tap that arrived while the network was still being read is followed once it is.
    useEffect(() => {
        if (isHydrated) void flushNotificationNavigation();
    }, [isHydrated, flushNotificationNavigation]);

    useEffect(() => {
        if (!offers(capabilities, 'push') || !canUsePushNotifications) return;
        try {
            const Notifications = require('expo-notifications') as typeof NotificationsTypes;
            executeActiveNetworkCapability('push', () =>
                Notifications.setNotificationHandler({
                    handleNotification: async () => getActiveNotificationPresentation(),
                })
            );
        } catch (error) {
            console.warn('[PushNotification] Failed to set notification handler:', error);
            capturePushException(error, 'set_notification_handler');
        }
    }, [capabilities]);

    useEffect(() => {
        if (offers(capabilities, 'push')) {
            void flushNotificationNavigation();
        }
    }, [capabilities, generation, flushNotificationNavigation]);

    useEffect(() => {
        const requestGeneration = generation;
        if (!offers(capabilities, 'push')) {
            setDeviceId(null);
            setExpoPushToken(null);
            return;
        }
        if (!isPhysicalDevice) return;
        getNativeDeviceId().then(id => {
            if (generationRef.current !== requestGeneration) return;
            if (id) {
                setDeviceId(id);
            } else {
                console.error('[PushNotification] Could not get native device ID');
                capturePushMessage('push_native_device_id_unavailable');
            }
        });
    }, [capabilities, generation]);

    const registerDevice = useCallback(
        async (token: string, dId: string | null): Promise<boolean> => {
            if (!dId || !offers(capabilities, 'push')) return false;
            const appVersion = Constants.expoConfig?.version || '1.0.0';
            try {
                if (Platform.OS === 'ios' && notificationsServiceConfigured) {
                    void registerNotificationsInstallation(token, appVersion).catch(error => {
                        console.error('[PushNotification] Error registering installation:', error);
                        capturePushException(error, 'register_notifications_installation');
                    });
                }
                // Existing price alerts still resolve the push token by TAO API device ID.
                const result = await registerMobileDevice({
                    device_id: dId,
                    expo_push_token: token,
                    platform: Platform.OS as 'ios' | 'android',
                    app_version: appVersion,
                });

                if (result.success) {
                    return true;
                }
                console.error('[PushNotification] Failed to register device:', result.message);
                // 200 + success:false is reported in registerMobileDevice; HTTP errors via api-client
                return false;
            } catch (error) {
                console.error('[PushNotification] Error registering device:', error);
                capturePushException(error, 'register_device_unexpected');
                return false;
            }
        },
        [capabilities]
    );

    const requestPermission = useCallback(async (): Promise<boolean> => {
        const requestGeneration = generation;
        if (!offers(capabilities, 'push')) return false;
        if (!isPhysicalDevice) {
            return false;
        }

        if (!deviceId) {
            console.error('[PushNotification] No device ID available');
            capturePushMessage('push_request_permission_no_device_id');
            return false;
        }

        try {
            const answer = await askNotificationPermission();
            if (generationRef.current !== requestGeneration) return false;
            if (answer.status !== 'granted') {
                return false;
            }

            const token = await registerForPushNotifications();
            if (generationRef.current !== requestGeneration) return false;
            if (token) {
                setExpoPushToken(token);
                const registered = await registerDevice(token, deviceId);
                return registered;
            }

            capturePushMessage('push_token_null_after_permission_granted', {
                source: 'request_permission',
            });
            return false;
        } catch (error) {
            console.warn('[PushNotification] Error requesting permission:', error);
            capturePushException(error, 'request_permission');
            return false;
        }
    }, [capabilities, deviceId, generation, registerDevice]);

    // Wait for the backend device ID on hardware. Simulators only need the Expo token.
    useEffect(() => {
        const requestGeneration = generation;
        if (!offers(capabilities, 'push')) return;
        if (!canUsePushNotifications) return;

        if (permissionStatus === 'granted' && !expoPushToken && (!isPhysicalDevice || deviceId)) {
            void registerForPushNotifications().then(async token => {
                if (generationRef.current !== requestGeneration) return;
                if (token) {
                    setExpoPushToken(token);
                    await registerDevice(token, deviceId);
                } else {
                    capturePushMessage('push_token_null_after_permission_granted', {
                        source: 'auto_register_effect',
                    });
                }
            });
        }
    }, [capabilities, generation, permissionStatus, deviceId, expoPushToken, registerDevice]);

    useEffect(() => {
        const listenerGeneration = generation;
        if (!offers(capabilities, 'push')) return;
        if (!canUsePushNotifications) return;

        try {
            const Notifications = require('expo-notifications') as typeof NotificationsTypes;

            // Listen for incoming notifications while app is foregrounded
            notificationListener.current = executeActiveNetworkCapability('push', () =>
                Notifications.addNotificationReceivedListener(notification => {
                    if (generationRef.current !== listenerGeneration) return;
                    setLastNotification(notification);
                    console.log(
                        '[PushNotification] Notification received:',
                        notification.request.content.title
                    );
                })
            );
        } catch (error) {
            console.warn(
                '[PushNotification] Failed to set up notification listeners (expected on simulator):',
                error
            );
            capturePushException(error, 'notification_listeners_setup');
        }

        return () => {
            if (notificationListener.current) {
                notificationListener.current.remove();
            }
        };
    }, [capabilities, generation]);

    // Taps, on every network and every device: a transaction's own notification is the
    // device's, not the backend's, and opens its Activity row on Testnet and a simulator too.
    // One listener for the app's life, and the one reader of a cold start's tap; where each
    // tap may lead is decided when it is followed (`accepts`).
    useEffect(() => {
        try {
            const Notifications = require('expo-notifications') as typeof NotificationsTypes;
            const coldStartResponse = Notifications.getLastNotificationResponse();
            responseListener.current = Notifications.addNotificationResponseReceivedListener(
                response => {
                    enqueueNotificationResponse(response);
                    Notifications.clearLastNotificationResponse();
                }
            );
            // The app was not running, and a tap on a notification opened it.
            if (coldStartResponse) {
                enqueueNotificationResponse(coldStartResponse);
                Notifications.clearLastNotificationResponse();
            }
        } catch (error) {
            console.warn('[PushNotification] Failed to listen for notification taps:', error);
            capturePushException(error, 'notification_response_listener_setup');
        }
        return () => {
            responseListener.current?.remove();
            responseListener.current = null;
        };
    }, [enqueueNotificationResponse]);

    // Refresh the Expo token when the app comes to the foreground.
    useEffect(() => {
        const listenerGeneration = generation;
        if (!offers(capabilities, 'push')) return;
        if (!canUsePushNotifications) return;

        const subscription = AppState.addEventListener(
            'change',
            async (nextAppState: AppStateStatus) => {
                // Recorded first: whatever this transition does after (an early return, an
                // await), the next one is read against where the app really is.
                const previous = appState.current;
                appState.current = nextAppState;
                if (previous?.match(/inactive|background/) && nextAppState === 'active') {
                    if (generationRef.current !== listenerGeneration) return;
                    void flushNotificationNavigation();
                    if (permissionStatus === 'granted' && expoPushToken) {
                        // Every other foreground job holds a threshold; the token fetch is a
                        // network call too, and 'inactive' fires for a mere Face ID sheet.
                        const now = Date.now();
                        if (now - lastTokenFetchAtRef.current < TOKEN_REFETCH_MIN_MS) return;
                        lastTokenFetchAtRef.current = now;
                        const token = await registerForPushNotifications();
                        if (generationRef.current !== listenerGeneration) return;
                        if (token && token !== expoPushToken) {
                            setExpoPushToken(token);
                            await registerDevice(token, deviceId);
                        }
                    }
                }
            }
        );

        return () => subscription.remove();
    }, [
        capabilities,
        generation,
        permissionStatus,
        deviceId,
        expoPushToken,
        registerDevice,
        flushNotificationNavigation,
    ]);

    const value: PushNotificationContextValue = useMemo(
        () => ({
            deviceId,
            expoPushToken,
            permissionStatus,
            canAskAgain,
            requestPermission,
            lastNotification,
        }),
        [
            deviceId,
            expoPushToken,
            permissionStatus,
            canAskAgain,
            requestPermission,
            lastNotification,
        ]
    );

    return (
        <PushNotificationContext.Provider value={value}>
            {children}
        </PushNotificationContext.Provider>
    );
}

export function usePushNotification(): PushNotificationContextValue {
    const context = useContext(PushNotificationContext);
    if (!context) {
        throw new Error('usePushNotification must be used within PushNotificationProvider');
    }
    return context;
}
