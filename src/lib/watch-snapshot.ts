/**
 * What the phone sends the watch: the TAO price, and — when the person allows it — the
 * portfolio (every account shown in it, summed) and each of those accounts on its own, with
 * its name and its identicon. The watch shows exactly this and computes nothing.
 *
 * One schema, validated on both sides; there is no older one to read.
 */
import type { IdenticonGeometry } from './identicon';

// v3: the snapshot names its fiat (`fiatCode`), and every *Usd figure is in that
// currency — USD unless the phone has a usable exchange rate for its chosen one.
export const WATCH_SNAPSHOT_SCHEMA_VERSION = 3 as const;
export const WATCH_PRIVATE_METRIC_TTL_MS = 60 * 60 * 1000;
/** Accounts sent at most; the portfolio's sum always covers every shown account. */
export const WATCH_MAX_ACCOUNTS = 20;
/** A name longer than this is cut: a watch row has no room for more. */
export const WATCH_ACCOUNT_LABEL_MAX = 24;
/**
 * The snapshot's budget, as the length of its JSON (not the bytes of the plist the bridge
 * sends): accounts past it are left out, the sum is not.
 */
export const WATCH_SNAPSHOT_MAX_JSON_LENGTH = 48_000;
const MAX_ICON_SHAPES = 8;
const MAX_ICON_POLYGONS = 32;
const MAX_POLYGON_NUMBERS = 96;

export type WatchPrivacyMode = 'publicOnly' | 'private';

export interface WatchPublicPriceMetric {
    valueUsd: number;
    change24hPercent: number;
    /** When the iPhone successfully observed the source, not a chain timestamp. */
    observedAt: number;
}

export interface WatchPrivateMetric {
    value: number;
    /** When the iPhone successfully observed every source used by this metric. */
    observedAt: number;
    expiresAt: number;
}

/** The six figures the watch shows for the portfolio, and for each account alike. */
export interface WatchPrivateMetrics {
    freeBalanceTao?: WatchPrivateMetric;
    freeBalanceUsd?: WatchPrivateMetric;
    stakedValueTao?: WatchPrivateMetric;
    stakedValueUsd?: WatchPrivateMetric;
    portfolioTao?: WatchPrivateMetric;
    portfolioUsd?: WatchPrivateMetric;
}

export interface WatchIcon {
    size: number;
    shapes: { fill: string; polygons: number[][] }[];
}

export interface WatchAccount extends WatchPrivateMetrics {
    id: string;
    label: string;
    icon: WatchIcon;
}

export interface WatchSnapshot extends WatchPrivateMetrics {
    schemaVersion: typeof WATCH_SNAPSHOT_SCHEMA_VERSION;
    publisherId: string;
    revision: number;
    generatedAt: number;
    privacyMode: WatchPrivacyMode;
    /** The currency every *Usd figure below is in — lower-case ISO code. */
    fiatCode: string;
    taoPriceUsd?: WatchPublicPriceMetric;
    /** Private only: each shown account, by name as the phone lists them. */
    accounts?: WatchAccount[];
    /** Some shown accounts did not fit and were left out. */
    accountsTruncated?: true;
}

/** The figures behind the six metrics, and when their sources were read. */
export interface WatchMetricSources {
    freeBalanceTao?: number;
    freeBalanceUsd?: number;
    stakedValueTao?: number;
    stakedValueUsd?: number;
    portfolioTao?: number;
    portfolioUsd?: number;
    walletObservedAt?: number;
    /** When the prices behind the worth were read (holdings-valuation). */
    pricesObservedAt?: number;
}

export interface WatchAccountSource extends WatchMetricSources {
    id: string;
    label: string;
    icon: IdenticonGeometry | null;
}

export interface WatchSnapshotSourceValues extends WatchMetricSources {
    taoPriceUsd?: number;
    taoPriceChange24hPercent?: number;
    taoPriceObservedAt?: number;
    accounts?: WatchAccountSource[];
}

export interface CreateWatchSnapshotInput extends WatchSnapshotSourceValues {
    publisherId: string;
    revision: number;
    generatedAt: number;
    privacyMode: WatchPrivacyMode;
    fiatCode: string;
}

