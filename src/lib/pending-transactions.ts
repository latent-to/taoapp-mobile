/**
 * A journal of transactions that are already in the air.
 *
 * The moment the node accepts an extrinsic it will be executed whether or not this app is
 * still running. Without a record, force-quitting during "Confirming" loses the operation
 * entirely: the hash is never written down, and the next launch has nothing to look for.
 *
 * An entry is written at submission and removed when the outcome is known. On launch and
 * on every return to the foreground, anything still open is resolved against the chain.
 *
 * An external relay owns its wrapper, but the signed inner hash and validity are ours
 * to retain. Its short wrapper window cannot bound the lifetime of the signed trade.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LedgerTransactionOrigin } from '@/src/types/ledger';
import type { RouteLayer } from './route-calls';
import { accountSs58, publicKeyOf, type PublicKeyHex } from './proxy-relations';
import { isSameAccount } from './address-format';
import { isAccountChange, type AccountChange } from './account-change';
import { appendSettledTransaction, type SettledTransaction } from './settled-transactions';
import type { TransactionVerdict } from './transaction-copy';
import {
    captureNetworkCacheScope,
    genesisCacheKey,
    registerCustomSessionCache,
    deleteCustomSessionEntries,
    isNetworkCacheScopeActive,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import { getData, storeData } from '@/src/lib/storage';
import {
    SHIELD_INNER_SCAN_BLOCKS,
    SHIELD_WRAPPER_BLOCK_MARGIN,
    SHIELD_WRAPPER_BLOCK_WINDOW,
} from '@/src/lib/swap/shield-outcome';
import {
    TRANSACTION_ACTIVITY_KINDS,
    type TransactionActivityKind,
} from '@/src/lib/transaction-activity';

/** Mortal transactions live 64 blocks; past that plus a margin, an unseen entry is dead. */
/** A Subtensor block, as every wait in blocks is turned into time. */
export const BLOCK_TIME_MS = 12_000;

export const PENDING_TX_BLOCK_WINDOW = 64;
const PENDING_TX_BLOCK_MARGIN = 16;

/** Inclusive bounds of a signed transaction, independent of its publication time. */
export interface TransactionValidity {
    version: 1;
    firstValidBlock: number;
    lastValidBlock: number;
}

/** Corrupt or older bounds are retained in the journal but never prove absence. */
export function isTransactionValidity(value: unknown): value is TransactionValidity {
    if (typeof value !== 'object' || value === null) return false;
    const bounds = value as TransactionValidity;
    if (typeof bounds.firstValidBlock !== 'number' || typeof bounds.lastValidBlock !== 'number')
        return false;
    const period = bounds.lastValidBlock - bounds.firstValidBlock + 1;
    return (
        bounds.version === 1 &&
        Number.isSafeInteger(bounds.firstValidBlock) &&
        bounds.firstValidBlock >= 0 &&
        Number.isSafeInteger(bounds.lastValidBlock) &&
        period >= 4 &&
        period <= 65536 &&
        (period & (period - 1)) === 0
    );
}

/**
 * A transaction signed through a route — a proxy, a multisig — rather than by the account's
 * own key (a field on the existing kinds). Its verdict is the call it carried, read from
 * the wrapper's events, not the wrapper's own success.
 */
export interface PendingRoute {
    readonly v: 1;
    /** The account the transaction acts for, as a public key. */
    readonly target: string;
    /** The local key that signed it. */
    readonly leaf: string;
    readonly hops: number;
    /** What this signature does on the way: runs the call, opens a multisig, announces. */
    readonly stage:
        | 'submit'
        | 'open-multisig'
        | 'open-step'
        | 'approve-multisig'
        | 'announce'
        | 'execute-announced';
    /** The wrappers it signed, outermost first: where its verdict is read (`RouteLayer`). */
    readonly layers: readonly RouteLayer[];
}

const ROUTE_STAGES: readonly unknown[] = [
    'submit',
    'open-multisig',
    'open-step',
    'approve-multisig',
    'announce',
    'execute-announced',
];
const ROUTE_LAYERS: readonly unknown[] = [
    'envelope',
    'proxy',
    'multisig',
    'multisig-open',
    'multisig-approve',
    'multisig-cancel',
    'announce',
];

/** Wrappers this build reads a verdict through, outermost first: at least one, each known. */
export function isRouteLayers(value: unknown): value is readonly RouteLayer[] {
    return (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every(layer => ROUTE_LAYERS.includes(layer))
    );
}

/**
 * A route this build can read a verdict from. An entry whose route it cannot read — written by
 * a later build, or damaged — stays in the journal (its writes carry it through) but is never
 * judged here: neither as routed, which it cannot read, nor as unrouted, which it is not.
 */
