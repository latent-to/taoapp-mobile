/**
 * The route a person chose to remember for an account: "always sign for this account
 * through that prefix". An override of the deterministic default — never the only way a route
 * is found. The prefix names the hops nearest the account; the tail down to a key is completed
 * with the best live chain each time, so a key rotated below the prefix does not kill it. The
 * completion must keep the face the default was set with (its mode and fee payer): a default
 * whose completion changed face, or whose prefix no longer matches any live chain, is removed
 * with a one-shot marker saying why — never silently signed around.
 *
 * A route is a chain of one network's relations, so everything here is kept per verified
 * genesis, and only in memory on a custom node's session, which dies with the session.
 * Addresses live in the value, never in the key, so an account cache sweep cannot take a
 * preference with it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    canWriteNetworkCacheScope,
    captureNetworkCacheScope,
    deleteCustomSessionEntries,
    genesisCacheKey,
    registerCustomSessionCache,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import { publicKeyOf } from '@/src/lib/proxy-relations';
import { isCarriedGenesis } from '@/src/config/tao-network';

/** One step of a route, outermost first, as §10.11 serialises it. */
export type RouteHop =
    | {
          readonly kind: 'proxy';
          readonly real: string;
          readonly delegate: string;
          readonly proxyType: string;
          readonly delay: number;
      }
    | { readonly kind: 'multisig'; readonly multisig: string; readonly signatory: string };

/** How a whole route runs: at once by a key, collecting approvals, or announced and waiting. */
export type RouteMode = 'own-key' | 'immediate' | 'collect' | 'announce';

const ROUTE_MODES: readonly RouteMode[] = ['own-key', 'immediate', 'collect', 'announce'];

export interface RoutePreference {
    readonly v: 2;
    /** The chosen hops nearest the account; the tail completes with the best live chain. */
    readonly prefix: readonly RouteHop[];
    /** The completed chain's face when it was set; a completion that changes it invalidates. */
    readonly mode?: RouteMode;
    /** Who paid the signed transaction's fee when it was set (a public key), same rule. */
    readonly payer?: string | null;
    /** When it was set; the newest wins when two devices' backups meet. */
    readonly updatedAt: number;
}

/** Why a set default was removed by a read, said once on the next signing attempt. */
export interface RemovedDefault {
    /** 'gone': no live chain starts with the prefix; 'changed': only with another face. */
    readonly reason: 'gone' | 'changed';
    readonly at: number;
}

const PREFERENCE_PART = 'route-preferences';
const REMOVED_PART = 'route-preference-removals';
const memory = new Map<string, Record<string, unknown>>();
registerCustomSessionCache(sessionId => deleteCustomSessionEntries(sessionId, memory));

let queue: Promise<unknown> = Promise.resolve();

const keyOf = (scope: NetworkCacheScope, part: string) => genesisCacheKey(scope, part, 'v1');
const isKey = (value: unknown): value is string =>
    typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value);

const listeners = new Set<() => void>();