type PropertyListValue = string | number | boolean | PropertyListValue[] | PropertyListDictionary;
type PropertyListDictionary = { [key: string]: PropertyListValue };

export const WATCH_PRIVATE_KEYS = [
    'freeBalanceTao',
    'freeBalanceUsd',
    'stakedValueTao',
    'stakedValueUsd',
    'portfolioTao',
    'portfolioUsd',
] as const;
const SNAPSHOT_KEYS = new Set([
    'schemaVersion',
    'publisherId',
    'revision',
    'generatedAt',
    'privacyMode',
    'fiatCode',
    'taoPriceUsd',
    ...WATCH_PRIVATE_KEYS,
    'accounts',
    'accountsTruncated',
]);
const ACCOUNT_KEYS = new Set(['id', 'label', 'icon', ...WATCH_PRIVATE_KEYS]);
const ICON_KEYS = new Set(['size', 'shapes']);
const SHAPE_KEYS = new Set(['fill', 'polygons']);
const PRICE_KEYS = new Set(['valueUsd', 'change24hPercent', 'observedAt']);
const PRIVATE_METRIC_KEYS = new Set(['value', 'observedAt', 'expiresAt']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function assertExactKeys(value: Record<string, unknown>, allowed: Set<string>): void {
    if (Object.keys(value).some(key => !allowed.has(key))) {
        throw new Error('Watch snapshot contains an unsupported field');
    }
}

function requireSafeTimestamp(value: unknown, name: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error(`Invalid ${name}`);
    }
    return value;
}

function requireFiniteNonnegative(value: unknown, name: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new Error(`Invalid ${name}`);
    }
    return value;
}

function decodePublicPrice(value: unknown): WatchPublicPriceMetric {
    if (!isPlainObject(value)) throw new Error('Invalid TAO price metric');
    assertExactKeys(value, PRICE_KEYS);
    if (Object.keys(value).length !== PRICE_KEYS.size) {
        throw new Error('Incomplete TAO price metric');
    }
    if (typeof value.change24hPercent !== 'number' || !Number.isFinite(value.change24hPercent)) {
        throw new Error('Invalid TAO 24h change');
    }
    return {
        valueUsd: requireFiniteNonnegative(value.valueUsd, 'TAO USD price'),
        change24hPercent: value.change24hPercent,
        observedAt: requireSafeTimestamp(value.observedAt, 'TAO price observedAt'),
    };
}

function decodePrivateMetric(value: unknown, name: string): WatchPrivateMetric {
    if (!isPlainObject(value)) throw new Error(`Invalid ${name}`);
    assertExactKeys(value, PRIVATE_METRIC_KEYS);
    if (Object.keys(value).length !== PRIVATE_METRIC_KEYS.size) {
        throw new Error(`Incomplete ${name}`);
    }
    const observedAt = requireSafeTimestamp(value.observedAt, `${name} observedAt`);
    const expiresAt = requireSafeTimestamp(value.expiresAt, `${name} expiresAt`);
    if (expiresAt < observedAt || expiresAt > observedAt + WATCH_PRIVATE_METRIC_TTL_MS) {
        throw new Error(`Invalid ${name} expiry`);
    }
    return {
        value: requireFiniteNonnegative(value.value, `${name} value`),
        observedAt,
        expiresAt,
    };
}

/** Every present metric of a dictionary, checked against the snapshot's own time. */
function decodePrivateMetrics(
    value: Record<string, unknown>,
    generatedAt: number,
    into: WatchPrivateMetrics
): void {
    for (const key of WATCH_PRIVATE_KEYS) {
        if (!(key in value)) continue;
        const metric = decodePrivateMetric(value[key], key);
        if (metric.observedAt > generatedAt) {
            throw new Error(`${key} observation is newer than the snapshot`);
        }
        if (metric.expiresAt <= generatedAt) {
            throw new Error(`${key} was already expired when published`);
        }
        into[key] = metric;
    }
}

