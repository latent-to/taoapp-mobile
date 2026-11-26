/**
 * A tapped toast asks for its Activity row through the queue a tapped notification uses, so the
 * ask waits for the navigator and the welcome flow instead of being lost while they are not ready.
 */
const mockNavigate = jest.fn();
jest.mock('@/src/navigation/navigationRef', () => ({
    navigationRef: { navigate: (...args: unknown[]) => mockNavigate(...args) },
}));

import { notificationNavigationQueue } from '@/src/lib/notification-navigation';
import { askToOpenActivity, openActivity } from '../open-activity';

const HASH = `0x${'3c'.repeat(32)}`;

afterEach(() => {
    const item = notificationNavigationQueue.readyItem();
    if (item) notificationNavigationQueue.complete(item.identifier);
    notificationNavigationQueue.setNavigationReady(false);
    notificationNavigationQueue.setWelcomeReady(false);
});

it('holds a toast tap until the navigator is ready, then hands it on as an Activity ask', () => {
    askToOpenActivity(HASH);
    expect(notificationNavigationQueue.readyItem()).toBeNull();

    notificationNavigationQueue.setNavigationReady(true);
    notificationNavigationQueue.setWelcomeReady(true);
    expect(notificationNavigationQueue.readyItem()?.destination).toEqual({
        screen: 'Activity',
        extrinsicHash: HASH,
    });
});

it('follows a second tap on the same row, after the first was followed', () => {
    notificationNavigationQueue.setNavigationReady(true);
    notificationNavigationQueue.setWelcomeReady(true);
    askToOpenActivity(HASH);
    const first = notificationNavigationQueue.readyItem()!;
    notificationNavigationQueue.complete(first.identifier);

    askToOpenActivity(HASH);
    expect(notificationNavigationQueue.readyItem()?.destination).toEqual({
        screen: 'Activity',
        extrinsicHash: HASH,
    });
});

it('brings back an Activity already in the stack rather than stacking another', () => {
    openActivity(HASH);
    expect(mockNavigate).toHaveBeenCalledWith('Activity', { open: HASH }, { pop: true });
});
