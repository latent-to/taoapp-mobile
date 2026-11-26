import { AppState } from 'react-native';
import {
    DEFAULT_TRANSACTION_NOTIFICATIONS,
    notifyTransactionOutcome,
    parseTransactionNotifications,
    resolveTransactionNotifications,
    scheduleFallbackNotification,
    sendTestNotification,
    shouldRaiseNotification,
    TEST_NOTIFICATION_DELAY_SECONDS,
} from '../transaction-notifications';

const mockGetPermissions = jest.fn(async () => ({ status: 'granted' }));
const mockSchedule = jest.fn(async (_request: unknown) => 'id');
const mockGetQueued = jest.fn(async () => [{ identifier: 'id' }]);
const mockGetData = jest.fn(async (_key: string) => ({ enabled: true }) as unknown);

jest.mock('expo-notifications', () => ({
    getPermissionsAsync: () => mockGetPermissions(),
    scheduleNotificationAsync: (request: unknown) => mockSchedule(request),
    getAllScheduledNotificationsAsync: () => mockGetQueued(),
    SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' },
}));
jest.mock('@/src/lib/storage', () => ({
    getData: (key: string) => mockGetData(key),
    storeData: jest.fn(),
}));

describe('when a transaction outcome is worth a notification', () => {
    const allowed = { enabled: true, permissionGranted: true, appIsActive: false };

    it('raises one only when the app is not the thing being looked at', () => {
        expect(shouldRaiseNotification(allowed)).toBe(true);
        // On screen the result is already visible; a banner over it says the same thing
        // twice and covers the screen saying it.
        expect(shouldRaiseNotification({ ...allowed, appIsActive: true })).toBe(false);
    });

    it('respects both the switch and the permission, not either one alone', () => {
        expect(shouldRaiseNotification({ ...allowed, enabled: false })).toBe(false);
        expect(shouldRaiseNotification({ ...allowed, permissionGranted: false })).toBe(false);
    });
});

describe('the stored preference', () => {
    it('keeps a boolean and nothing else', () => {
        expect(parseTransactionNotifications({ enabled: false })).toEqual({ enabled: false });
        expect(parseTransactionNotifications({ enabled: 'yes' })).toBeNull();
        expect(parseTransactionNotifications(undefined)).toBeNull();
    });

    it('defaults to on, so granting the permission is enough to be told', () => {
        expect(resolveTransactionNotifications(undefined)).toEqual(
            DEFAULT_TRANSACTION_NOTIFICATIONS
        );
        expect(DEFAULT_TRANSACTION_NOTIFICATIONS.enabled).toBe(true);
    });

    it('keeps an explicit off through a reload', () => {
        expect(resolveTransactionNotifications({ enabled: false })).toEqual({ enabled: false });
    });
});

describe('the test notification', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetPermissions.mockResolvedValue({ status: 'granted' });
        mockGetData.mockResolvedValue({ enabled: true });
        mockSchedule.mockResolvedValue('id');
        mockGetQueued.mockResolvedValue([{ identifier: 'id' }]);
    });

    it('fires on a delay rather than at once, so the phone can be locked first', async () => {
        const result = await sendTestNotification();

        expect(result).toEqual({
            status: 'scheduled',
            seconds: TEST_NOTIFICATION_DELAY_SECONDS,
            // Reported so a silent phone can be told apart from an app that never asked.
            pending: 1,
        });
        // An immediate notification proves neither the lock screen nor the watch: iOS only
        // forwards to a wrist while the phone is locked, and it cannot be locked in time.
        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({
                trigger: {
                    type: 'timeInterval',
                    seconds: TEST_NOTIFICATION_DELAY_SECONDS,
                    repeats: false,
                },
            })
        );
    });

    it('says which gate stopped it instead of failing silently', async () => {
        mockGetPermissions.mockResolvedValue({ status: 'denied' });
        expect(await sendTestNotification()).toEqual({
            status: 'no_permission',
            iosStatus: 'denied',
        });

        mockGetPermissions.mockResolvedValue({ status: 'granted' });
        mockGetData.mockResolvedValue({ enabled: false });
        expect(await sendTestNotification()).toEqual({ status: 'disabled' });

        expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('reports a scheduling failure rather than throwing into the settings screen', async () => {
        mockSchedule.mockRejectedValue(new Error('no notification centre'));

        expect(await sendTestNotification()).toEqual({
            status: 'failed',
            message: 'no notification centre',
        });
    });
});

const SEND_STORY = {
    kind: 'send' as const,
    amount: { rao: 1_500_000_000n, unit: 'τ' },
    from: 'Main',
    to: '5Abc…wxyz',
};
const SWAP_STORY = { kind: 'swap' as const, amount: null, from: 'Available TAO', to: 'SN1' };
const HASH_A = `0x${'a'.repeat(64)}`;
const HASH_B = `0x${'b'.repeat(64)}`;

describe('a verdict said to the lock screen', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetPermissions.mockResolvedValue({ status: 'granted' });
        mockGetData.mockResolvedValue({ enabled: true });
        mockSchedule.mockResolvedValue('id');
        Object.defineProperty(AppState, 'currentState', {
            value: 'background',
            configurable: true,
        });
    });

    it('carries no way to Activity for a hash the chain could not name', async () => {
        await notifyTransactionOutcome({
            title: 'Transfer confirmed',
            body: '1.5 τ from Main.',
            confirmed: false,
            activity: '0x12',
        });
        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({
                content: { title: 'Transfer confirmed', body: '1.5 τ from Main.' },
            })
        );
    });

    it('opens its Activity row when tapped', async () => {
        await notifyTransactionOutcome({
            title: 'Transfer confirmed',
            body: '1.5 τ from Main.',
            confirmed: false,
            activity: HASH_A,
        });
        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({
                content: {
                    title: 'Transfer confirmed',
                    body: '1.5 τ from Main.',
                    data: { screen: 'Activity', extrinsicHash: HASH_A },
                },
            })
        );
    });
});

describe('the receipt a killed app still delivers', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockGetPermissions.mockResolvedValue({ status: 'granted' });
        mockGetData.mockResolvedValue({ enabled: true });
        mockSchedule.mockResolvedValue('id');
    });

    it('names the kind of transaction it stands for, and opens its Activity row', async () => {
        await scheduleFallbackNotification({
            entryId: 'a',
            extrinsicHash: HASH_A,
            story: SEND_STORY,
        });
        await scheduleFallbackNotification({
            entryId: 'b',
            extrinsicHash: HASH_B,
            story: SWAP_STORY,
        });

        expect(mockSchedule).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                content: {
                    title: 'Transfer sent',
                    body: '1.5 τ from Main to 5Abc…wxyz — open the app to see the result.',
                    data: { screen: 'Activity', extrinsicHash: HASH_A },
                },
            })
        );
        expect(mockSchedule).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                // An entry from before amounts were kept still names both ends.
                content: {
                    title: 'Swap sent',
                    body: 'From Available TAO to SN1 — open the app to see the result.',
                    data: { screen: 'Activity', extrinsicHash: HASH_B },
                },
            })
        );
    });

    it('keeps the identifier earlier builds scheduled under, so their cancel still reaches it', async () => {
        await scheduleFallbackNotification({
            entryId: '0xabc',
            extrinsicHash: HASH_A,
            story: SEND_STORY,
        });
        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({ identifier: 'swap-fallback:0xabc' })
        );
    });
});
