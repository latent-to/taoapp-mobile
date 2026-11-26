/**
 * Where a tapped notification leads: a subnet a backend push names (Finney's push only), or
 * the Activity row of a transaction this phone signed — the device's own notifications, said
 * on every network (`transaction-notifications.ts`).
 */
export type NotificationDestination =
    { screen: 'SubnetDetail'; netuid: number } | { screen: 'Activity'; extrinsicHash: string };

/** An extrinsic hash as the chain names it: blake2-256, hex. Anything else is not followed. */
export function isExtrinsicHash(value: unknown): value is string {
    return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);
}

/** What a transaction's notification carries, so its tap opens the row (`parseNotificationDestination`). */
export function activityNotificationData(extrinsicHash: string): Record<string, string> {
    return { screen: 'Activity', extrinsicHash };
}

export interface PendingNotificationNavigation {
    identifier: string;
    destination: NotificationDestination;
}

type QueueListener = () => void;

const NOTIFICATION_NAVIGATION_RETRY_DELAYS_MS = [1_000, 3_000, 10_000] as const;

export class NotificationNavigationRetryScheduler<TimerHandle = ReturnType<typeof setTimeout>> {
    private identifier: string | null = null;
    private attempt = 0;
    private timer: TimerHandle | null = null;
    private disposed = false;

    constructor(
        private readonly retry: () => void,
        private readonly scheduleTimer: (callback: () => void, delay: number) => TimerHandle = ((
            callback,
            delay
        ) => setTimeout(callback, delay)) as (callback: () => void, delay: number) => TimerHandle,
        private readonly cancelTimer: (timer: TimerHandle) => void = timer =>
            clearTimeout(timer as ReturnType<typeof setTimeout>)
    ) {}

    schedule(identifier: string): boolean {
        if (this.disposed || !identifier || this.timer !== null) return false;
        if (this.identifier !== identifier) {
            this.identifier = identifier;
            this.attempt = 0;
        }
        const delay = NOTIFICATION_NAVIGATION_RETRY_DELAYS_MS[this.attempt];
        if (delay === undefined) return false;
        this.attempt += 1;
        this.timer = this.scheduleTimer(() => {
            this.timer = null;
            if (!this.disposed) this.retry();
        }, delay);
        return true;
    }

    reset(): void {
        if (this.timer !== null) this.cancelTimer(this.timer);
        this.identifier = null;
        this.attempt = 0;
        this.timer = null;
    }

    dispose(): void {
        this.reset();
        this.disposed = true;
    }
}

export function parseNotificationDestination(
    data: Record<string, unknown>
): NotificationDestination | null {
    if (data.screen === 'Activity') {
        return isExtrinsicHash(data.extrinsicHash)
            ? { screen: 'Activity', extrinsicHash: data.extrinsicHash }
            : null;
    }
    if (data.screen !== 'SubnetDetail') return null;
    const netuid =
        typeof data.netuid === 'number'
            ? data.netuid
            : typeof data.netuid === 'string' && data.netuid.trim() !== ''
              ? Number(data.netuid)
              : Number.NaN;
    if (!Number.isSafeInteger(netuid) || netuid < 0) return null;
    return { screen: 'SubnetDetail', netuid };
}

export class NotificationNavigationQueue {
    private navigationReady = false;
    private welcomeReady = false;
    private pending: PendingNotificationNavigation | null = null;
    private lastHandledIdentifier: string | null = null;
    private readonly listeners = new Set<QueueListener>();

    setNavigationReady(ready: boolean): void {
        if (this.navigationReady === ready) return;
        this.navigationReady = ready;
        this.emit();
    }

    setWelcomeReady(ready: boolean): void {
        if (this.welcomeReady === ready) return;
        this.welcomeReady = ready;
        this.emit();
    }

    enqueue(identifier: string, data: Record<string, unknown>): boolean {
        const destination = parseNotificationDestination(data);
        if (!identifier || !destination) return false;
        if (identifier === this.lastHandledIdentifier || identifier === this.pending?.identifier) {
            return false;
        }
        this.pending = { identifier, destination };
        this.emit();
        return true;
    }

    readyItem(): PendingNotificationNavigation | null {
        return this.navigationReady && this.welcomeReady ? this.pending : null;
    }

    isCurrent(identifier: string): boolean {
        return this.pending?.identifier === identifier;
    }

    complete(identifier: string): void {
        if (!this.isCurrent(identifier)) return;
        this.pending = null;
        this.lastHandledIdentifier = identifier;
    }

    subscribe(listener: QueueListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private emit(): void {
        this.listeners.forEach(listener => listener());
    }
}

interface NotificationNavigationFlushDependencies<ResolvedDestination> {
    queue: NotificationNavigationQueue;
    isNavigationReady: () => boolean;
    /**
     * Whether the network in view can lead there at all: a push's subnet only where push is
     * offered. One it cannot is let go in silence — no retry, nothing reported.
     */
    accepts: (destination: NotificationDestination) => boolean;
    resolve: (destination: NotificationDestination) => Promise<ResolvedDestination | null>;
    navigate: (destination: ResolvedDestination) => void;
    scheduleRetry: (identifier: string) => void;
    resetRetry: () => void;
}

export async function flushPendingNotificationNavigation<ResolvedDestination>(
    dependencies: NotificationNavigationFlushDependencies<ResolvedDestination>
): Promise<void> {
    let next = dependencies.queue.readyItem();
    while (next && dependencies.isNavigationReady()) {
        if (!dependencies.accepts(next.destination)) {
            dependencies.queue.complete(next.identifier);
            next = dependencies.queue.readyItem();
            continue;
        }
        const resolved = await dependencies.resolve(next.destination);
        if (!dependencies.queue.isCurrent(next.identifier)) {
            next = dependencies.queue.readyItem();
            continue;
        }
        if (!resolved) {
            dependencies.scheduleRetry(next.identifier);
            return;
        }
        dependencies.resetRetry();
        dependencies.navigate(resolved);
        dependencies.queue.complete(next.identifier);
        next = dependencies.queue.readyItem();
    }
}

export const notificationNavigationQueue = new NotificationNavigationQueue();
