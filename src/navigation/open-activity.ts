import {
    activityNotificationData,
    notificationNavigationQueue,
} from '@/src/lib/notification-navigation';
import { navigationRef } from './navigationRef';

let asks = 0;

/**
 * Asks for Activity on one transaction's details sheet — a tapped toast's way there. It joins
 * the one queue a tapped notification goes through, so it is followed once the navigator and
 * the welcome flow are ready, never dropped while they are not. The queue holds one place to
 * go: a newer tap, of a toast or a notification, is where the user meant to land, and wins.
 * False when nothing was asked (not a hash the chain names), so the toast stays.
 */
export function askToOpenActivity(extrinsicHash: string): boolean {
    // Each tap its own ask: the queue lets go of one it has followed already.
    asks += 1;
    return notificationNavigationQueue.enqueue(
        `activity-toast:${asks}`,
        activityNotificationData(extrinsicHash)
    );
}

/**
 * Goes to Activity on that row, from the queue's flush, which runs only while the navigator is
 * ready. An Activity already in the stack is brought back rather than stacked again (`pop`), and
 * it opens the row once its read of the network in view has it.
 */
export function openActivity(extrinsicHash: string): void {
    navigationRef.navigate('Activity', { open: extrinsicHash }, { pop: true });
}
