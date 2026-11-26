import type { StrictTaoUsdObservation } from './watch-price-source';
import type { AccountRow, PortfolioTotal } from './accounts-overview';
import type { IdenticonGeometry } from './identicon';
import { raoToTaoString } from './swap/amount';
import { fiatMeta, type FiatMeta } from './fiat-currencies';
import type { Ratio } from './swap/rational';
import { formatUsdAmount, usdPerTao } from './swap/usd-mode';
import {
    WATCH_PRIVATE_KEYS,
    createWatchSnapshot,
    oldestReadAt,
    type WatchMetricSources,
    type WatchPrivacyMode,
    type WatchSnapshotSourceValues,
} from './watch-snapshot';
import type { WatchConnectivityStatus } from './watch-connectivity';

export function assertWatchPrivacyClearAccepted(status: WatchConnectivityStatus): void {
    if (
        status.state === 'staleRejected' ||
        status.state === 'invalidSnapshot' ||
        status.state === 'transferFailure'
    ) {
        throw new Error(`Apple Watch privacy clear failed: ${status.state}`);
    }
}

export interface WatchSyncIdentity {
    publisherId: string;
    revision: number;
}

export interface WatchSyncIdentityRepository {
    load(): Promise<WatchSyncIdentity | null>;
    save(identity: WatchSyncIdentity): Promise<void>;
}

export function watchSyncIdentityFromNativeStatus(
    status: WatchConnectivityStatus
): WatchSyncIdentity | null {
    if (
        typeof status.latestPublisherId !== 'string' ||
        status.latestPublisherId.trim() === '' ||
        typeof status.latestRevision !== 'number' ||
        !Number.isSafeInteger(status.latestRevision) ||
        status.latestRevision <= 0
    ) {
        return null;
    }
    return {
        publisherId: status.latestPublisherId,
        revision: status.latestRevision,
    };
}

export interface WatchPrivateEligibilityInput {
    isFinneyNetwork: boolean;
    isWalletHydrated: boolean;
    hasAccounts: boolean;
}

/**
 * Whether the portfolio may reach the watch at all. Balances are public chain data, so an
 * account whose signer is disconnected right now still counts; only another network,
 * an unhydrated wallet or no accounts at all keep the private figures off the watch.
 */
export function isWatchPrivateDataEligible(input: WatchPrivateEligibilityInput): boolean {
    return input.isFinneyNetwork && input.isWalletHydrated && input.hasAccounts;
}

export function shouldPublishWatchObservation(input: {
    isPreferenceHydrated: boolean;
    isWalletHydrated: boolean;
    /** The saved currency is known: before it, the snapshot would name the USD fallback. */
    isFiatHydrated: boolean;
}): boolean {
    return input.isPreferenceHydrated && input.isWalletHydrated && input.isFiatHydrated;
}

export function shouldClearWatchOnEligibilityTransition(input: {
    isPreferenceHydrated: boolean;
    showPortfolio: boolean;
    wasEligible: boolean;
    isEligible: boolean;
}): boolean {
    return (
        input.isPreferenceHydrated && input.showPortfolio && input.wasEligible && !input.isEligible
    );
}

/** One account as the watch is told about it: who it is, and what the overview read. */
export interface WatchObservedAccount {
    readonly id: string;
    readonly label: string;
    readonly address: string;
    readonly row: AccountRow;
}

export interface WatchSnapshotObservationInput {
    showPortfolio: boolean;
    privateDataEligible: boolean;
    /** Every account shown in the portfolio, in the order the watch pages through them. */
    accounts: readonly WatchObservedAccount[];
    total: PortfolioTotal;
    taoPriceObservation: StrictTaoUsdObservation | null;
    /**
     * The chosen fiat and its USD→currency rate. With no rate the watch is sent no fiat
     * figure at all — dashes, exactly as the phone shows — never dollars in its place.
     */
    fiat: WatchFiat;
    /** The icon each account is drawn with on the watch. */
    iconOf: (address: string) => IdenticonGeometry | null;
}

export interface WatchSnapshotObservation {
    privacyMode: WatchPrivacyMode;
    /** The currency every *Usd figure in `values` is in. */
    fiatCode: string;
    values: WatchSnapshotSourceValues;
}

/** The fiat the watch speaks: the chosen code, and its USD→currency rate when there is one. */
export interface WatchFiat {
    code: string;
    fx: Ratio | null;
}

/**
 * The price alone: what the watch shows with the portfolio off, or once it is cleared. In
 * the chosen currency, or not at all where it has no rate — the watch then says the price
 * is unavailable, as the phone shows a dash.
 */
