/**
 * Telling the user how a transaction ended when they are not looking at the app.
 *
 * A toast is only honest while someone is on the screen. An encrypted swap settles in
 * about half a minute, which is exactly long enough to put the phone down — and the answer
 * it settles on can be "this cost you a fee and did nothing", which is not something to
 * discover later by comparing balances.
 *
 * Deliberately separate from push. Push is a backend feature, gated on the networks whose
 * backend we run; this is the device telling its owner about something the device itself
 * did, and it has no business being unavailable on Testnet. They share one system
 * permission, read and asked for in `notification-permission.ts` alone.
 *
 * A notification raised while the app is in the foreground would be a banner over the very
 * screen already showing the result, so the caller decides between the two.
 */
import { AppState } from 'react-native';
import {
    offerNotificationsAfterTransaction,
    readNotificationPermission,
} from '@/src/lib/notification-permission';
import { activityNotificationData, isExtrinsicHash } from '@/src/lib/notification-navigation';
import { getData, storeData } from '@/src/lib/storage';
import {
    fallbackNotificationCopy,
    TEST_NOTIFICATION_COPY,
    type TransactionStory,
} from '@/src/lib/transaction-copy';

export const TRANSACTION_NOTIFICATIONS_KEY = 'transaction_notifications_v1';

export interface TransactionNotificationPreference {
    readonly enabled: boolean;
}

/**
 * On by default — but only ever consulted after the user has granted the iOS permission,
 * which is its own deliberate answer. This exists so they can turn it back off without
 * revoking the permission in system settings.
 */
export const DEFAULT_TRANSACTION_NOTIFICATIONS: TransactionNotificationPreference = {
    enabled: true,
};

export function parseTransactionNotifications(
    raw: unknown
): TransactionNotificationPreference | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const value = raw as { enabled?: unknown };
    return typeof value.enabled === 'boolean' ? { enabled: value.enabled } : null;
}

export function resolveTransactionNotifications(raw: unknown): TransactionNotificationPreference {
    return parseTransactionNotifications(raw) ?? DEFAULT_TRANSACTION_NOTIFICATIONS;
}

export interface NotifyDecisionInput {
    readonly enabled: boolean;
    readonly permissionGranted: boolean;
    /** True while the app is on screen, where a toast says it better. */
    readonly appIsActive: boolean;
}

export function shouldRaiseNotification(input: NotifyDecisionInput): boolean {
    return input.enabled && input.permissionGranted && !input.appIsActive;
}

export async function readTransactionNotifications(): Promise<TransactionNotificationPreference> {
    return resolveTransactionNotifications(await getData<unknown>(TRANSACTION_NOTIFICATIONS_KEY));
}

export async function writeTransactionNotifications(
    preference: TransactionNotificationPreference
): Promise<void> {
    await storeData(TRANSACTION_NOTIFICATIONS_KEY, preference);
}

/** Loaded lazily: the module is imported on paths that may never notify anything. */
function notifications() {
    return require('expo-notifications') as typeof import('expo-notifications');
}

async function permissionGranted(): Promise<boolean> {
    return (await readNotificationPermission()).status === 'granted';
}

/**
 * Puts a transaction's outcome on the lock screen, and on a paired watch with it — iOS
 * forwards these on its own, so the wrist needs nothing built for it.
 *
 * Silent when the app is on screen: the caller has already said it there.
 */
export async function notifyTransactionOutcome(params: {
    title: string;
    body: string;
    /** It landed: the moment to ask, if never asked before, whether the phone may say so. */
    confirmed: boolean;
    /** The extrinsic hash of its Activity row: a tap opens it there. */
    activity?: string;
}): Promise<boolean> {
    if (params.confirmed) void offerNotificationsAfterTransaction();
    const [preference, granted] = await Promise.all([
        readTransactionNotifications(),
        permissionGranted(),
    ]);
    const decision = shouldRaiseNotification({
        enabled: preference.enabled,
        permissionGranted: granted,
        appIsActive: AppState.currentState === 'active',
    });
    if (!decision) return false;

    try {
        await notifications().scheduleNotificationAsync({
            content: {
                title: params.title,
                body: params.body,
                // Only a row the chain could name: anything else a tap could not follow.
                ...(isExtrinsicHash(params.activity)
                    ? { data: activityNotificationData(params.activity) }
                    : {}),
            },
            // Now, not on a schedule: the thing being reported has already happened.
            trigger: null,
        });
        return true;
    } catch (error) {
        console.warn('[TransactionNotifications] could not raise notification:', error);
        return false;
    }
}

/**
 * Long enough to lock the phone before it fires.
 *
 * Both things worth checking need the phone locked: the lock screen itself, and a paired
 * watch — iOS only forwards to the wrist while the phone is locked or its screen is off.
 * A notification raised the instant a button is pressed can prove neither.
 */
export const TEST_NOTIFICATION_DELAY_SECONDS = 10;