/** Calls back after every kept write, so every open host re-reads what it shows. */
export function subscribeRoutePreferences(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function notify(): void {
    for (const listener of [...listeners]) listener();
}

function hopOf(value: unknown): RouteHop | null {
    if (!value || typeof value !== 'object') return null;
    const hop = value as Record<string, unknown>;
    if (
        hop.kind === 'proxy' &&
        isKey(hop.real) &&
        isKey(hop.delegate) &&
        typeof hop.proxyType === 'string' &&
        typeof hop.delay === 'number' &&
        Number.isInteger(hop.delay) &&
        hop.delay >= 0
    ) {
        return {
            kind: 'proxy',
            real: hop.real,
            delegate: hop.delegate,
            proxyType: hop.proxyType,
            delay: hop.delay,
        };
    }
    if (hop.kind === 'multisig' && isKey(hop.multisig) && isKey(hop.signatory)) {
        return { kind: 'multisig', multisig: hop.multisig, signatory: hop.signatory };
    }
    return null;
}

function hopsOf(value: unknown): readonly RouteHop[] | null {
    if (!Array.isArray(value) || value.length === 0) return null;
    const read = value.map(hopOf);
    return read.every((hop): hop is RouteHop => hop !== null) ? read : null;
}

/**
 * A stored preference as this build reads it; anything else is no preference, never an error.
 * A v1 value (an exact chain) is read as a full-length prefix with no face recorded.
 */
export function parseRoutePreference(value: unknown): RoutePreference | null {
    if (!value || typeof value !== 'object') return null;
    const entry = value as Record<string, unknown>;
    if (entry.v === 1) {
        const prefix = hopsOf(entry.hops);
        return prefix ? { v: 2, prefix, updatedAt: 0 } : null;
    }
    if (entry.v !== 2) return null;
    // The account's own key is a default too: no hops, and only with its own face.
    const ownKey =
        Array.isArray(entry.prefix) && entry.prefix.length === 0 && entry.mode === 'own-key';
    const prefix = ownKey ? [] : hopsOf(entry.prefix);
    if (!prefix) return null;
    if (typeof entry.updatedAt !== 'number' || !Number.isFinite(entry.updatedAt)) return null;
    const mode = ROUTE_MODES.includes(entry.mode as RouteMode)
        ? (entry.mode as RouteMode)
        : undefined;
    const payer = isKey(entry.payer) ? entry.payer : entry.payer === null ? null : undefined;
    return {
        v: 2,
        prefix,
        ...(mode !== undefined ? { mode } : {}),
        ...(payer !== undefined ? { payer } : {}),
        updatedAt: entry.updatedAt,
    };
}

function parseRemoved(value: unknown): RemovedDefault | null {
    if (!value || typeof value !== 'object') return null;
    const entry = value as Record<string, unknown>;
    if (entry.reason !== 'gone' && entry.reason !== 'changed') return null;
    if (typeof entry.at !== 'number' || !Number.isFinite(entry.at)) return null;
    return { reason: entry.reason, at: entry.at };
}

async function readAll(scope: NetworkCacheScope, part: string): Promise<Record<string, unknown>> {
    const key = keyOf(scope, part);
    if (scope.persistence === 'memory-only') return { ...(memory.get(key) ?? {}) };
    const raw = await AsyncStorage.getItem(key);
    if (raw === null) return {};
    // Unreadable is not empty: a write over it would erase every account's preference.
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Unreadable route preferences');
    }
    return parsed as Record<string, unknown>;
}

/**
 * The remembered route for an account on the active network, or null — also when the store
 * cannot be read: the deterministic default then stands, which is always a valid answer.
 */
export async function readRoutePreference(account: string): Promise<RoutePreference | null> {
    const scope = captureNetworkCacheScope();
    await queue;
    try {
        return parseRoutePreference((await readAll(scope, PREFERENCE_PART))[publicKeyOf(account)]);
    } catch {
        return null;
    }
}

/** The one-shot marker left when a read removed the account's default, or null. */
export async function readRemovedDefault(account: string): Promise<RemovedDefault | null> {
    const scope = captureNetworkCacheScope();
    await queue;
    try {
        return parseRemoved((await readAll(scope, REMOVED_PART))[publicKeyOf(account)]);
    } catch {
        return null;
    }
}