function decodeIcon(value: unknown): WatchIcon {
    if (!isPlainObject(value)) throw new Error('Invalid account icon');
    assertExactKeys(value, ICON_KEYS);
    const size = requireFiniteNonnegative(value.size, 'icon size');
    if (size === 0) throw new Error('Invalid icon size');
    if (!Array.isArray(value.shapes) || value.shapes.length > MAX_ICON_SHAPES) {
        throw new Error('Invalid icon shapes');
    }
    return {
        size,
        shapes: value.shapes.map(shape => {
            if (!isPlainObject(shape)) throw new Error('Invalid icon shape');
            assertExactKeys(shape, SHAPE_KEYS);
            if (
                typeof shape.fill !== 'string' ||
                !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(shape.fill)
            ) {
                throw new Error('Invalid icon fill');
            }
            if (!Array.isArray(shape.polygons) || shape.polygons.length > MAX_ICON_POLYGONS) {
                throw new Error('Invalid icon polygons');
            }
            return {
                fill: shape.fill,
                polygons: shape.polygons.map(polygon => {
                    if (
                        !Array.isArray(polygon) ||
                        polygon.length < 6 ||
                        polygon.length > MAX_POLYGON_NUMBERS ||
                        polygon.length % 2 !== 0 ||
                        polygon.some(point => typeof point !== 'number' || !Number.isFinite(point))
                    ) {
                        throw new Error('Invalid icon polygon');
                    }
                    return [...(polygon as number[])];
                }),
            };
        }),
    };
}

function decodeAccount(value: unknown, generatedAt: number): WatchAccount {
    if (!isPlainObject(value)) throw new Error('Invalid watch account');
    assertExactKeys(value, ACCOUNT_KEYS);
    if (typeof value.id !== 'string' || value.id.trim() === '') {
        throw new Error('Invalid watch account id');
    }
    // Counted in Unicode scalars, as the builder cuts and the watch counts.
    if (typeof value.label !== 'string' || [...value.label].length > WATCH_ACCOUNT_LABEL_MAX) {
        throw new Error('Invalid watch account label');
    }
    const account: WatchAccount = {
        id: value.id,
        label: value.label,
        icon: decodeIcon(value.icon),
    };
    decodePrivateMetrics(value, generatedAt, account);
    return account;
}

export function decodeWatchSnapshot(value: unknown): WatchSnapshot {
    if (!isPlainObject(value)) throw new Error('Watch snapshot must be a dictionary');
    assertExactKeys(value, SNAPSHOT_KEYS);
    if (value.schemaVersion !== WATCH_SNAPSHOT_SCHEMA_VERSION) {
        throw new Error('Unsupported watch snapshot schema');
    }
    if (typeof value.publisherId !== 'string' || value.publisherId.trim() === '') {
        throw new Error('Invalid watch snapshot publisherId');
    }
    if (
        typeof value.revision !== 'number' ||
        !Number.isSafeInteger(value.revision) ||
        value.revision <= 0
    ) {
        throw new Error('Invalid watch snapshot revision');
    }
    const generatedAt = requireSafeTimestamp(value.generatedAt, 'watch snapshot generatedAt');
    if (value.privacyMode !== 'publicOnly' && value.privacyMode !== 'private') {
        throw new Error('Invalid watch snapshot privacy mode');
    }
    if (typeof value.fiatCode !== 'string' || !/^[a-z]{3}$/.test(value.fiatCode)) {
        throw new Error('Invalid watch snapshot fiat code');
    }
    if (
        value.privacyMode === 'publicOnly' &&
        [...WATCH_PRIVATE_KEYS, 'accounts', 'accountsTruncated'].some(key => key in value)
    ) {
        throw new Error('Public-only watch snapshot contains private data');
    }

    const snapshot: WatchSnapshot = {
        schemaVersion: WATCH_SNAPSHOT_SCHEMA_VERSION,
        publisherId: value.publisherId,
        revision: value.revision,
        generatedAt,
        privacyMode: value.privacyMode,
        fiatCode: value.fiatCode,
    };
    if ('taoPriceUsd' in value) {
        snapshot.taoPriceUsd = decodePublicPrice(value.taoPriceUsd);
        if (snapshot.taoPriceUsd.observedAt > generatedAt) {
            throw new Error('TAO price observation is newer than the snapshot');
        }
    }
    decodePrivateMetrics(value, generatedAt, snapshot);
    if ('accounts' in value) {
        if (!Array.isArray(value.accounts) || value.accounts.length > WATCH_MAX_ACCOUNTS) {
            throw new Error('Invalid watch accounts');
        }
        snapshot.accounts = value.accounts.map(account => decodeAccount(account, generatedAt));
    }
    if ('accountsTruncated' in value) {
        if (value.accountsTruncated !== true) throw new Error('Invalid accountsTruncated');
        snapshot.accountsTruncated = true;
    }
    return snapshot;
}

