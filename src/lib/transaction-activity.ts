import type { LedgerTransactionTracking } from '@/src/types/ledger';
import type { PreparedStakingStatus } from './staking-executor';
import type { SwapDelivery } from './swap/execution';
import type { SwapSnapshot } from './swap/types';

/** Every kind of transaction the app follows; the journal reads back only these. */
export const TRANSACTION_ACTIVITY_KINDS = [
    'send',
    'swap',
    'basket',
    'claim',
    'identity',
    /** A site's transaction signed through a route: the site sends it, the app follows. */
    'site',
    /** A conviction lock placed, deepened, moved or switched between its modes. */
    'lock',
] as const;

export type TransactionActivityKind = (typeof TRANSACTION_ACTIVITY_KINDS)[number];

export type TransactionActivityToken = symbol;

/**
 * One transaction the app has in the air, readable from anywhere.
 *
 * It lives here and not on the screen that started it: the screen can be left, remounted
 * or reopened while the transaction goes on, and whatever shows it next reads it from the
 * same place.
 */
export interface TransactionActivity {
    readonly tracking?: Pick<LedgerTransactionTracking, 'isVisible'>;
    readonly kind: TransactionActivityKind;
    readonly address: string;
    /** What it is, in a line: "Available TAO → Cacheon". */
    readonly summary?: string;
    /** How a swap travels — which steps it walks. */
    readonly delivery?: SwapDelivery;
    /** The reviewed trade itself, so a screen that finds the flight mid-air can redraw it. */
    readonly snapshot?: SwapSnapshot;
    /** The step it is on; absent until the first one. */
    readonly step?: PreparedStakingStatus;
    /**
     * The trade's own hash, once there is one. Whoever holds the activity is watching that
     * hash, so the journal's resume pass leaves it alone rather than watch it a second time.
     */
    readonly extrinsicHash?: string;
}

export class TransactionActivityRegistry {
    private readonly activities = new Map<TransactionActivityToken, TransactionActivity>();
    private readonly listeners = new Set<() => void>();

    begin(
        kind: TransactionActivityKind,
        address: string,
        details: Pick<TransactionActivity, 'summary' | 'delivery' | 'snapshot' | 'tracking'> = {}
    ): TransactionActivityToken {
        const token = Symbol('transaction-activity');
        this.activities.set(token, { kind, address, ...details });
        this.notify();
        return token;
    }

    /** Replaced, never mutated: a reader holding the old object sees a change as a change. */
    update(
        token: TransactionActivityToken,
        patch: Partial<Pick<TransactionActivity, 'step' | 'extrinsicHash'>>
    ): void {
        const current = this.activities.get(token);
        if (!current) return;
        this.activities.set(token, { ...current, ...patch });
        this.notify();
    }

    /** Ends the transaction; returns what it was, or null when it had already ended. */
    finish(token: TransactionActivityToken): TransactionActivity | null {
        const finished = this.activities.get(token) ?? null;
        if (this.activities.delete(token)) {
            this.notify();
        }
        return finished;
    }

    get activeCount(): number {
        return this.activities.size;
    }

    hasActiveTransactions(): boolean {
        return this.activities.size > 0;
    }

    /** The latest of that kind for that account, or null. */
    latestFor(kind: TransactionActivityKind, address: string): TransactionActivity | null {
        let latest: TransactionActivity | null = null;
        for (const activity of this.activities.values()) {
            if (
                activity.kind === kind &&
                activity.address === address &&
                (!activity.tracking || activity.tracking.isVisible())
            )
                latest = activity;
        }
        return latest;
    }

    isWatching(extrinsicHash: string): boolean {
        for (const activity of this.activities.values()) {
            if (activity.extrinsicHash === extrinsicHash) return true;
        }
        return false;
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private notify(): void {
        this.listeners.forEach(listener => listener());
    }
}
