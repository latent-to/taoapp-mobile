import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

const coldStartResponse = {
    notification: {
        request: {
            identifier: 'cold-start-response-1',
            content: {
                title: 'Subnet update',
                data: { screen: 'SubnetDetail', netuid: 1 },
            },
        },
    },
};

let mockHarness: ReactHookHarness<React.ReactElement>;
let mockNetworkState = { capabilities: { push: true }, generation: 1, isHydrated: true };
const mockNavigate = jest.fn();
const mockRegisterMobileDevice = jest.fn(async () => ({ success: true }));
const mockAddNotificationResponseReceivedListener = jest.fn((_listener: unknown) => ({
    remove: jest.fn(),
}));

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useRef: (initial: unknown) => mockHarness.useRef(initial),
        useCallback: (callback: (...args: never[]) => unknown, deps: readonly unknown[]) =>
            mockHarness.useCallback(callback, deps),
        useMemo: (compute: () => unknown, deps: readonly unknown[]) =>
            mockHarness.useMemo(compute, deps),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});

jest.mock('@/src/contexts/NetworkContext', () => ({ useNetwork: () => mockNetworkState }));
jest.mock('@/src/lib/environment', () => ({ isPhysicalDevice: true }));
jest.mock('@/src/lib/network-boundaries', () => ({
    assertActiveNetworkCapability: jest.fn(),
    executeActiveNetworkCapability: (_capability: string, operation: () => unknown) => operation(),
}));
jest.mock('@/src/lib/push-network-boundaries', () => ({
    getActiveNotificationPresentation: jest.fn(() => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
    })),
}));
jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: jest.fn(() => ({ generation: 1 })),
    isNetworkCacheScopeActive: jest.fn(() => true),
}));
jest.mock('expo-notifications', () => ({
    setNotificationHandler: jest.fn(),
    getPermissionsAsync: jest.fn(async () => ({ status: 'denied' })),
    requestPermissionsAsync: jest.fn(async () => ({ status: 'denied' })),
    getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExpoPushToken[test]' })),
    addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
    addNotificationResponseReceivedListener: (listener: unknown) =>
        mockAddNotificationResponseReceivedListener(listener),
    getLastNotificationResponse: jest.fn(() => coldStartResponse),
    clearLastNotificationResponse: jest.fn(),
}));
// The permission is read by its own module; this provider is handed the answer.
jest.mock('@/src/hooks/useNotificationPermission', () => ({
    useNotificationPermission: () => ({ status: 'denied', canAskAgain: false }),
}));
jest.mock('expo-application', () => ({
    getIosIdForVendorAsync: jest.fn(async () => 'device-id'),
    getAndroidId: jest.fn(() => 'device-id'),
}));
jest.mock('@/src/lib/tao-api-service', () => ({
    registerMobileDevice: mockRegisterMobileDevice,
    fetchSubnetScreener: jest.fn(async () => [{ netuid: 1 }]),
}));
jest.mock('@/src/navigation/navigationRef', () => ({
    navigationRef: {
        isReady: jest.fn(() => true),
        navigate: (...args: unknown[]) => mockNavigate(...args),
    },
}));

const { PushNotificationProvider } =
    require('@/src/contexts/PushNotificationContext') as typeof import('@/src/contexts/PushNotificationContext');

