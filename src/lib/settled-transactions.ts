/**
 * The record of how a signed transaction ended — what Activity lists.
 *
 * The pending journal (`pending-transactions.ts`) holds a transaction only while it is in
 * the air and deletes the entry at its verdict. This store keeps what the journal forgets:
 * the verdicts the user was announced, so Activity can answer "where is my transfer" after
 * the toast is gone. One capped list per network, written by `settlePendingTransaction` in
 * the same breath as the journal removal, idempotent by transaction hash — a verdict a
 * resume pass repeats overwrites its own record, never doubles it.
 *
 * Like the journal, the store is genesis-keyed and memory-only on an unproven custom node
 * (Network Cache Invariant): such a list lives only until the session ends. There is no
 * verified-write gate — a verdict announced to the user is a fact about a transaction this
 * phone signed, and dropping it because the socket blinked would lose the record for good.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isAccountChange, type AccountChange } from './account-change';
import { isSameAccount } from './address-format';
import {
    captureNetworkCacheScope,
    deleteCustomSessionEntries,
    genesisCacheKey,
    isNetworkCacheScopeActive,
    registerCustomSessionCache,
    type NetworkCacheScope,
} from './network-cache-scope';
import { getData, storeData } from './storage';
import type { PendingTransaction } from './pending-transactions';
import { TRANSACTION_VERDICTS, type TransactionVerdict } from './transaction-copy';
import { TRANSACTION_ACTIVITY_KINDS, type TransactionActivityKind } from './transaction-activity';

/** The ring's size: the most recent verdicts per network, older ones giving way. */
export const SETTLED_TRANSACTIONS_KEPT = 50;

const STORE_NAME = 'settled-tx';
const SCHEMA = 'v1';

export interface SettledTransaction {
    id: string;
    kind: TransactionActivityKind;
    /** The key that signed it (the journal entry's `address`). */
    address: string;
    /** The account it acted for (`shownUnder` of the journal entry): whose row this is. */
    actsFor: string;
    /** Present on an account's own operation, as the journal kept it. */
    accountChange?: AccountChange;
    extrinsicHash: string;
    wrapperHash?: string;
    shielded?: boolean;
    verdict: TransactionVerdict;
    /** Why it ended short of confirmed — the words it was announced with. */
    reason?: string;
    /** Where it landed, when the verdict path knew it. */
    blockNumber?: number;
    extrinsicIndex?: number;
    summary: PendingTransaction['summary'];
    /** Copied from the journal entry, so the row keeps its place in the list. */
    submittedAt: number;
}

export function settledTransactionsKey(
    scope: NetworkCacheScope = captureNetworkCacheScope()
): string {
    return genesisCacheKey(scope, STORE_NAME, SCHEMA);
}

const ephemeralStore = new Map<string, unknown>();
registerCustomSessionCache(sessionId => deleteCustomSessionEntries(sessionId, ephemeralStore));

const readStore = (key: string, scope: NetworkCacheScope, throwOnError = false) =>
    scope.persistence === 'memory-only'
        ? Promise.resolve(isNetworkCacheScopeActive(scope) ? ephemeralStore.get(key) : null)
        : getData<unknown>(key, undefined, { throwOnError });
const writeStore = async (key: string, value: unknown, scope: NetworkCacheScope) => {
    if (scope.persistence === 'memory-only') {
        if (isNetworkCacheScopeActive(scope)) ephemeralStore.set(key, value);
    } else await storeData(key, value);
};

function isSettledTransaction(value: unknown): value is SettledTransaction {
    if (typeof value !== 'object' || value === null) return false;
    const record = value as Partial<SettledTransaction>;
    return (
        typeof record.id === 'string' &&
        (TRANSACTION_ACTIVITY_KINDS as readonly unknown[]).includes(record.kind) &&
        typeof record.address === 'string' &&
        typeof record.actsFor === 'string' &&
        (record.accountChange === undefined || isAccountChange(record.accountChange)) &&
        typeof record.extrinsicHash === 'string' &&
        (TRANSACTION_VERDICTS as readonly unknown[]).includes(record.verdict) &&
        (record.reason === undefined || typeof record.reason === 'string') &&
        (record.blockNumber === undefined || typeof record.blockNumber === 'number') &&
        (record.extrinsicIndex === undefined || typeof record.extrinsicIndex === 'number') &&
        typeof record.summary === 'object' &&
        record.summary !== null &&
        typeof record.submittedAt === 'number'
    );
}

/** Anything malformed is dropped rather than throwing during a read. */
export function parseSettledTransactions(stored: unknown): SettledTransaction[] {
    if (!Array.isArray(stored)) return [];
    return stored.filter(isSettledTransaction);
}

export async function readSettledTransactions(
    scope: NetworkCacheScope = captureNetworkCacheScope(),
    /** A read that could not be made throws instead of reading as an empty list. */
    options: { strict?: boolean } = {}
): Promise<SettledTransaction[]> {
    return parseSettledTransactions(
        await readStore(settledTransactionsKey(scope), scope, options.strict)
    );
}

/** Writes run one after another: two verdicts landing together must both keep their record. */
let writes: Promise<unknown> = Promise.resolve();

function serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = writes.then(work);
    writes = run.catch(() => undefined);
    return run;
}

/** Told after every write, so Activity reads the store again. */
const storeListeners = new Set<(record?: SettledTransaction) => void>();

export function subscribeToSettledTransactions(
    listener: (record?: SettledTransaction) => void
): () => void {
    storeListeners.add(listener);
    return () => storeListeners.delete(listener);
}

function notifyStore(record?: SettledTransaction): void {
    for (const listener of storeListeners) listener(record);
}

/**
 * Appends a verdict record, replacing any earlier record of the same transaction: the live
 * watcher and the resume pass may both settle one entry, and the record must not double.
 */
export async function appendSettledTransaction(
    record: SettledTransaction,
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<void> {
    return serialize(async () => {
        // A failed read is not an empty history: it throws, and the record is not written over
        // the ones it could not read.
        const existing = parseSettledTransactions(
            await readStore(settledTransactionsKey(scope), scope, true)
        );
        const next = [
            ...existing.filter(item => item.extrinsicHash !== record.extrinsicHash),
            record,
        ].slice(-SETTLED_TRANSACTIONS_KEPT);
        await writeStore(settledTransactionsKey(scope), next, scope);
        notifyStore(record);
    });
}

/**
 * Removes a leaving account's rows where its records go (`recordPlacesOf`): every stored
 * network for `'durable'`, that session's list for a memory-only scope — a record of an
 * account gone from there must not resurface on an all-accounts page. Matched by the account
 * the record acted for, never by a recipient.
 */
export async function purgeSettledTransactionsForAccount(
    address: string,
    where: 'durable' | NetworkCacheScope
): Promise<void> {
    const keep = (records: SettledTransaction[]) =>
        records.filter(record => !isSameAccount(record.actsFor, address));
    return serialize(async () => {
        if (where === 'durable') {
            const keys = (await AsyncStorage.getAllKeys()).filter(key =>
                key.includes(`:${STORE_NAME}:`)
            );
            for (const key of keys) {
                const records = parseSettledTransactions(await getData<unknown>(key));
                const kept = keep(records);
                if (kept.length !== records.length) await storeData(key, kept);
            }
        } else if (where.persistence === 'memory-only') {
            const key = settledTransactionsKey(where);
            const records = parseSettledTransactions(ephemeralStore.get(key));
            const kept = keep(records);
            if (kept.length !== records.length) ephemeralStore.set(key, kept);
        }
        notifyStore();
    });
}
