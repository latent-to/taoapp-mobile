/**
 * Whether this phone lets TAOApp notify its owner: the one place that knows, and the one
 * place that asks.
 *
 * Transaction results and price alerts share a single system permission, so every screen
 * reads it from here and every request goes through here. It is read again whenever the
 * app comes back to the front, because the answer can change in system settings while the
 * app is away — and push registration has to learn of a grant made anywhere.
 *
 * The system question is never asked at launch. It is asked when the user does something
 * notifications are for: turning them on in Settings, opening price alerts, and —
 * unprompted, only if never asked before — just after a transaction lands. iOS shows the question
 * once and Android stops showing it after two refusals; from then on the only way back is
 * system settings, and the screens say so instead of offering a button that does nothing.
 */
import { AppState, Linking, Platform } from 'react-native';
import { isLaunchRevealShowing } from '@/src/lib/launch-reveal';
import { getData, storeData } from '@/src/lib/storage';

export type NotificationPermissionStatus = 'granted' | 'denied' | 'undetermined';

export interface NotificationPermission {
    readonly status: NotificationPermissionStatus;
    /** Whether the system will still show its question; false leaves only system settings. */
    readonly canAskAgain: boolean;
}

/**
 * Set the first time the system question is shown, from anywhere. The system cannot say
 * this itself: before the first question Android 13+ reports notifications as denied, the
 * same as after a refusal.
 */
export const NOTIFICATIONS_ASKED_KEY = 'notifications_asked_v1';
/** Set by earlier builds, which asked on the first launch: that question counts as asked. */
export const LEGACY_NOTIFICATIONS_ASKED_KEY = 'transaction_notifications_asked_v1';
/** Long enough for the transaction's own toast to be read before the question covers it. */
export const OFFER_AFTER_TRANSACTION_DELAY_MS = 1500;

/** Loaded lazily: the module is imported on paths that may never notify anything. */
function notifications() {
    return require('expo-notifications') as typeof import('expo-notifications');
}

function fromSystem(response: { status: string; canAskAgain?: boolean }): NotificationPermission {
    const status: NotificationPermissionStatus =
        response.status === 'granted'
            ? 'granted'
            : response.status === 'denied'
              ? 'denied'
              : 'undetermined';
    return {
        status,
        canAskAgain: status !== 'granted' && (response.canAskAgain ?? status === 'undetermined'),
    };
}

let current: NotificationPermission | null = null;
const listeners = new Set<() => void>();
let watchingForeground = false;
let asking: Promise<NotificationPermission> | null = null;
let offering = false;

function publish(next: NotificationPermission) {
    if (current && current.status === next.status && current.canAskAgain === next.canAskAgain) {
        return;
    }
    current = next;
    listeners.forEach(listener => listener());
}

/** The last answer read, or null before the first read. */
export function getNotificationPermission(): NotificationPermission | null {
    return current;
}

/** Reads the system's answer now and shares it with every screen showing it. */
export async function readNotificationPermission(): Promise<NotificationPermission> {
    try {
        const api = notifications();
        // Create the Android push channel before permission requests or token registration.
        // Recreating the same channel preserves the user's system-level importance choice.
        if (Platform.OS === 'android') {
            await api.setNotificationChannelAsync('push', {
                name: 'Push notifications',
                importance: api.AndroidImportance.HIGH,
            });
        }
        const next = fromSystem(await api.getPermissionsAsync());
        publish(next);
        return next;
    } catch (error) {
        console.warn('[NotificationPermission] read failed:', error);
        return current ?? { status: 'undetermined', canAskAgain: false };
    }
}

/**
 * Asks the system question when the system will still show it, and returns the answer
 * however it was reached. Only ever one question at a time: two callers share the one.
 */
export function askNotificationPermission(): Promise<NotificationPermission> {
    if (asking) return asking;
    const question = (async () => {
        const before = await readNotificationPermission();
        if (before.status === 'granted' || !before.canAskAgain) return before;
        try {
            // Marked before the answer: a question dismissed by a crash or a backgrounded
            // app still counts as asked.
            await storeData(NOTIFICATIONS_ASKED_KEY, true);
            const after = fromSystem(await notifications().requestPermissionsAsync());
            publish(after);
            return after;
        } catch (error) {
            console.warn('[NotificationPermission] request failed:', error);
            return before;
        }
    })();
    asking = question;
    const settle = () => {
        if (asking === question) asking = null;
    };
    void question.then(settle, settle);
    return question;
}

/** Where a refused permission is changed: this app's page in system settings. */
export function openNotificationSettings(): void {
    void Linking.openSettings();
}

/** Keeps `listener` told of every change, and starts watching for the app's return. */
export function subscribeNotificationPermission(listener: () => void): () => void {
    listeners.add(listener);
    if (!watchingForeground) {
        watchingForeground = true;
        AppState.addEventListener('change', state => {
            if (state === 'active') void readNotificationPermission();
        });
    }
    if (current === null) void readNotificationPermission();
    return () => {
        listeners.delete(listener);
    };
}

export interface OfferAfterTransactionInput {
    /** True while the app is on screen: the system question cannot be shown to an app away. */
    readonly appIsActive: boolean;
    /**
     * True while the launch reveal or the App Lock screen it waits under is over the app. A
     * transaction picked up on launch or on return lands its verdict there; the question
     * waits for the next one rather than covering the lock.
     */
    readonly covered: boolean;
    /** Whether the system question has been shown before on this install, from anywhere. */
    readonly askedBefore: boolean;
    readonly permission: NotificationPermission;
}

/**
 * Whether a transaction that just landed is the moment to ask: only on the app's own screen,
 * and only of someone never asked. Asking again after every transaction would turn a question into
 * nagging, and Android would let it.
 */
export function shouldOfferAfterTransaction(input: OfferAfterTransactionInput): boolean {
    return (
        input.appIsActive &&
        !input.covered &&
        !input.askedBefore &&
        input.permission.status !== 'granted' &&
        input.permission.canAskAgain
    );
}

/**
 * Called when a transaction has landed. Waits for its toast to be read, then asks the
 * system question if this is the moment. Returns whether notifications ended up allowed
 * by this call.
 */
export async function offerNotificationsAfterTransaction(
    delayMs: number = OFFER_AFTER_TRANSACTION_DELAY_MS
): Promise<boolean> {
    if (offering) return false;
    offering = true;
    try {
        await new Promise(resolve => setTimeout(resolve, delayMs));
        const [askedBefore, askedAtLaunch, permission] = await Promise.all([
            getData<boolean>(NOTIFICATIONS_ASKED_KEY),
            getData<boolean>(LEGACY_NOTIFICATIONS_ASKED_KEY),
            readNotificationPermission(),
        ]);
        const offer = shouldOfferAfterTransaction({
            appIsActive: AppState.currentState === 'active',
            covered: isLaunchRevealShowing(),
            askedBefore: askedBefore === true || askedAtLaunch === true,
            permission,
        });
        if (!offer) return false;
        return (await askNotificationPermission()).status === 'granted';
    } catch (error) {
        console.warn('[NotificationPermission] offer after a transaction failed:', error);
        return false;
    } finally {
        offering = false;
    }
}