export function isPendingRoute(value: unknown): value is PendingRoute {
    if (typeof value !== 'object' || value === null) return false;
    const route = value as Partial<PendingRoute>;
    return (
        route.v === 1 &&
        typeof route.target === 'string' &&
        typeof route.leaf === 'string' &&
        typeof route.hops === 'number' &&
        Number.isInteger(route.hops) &&
        route.hops > 0 &&
        ROUTE_STAGES.includes(route.stage) &&
        isRouteLayers(route.layers)
    );
}

/** The wrappers an entry's verdict is read from: its route's, or its own; none for the rest. */
export function verdictLayersOfEntry(
    entry: Pick<PendingTransaction, 'route' | 'verdictLayers'>
): readonly RouteLayer[] | undefined {
    if (isPendingRoute(entry.route)) return entry.route.layers;
    const own: unknown = entry.verdictLayers;
    return isRouteLayers(own) ? own : undefined;
}

/**
 * The account an entry is shown under: the one it acts for. A routed entry is signed and
 * booked by its leaf (`address`, whose nonce it holds) but is the target's transaction, and is
 * shown in the target's view — a Ledger leaf's included.
 */
export function shownUnder(entry: Pick<PendingTransaction, 'address' | 'route'>): string {
    return isPendingRoute(entry.route) ? accountSs58(entry.route.target) : entry.address;
}

export interface PendingTransaction {
    /** Present on signatures made through a route; its verdict is the inner call's. */
    route?: PendingRoute;
    /** Present on an account's own operation; an unknown value is kept and not read. */
    accountChange?: AccountChange;
    /**
     * Present on an unrouted signature whose own success says nothing (`proxy_announced`): the
     * wrappers whose events carry its verdict, read on resume as a route's layers are.
     */
    verdictLayers?: readonly RouteLayer[];
    /** Present on new Ledger entries; legacy/ordinary entries retain their existing policy. */
    ledgerOrigin?: LedgerTransactionOrigin;
    id: string;
    kind: TransactionActivityKind;
    address: string;
    /** The trade itself. Whether *this* ran is the only thing the user actually asked for. */
    extrinsicHash: string;
    /**
     * The courier, for an encrypted swap.
     *
     * Its fate answers the second question — whether anything was charged for a trade that
     * did not happen. Absent on a plain swap, where there is only one extrinsic and the
     * question does not arise.
     */
    wrapperHash?: string;
    /**
     * The trade went out encrypted, whether or not we hold the courier's hash.
     *
     * A relay signs its own envelope, so an external swap has no `wrapperHash` to record.
     * Its recovery window comes from `signedValidity`, not a guessed wrapper lifetime.
     */
    shielded?: boolean;
    /**
     * The nonce an encrypted trade booked (see `NonceReservation`). A verdict reached on
     * resume frees it: after an answer there is nothing left that could take the number.
     */
    bookedNonce?: number;
    /** Exact signed era (the inner trade for a relay). Legacy bounds may be absent. */
    signedValidity?: TransactionValidity;
    /**
     * The Pending item this signature acts on (`pendingItemKey`), when it was made from it: the
     * item reads "checking" until this entry's verdict. Absent elsewhere and on older entries.
     */
    pendingItem?: string;
    /** Where to start scanning from; the head will have moved on by the time we resume. */
    blockNumberAtSubmit: number;
    /**
     * The frozen review, encoded (`encodeSwapSnapshot`). Optional twice over: entries from
     * older builds have none, and a record that lost it still settles — it only redraws
     * the Swap page less completely on return.
     */
    snapshot?: string;
    summary: {
        operation: string;
        sourceLabel: string;
        destLabel: string;
        amountRao: string | null;
        /**
         * What `amountRao` is counted in (τ, or a subnet's own), so the entry can name its
         * amount (see `storyOfEntry`). Absent on entries from older builds.
         */
        amountUnit?: string;
        outputRao: string | null;
        /**
         * The recipient's address, for a send: what lets its record draw the counterpart and
         * copy it. Absent on other kinds and on entries from older builds; a reader checks it.
         */
        recipient?: string;
    };
    submittedAt: number;
}

/**
 * The entries a resume pass should chase: all but the ones a live transaction is already
 * watching. Two watchers on one trade announce its outcome twice.
 */
export function entriesToResume(
    entries: readonly PendingTransaction[],
    isWatching: (extrinsicHash: string) => boolean
): PendingTransaction[] {
    return entries.filter(entry => !isWatching(entry.extrinsicHash));
}