export function publicWatchObservation(
    taoPriceObservation: StrictTaoUsdObservation | null,
    fiat: WatchFiat
): WatchSnapshotObservation {
    const values: WatchSnapshotSourceValues = {};
    if (taoPriceObservation && fiat.fx !== null) {
        // A shown price: float is its nature, and USD's 1/1 leaves the feed as it was.
        values.taoPriceUsd = taoPriceObservation.priceUsd * (Number(fiat.fx.n) / Number(fiat.fx.d));
        values.taoPriceChange24hPercent = taoPriceObservation.change24hPercent;
        values.taoPriceObservedAt = taoPriceObservation.observedAt;
    }
    return { privacyMode: 'publicOnly', fiatCode: fiat.code, values };
}

// The very figures the wallet shows, from rao, and rounded down: TAO to the wallet's four
// places, fiat to its own minor unit — the watch formats what it is sent and must never
// round a balance up. They become the watch's numbers only here, at the boundary.
const tao = (rao: bigint) => Number(raoToTaoString(rao, 4));

/** Fiat per TAO, folded once per snapshot, with the currency's minor unit beside it. */
interface WatchFiatRate {
    rate: Ratio;
    minorUnits: FiatMeta['minorUnits'];
}

const fiatWorth = (rao: bigint, worth: WatchFiatRate) => {
    const figure = formatUsdAmount(raoToTaoString(rao), worth.rate, 'down', worth.minorUnits);
    return figure === null ? undefined : Number(figure);
};

/** The six figures for a free balance and, when known whole, a worth. */
function metricSources(
    freeRao: bigint,
    totalRao: bigint | null,
    worth: WatchFiatRate | null,
    walletObservedAt: number | null,
    pricesObservedAt: number | null
): WatchMetricSources {
    const values: WatchMetricSources = {
        walletObservedAt: walletObservedAt ?? undefined,
        // The worth is as old as the older of the wallet read and the prices, which is all the
        // watch reads of it: a newer price read alone is not a new snapshot to send.
        pricesObservedAt:
            walletObservedAt !== null && pricesObservedAt !== null
                ? Math.min(walletObservedAt, pricesObservedAt)
                : (pricesObservedAt ?? undefined),
        freeBalanceTao: tao(freeRao),
    };
    if (worth !== null) values.freeBalanceUsd = fiatWorth(freeRao, worth);
    if (totalRao !== null) {
        const stakedRao = totalRao - freeRao;
        values.portfolioTao = tao(totalRao);
        values.stakedValueTao = tao(stakedRao);
        if (worth !== null) {
            values.portfolioUsd = fiatWorth(totalRao, worth);
            values.stakedValueUsd = fiatWorth(stakedRao, worth);
        }
    }
    return values;
}

/**
 * What the watch is sent: the price always; with the person's leave, every account shown in
 * the portfolio — each keeps its place, with its figures once read (live, or its last good
 * copy) and without them until then — and the portfolio's sum once every account has figures.
 */
export function createWatchSnapshotObservation(
    input: WatchSnapshotObservationInput
): WatchSnapshotObservation {
    const { fiat } = input;
    const shown = publicWatchObservation(input.taoPriceObservation, fiat);
    if (!input.showPortfolio || !input.privateDataEligible) return shown;

    const priceUsd = input.taoPriceObservation?.priceUsd;
    const rate = priceUsd === undefined || fiat.fx === null ? null : usdPerTao(priceUsd, fiat.fx);
    const worth: WatchFiatRate | null =
        rate === null ? null : { rate, minorUnits: fiatMeta(fiat.code).minorUnits };
    const values: WatchSnapshotSourceValues = { ...shown.values };
    values.accounts = input.accounts.map(account => ({
        id: account.id,
        label: account.label,
        icon: input.iconOf(account.address),
        ...(account.row.kind === 'ready'
            ? metricSources(
                  account.row.snapshot.unstakedRao,
                  account.row.valuation.totalRao,
                  worth,
                  account.row.snapshot.observedAt,
                  account.row.valuation.pricesObservedAt
              )
            : {}),
    }));
    const ready = input.accounts.flatMap(account =>
        account.row.kind === 'ready' ? [account.row] : []
    );
    // The portfolio's own figures only when every account has its own: never a partial sum.
    if (input.total.kind === 'ready' && ready.length === input.accounts.length) {
        const freeRao = ready.reduce((sum, row) => sum + row.snapshot.unstakedRao, 0n);
        Object.assign(
            values,
            metricSources(
                freeRao,
                input.total.totalRao,
                worth,
                oldestReadAt(ready.map(row => row.snapshot.observedAt)) ?? null,
                oldestReadAt(ready.map(row => row.valuation.pricesObservedAt)) ?? null
            )
        );
    }
    return { privacyMode: 'private', fiatCode: fiat.code, values };
}