describe('PushNotificationProvider network lifecycle', () => {
    beforeEach(() => {
        mockHarness = new ReactHookHarness();
        mockNetworkState = { capabilities: { push: true }, generation: 1, isHydrated: true };
        mockNavigate.mockClear();
        mockRegisterMobileDevice.mockClear();
        mockAddNotificationResponseReceivedListener.mockClear();
        const { notificationNavigationQueue } =
            require('@/src/lib/notification-navigation') as typeof import('@/src/lib/notification-navigation');
        notificationNavigationQueue.setNavigationReady(true);
        notificationNavigationQueue.setWelcomeReady(true);
    });

    afterEach(() => mockHarness.unmount());

    it('deduplicates the same cold-start response across push capability off/on', async () => {
        mockHarness.render(() => PushNotificationProvider({ children: null }));
        await mockHarness.flush();
        expect(mockNavigate).toHaveBeenCalledTimes(1);
        expect(mockAddNotificationResponseReceivedListener).toHaveBeenCalledTimes(1);

        mockNetworkState = { capabilities: { push: false }, generation: 2, isHydrated: true };
        mockHarness.render();
        await mockHarness.flush();
        expect(mockNavigate).toHaveBeenCalledTimes(1);

        mockNetworkState = { capabilities: { push: true }, generation: 3, isHydrated: true };
        mockHarness.render();
        await mockHarness.flush();

        // One tap listener for the app's life, whatever the network offers.
        expect(mockAddNotificationResponseReceivedListener).toHaveBeenCalledTimes(1);
        expect(mockNavigate).toHaveBeenCalledTimes(1);
    });

    /** The tap the one listener hears, as expo-notifications hands it over. */
    const tap = (identifier: string, data: Record<string, unknown>) => {
        const listener = mockAddNotificationResponseReceivedListener.mock.calls.at(-1)![0] as (
            response: unknown
        ) => void;
        listener({ notification: { request: { identifier, content: { title: 'x', data } } } });
    };

    it("opens a transaction's Activity row from its notification on a network without push", async () => {
        mockNetworkState = { capabilities: { push: false }, generation: 1, isHydrated: true };
        mockHarness.render(() => PushNotificationProvider({ children: null }));
        await mockHarness.flush();
        mockNavigate.mockClear();

        const hash = `0x${'9a'.repeat(32)}`;
        tap('receipt-1', { screen: 'Activity', extrinsicHash: hash });
        await mockHarness.flush();
        expect(mockNavigate).toHaveBeenCalledWith('Activity', { open: hash }, { pop: true });
    });

    it('follows a cold-start tap only once the network in view is known', async () => {
        // Before hydration the capabilities are a default's guess: nothing is decided on them.
        mockNetworkState = { capabilities: { push: false }, generation: 0, isHydrated: false };
        mockHarness.render(() => PushNotificationProvider({ children: null }));
        await mockHarness.flush();
        expect(mockNavigate).not.toHaveBeenCalled();

        mockNetworkState = { capabilities: { push: true }, generation: 1, isHydrated: true };
        mockHarness.render();
        await mockHarness.flush();
        expect(mockNavigate).toHaveBeenCalledTimes(1);
    });

    it("lets a push's subnet go in silence where push is not offered", async () => {
        mockNetworkState = { capabilities: { push: false }, generation: 1, isHydrated: true };
        mockHarness.render(() => PushNotificationProvider({ children: null }));
        await mockHarness.flush();
        mockNavigate.mockClear();

        tap('push-2', { screen: 'SubnetDetail', netuid: 1 });
        await mockHarness.flush();
        expect(mockNavigate).not.toHaveBeenCalled();
    });

    it.each([
        ['android', false, true],
        ['android', true, false],
        ['ios', false, true],
        ['ios', true, false],
        ['web', false, false],
    ] as const)('push test token on %s simulator, Expo Go=%s', async (os, expoGo, hasToken) => {
        jest.resetModules();
        jest.isolateModules(() => {
            jest.doMock('@/src/lib/environment', () => ({
                isPhysicalDevice: false,
                isExpoGo: expoGo,
            }));
            jest.doMock('react-native', () => ({
                ...jest.requireActual('@/src/lib/__mocks__/react-native'),
                Platform: { OS: os },
            }));
            jest.doMock('expo-constants', () => ({
                __esModule: true,
                default: { expoConfig: { extra: { eas: { projectId: 'test-project' } } } },
            }));
            jest.doMock('@/src/hooks/useNotificationPermission', () => ({
                useNotificationPermission: () => ({ status: 'granted', canAskAgain: false }),
            }));
            const {
                PushNotificationProvider: Provider,
            } = require('@/src/contexts/PushNotificationContext');
            mockHarness.render(() => Provider({ children: null }));
        });
        await mockHarness.flush();
        const { value } = mockHarness.render().props as {
            value: { deviceId: string | null; expoPushToken: string | null };
        };
        expect(value.expoPushToken).toBe(hasToken ? 'ExpoPushToken[test]' : null);
        expect(value.deviceId).toBeNull();
        const { registerMobileDevice } = require('@/src/lib/tao-api-service');
        expect(registerMobileDevice).not.toHaveBeenCalled();
    });

    it('registers a configured iPhone for existing price alerts while App Attest is pending', async () => {
        jest.resetModules();
        const registerInstallation = jest.fn(() => new Promise<void>(() => {}));
        jest.isolateModules(() => {
            jest.doMock('react-native', () => ({
                ...jest.requireActual('@/src/lib/__mocks__/react-native'),
                Platform: { OS: 'ios' },
            }));
            jest.doMock('@/src/lib/environment', () => ({
                isPhysicalDevice: true,
                isExpoGo: false,
            }));
            jest.doMock('@/src/lib/notifications-registration', () => ({
                notificationsServiceConfigured: true,
                registerNotificationsInstallation: registerInstallation,
            }));
            jest.doMock('expo-constants', () => ({
                __esModule: true,
                default: { expoConfig: { extra: { eas: { projectId: 'test-project' } } } },
            }));
            jest.doMock('@/src/hooks/useNotificationPermission', () => ({
                useNotificationPermission: () => ({ status: 'granted', canAskAgain: false }),
            }));
            const { PushNotificationProvider: Provider } = require('../PushNotificationContext');
            mockHarness.render(() => Provider({ children: null }));
        });
        await mockHarness.flush();
        expect(registerInstallation).toHaveBeenCalledWith('ExpoPushToken[test]', '1.0.0');
        expect(mockRegisterMobileDevice).toHaveBeenCalledWith({
            device_id: 'device-id',
            expo_push_token: 'ExpoPushToken[test]',
            platform: 'ios',
            app_version: '1.0.0',
        });
    });

    it('refreshes a simulator token on foreground with the same throttle as hardware', async () => {
        jest.resetModules();
        const listeners: Array<(state: string) => Promise<void>> = [];
        const notifications = jest.requireMock('expo-notifications');
        const taoApi = jest.requireMock('@/src/lib/tao-api-service');
        const { getExpoPushTokenAsync } = notifications;
        const { registerMobileDevice } = taoApi;
        jest.doMock('expo-notifications', () => notifications);
        jest.doMock('@/src/lib/tao-api-service', () => taoApi);
        const clock = jest.spyOn(Date, 'now').mockReturnValue(600_000);
        try {
            jest.isolateModules(() => {
                jest.doMock('react-native', () => ({
                    ...jest.requireActual('@/src/lib/__mocks__/react-native'),
                    Platform: { OS: 'android' },
                    AppState: {
                        currentState: 'active',
                        addEventListener: (
                            _event: string,
                            listener: (state: string) => Promise<void>
                        ) => {
                            listeners.push(listener);
                            return { remove: jest.fn() };
                        },
                    },
                }));
                jest.doMock('@/src/lib/environment', () => ({
                    isPhysicalDevice: false,
                    isExpoGo: false,
                }));
                jest.doMock('expo-constants', () => ({
                    __esModule: true,
                    default: { expoConfig: { extra: { eas: { projectId: 'test-project' } } } },
                }));
                jest.doMock('@/src/hooks/useNotificationPermission', () => ({
                    useNotificationPermission: () => ({ status: 'granted', canAskAgain: false }),
                }));
                jest.doMock('@/src/lib/notifications-registration', () => ({
                    notificationsServiceConfigured: false,
                    registerNotificationsInstallation: jest.fn(),
                }));
                const {
                    PushNotificationProvider: Provider,
                } = require('../PushNotificationContext');
                mockHarness.render(() => Provider({ children: null }));
            });
            await mockHarness.flush();
            expect(getExpoPushTokenAsync).toHaveBeenCalledTimes(1);

            getExpoPushTokenAsync.mockResolvedValue({ data: 'ExpoPushToken[refreshed]' });
            await listeners.at(-1)!('background');
            await listeners.at(-1)!('active');
            await mockHarness.flush();
            expect(getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
            expect(mockHarness.render().props).toMatchObject({
                value: { deviceId: null, expoPushToken: 'ExpoPushToken[refreshed]' },
            });

            clock.mockReturnValue(600_001);
            await listeners.at(-1)!('inactive');
            await listeners.at(-1)!('active');
            expect(getExpoPushTokenAsync).toHaveBeenCalledTimes(2);

            clock.mockReturnValue(900_000);
            await listeners.at(-1)!('background');
            await listeners.at(-1)!('active');
            expect(getExpoPushTokenAsync).toHaveBeenCalledTimes(3);
            expect(registerMobileDevice).not.toHaveBeenCalled();
        } finally {
            clock.mockRestore();
        }
    });
});
