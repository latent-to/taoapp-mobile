import {
    askNotificationPermission,
    getNotificationPermission,
    LEGACY_NOTIFICATIONS_ASKED_KEY,
    offerNotificationsAfterTransaction,
    NOTIFICATIONS_ASKED_KEY,
    readNotificationPermission,
    shouldOfferAfterTransaction,
} from '../notification-permission';

type SystemAnswer = { status: string; canAskAgain?: boolean };

let mockSystem: SystemAnswer = { status: 'undetermined', canAskAgain: true };
let mockAnswer: SystemAnswer = { status: 'granted', canAskAgain: false };
const mockRequest = jest.fn(async () => {
    mockSystem = mockAnswer;
    return mockAnswer;
});
const mockStore = new Map<string, unknown>();
let mockAppState = 'active';
let mockPlatformOS = 'ios';
const mockSetChannel = jest.fn(async (_id: string, _options: unknown) => null);

jest.mock('expo-notifications', () => ({
    getPermissionsAsync: async () => mockSystem,
    requestPermissionsAsync: () => mockRequest(),
    setNotificationChannelAsync: (id: string, options: unknown) => mockSetChannel(id, options),
    AndroidImportance: { HIGH: 6 },
}));
jest.mock('@/src/lib/storage', () => ({
    getData: async (key: string) => mockStore.get(key) ?? null,
    storeData: async (key: string, value: unknown) => {
        mockStore.set(key, value);
    },
}));
let mockCovered = false;
jest.mock('@/src/lib/launch-reveal', () => ({
    isLaunchRevealShowing: () => mockCovered,
}));
jest.mock('react-native', () => ({
    Platform: {
        get OS() {
            return mockPlatformOS;
        },
    },
    AppState: {
        get currentState() {
            return mockAppState;
        },
        addEventListener: jest.fn(),
    },
    Linking: { openSettings: jest.fn() },
}));

beforeEach(() => {
    mockSystem = { status: 'undetermined', canAskAgain: true };
    mockAnswer = { status: 'granted', canAskAgain: false };
    mockRequest.mockClear();
    mockStore.clear();
    mockAppState = 'active';
    mockCovered = false;
    mockPlatformOS = 'ios';
    mockSetChannel.mockClear();
});

describe('the system permission', () => {
    it('creates the HIGH Android push channel before asking for permission', async () => {
        mockPlatformOS = 'android';
        await askNotificationPermission();
        expect(mockSetChannel).toHaveBeenCalledWith('push', {
            name: 'Push notifications',
            importance: 6,
        });
        expect(mockSetChannel.mock.invocationCallOrder[0]).toBeLessThan(
            mockRequest.mock.invocationCallOrder[0]
        );
    });

    it('does not configure Android channels on iOS', async () => {
        await readNotificationPermission();
        expect(mockSetChannel).not.toHaveBeenCalled();
    });

    it('is read from the system and shared with every reader', async () => {
        mockSystem = { status: 'denied', canAskAgain: false };
        await readNotificationPermission();
        expect(getNotificationPermission()).toEqual({ status: 'denied', canAskAgain: false });
    });

    it('asks only while the system still shows its question', async () => {
        mockSystem = { status: 'denied', canAskAgain: false };
        const answer = await askNotificationPermission();
        expect(mockRequest).not.toHaveBeenCalled();
        expect(answer.status).toBe('denied');
    });

    it('does not ask again once allowed', async () => {
        mockSystem = { status: 'granted', canAskAgain: false };
        await askNotificationPermission();
        expect(mockRequest).not.toHaveBeenCalled();
    });

    it('asks one question for two callers at once', async () => {
        const [a, b] = await Promise.all([
            askNotificationPermission(),
            askNotificationPermission(),
        ]);
        expect(mockRequest).toHaveBeenCalledTimes(1);
        expect(a.status).toBe('granted');
        expect(b.status).toBe('granted');
    });

    it('lets Android ask once more after a single refusal', async () => {
        mockSystem = { status: 'denied', canAskAgain: true };
        await askNotificationPermission();
        expect(mockRequest).toHaveBeenCalledTimes(1);
    });
});