function write(
    part: string,
    account: string,
    /** Returns the next record, or null to keep the store untouched. */
    next: (current: Record<string, unknown>, target: string) => Record<string, unknown> | null,
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<boolean> {
    const run = queue.then(async () => {
        if (!canWriteNetworkCacheScope({ scope })) return false;
        const updated = next(await readAll(scope, part), publicKeyOf(account));
        if (updated === null) return false;
        if (scope.persistence === 'memory-only') memory.set(keyOf(scope, part), updated);
        else await AsyncStorage.setItem(keyOf(scope, part), JSON.stringify(updated));
        return true;
    });
    queue = run.catch(() => undefined);
    return run.then(kept => {
        if (kept) notify();
        return kept;
    });
}

/** Remembers a route for an account; false when the network changed and nothing was kept. */
export function rememberRoute(account: string, preference: RoutePreference): Promise<boolean> {
    // What is stored is what a read gives back: a malformed field never weakens the face.
    const parsed = parseRoutePreference(preference);
    if (!parsed) return Promise.reject(new Error('Not a route'));
    return write(PREFERENCE_PART, account, (current, target) => ({
        ...current,
        [target]: parsed,
    }));
}

/**
 * Removes the default a plan judged stale and leaves its marker — but only while the store
 * still holds exactly the judged value: a default set anew while the plan was read survives.
 */
export async function invalidateDefault(
    account: string,
    judged: RoutePreference,
    reason: RemovedDefault['reason']
): Promise<boolean> {
    const scope = captureNetworkCacheScope();
    const removed = await write(
        PREFERENCE_PART,
        account,
        (current, target) => {
            const held = parseRoutePreference(current[target]);
            if (!held || JSON.stringify(held) !== JSON.stringify(judged)) return null;
            const { [target]: _invalidated, ...rest } = current;
            return rest;
        },
        scope
    );
    if (!removed) return false;
    return writeRemovedDefault(account, reason, scope);
}

/**
 * Forgets the remembered route for an account: the person's own removal, which leaves no
 * marker and takes along one an earlier removal from outside left.
 */
export async function forgetRoute(account: string): Promise<boolean> {
    const scope = captureNetworkCacheScope();
    const forgotten = await write(
        PREFERENCE_PART,
        account,
        (current, target) => {
            const { [target]: _forgotten, ...rest } = current;
            return rest;
        },
        scope
    );
    if (forgotten) await clearRemovedDefault(account, scope);
    return forgotten;
}

/**
 * A relation the person ended here, settled on a final block: every default through it goes, on
 * the network it was ended on, whoever's it is. Their own removal, so it leaves no marker. Hops
 * compare without the delay, as a route and a default do.
 */
export function forgetRoutesThrough(
    scope: NetworkCacheScope,
    relation: { readonly real: string; readonly delegate: string; readonly proxyType: string }
): Promise<boolean> {
    const real = publicKeyOf(relation.real);
    const delegate = publicKeyOf(relation.delegate);
    return write(
        PREFERENCE_PART,
        relation.real,
        current => {
            const kept = Object.entries(current).filter(([, value]) => {
                const prefix = parseRoutePreference(value)?.prefix ?? [];
                return !prefix.some(
                    hop =>
                        hop.kind === 'proxy' &&
                        hop.real === real &&
                        hop.delegate === delegate &&
                        hop.proxyType === relation.proxyType
                );
            });
            return kept.length === Object.keys(current).length ? null : Object.fromEntries(kept);
        },
        scope
    );
}

/** An account removed from this device leaves no defaults in any network, silently. */
export function forgetAccountRoutes(account: string): Promise<void> {
    let target: string;
    try {
        target = publicKeyOf(account);
    } catch {
        return Promise.resolve();
    }
    const run = queue.then(async () => {
        let changed = false;
        const keys = new Set([...(await AsyncStorage.getAllKeys()), ...memory.keys()]);
        for (const key of keys) {
            const preferences = key.endsWith(`:${PREFERENCE_PART}:v1`);
            if (!preferences && !key.endsWith(`:${REMOVED_PART}:v1`)) continue;
            let current: Record<string, unknown>;
            try {
                current = memory.has(key)
                    ? memory.get(key)!
                    : JSON.parse((await AsyncStorage.getItem(key)) ?? '{}');
            } catch {
                // An unreadable record is preserved; write failures still reach the caller.
                continue;
            }
            if (!current || typeof current !== 'object' || Array.isArray(current)) continue;
            const next = { ...current };
            for (const [owner, value] of Object.entries(current)) {
                const prefix = preferences ? parseRoutePreference(value)?.prefix : null;
                if (
                    owner === target ||
                    prefix?.some(hop =>
                        hop.kind === 'proxy'
                            ? hop.real === target || hop.delegate === target
                            : hop.multisig === target || hop.signatory === target
                    )
                )
                    delete next[owner];
            }
            if (Object.keys(next).length === Object.keys(current).length) continue;
            if (memory.has(key)) memory.set(key, next);
            else await AsyncStorage.setItem(key, JSON.stringify(next));
            changed = true;
        }
        if (changed) notify();
    });
    queue = run.catch(() => undefined);
    return run;
}

/** Leaves the one-shot marker a removal from outside carries (the user's own leaves none). */
export function writeRemovedDefault(
    account: string,
    reason: RemovedDefault['reason'],
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<boolean> {
    return write(
        REMOVED_PART,
        account,
        (current, target) => ({
            ...current,
            [target]: { reason, at: Date.now() } satisfies RemovedDefault,
        }),
        scope
    );
}

/** Clears the marker once an explicit choice was made. */
export function clearRemovedDefault(
    account: string,
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<boolean> {
    return write(
        REMOVED_PART,
        account,
        (current, target) => {
            // No marker, no write: subscribers hear only of a change.
            if (!(target in current)) return null;
            const { [target]: _cleared, ...rest } = current;
            return rest;
        },
        scope
    );
}

/** The persistent preference stores, as AsyncStorage keys them: one per verified genesis. */
const PREFERENCE_KEY = new RegExp(`^(0x[0-9a-f]{64}):${PREFERENCE_PART}:v1$`);

/**
 * Every default this phone holds, by genesis then account key — what a backup carries.
 * Only the persistent stores travel: a custom session's in-memory defaults die with it, and
 * the one-shot removal markers stay here. Liveness is the stores' own: the read-driven
 * cleaning keeps only defaults that were live when last judged.
 */
export async function exportRoutePreferences(): Promise<
    Record<string, Record<string, RoutePreference>>
> {
    // A write still queued at this moment belongs in the file too.
    await queue;
    const keys = (await AsyncStorage.getAllKeys()).filter(key => PREFERENCE_KEY.test(key));
    const carried: Record<string, Record<string, RoutePreference>> = {};
    for (const key of keys) {
        const genesis = PREFERENCE_KEY.exec(key)![1];
        // Finney's and Testnet's travel; another chain's never outlive its node.
        if (!isCarriedGenesis(genesis)) continue;
        try {
            const raw = await AsyncStorage.getItem(key);
            if (raw === null) continue;
            const parsed: unknown = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
            const entries: Record<string, RoutePreference> = {};
            for (const [account, value] of Object.entries(parsed)) {
                const preference = parseRoutePreference(value);
                if (preference && isKey(account)) entries[account] = preference;
            }
            if (Object.keys(entries).length > 0) carried[genesis] = entries;
        } catch {
            // One unreadable store keeps the rest travelling.
        }
    }
    return carried;
}

/**
 * Merges a backup's defaults in, newest wins per genesis and account by `updatedAt`:
 * two devices' backups meet without either silently losing the newer word. Anything unreadable
 * is dropped, never an error; every kept write tells the open hosts. A default resurrected
 * here after dying on chain is caught by the next plan's read-driven cleaning.
 */
export async function mergeRoutePreferences(incoming: unknown): Promise<void> {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return;
    let kept = false;
    const run = queue.then(async () => {
        for (const [genesis, value] of Object.entries(incoming)) {
            if (!/^0x[0-9a-f]{64}$/.test(genesis) || !isCarriedGenesis(genesis)) continue;
            if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
            const key = `${genesis}:${PREFERENCE_PART}:v1`;
            let current: Record<string, unknown>;
            try {
                const raw = await AsyncStorage.getItem(key);
                const parsed: unknown = raw === null ? {} : JSON.parse(raw);
                current =
                    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
                        ? (parsed as Record<string, unknown>)
                        : {};
            } catch {
                // Unreadable is not empty (as everywhere here): this genesis is left alone.
                continue;
            }
            let changed = false;
            for (const [account, entry] of Object.entries(value)) {
                if (!isKey(account)) continue;
                const candidate = parseRoutePreference(entry);
                if (!candidate) continue;
                const held = parseRoutePreference(current[account]);
                if (held && held.updatedAt >= candidate.updatedAt) continue;
                current[account] = candidate;
                changed = true;
            }
            if (changed) {
                await AsyncStorage.setItem(key, JSON.stringify(current));
                kept = true;
            }
        }
    });
    queue = run.catch(() => undefined);
    await run;
    if (kept) notify();
}

/**
 * The carried defaults cut to the accounts a backup file holds: a default travels with the
 * account it signs for, never apart from it. Addresses are compared by public key, as the
 * stores key their entries.
 */
export function routePreferencesForAccounts(
    preferences: Readonly<Record<string, Record<string, RoutePreference>>>,
    addresses: readonly string[]
): Record<string, Record<string, RoutePreference>> {
    const chosen = new Set(
        addresses
            .map(address => {
                try {
                    return publicKeyOf(address);
                } catch {
                    return null;
                }
            })
            .filter((key): key is string => key !== null)
    );
    const out: Record<string, Record<string, RoutePreference>> = {};
    for (const [genesis, entries] of Object.entries(preferences)) {
        const kept = Object.fromEntries(
            Object.entries(entries).filter(([account]) => chosen.has(account))
        );
        if (Object.keys(kept).length > 0) out[genesis] = kept;
    }
    return out;
}