export type TestNotificationResult =
    /**
     * `pending` is the point: iOS accepting the schedule and iOS showing the thing are two
     * different events. A count of 1 here with nothing on the lock screen means delivery
     * was silenced — a Focus mode, or the app's alerts turned off in system settings —
     * rather than anything the app did wrong.
     */
    | { status: 'scheduled'; seconds: number; pending: number }
    | { status: 'disabled' }
    | { status: 'no_permission'; iosStatus: string }
    | { status: 'failed'; message: string };

/**
 * Fires a real notification on a delay, to prove the delivery path on a real device.
 *
 * It answers the one question unit tests cannot: whether the phone actually shows this,
 * and whether the watch gets it. So it honours the same two gates a real outcome does —
 * the preference and the iOS permission — and skips only the "is the app on screen" rule,
 * which cannot hold while a finger is on the button and which the delay resolves anyway.
 */
export async function sendTestNotification(
    seconds: number = TEST_NOTIFICATION_DELAY_SECONDS
): Promise<TestNotificationResult> {
    const [preference, permission] = await Promise.all([
        readTransactionNotifications(),
        readNotificationPermission(),
    ]);
    if (permission.status !== 'granted') {
        return { status: 'no_permission', iosStatus: permission.status };
    }
    if (!preference.enabled) return { status: 'disabled' };

    try {
        await notifications().scheduleNotificationAsync({
            content: { ...TEST_NOTIFICATION_COPY },
            trigger: {
                type: notifications().SchedulableTriggerInputTypes.TIME_INTERVAL,
                seconds,
                repeats: false,
            },
        });
        // Asked after scheduling, so the answer separates "iOS took it" from "iOS showed it".
        const queued = await notifications().getAllScheduledNotificationsAsync();
        return { status: 'scheduled', seconds, pending: queued.length };
    } catch (error) {
        console.warn('[TransactionNotifications] test notification failed:', error);
        return { status: 'failed', message: (error as Error)?.message ?? String(error) };
    }
}

/**
 * The receipt a killed app still delivers.
 *
 * Scheduled after handoff (or the legacy accepted-time journal write), cancelled when the
 * entry goes — and every verdict removes the entry, so the only way this fires is the
 * app not being alive to learn the verdict. iOS shows scheduled local notifications with
 * the app suspended or force-quit alike; the tap opens the app, and the journal's resume
 * pass turns the generic line into the real answer within seconds.
 *
 * The delay clears every live path: verdicts land ~24–40 s after submission, and the
 * cancel has long since run by then. It honours the same preference and permission gates
 * as an immediate outcome, decided at scheduling time — the only time this code runs.
 */
const FALLBACK_DELAY_SECONDS = 90;

// The prefix predates transfers and stays: a receipt scheduled by an earlier build is
// cancelled by the same identifier, or it fires after its verdict.
const fallbackId = (entryId: string) => `swap-fallback:${entryId}`;

// Order native operations for the same receipt, including its asynchronous gate reads.
// A fast verdict must cancel after an in-flight schedule, never before it. Different
// receipt identifiers remain independent, and completed work is not retained.
const fallbackOperations = new Map<string, Promise<void>>();

function orderFallbackOperation(entryId: string, work: () => Promise<void>): Promise<void> {
    const id = fallbackId(entryId);
    const previous = fallbackOperations.get(id) ?? Promise.resolve();
    const current = previous.then(work, work);
    fallbackOperations.set(id, current);
    const finished = () => {
        if (fallbackOperations.get(id) === current) fallbackOperations.delete(id);
    };
    void current.then(finished, finished);
    return current;
}

export async function scheduleFallbackNotification(params: {
    entryId: string;
    /** Its Activity row, which a tap on the receipt opens. */
    extrinsicHash: string;
    /** What went out, so the receipt names it. */
    story: TransactionStory;
}): Promise<void> {
    return orderFallbackOperation(params.entryId, async () => {
        const [preference, granted] = await Promise.all([
            readTransactionNotifications(),
            permissionGranted(),
        ]);
        if (!preference.enabled || !granted) return;
        try {
            await notifications().scheduleNotificationAsync({
                identifier: fallbackId(params.entryId),
                content: {
                    ...fallbackNotificationCopy(params.story),
                    ...(isExtrinsicHash(params.extrinsicHash)
                        ? { data: activityNotificationData(params.extrinsicHash) }
                        : {}),
                },
                trigger: {
                    type: notifications().SchedulableTriggerInputTypes.TIME_INTERVAL,
                    seconds: FALLBACK_DELAY_SECONDS,
                    repeats: false,
                },
            });
        } catch (error) {
            console.warn('[TransactionNotifications] could not schedule the fallback:', error);
        }
    });
}

/** Idempotent, and silent about a notification that never existed or already fired. */
export async function cancelFallbackNotification(entryId: string): Promise<void> {
    return orderFallbackOperation(entryId, async () => {
        try {
            await notifications().cancelScheduledNotificationAsync(fallbackId(entryId));
        } catch {
            // Fired, never scheduled, or the module is unavailable: all equally fine.
        }
    });
}