describe('the question after a transaction', () => {
    const fresh = { status: 'undetermined', canAskAgain: true } as const;

    it('is asked of someone never asked, on screen', () => {
        expect(
            shouldOfferAfterTransaction({
                appIsActive: true,
                covered: false,
                askedBefore: false,
                permission: fresh,
            })
        ).toBe(true);
    });

    it('is not asked of an app away, where the question cannot show', () => {
        expect(
            shouldOfferAfterTransaction({
                appIsActive: false,
                covered: false,
                askedBefore: false,
                permission: fresh,
            })
        ).toBe(false);
    });

    it('is not asked over the launch reveal or the App Lock screen', async () => {
        expect(
            shouldOfferAfterTransaction({
                appIsActive: true,
                covered: true,
                askedBefore: false,
                permission: fresh,
            })
        ).toBe(false);
        mockCovered = true;
        expect(await offerNotificationsAfterTransaction(0)).toBe(false);
        expect(mockRequest).not.toHaveBeenCalled();
        expect(mockStore.has(NOTIFICATIONS_ASKED_KEY)).toBe(false);
    });

    it('is asked once per install, never after every transaction', () => {
        expect(
            shouldOfferAfterTransaction({
                appIsActive: true,
                covered: false,
                askedBefore: true,
                permission: fresh,
            })
        ).toBe(false);
    });

    it('is asked on Android 13+, which reports never-asked as denied', () => {
        expect(
            shouldOfferAfterTransaction({
                appIsActive: true,
                covered: false,
                askedBefore: false,
                permission: { status: 'denied', canAskAgain: true },
            })
        ).toBe(true);
    });

    it('is not asked of someone allowed, or whom the system will not ask', () => {
        for (const permission of [
            { status: 'granted', canAskAgain: false },
            { status: 'denied', canAskAgain: false },
        ] as const) {
            expect(
                shouldOfferAfterTransaction({
                    appIsActive: true,
                    covered: false,
                    askedBefore: false,
                    permission,
                })
            ).toBe(false);
        }
    });

    it('is not asked of someone an earlier build already asked at launch', async () => {
        mockStore.set(LEGACY_NOTIFICATIONS_ASKED_KEY, true);
        expect(await offerNotificationsAfterTransaction(0)).toBe(false);
        expect(mockRequest).not.toHaveBeenCalled();
    });

    it('is not asked after a question shown anywhere else', async () => {
        mockAnswer = { status: 'denied', canAskAgain: true };
        await askNotificationPermission();
        expect(mockStore.get(NOTIFICATIONS_ASKED_KEY)).toBe(true);
        mockRequest.mockClear();
        expect(await offerNotificationsAfterTransaction(0)).toBe(false);
        expect(mockRequest).not.toHaveBeenCalled();
    });

    it('asks the system once, and marks it asked', async () => {
        expect(await offerNotificationsAfterTransaction(0)).toBe(true);
        expect(mockRequest).toHaveBeenCalledTimes(1);
        expect(mockStore.get(NOTIFICATIONS_ASKED_KEY)).toBe(true);

        mockSystem = { status: 'undetermined', canAskAgain: true };
        expect(await offerNotificationsAfterTransaction(0)).toBe(false);
        expect(mockRequest).toHaveBeenCalledTimes(1);
    });

    it('waits for the app to be on screen, and leaves the next transaction its chance', async () => {
        mockAppState = 'background';
        expect(await offerNotificationsAfterTransaction(0)).toBe(false);
        expect(mockRequest).not.toHaveBeenCalled();
        expect(mockStore.has(NOTIFICATIONS_ASKED_KEY)).toBe(false);
    });
});