export function encodeWatchSnapshot(snapshot: WatchSnapshot): PropertyListDictionary {
    return decodeWatchSnapshot(snapshot) as unknown as PropertyListDictionary;
}

/**
 * The oldest of some read times: what a figure made from all of them is as old as. Unknown
 * when any of them is.
 */
export function oldestReadAt(values: readonly (number | null | undefined)[]): number | undefined {
    if (values.length === 0 || values.some(value => value === null || value === undefined)) {
        return undefined;
    }
    return Math.min(...(values as number[]));
}

function privateMetric(
    value: number | undefined,
    observedAt: number | undefined,
    generatedAt: number
): WatchPrivateMetric | undefined {
    // A read time after the snapshot's own (the phone's clock moved back) is not sent.
    if (value === undefined || observedAt === undefined || observedAt > generatedAt) {
        return undefined;
    }
    const expiresAt = observedAt + WATCH_PRIVATE_METRIC_TTL_MS;
    if (expiresAt <= generatedAt) return undefined;
    return { value, observedAt, expiresAt };
}

/**
 * The six metrics from their figures, each dated by the oldest source it was made from: the
 * wallet read for free TAO, the wallet and the prices for any worth, and the TAO/USD price
 * for every dollar figure. A figure whose sources are too old is left out, not sent stale.
 */
function privateMetrics(
    sources: WatchMetricSources,
    taoPriceObservedAt: number | undefined,
    generatedAt: number
): WatchPrivateMetrics {
    const valuationAt = oldestReadAt([sources.walletObservedAt, sources.pricesObservedAt]);
    const metrics: WatchPrivateMetrics = {
        freeBalanceTao: privateMetric(
            sources.freeBalanceTao,
            sources.walletObservedAt,
            generatedAt
        ),
        freeBalanceUsd: privateMetric(
            sources.freeBalanceUsd,
            oldestReadAt([sources.walletObservedAt, taoPriceObservedAt]),
            generatedAt
        ),
        stakedValueTao: privateMetric(sources.stakedValueTao, valuationAt, generatedAt),
        portfolioTao: privateMetric(sources.portfolioTao, valuationAt, generatedAt),
    };
    const usdAt = oldestReadAt([
        sources.walletObservedAt,
        sources.pricesObservedAt,
        taoPriceObservedAt,
    ]);
    metrics.stakedValueUsd = privateMetric(sources.stakedValueUsd, usdAt, generatedAt);
    metrics.portfolioUsd = privateMetric(sources.portfolioUsd, usdAt, generatedAt);
    for (const key of WATCH_PRIVATE_KEYS) {
        if (metrics[key] === undefined) delete metrics[key];
    }
    return metrics;
}

/**
 * What continues the character before it rather than starting one: combining marks, the
 * zero-width joiner, variation selectors, skin tones and tag characters. A cut is never made
 * just before one of these (Hermes has no Intl.Segmenter to find grapheme bounds).
 */
const CONTINUES_CHARACTER =
    /^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f\u200d\ufe00-\ufe0f\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]$/u;
const REGIONAL_INDICATOR = /^[\u{1f1e6}-\u{1f1ff}]$/u;

/** A name that fits a watch row: cut at the limit with an ellipsis, never inside a character. */
function watchLabel(label: string): string {
    const scalars = [...label.trim()];
    if (scalars.length <= WATCH_ACCOUNT_LABEL_MAX) return scalars.join('');
    let end = WATCH_ACCOUNT_LABEL_MAX - 1;
    // Back off while the cut would leave part of an emoji sequence or an accent behind.
    while (end > 0 && (CONTINUES_CHARACTER.test(scalars[end]) || scalars[end - 1] === '\u200d')) {
        end -= 1;
    }
    // A flag is two regional indicators: never keep an odd one.
    let indicators = 0;
    while (indicators < end && REGIONAL_INDICATOR.test(scalars[end - 1 - indicators])) {
        indicators += 1;
    }
    if (indicators % 2 === 1) end -= 1;
    return `${scalars.slice(0, end).join('')}…`;
}