/** A burst of changes lands as one transfer. */
export const WATCH_PUBLISH_SETTLE_MS = 1_500;
/**
 * A private snapshot goes at most this often: the portfolio moves with every price read, and
 * the watch wakes, stores and answers for each transfer.
 */
export const WATCH_PRIVATE_PUBLISH_MIN_MS = 60_000;

/**
 * What the watch shows apart from the figures' values: whether it is private, the currency
 * they are in, who is named in what order, and which figures each place holds. A change in
 * it is news for the watch — a switch of currency included, which is not figures moving.
 */
export function watchPublishShape(observation: WatchSnapshotObservation): string {
    const held = (figures: WatchMetricSources) =>
        WATCH_PRIVATE_KEYS.filter(key => figures[key] !== undefined).join(',');
    const { values } = observation;
    return JSON.stringify([
        observation.privacyMode,
        observation.fiatCode,
        held(values),
        (values.accounts ?? []).map(account => [account.id, account.label, held(account)]),
    ]);
}

/**
 * How long a snapshot waits before it goes. The price alone, or any change in what the
 * watch shows — an account shown, hidden, removed or renamed, figures arriving where there
 * were none, the portfolio turned on — goes at once (after the settle); figures that only
 * moved wait until a minute has passed since the last private snapshot.
 */
export function watchPublishDelay(input: {
    observation: WatchSnapshotObservation;
    /** The shape the watch was last sent; null when it was last cleared or never sent one. */
    lastPublishedShape: string | null;
    sinceLastPrivateMs: number;
}): number {
    if (
        input.observation.privacyMode !== 'private' ||
        watchPublishShape(input.observation) !== input.lastPublishedShape
    ) {
        return WATCH_PUBLISH_SETTLE_MS;
    }
    return Math.max(
        WATCH_PUBLISH_SETTLE_MS,
        WATCH_PRIVATE_PUBLISH_MIN_MS - input.sinceLastPrivateMs
    );
}

export interface WatchSyncControllerDependencies {
    identityRepository: WatchSyncIdentityRepository;
    createPublisherId: () => string;
    publish: (snapshot: ReturnType<typeof createWatchSnapshot>) => Promise<WatchConnectivityStatus>;
    now?: () => number;
    onStatus?: (status: WatchConnectivityStatus) => void;
    onPersistenceError?: (error: unknown) => void;
}

export class WatchSyncController {
    private queue: Promise<unknown> = Promise.resolve();
    private lastFingerprint: string | null = null;

    constructor(private readonly dependencies: WatchSyncControllerDependencies) {}

    publish(
        observation: WatchSnapshotObservation,
        options: { force?: boolean } = {}
    ): Promise<WatchConnectivityStatus> {
        const fingerprint = JSON.stringify(observation);
        if (!options.force && fingerprint === this.lastFingerprint) {
            const status: WatchConnectivityStatus = {
                state: 'coalesced',
                updatedAt: this.now(),
            };
            this.dependencies.onStatus?.(status);
            return Promise.resolve(status);
        }
        this.lastFingerprint = fingerprint;
        const operation = this.queue.then(async () => {
            const identity = await this.nextIdentity();
            const snapshot = createWatchSnapshot({
                ...observation.values,
                publisherId: identity.publisherId,
                revision: identity.revision,
                generatedAt: this.now(),
                privacyMode: observation.privacyMode,
                fiatCode: observation.fiatCode,
            });
            const status = await this.dependencies.publish(snapshot);
            if (
                this.lastFingerprint === fingerprint &&
                (status.state === 'staleRejected' ||
                    status.state === 'invalidSnapshot' ||
                    status.state === 'transferFailure')
            ) {
                this.lastFingerprint = null;
            }
            this.dependencies.onStatus?.(status);
            return status;
        });
        this.queue = operation.catch(() => undefined);
        return operation.catch(() => {
            if (this.lastFingerprint === fingerprint) this.lastFingerprint = null;
            const status: WatchConnectivityStatus = {
                state: 'transferFailure',
                updatedAt: this.now(),
                errorCode: 'watchSyncControllerFailure',
            };
            this.dependencies.onStatus?.(status);
            return status;
        });
    }

    private now(): number {
        return this.dependencies.now?.() ?? Date.now();
    }

    private async nextIdentity(): Promise<WatchSyncIdentity> {
        const current = await this.dependencies.identityRepository.load();
        const publisherId = current?.publisherId || this.dependencies.createPublisherId();
        const revision = (current?.revision ?? 0) + 1;
        if (!Number.isSafeInteger(revision) || revision <= 0) {
            throw new Error('Invalid watch snapshot revision');
        }
        const next = { publisherId, revision };
        try {
            await this.dependencies.identityRepository.save(next);
        } catch (error) {
            this.dependencies.onPersistenceError?.(error);
        }
        return next;
    }
}
