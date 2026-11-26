/**
 * The system's answer on notifications, kept current: read on first use and again each
 * time the app comes back to the front. Null until the first read has come back.
 */
import { useSyncExternalStore } from 'react';
import {
    getNotificationPermission,
    subscribeNotificationPermission,
    type NotificationPermission,
} from '@/src/lib/notification-permission';

export function useNotificationPermission(): NotificationPermission | null {
    return useSyncExternalStore(subscribeNotificationPermission, getNotificationPermission);
}