/** Chain-derived, so the key is genesis-scoped — a testnet entry must not surface on Finney. */
export function pendingTransactionsKey(
    scope: NetworkCacheScope = captureNetworkCacheScope()
): string {
    return genesisCacheKey(scope, 'pending-tx', 'v1');
}

const ephemeralJournal = new Map<string, unknown>();
registerCustomSessionCache(sessionId => deleteCustomSessionEntries(sessionId, ephemeralJournal));
const readJournal = (key: string, scope: NetworkCacheScope, throwOnError = false) =>
    scope.persistence === 'memory-only'
        ? Promise.resolve(isNetworkCacheScopeActive(scope) ? ephemeralJournal.get(key) : null)
        : getData<unknown>(key, undefined, { throwOnError });
const writeJournal = async (key: string, value: unknown, scope: NetworkCacheScope) => {
    if (scope.persistence === 'memory-only') {
        if (isNetworkCacheScopeActive(scope)) ephemeralJournal.set(key, value);
    } else await storeData(key, value);
};

export async function readPendingTransactions(
    scope: NetworkCacheScope = captureNetworkCacheScope(),
    /**
     * A read that could not be made, or a journal that is not a list, throws instead of reading
     * as empty: for a caller that an empty journal would let sign a second copy.
     */
    options: { strict?: boolean } = {}
): Promise<PendingTransaction[]> {
    const stored = await readJournal(pendingTransactionsKey(scope), scope, options.strict);
    if (options.strict && stored !== null && stored !== undefined && !Array.isArray(stored)) {
        throw new Error('The pending transactions could not be read');
    }
    return parsePendingTransactions(stored);
}

/** Anything malformed is dropped rather than throwing during app start. */
export function parsePendingTransactions(stored: unknown): PendingTransaction[] {
    if (!Array.isArray(stored)) return [];
    return stored.filter(isPendingTransaction);
}

function isPendingTransaction(value: unknown): value is PendingTransaction {
    if (typeof value !== 'object' || value === null) return false;
    const entry = value as Partial<PendingTransaction>;
    return (
        typeof entry.id === 'string' &&
        (TRANSACTION_ACTIVITY_KINDS as readonly unknown[]).includes(entry.kind) &&
        typeof entry.address === 'string' &&
        typeof entry.extrinsicHash === 'string' &&
        // Optional: plain swaps have no wrapper hash, and entries saved before
        // encrypted swaps must still load.
        (entry.wrapperHash === undefined || typeof entry.wrapperHash === 'string') &&
        (entry.bookedNonce === undefined || typeof entry.bookedNonce === 'number') &&
        (entry.snapshot === undefined || typeof entry.snapshot === 'string') &&
        typeof entry.blockNumberAtSubmit === 'number' &&
        typeof entry.submittedAt === 'number' &&
        typeof entry.summary === 'object' &&
        entry.summary !== null
    );
}

/** Chain-wide records remain readable for exclusion; only their original origin may recover them. */
export function matchesPendingTransactionOrigin(
    entry: PendingTransaction,
    scope: NetworkCacheScope
): boolean {
    const origin = entry.ledgerOrigin;
    if (origin === undefined) return true;
    // Unknown/malformed origin is retained, never interpreted as an ordinary legacy entry.
    return (
        origin !== null &&
        origin.version === 1 &&
        typeof origin.walletId === 'string' &&
        origin.genesisHash === scope.genesisHash &&
        origin.backendIdentity === scope.backendIdentity &&
        origin.customSessionId === scope.customSessionId
    );
}

/**
 * Journal writes run one after another.
 *
 * Both of them are read-modify-write over a single key, and they race in earnest: a trade
 * is announced the moment it is signed and taken back a heartbeat later when the envelope
 * cannot be built. Interleaved, the append lands last and leaves a record of a trade that
 * was never sent, which the next launch reports as one that could not be confirmed.
 */
let writes: Promise<unknown> = Promise.resolve();

/** A journal write, as its listeners are told it: the entry written, or the one that went. */
export interface PendingTransactionChange {
    readonly entry: PendingTransaction;
    /** It left the journal: landed, or given up on. */
    readonly gone: boolean;
}

/** Told after every write, so what reads the journal (the Pending pages) reads it again. */
const journalListeners = new Set<(change?: PendingTransactionChange) => void>();

export function subscribeToPendingTransactions(
    listener: (change?: PendingTransactionChange) => void
): () => void {
    journalListeners.add(listener);
    return () => journalListeners.delete(listener);
}

function notifyJournal(change?: PendingTransactionChange): void {
    for (const listener of journalListeners) listener(change);
}