export function createWatchSnapshot(input: CreateWatchSnapshotInput): WatchSnapshot {
    const snapshot: WatchSnapshot = {
        schemaVersion: WATCH_SNAPSHOT_SCHEMA_VERSION,
        publisherId: input.publisherId,
        revision: input.revision,
        generatedAt: input.generatedAt,
        privacyMode: input.privacyMode,
        fiatCode: input.fiatCode,
    };
    if (
        input.taoPriceUsd !== undefined &&
        input.taoPriceChange24hPercent !== undefined &&
        input.taoPriceObservedAt !== undefined &&
        input.taoPriceObservedAt <= input.generatedAt
    ) {
        snapshot.taoPriceUsd = {
            valueUsd: input.taoPriceUsd,
            change24hPercent: input.taoPriceChange24hPercent,
            observedAt: input.taoPriceObservedAt,
        };
    }

    if (input.privacyMode === 'private') {
        Object.assign(snapshot, privateMetrics(input, input.taoPriceObservedAt, input.generatedAt));
        // Every account keeps its place, with whatever of its figures is fresh — none at all
        // until it is read: the watch shows dashes there rather than losing the account.
        const accounts: WatchAccount[] = [];
        for (const source of input.accounts ?? []) {
            const metrics = privateMetrics(source, input.taoPriceObservedAt, input.generatedAt);
            accounts.push({
                id: source.id,
                label: watchLabel(source.label),
                icon: source.icon
                    ? {
                          size: source.icon.size,
                          shapes: source.icon.shapes.map(shape => ({
                              fill: shape.fill,
                              polygons: shape.polygons.map(polygon => [...polygon]),
                          })),
                      }
                    : { size: 1, shapes: [] },
                ...metrics,
            });
        }
        let truncated = accounts.length > WATCH_MAX_ACCOUNTS;
        accounts.splice(WATCH_MAX_ACCOUNTS);
        if (accounts.length > 0) snapshot.accounts = accounts;
        // Over the budget, the last accounts go; the portfolio's sum stays whole.
        while (
            snapshot.accounts !== undefined &&
            JSON.stringify(snapshot).length > WATCH_SNAPSHOT_MAX_JSON_LENGTH
        ) {
            snapshot.accounts.pop();
            truncated = true;
            if (snapshot.accounts.length === 0) delete snapshot.accounts;
        }
        if (truncated) snapshot.accountsTruncated = true;
    }
    return decodeWatchSnapshot(snapshot);
}

export type WatchSnapshotOrder = 'newer' | 'equal' | 'older';

export function compareWatchSnapshots(
    current: WatchSnapshot,
    candidate: WatchSnapshot
): WatchSnapshotOrder {
    const acceptedCurrent = decodeWatchSnapshot(current);
    const acceptedCandidate = decodeWatchSnapshot(candidate);
    if (acceptedCurrent.publisherId === acceptedCandidate.publisherId) {
        if (
            acceptedCandidate.revision === acceptedCurrent.revision &&
            acceptedCandidate.generatedAt === acceptedCurrent.generatedAt
        ) {
            return 'equal';
        }
        return acceptedCandidate.revision > acceptedCurrent.revision ? 'newer' : 'older';
    }
    if (acceptedCandidate.generatedAt === acceptedCurrent.generatedAt) return 'equal';
    return acceptedCandidate.generatedAt > acceptedCurrent.generatedAt ? 'newer' : 'older';
}

export function acceptsWatchSnapshotReplacement(
    current: WatchSnapshot | undefined,
    candidate: WatchSnapshot
): boolean {
    const acceptedCandidate = decodeWatchSnapshot(candidate);
    return current === undefined || compareWatchSnapshots(current, acceptedCandidate) === 'newer';
}
