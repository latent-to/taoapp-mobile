import {
    activityNotificationData,
    flushPendingNotificationNavigation,
    NotificationNavigationQueue,
    NotificationNavigationRetryScheduler,
    parseNotificationDestination,
} from '@/src/lib/notification-navigation';

describe('notification navigation queue', () => {
    it('strictly decodes the supported destination', () => {
        expect(parseNotificationDestination({ screen: 'SubnetDetail', netuid: 7 })).toEqual({
            screen: 'SubnetDetail',
            netuid: 7,
        });
        expect(parseNotificationDestination({ screen: 'SubnetDetail', netuid: '8' })).toEqual({
            screen: 'SubnetDetail',
            netuid: 8,
        });
        expect(parseNotificationDestination({ screen: 'SubnetDetail', netuid: -1 })).toBeNull();
        expect(parseNotificationDestination({ screen: 'SubnetDetail', netuid: null })).toBeNull();
        expect(parseNotificationDestination({ screen: 'SubnetDetail', netuid: '' })).toBeNull();
        expect(parseNotificationDestination({ screen: 'Wallet', netuid: 7 })).toBeNull();
    });

    it("decodes a transaction's own notification to its Activity row, and nothing malformed", () => {
        const hash = `0x${'ab'.repeat(32)}`;
        expect(parseNotificationDestination(activityNotificationData(hash))).toEqual({
            screen: 'Activity',
            extrinsicHash: hash,
        });
        expect(
            parseNotificationDestination({ screen: 'Activity', extrinsicHash: '0x12' })
        ).toBeNull();
        expect(
            parseNotificationDestination({
                screen: 'Activity',
                extrinsicHash: `${'ab'.repeat(32)}`,
            })
        ).toBeNull();
        expect(parseNotificationDestination({ screen: 'Activity' })).toBeNull();
    });

    it('lets go in silence of a tap the network in view cannot follow, and follows the next', async () => {
        const queue = new NotificationNavigationQueue();
        queue.setNavigationReady(true);
        queue.setWelcomeReady(true);
        const hash = `0x${'cd'.repeat(32)}`;
        queue.enqueue('push-1', { screen: 'SubnetDetail', netuid: 7 });
        const resolve = jest.fn(async (destination: unknown) => destination);
        const navigate = jest.fn();
        const scheduleRetry = jest.fn();
        const dependencies = {
            queue,
            isNavigationReady: () => true,
            accepts: (destination: { screen: string }) => destination.screen === 'Activity',
            resolve,
            navigate,
            scheduleRetry,
            resetRetry: jest.fn(),
        };

        await flushPendingNotificationNavigation(dependencies);
        // Push off Finney: no resolve (it would assert the capability), no retry, no navigation.
        expect(resolve).not.toHaveBeenCalled();
        expect(scheduleRetry).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
        expect(queue.readyItem()).toBeNull();

        queue.enqueue('receipt-1', activityNotificationData(hash));
        await flushPendingNotificationNavigation(dependencies);
        expect(navigate).toHaveBeenCalledWith({ screen: 'Activity', extrinsicHash: hash });
    });

    it('waits for both navigation and Welcome before exposing a cold-start tap', () => {
        const queue = new NotificationNavigationQueue();
        expect(queue.enqueue('notification-1', { screen: 'SubnetDetail', netuid: 7 })).toBe(true);
        expect(queue.readyItem()).toBeNull();
        queue.setNavigationReady(true);
        expect(queue.readyItem()).toBeNull();
        queue.setWelcomeReady(true);
        expect(queue.readyItem()).toEqual({
            identifier: 'notification-1',
            destination: { screen: 'SubnetDetail', netuid: 7 },
        });
    });

    it('deduplicates a response identifier and keeps only the latest pending tap', () => {
        const queue = new NotificationNavigationQueue();
        queue.setNavigationReady(true);
        queue.setWelcomeReady(true);
        expect(queue.enqueue('notification-1', { screen: 'SubnetDetail', netuid: 1 })).toBe(true);
        expect(queue.enqueue('notification-1', { screen: 'SubnetDetail', netuid: 2 })).toBe(false);
        expect(queue.enqueue('notification-2', { screen: 'SubnetDetail', netuid: 2 })).toBe(true);
        expect(queue.readyItem()?.identifier).toBe('notification-2');
        queue.complete('notification-1');
        expect(queue.readyItem()?.identifier).toBe('notification-2');
        queue.complete('notification-2');
        expect(queue.readyItem()).toBeNull();
        expect(queue.enqueue('notification-2', { screen: 'SubnetDetail', netuid: 2 })).toBe(false);
    });

    it('retains a pending tap until the caller explicitly completes it', () => {
        const queue = new NotificationNavigationQueue();
        queue.setNavigationReady(true);
        queue.setWelcomeReady(true);
        queue.enqueue('notification-1', { screen: 'SubnetDetail', netuid: 3 });
        expect(queue.readyItem()?.identifier).toBe('notification-1');
        expect(queue.readyItem()?.identifier).toBe('notification-1');
    });

    it('retries a transient cold-start failure with a finite deterministic budget', () => {
        const retry = jest.fn();
        const scheduled: Array<{ callback: () => void; delay: number }> = [];
        const cancel = jest.fn();
        const scheduler = new NotificationNavigationRetryScheduler(
            retry,
            (callback, delay) => {
                scheduled.push({ callback, delay });
                return scheduled.length;
            },
            cancel
        );

        expect(scheduler.schedule('notification-1')).toBe(true);
        expect(scheduled[0].delay).toBe(1_000);
        expect(scheduler.schedule('notification-1')).toBe(false);

        scheduled[0].callback();
        expect(retry).toHaveBeenCalledTimes(1);
        expect(scheduler.schedule('notification-1')).toBe(true);
        expect(scheduled[1].delay).toBe(3_000);

        scheduled[1].callback();
        expect(scheduler.schedule('notification-1')).toBe(true);
        expect(scheduled[2].delay).toBe(10_000);

        scheduled[2].callback();
        expect(scheduler.schedule('notification-1')).toBe(false);
        expect(scheduled).toHaveLength(3);
    });

    it('cancels an old retry and restores the retry budget for a newer tap', () => {
        const scheduled: Array<{ callback: () => void; delay: number }> = [];
        const cancel = jest.fn();
        const scheduler = new NotificationNavigationRetryScheduler(
            jest.fn(),
            (callback, delay) => {
                scheduled.push({ callback, delay });
                return scheduled.length;
            },
            cancel
        );

        scheduler.schedule('notification-1');
        scheduler.reset();
        expect(cancel).toHaveBeenCalledWith(1);
        expect(scheduler.schedule('notification-2')).toBe(true);
        expect(scheduled[1].delay).toBe(1_000);

        scheduler.dispose();
        expect(cancel).toHaveBeenCalledWith(2);
        expect(scheduler.schedule('notification-2')).toBe(false);
    });

    it('retains a failed cold-start tap, schedules retry, then navigates exactly once', async () => {
        const queue = new NotificationNavigationQueue();
        queue.setNavigationReady(true);
        queue.setWelcomeReady(true);
        queue.enqueue('notification-1', { screen: 'SubnetDetail', netuid: 7 });
        const subnet = { netuid: 7, name: 'Subnet 7' };
        const resolve = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(subnet);
        const navigate = jest.fn();
        const scheduleRetry = jest.fn();
        const resetRetry = jest.fn();
        const dependencies = {
            queue,
            isNavigationReady: () => true,
            accepts: () => true,
            resolve,
            navigate,
            scheduleRetry,
            resetRetry,
        };

        await flushPendingNotificationNavigation(dependencies);
        expect(scheduleRetry).toHaveBeenCalledWith('notification-1');
        expect(navigate).not.toHaveBeenCalled();
        expect(queue.readyItem()?.identifier).toBe('notification-1');

        await flushPendingNotificationNavigation(dependencies);
        expect(resetRetry).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate).toHaveBeenCalledWith(subnet);
        expect(queue.readyItem()).toBeNull();
    });
});