/**
 * Whether an entry acts on what Pending lists: a signature made through a route (opening or
 * approving a multisig operation, announcing, running an announcement), an account operation
 * (approving, running or cancelling an operation, ending an announcement, a proxy or a pure),
 * or a signature whose verdict is read from such wrappers. A send or a swap of one's own is not.
 */
export function touchesPending(
    entry: Pick<PendingTransaction, 'route' | 'accountChange' | 'verdictLayers'>
): boolean {
    return (
        isPendingRoute(entry.route) ||
        entry.accountChange !== undefined ||
        verdictLayersOfEntry(entry) !== undefined
    );
}

/** The Pending items the journal's open entries act on: each reads "checking" until its verdict. */
export function pendingItemsInFlight(entries: readonly PendingTransaction[]): ReadonlySet<string> {
    return new Set(
        entries.flatMap(entry => (typeof entry.pendingItem === 'string' ? [entry.pendingItem] : []))
    );
}

function serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = writes.then(work);
    writes = run.catch(() => undefined);
    return run;
}

export async function appendPendingTransaction(
    entry: PendingTransaction,
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<void> {
    return serialize(async () => {
        // A failed read is not an empty journal: never overwrite other pending operations.
        const existing = parsePendingTransactions(
            await readJournal(pendingTransactionsKey(scope), scope, true)
        );
        const previous = existing.find(item => item.id === entry.id);
        // An identical chain intent cannot acquire a different display/recovery owner.
        if (
            previous &&
            previous.ledgerOrigin !== undefined &&
            !matchesPendingTransactionOrigin(previous, scope)
        )
            return;
        const ownedEntry =
            previous && previous.ledgerOrigin !== undefined
                ? { ...entry, address: previous.address, ledgerOrigin: previous.ledgerOrigin }
                : entry;
        const next = [...existing.filter(item => item.id !== entry.id), ownedEntry];
        await writeJournal(pendingTransactionsKey(scope), next, scope);
        notifyJournal({ entry: ownedEntry, gone: false });
    });
}

/**
 * Items whose action landed, held "checking" until a Pending read reaches the block it was
 * found by. The verdict is read at the chain's head, the Pending pages on a finalized block: in
 * between, an item would look as before and its action could be signed again. By network and
 * session; a retired custom session's go with it.
 */
const heldItems = new Map<string, number>();
registerCustomSessionCache(sessionId => deleteCustomSessionEntries(sessionId, heldItems));
const heldKey = (scope: NetworkCacheScope, item: string) => genesisCacheKey(scope, 'held', item);

/**
 * Whether a Pending read made on finalized block `readBlock` still holds the item "checking".
 * A read that has reached its block lets it go for good: the hold is forgotten there.
 */
export function isPendingItemHeld(
    item: string,
    readBlock: number,
    scope: NetworkCacheScope = captureNetworkCacheScope()
): boolean {
    const key = heldKey(scope, item);
    const until = heldItems.get(key);
    if (until === undefined) return false;
    if (until > readBlock) return true;
    heldItems.delete(key);
    return false;
}

/** How an entry's transaction ended, as `settlePendingTransaction` records it. */
export interface TransactionSettlement {
    readonly verdict: TransactionVerdict;
    /** The words it was announced with, for anything short of confirmed. */
    readonly reason?: string;
    /** Where it landed, when the verdict path knew it. */
    readonly blockNumber?: number;
    readonly extrinsicIndex?: number;
}

/** The verdict record a settling entry leaves behind (`settled-transactions.ts`). */
function settledRecordOf(
    entry: PendingTransaction,
    settlement: TransactionSettlement
): SettledTransaction {
    return {
        id: entry.id,
        kind: entry.kind,
        address: entry.address,
        actsFor: shownUnder(entry),
        ...(isAccountChange(entry.accountChange) ? { accountChange: entry.accountChange } : {}),
        extrinsicHash: entry.extrinsicHash,
        ...(entry.wrapperHash !== undefined ? { wrapperHash: entry.wrapperHash } : {}),
        ...(entry.shielded !== undefined ? { shielded: entry.shielded } : {}),
        verdict: settlement.verdict,
        ...(settlement.reason !== undefined ? { reason: settlement.reason } : {}),
        ...(settlement.blockNumber !== undefined ? { blockNumber: settlement.blockNumber } : {}),
        ...(settlement.extrinsicIndex !== undefined
            ? { extrinsicIndex: settlement.extrinsicIndex }
            : {}),
        summary: entry.summary,
        submittedAt: entry.submittedAt,
    };
}

/**
 * Removes an entry whose verdict was reached, leaving its record for Activity. The record is
 * written first: a crash in between leaves the transaction in both stores, and a reader
 * dedupes by hash with the record winning. A record that cannot be written is given up — the
 * verdict was already announced, and an entry kept for it would be announced again on every
 * pass while the store keeps failing; the history it was written over is never touched
 * (`appendSettledTransaction` refuses to write over what it could not read).
 *
 * `removePendingTransaction` stays for an entry that never reached the chain (not handed off,
 * refused by the node before any block): nothing was announced, so nothing is recorded.
 */
export async function settlePendingTransaction(
    id: string,
    settlement: TransactionSettlement,
    scope: NetworkCacheScope = captureNetworkCacheScope(),
    landedBy?: () => Promise<number>
): Promise<void> {
    return takeOutPendingTransaction(id, scope, settlement, landedBy);
}

export async function removePendingTransaction(
    id: string,
    scope: NetworkCacheScope = captureNetworkCacheScope(),
    /**
     * Given when the entry goes because its transaction landed: the chain's head now, which no
     * landing block is past. Its item stays "checking" until a Pending read reaches it.
     */
    landedBy?: () => Promise<number>
): Promise<void> {
    return takeOutPendingTransaction(id, scope, undefined, landedBy);
}

async function takeOutPendingTransaction(
    id: string,
    scope: NetworkCacheScope,
    settlement: TransactionSettlement | undefined,
    landedBy?: () => Promise<number>
): Promise<void> {
    const removed = await serialize(async () => {
        // A failed read is not an empty journal: never overwrite other pending operations.
        const existing = parsePendingTransactions(
            await readJournal(pendingTransactionsKey(scope), scope, true)
        );
        const going = existing.find(
            entry => entry.id === id && matchesPendingTransactionOrigin(entry, scope)
        );
        if (going && settlement) {
            await appendSettledTransaction(settledRecordOf(going, settlement), scope).catch(
                () => undefined
            );
        }
        // Held before the entry goes, so the item never reads free while the head is read.
        if (landedBy && typeof going?.pendingItem === 'string') {
            heldItems.set(heldKey(scope, going.pendingItem), Number.MAX_SAFE_INTEGER);
        }
        await writeJournal(
            pendingTransactionsKey(scope),
            existing.filter(
                entry => entry.id !== id || !matchesPendingTransactionOrigin(entry, scope)
            ),
            scope
        );
        notifyJournal(going ? { entry: going, gone: true } : undefined);
        return going;
    });
    if (!landedBy || typeof removed?.pendingItem !== 'string') return;
    // Unread, the latest block it could have landed in holds it instead: later, never sooner. A
    // reader that throws at once is caught as well as one that rejects.
    const head = await Promise.resolve()
        .then(landedBy)
        .catch(() => lastLandingBlock(removed) ?? Number.MAX_SAFE_INTEGER);
    heldItems.set(heldKey(scope, removed.pendingItem), head);
    notifyJournal();
}

/**
 * Removes a leaving account's entries where its records go (`recordPlacesOf`): every stored
 * network for `'durable'`, that session's journal for a memory-only scope. Its pages are gone
 * there, and an entry no pass could show or settle for it must not linger as a "checking" row.
 * Matched by the account the entry acts for (`shownUnder`), as its row would be shown.
 *
 * Its nonce bookings stay: a trade it signed can still land after the account is gone, and
 * the booking is what keeps that nonce from being signed again if the account comes back.
 * Only the chain frees one (`isNonceReserved`), by the trade's own era at the latest.
 *
 * Returns the ids it dropped, for the caller to take their scheduled receipts back.
 */
export async function purgeAccountPendingTransactions(
    address: string,
    where: 'durable' | NetworkCacheScope
): Promise<string[]> {
    const dropped: string[] = [];
    const keep = (entries: PendingTransaction[]) =>
        entries.filter(entry => {
            const going = isSameAccount(shownUnder(entry), address);
            if (going) dropped.push(entry.id);
            return !going;
        });
    return serialize(async () => {
        if (where === 'durable') {
            const keys = (await AsyncStorage.getAllKeys()).filter(key =>
                key.includes(':pending-tx:')
            );
            for (const key of keys) {
                const entries = parsePendingTransactions(await getData<unknown>(key));
                const kept = keep(entries);
                if (kept.length !== entries.length) await storeData(key, kept);
            }
        } else if (where.persistence === 'memory-only') {
            const key = pendingTransactionsKey(where);
            const entries = parsePendingTransactions(ephemeralJournal.get(key));
            const kept = keep(entries);
            if (kept.length !== entries.length) ephemeralJournal.set(key, kept);
        }
        notifyJournal();
        return dropped;
    });
}

/**
 * Whether an entry is past the window in which it could still be included.
 * Beyond it the transaction either landed and was missed, or died with its era.
 *
 * A known wrapper has its short courier window. An external relay has no known wrapper:
 * only its signed inner bounds establish expiry. Missing or malformed legacy bounds stay
 * open for positive lookup; an arbitrary timeout cannot prove that trade absent.
 */
export function isPendingTransactionExpired(
    entry: PendingTransaction,
    headBlockNumber: number
): boolean {
    const last = lastLandingBlock(entry);
    return last !== null && headBlockNumber > last;
}

/** An entry that lives by the era it was signed with: looked up when that era ends. */
export function followsSignedEra(entry: PendingTransaction): boolean {
    return (
        entry.signedValidity !== undefined ||
        entry.ledgerOrigin !== undefined ||
        entry.kind === 'send' ||
        entry.route !== undefined ||
        verdictLayersOfEntry(entry) !== undefined
    );
}

/**
 * The last block an entry can still be included in, by the rule `isPendingTransactionExpired`
 * reads; null when nothing bounds it (a legacy entry without its signed era).
 */
export function lastLandingBlock(entry: PendingTransaction): number | null {
    if ((followsSignedEra(entry) || entry.shielded === true) && !entry.wrapperHash) {
        return isTransactionValidity(entry.signedValidity)
            ? entry.signedValidity.lastValidBlock
            : null;
    }
    const encrypted = entry.shielded === true || entry.wrapperHash !== undefined;
    const window = encrypted
        ? SHIELD_WRAPPER_BLOCK_WINDOW + SHIELD_WRAPPER_BLOCK_MARGIN + SHIELD_INNER_SCAN_BLOCKS
        : PENDING_TX_BLOCK_WINDOW + PENDING_TX_BLOCK_MARGIN;
    return entry.blockNumberAtSubmit + window;
}

/**
 * A nonce an encrypted trade holds where the chain cannot see it.
 *
 * Every transaction of an account takes the account's next nonce, and the chain accepts
 * each one once. An encrypted trade is signed with its nonce and then travels as
 * ciphertext, so until it is opened the pool does not know that nonce is taken: the next
 * transaction this account signs is handed the very same number, and whichever lands
 * first wins. Signed in that window, a second swap or a plain transfer kills the first
 * trade — and its courier's fee is spent for nothing.
 *
 * So the number is booked here the moment the trade is signed, before anything leaves the
 * device, and the account signs nothing else until the chain has settled it.
 */
export interface NonceReservation {
    address: string;
    nonce: number;
    /**
     * The last block the trade's own era keeps it valid in. Once opened, the trade is an
     * ordinary signed transaction that any author could still include until then.
     */
    lastValidBlock: number;
}

export function nonceReservationsKey(
    scope: NetworkCacheScope = captureNetworkCacheScope()
): string {
    return genesisCacheKey(scope, 'nonce-reservations', 'v1');
}

function isNonceReservation(value: unknown): value is NonceReservation {
    if (typeof value !== 'object' || value === null) return false;
    const entry = value as Partial<NonceReservation>;
    return (
        typeof entry.address === 'string' &&
        typeof entry.nonce === 'number' &&
        typeof entry.lastValidBlock === 'number'
    );
}

export async function readNonceReservations(
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<NonceReservation[]> {
    const stored = await readJournal(nonceReservationsKey(scope), scope);
    return Array.isArray(stored) ? stored.filter(isNonceReservation) : [];
}

const sameReservation = (a: NonceReservation, b: Pick<NonceReservation, 'address' | 'nonce'>) =>
    a.address === b.address && a.nonce === b.nonce;

/** Booked before the trade leaves the device; a failure here must stop the send. */
export async function reserveNonce(
    reservation: NonceReservation,
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<void> {
    return serialize(async () => {
        const existing = await readNonceReservations(scope);
        await writeJournal(
            nonceReservationsKey(scope),
            [...existing.filter(item => !sameReservation(item, reservation)), reservation],
            scope
        );
    });
}

/** Only for a trade that provably never left the device. */
export async function releaseNonce(
    address: string,
    nonce: number,
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<void> {
    return serialize(async () => {
        const existing = await readNonceReservations(scope);
        await writeJournal(
            nonceReservationsKey(scope),
            existing.filter(item => !sameReservation(item, { address, nonce })),
            scope
        );
    });
}

/**
 * Whether a booked nonce still holds. Only the chain frees it: the account's nonce has
 * moved past it — the trade landed, or something else took the number and the trade can
 * no longer land — or the block the trade could last be included in is behind us.
 */
export function isNonceReserved(
    reservation: NonceReservation,
    accountNonce: number,
    headBlockNumber: number
): boolean {
    return accountNonce <= reservation.nonce && headBlockNumber <= reservation.lastValidBlock;
}

/** Whether an address is the account of a key; an address this build cannot read is no one's. */
export const sameKey = (address: string, key: PublicKeyHex) => {
    try {
        return publicKeyOf(address) === key;
    } catch {
        return false;
    }
};

const keyOf = (address: string): PublicKeyHex | null => {
    try {
        return publicKeyOf(address);
    } catch {
        return null;
    }
};

/**
 * An entry the account signed itself that can still land: bounded by its own era or window, so
 * past it the chain has its answer. One it cannot bound is left to the resume pass.
 */
export function ownEntryHolds(
    entries: readonly PendingTransaction[],
    head: number,
    key: PublicKeyHex
): boolean {
    return entries.some(
        entry =>
            sameKey(entry.address, key) &&
            lastLandingBlock(entry) !== null &&
            !isPendingTransactionExpired(entry, head)
    );
}

/**
 * What holds a routed stage before its leaf signs (`holdRoutedStage`): a routed entry of the
 * leaf or for the target, or one the target signed itself, while it can still land.
 */
export function routedEntryHolds(
    entries: readonly PendingTransaction[],
    head: number,
    leafKey: PublicKeyHex,
    targetKey: PublicKeyHex
): boolean {
    return (
        entries.some(
            entry =>
                isPendingRoute(entry.route) &&
                (sameKey(entry.address, leafKey) || sameKey(entry.route.target, targetKey)) &&
                !isPendingTransactionExpired(entry, head)
        ) || ownEntryHolds(entries, head, targetKey)
    );
}

/**
 * How many blocks the account has to wait before it may sign again; 0 when it is free.
 *
 * Asked of the chain, not of any watcher: a watcher can give up or be killed, the chain's
 * nonce and height cannot be wrong about what is still possible. Bookings that no longer
 * hold are cleared on the way. A transaction signed for the account through a route holds it
 * too, while its era can still land: its own key would otherwise sign the same thing
 * again beside it, under a nonce no booking of its own guards.
 */
export async function blocksUntilAccountSettles(
    address: string,
    chain: { accountNonce(address: string): Promise<number>; headBlockNumber(): Promise<number> },
    scope: NetworkCacheScope = captureNetworkCacheScope()
): Promise<number> {
    // Read leniently: an unreadable journal must not stop every signature of
    // the account's own key for good — nothing could repair it then. The routed path, which
    // a lost entry would let sign twice, still reads it strictly.
    const [reservations, entries] = await Promise.all([
        readNonceReservations(scope),
        readPendingTransactions(scope),
    ]);
    const own = reservations.filter(item => item.address === address);
    const key = keyOf(address);
    // Shielded ones included: their era is the wrapper's window, not a signed validity.
    const routed = entries.filter(
        entry =>
            isPendingRoute(entry.route) &&
            key !== null &&
            sameKey(entry.route.target, key) &&
            lastLandingBlock(entry) !== null
    );
    if (own.length === 0 && routed.length === 0) return 0;
    const [accountNonce, head] = await Promise.all([
        chain.accountNonce(address),
        chain.headBlockNumber(),
    ]);
    const routedOpen = routed
        .filter(entry => !isPendingTransactionExpired(entry, head))
        .map(entry => lastLandingBlock(entry)! - head + 1);
    const holding = own.filter(item => isNonceReserved(item, accountNonce, head));
    const lapsed = own.filter(item => !holding.includes(item));
    if (lapsed.length > 0) {
        // One write for all of them, and only them: a booking made meanwhile stays.
        await serialize(async () => {
            const current = await readNonceReservations(scope);
            await writeJournal(
                nonceReservationsKey(scope),
                current.filter(item => !lapsed.some(old => sameReservation(old, item))),
                scope
            );
        });
    }
    if (holding.length === 0 && routedOpen.length === 0) return 0;
    return Math.max(...holding.map(item => item.lastValidBlock - head + 1), ...routedOpen);
}

/**
 * The booking a signed payload makes: its nonce, and the last block its mortal era keeps
 * it valid in — read from the payload itself, so the booking can never disagree with
 * what was signed.
 *
 * The era is Substrate's two-byte mortal encoding: the low four bits give the period as a
 * power of two, the rest the phase. The transaction is born at the first block of that
 * phase at or before the one it was signed against, and dies a period later.
 */
export function reservationFromPayload(
    address: string,
    payload: { nonce: string; blockNumber: string; era: string }
): NonceReservation {
    const validity = transactionValidityFromPayload(payload);
    if (!/^0x[0-9a-f]+$/i.test(payload.nonce) || !Number.isSafeInteger(Number(payload.nonce)))
        throw new Error('Invalid signed transaction nonce');
    return {
        address,
        nonce: Number(payload.nonce),
        lastValidBlock: validity.lastValidBlock,
    };
}

/** Decode the actual mortal era once for both recovery bounds and nonce bookings. */
export function transactionValidityFromPayload(payload: {
    blockNumber: string;
    era: string;
}): TransactionValidity {
    if (!/^0x[0-9a-f]{4}$/i.test(payload.era) || !/^0x[0-9a-f]+$/i.test(payload.blockNumber))
        throw new Error('Invalid signed transaction era');
    const eraBytes = payload.era.slice(2);
    const encoded = parseInt(eraBytes.slice(0, 2), 16) + (parseInt(eraBytes.slice(2, 4), 16) << 8);
    const period = 2 << (encoded % (1 << 4));
    const quantizeFactor = Math.max(period >> 12, 1);
    const phase = (encoded >> 4) * quantizeFactor;
    const signedAt = Number(payload.blockNumber);
    const birth = Math.floor((Math.max(signedAt, phase) - phase) / period) * period + phase;
    const validity: TransactionValidity = {
        version: 1,
        firstValidBlock: birth,
        lastValidBlock: birth + period - 1,
    };
    if (
        !Number.isSafeInteger(signedAt) ||
        phase >= period ||
        birth > signedAt ||
        !isTransactionValidity(validity)
    )
        throw new Error('Invalid signed transaction era');
    return validity;
}

/**
 * A booking holds the account until the transaction settles; the message says how long
 * to wait without naming a particular transaction type.
 */
export class AccountSettlingError extends Error {
    /** The wait in blocks; null when what holds the account has no count (an entry of its own). */
    readonly blocks: number | null;
    /** The account that waits, when the signature that stops knows which. */
    readonly address: string | null;
    constructor(
        blocks: number | null,
        whose: 'account' | 'relay' = 'account',
        address: string | null = null
    ) {
        super(settlingSentence(blocks, whose === 'relay' ? 'the relay account' : 'this account'));
        this.name = 'AccountSettlingError';
        this.blocks = blocks;
        this.address = address;
    }
}

/** A check a signature could not make: nothing was signed, and sliding again asks again. */
export class SignatureCheckFailedError extends Error {
    /** The slider's word for it ("Couldn't check transfer"); the message is the notice's. */
    readonly word: string;
    constructor(message: string, word: string) {
        super(message);
        this.name = 'SignatureCheckFailedError';
        this.word = word;
    }
}

/** A slider's or a Pending row's word while what was sent waits for the chain's verdict. */
export { CHECKING_ON_CHAIN } from './signing-slider';

/**
 * What is said of an account still holding a transaction: by the signature that stops, and
 * ahead of it by a page that already knows (the Pending item's actions) — the same words.
 * Without a count (an entry the account signed itself), it says only to try again shortly.
 */
export function settlingSentence(blocks: number | null, whose: string): string {
    const start = `The last transaction from ${whose} is still being checked on chain.`;
    if (blocks === null) return `${start} Try again shortly.`;
    const seconds = Math.ceil((blocks * BLOCK_TIME_MS) / 1000);
    const wait = seconds < 60 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
    return `${start} Try again in about ${wait}.`;
}

/**
 * Stops a signature the account cannot safely make yet. Called by everything that signs
 * for an account, right before it builds the payload — the one place this is decided.
 */
export async function assertAccountCanSign(
    address: string,
    chain: Parameters<typeof blocksUntilAccountSettles>[1],
    whose: 'account' | 'relay' = 'account'
): Promise<void> {
    const blocks = await blocksUntilAccountSettles(address, chain);
    if (blocks > 0) throw new AccountSettlingError(blocks, whose, address);
}

/**
 * A verdict that could not be reached — the watcher lost its node mid-look, a resume
 * pass failed — is announced here, and whoever owns the journal schedules one prompt
 * retry. The journal holds the hash and the block, so "unknown" is a connectivity
 * state, not a fact about the trade; it must never quietly harden into one.
 */
export const UNSETTLED_RETRY_MS = 30_000;

const unsettledListeners = new Set<() => void>();

export function noteUnsettledVerdict(): void {
    unsettledListeners.forEach(listener => listener());
}

export function subscribeToUnsettledVerdicts(listener: () => void): () => void {
    unsettledListeners.add(listener);
    return () => {
        unsettledListeners.delete(listener);
    };
}
