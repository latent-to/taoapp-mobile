/**
 * Wallet Store
 *
 * Pure AsyncStorage CRUD for the multi-wallet list.
 * Single source of truth for "what wallets exist on this device."
 *
 * Public account validation, StoredWallet persistence and the active wallet pointer.
 * No secrets or adapters.
 *
 * A memory-only network (a node kept on this phone until you leave) adds rows for its session
 * only: a pure made there, an account acted for there. They are held in memory (`ephemeral`), as
 * is a descriptor a stored row gains only there, and are gone when the session ends.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { isSameAccount } from '@/src/lib/address-format';
import {
    DEFAULT_WALLET_CRYPTO_TYPE,
    type LedgerAccountDescriptor,
    type StoredSignerDescriptor,
    type StoredWallet,
    isInAppSource,
    isWalletSource,
} from '@/src/types/wallet';
import {
    isValidLedgerAccountDescriptor,
    LEDGER_DEVICE_FIELDS,
    type LedgerDeviceFields,
} from '@/src/lib/ledger-account';
import { isValidSignerDescriptor, signerDescriptorOf } from '@/src/lib/signer-descriptor';
import {
    registerCustomSessionCache,
    type NetworkCacheScope,
    WRITE_REFUSALS,
    writeRefusalOf,
} from '@/src/lib/network-cache-scope';

const WALLETS_KEY = '@taoapp:wallets';
const ACTIVE_WALLET_KEY = '@taoapp:active_wallet_id';

/**
 * Every change to the list is a read, an edit and a write of the whole list, so two
 * changes that overlap would each write back the list the other had not seen, and one
 * would be lost — a rename against a Ledger connecting, an import against a removal.
 * They run one after another, in the order they were asked for; a failed one does not
 * hold up the next.
 */
let listChanges: Promise<unknown> = Promise.resolve();

function changeList<T>(change: () => Promise<T>): Promise<T> {
    const result = listChanges.then(change);
    listChanges = result.catch(() => undefined);
    return result;
}

/** What a memory-only session adds to the list, by its session id. */
interface SessionList {
    readonly rows: StoredWallet[];
    /** Descriptors stored rows gain only in this session, by row id. */
    readonly signers: Map<string, StoredSignerDescriptor>;
}

const sessions = new Map<string, SessionList>();

const walletListeners = new Set<() => void>();

/** Told on every change a session makes to the list, and when a session ends. */
export function subscribeWallets(listener: () => void): () => void {
    walletListeners.add(listener);
    return () => {
        walletListeners.delete(listener);
    };
}

const sessionChanged = () => walletListeners.forEach(listener => listener());

registerCustomSessionCache(sessionId => {
    if (sessions.delete(sessionId)) sessionChanged();
});

/**
 * The session a write goes to: a memory-only scope's, checked still in view inside the write;
 * null for any other, whose write is the stored list's.
 */
function sessionFor(scope: NetworkCacheScope | undefined): SessionList | null {
    if (scope?.persistence !== 'memory-only' || scope.customSessionId === null) return null;
    const refusal = writeRefusalOf(scope, 'changes');
    if (refusal) throw new Error(WRITE_REFUSALS[refusal]);
    let session = sessions.get(scope.customSessionId);
    if (!session) {
        session = { rows: [], signers: new Map() };
        sessions.set(scope.customSessionId, session);
    }
    return session;
}

/** The session holding a row of its own by this id. */
function sessionOfRow(id: string): SessionList | null {
    for (const session of sessions.values()) {
        if (session.rows.some(row => row.id === id)) return session;
    }
    return null;
}

const sessionRows = (): StoredWallet[] => [...sessions.values()].flatMap(session => session.rows);

/** Whether a row is a session's own, as the store holds it now — not as a list read earlier. */
export function isSessionRow(id: string): boolean {
    return sessionOfRow(id) !== null;
}

/** A stored row as the session sees it: with the descriptor it gained there, if any. */
function overlaid(row: StoredWallet): StoredWallet {
    for (const session of sessions.values()) {
        const signer = session.signers.get(row.id);
        if (signer) return { ...row, signer };
    }
    return row;
}

/** A stored row lets go of what a session gave it, once it is something else. */
function dropSessionSigner(id: string): void {
    let dropped = false;
    for (const session of sessions.values()) dropped = session.signers.delete(id) || dropped;
    if (dropped) sessionChanged();
}

function isInAppWallet(wallet: StoredWallet): boolean {
    return isInAppSource(wallet.source);
}

/**
 * A watched row gaining its key. A delegated account simply stops being delegated; a multisig
 * or a pure proxy has no key anywhere — its address is derived — so a key claiming it is
 * refused, never written over the definition.
 */
function leaveWatched(wallet: StoredWallet): void {
    if (wallet.signer === undefined) return;
    if (wallet.signer.kind === 'multisig' || wallet.signer.kind === 'pure_proxy') {
        throw new Error('A derived account cannot gain a key.');
    }
    delete wallet.signer;
}

/**
 * The list as stored, with what an older build left out filled in and any account of a
 * source this build no longer knows dropped; `migrated` when either happened. A dropped
 * account is gone from disk with the next write of the list.
 */
async function readWallets(): Promise<{ wallets: StoredWallet[]; migrated: boolean }> {
    const raw = await AsyncStorage.getItem(WALLETS_KEY);
    if (!raw) return { wallets: [], migrated: false };
    let wallets: StoredWallet[];
    try {
        wallets = JSON.parse(raw) as StoredWallet[];
    } catch {
        return { wallets: [], migrated: false };
    }

    const knownWallets = wallets.filter(wallet => isWalletSource(wallet.source));
    const hydratedWallets = knownWallets.map(wallet => {
        if (!isInAppWallet(wallet)) return wallet;
        return wallet.cryptoType === 'sr25519' || wallet.cryptoType === 'ed25519'
            ? wallet
            : { ...wallet, cryptoType: DEFAULT_WALLET_CRYPTO_TYPE };
    });
    return {
        wallets: hydratedWallets,
        migrated:
            knownWallets.length !== wallets.length ||
            hydratedWallets.some((wallet, index) => wallet !== knownWallets[index]),
    };
}

/**
 * Refuses when the stored list does not parse. `readWallets` reads that as an empty list, which
 * is right for showing one, but a decision about what no account owns must not take a list it
 * could not read for a phone with no accounts.
 */
export async function assertWalletListReads(): Promise<void> {
    const raw = await AsyncStorage.getItem(WALLETS_KEY);
    if (raw) JSON.parse(raw);
}

/** The list on this network: the stored rows, as the session sees them, and the session's own. */
export async function getWallets(): Promise<StoredWallet[]> {
    const stored = await getDurableWallets();
    if (sessions.size === 0) return stored;
    return [...stored.map(overlaid), ...sessionRows().map(row => ({ ...row }))];
}

/** The stored list alone: what a backup carries and what outlives every session. */
export async function getDurableWallets(): Promise<StoredWallet[]> {
    const { wallets, migrated } = await readWallets();
    if (migrated) {
        // Written back as a change of its own, read again in turn, so it can never put
        // back a list a change in flight has already replaced.
        await changeList(async () => {
            const current = await readWallets();
            if (current.migrated) {
                await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(current.wallets));
            }
        }).catch(() => {
            // The parsed registry remains valid even if best-effort migration persistence fails.
        });
    }
    return wallets;
}

export async function getActiveWalletId(): Promise<string | null> {
    return AsyncStorage.getItem(ACTIVE_WALLET_KEY);
}

export async function setActiveWalletId(id: string): Promise<void> {
    await AsyncStorage.setItem(ACTIVE_WALLET_KEY, id);
}

export async function clearActiveWalletId(): Promise<void> {
    await AsyncStorage.removeItem(ACTIVE_WALLET_KEY);
}

export function addWallet(
    wallet: StoredWallet,
    options: { readonly scope?: NetworkCacheScope } = {}
): Promise<void> {
    return changeList(async () => {
        const { wallets } = await readWallets();
        const session = sessionFor(options.scope);
        // Hard fail — callers must check for duplicates before calling addWallet.
        // A silent return here would let in-memory state diverge from persisted state.
        // The same key under another spelling is the same account.
        if ([...wallets, ...sessionRows()].some(w => isSameAccount(w.address, wallet.address))) {
            throw new Error(`Wallet with address ${wallet.address} already exists.`);
        }
        if (
            wallet.signer !== undefined &&
            (wallet.source !== 'viewonly' ||
                !isValidSignerDescriptor(wallet.signer, wallet.address))
        ) {
            throw new Error('Invalid signer descriptor.');
        }
        if (
            wallet.source === 'ledger' &&
            (!isValidLedgerAccountDescriptor(wallet.ledger, wallet.address) ||
                (wallet.cryptoType !== undefined && wallet.cryptoType !== 'ed25519'))
        ) {
            throw new Error('Invalid Ledger account descriptor.');
        }
        if (session) {
            session.rows.push({ ...wallet, ephemeral: true });
            sessionChanged();
            return;
        }
        wallets.push(wallet);
        await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
    });
}

export function removeWallet(id: string): Promise<void> {
    return changeList(async () => {
        const session = sessionOfRow(id);
        if (session) {
            session.rows.splice(
                session.rows.findIndex(row => row.id === id),
                1
            );
            sessionChanged();
            return;
        }
        dropSessionSigner(id);
        const { wallets } = await readWallets();
        const filtered = wallets.filter(w => w.id !== id);
        await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(filtered));

        const activeId = await getActiveWalletId();
        if (activeId === id) {
            await AsyncStorage.removeItem(ACTIVE_WALLET_KEY);
        }
    });
}

export function renameWallet(id: string, label: string): Promise<void> {
    return changeList(async () => {
        const row = sessionOfRow(id)?.rows.find(entry => entry.id === id);
        if (row) {
            row.label = label;
            sessionChanged();
            return;
        }
        const { wallets } = await readWallets();
        const wallet = wallets.find(w => w.id === id);
        if (wallet) {
            wallet.label = label;
            await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
        }
    });
}

/** Writes the flag as `true` or removes the key: an absent key is the only "shown". */
export function setHiddenFromPortfolio(id: string, hidden: boolean): Promise<void> {
    return changeList(async () => {
        const row = sessionOfRow(id)?.rows.find(entry => entry.id === id);
        if (row) {
            if (hidden) row.hiddenFromPortfolio = true;
            else delete row.hiddenFromPortfolio;
            sessionChanged();
            return;
        }
        const { wallets } = await readWallets();
        const wallet = wallets.find(w => w.id === id);
        if (!wallet) return;
        if (hidden) wallet.hiddenFromPortfolio = true;
        else delete wallet.hiddenFromPortfolio;
        await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
    });
}

/**
 * Records the device a Ledger account connected through: its id, model and names, and
 * nothing else — the key, the address and the path stay as imported. The new record must
 * pass the same check as at import. Null when there is nothing to write: the account is
 * gone or not a Ledger one, the device is the one already recorded, or the record would
 * not pass.
 */
export function updateLedgerDevice(
    id: string,
    device: LedgerDeviceFields
): Promise<StoredWallet | null> {
    return changeList(async () => {
        const { wallets } = await readWallets();
        const wallet = wallets.find(w => w.id === id);
        if (wallet?.source !== 'ledger' || !wallet.ledger) return null;
        const current = wallet.ledger;
        if (LEDGER_DEVICE_FIELDS.every(field => current[field] === device[field])) return null;
        const next = { ...current };
        for (const field of LEDGER_DEVICE_FIELDS) delete next[field];
        Object.assign(next, device);
        if (!isValidLedgerAccountDescriptor(next, wallet.address)) return null;
        wallet.ledger = next;
        await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
        return wallet;
    });
}

/**
 * A watched address gains its Ledger, in place — the one way an existing account becomes a
 * Ledger account (`updateWallet` refuses any change into or out of `ledger`). The descriptor
 * must pass the same check as at import, for `address`: the account's own address as the
 * Ledger record encodes it, which replaces however the watched one was typed. Null when the
 * account is gone, no longer watched, or another account.
 */
export function upgradeWatchedToLedger(
    id: string,
    address: string,
    ledger: LedgerAccountDescriptor,
    label: string
): Promise<StoredWallet | null> {
    return changeList(async () => {
        const { wallets } = await readWallets();
        const pending = sessionOfRow(id)?.rows.find(row => row.id === id);
        const found = pending ?? wallets.find(w => w.id === id);
        if (found?.source !== 'viewonly' || !isSameAccount(found.address, address)) return null;
        if (!isValidLedgerAccountDescriptor(ledger, address)) {
            throw new Error('Invalid Ledger account descriptor.');
        }
        // A session's row gaining its Ledger is kept from then on, as any Ledger account is.
        const wallet = pending ? withoutSessionMark(pending) : found;
        if (pending) wallets.push(wallet);
        leaveWatched(wallet);
        wallet.source = 'ledger';
        wallet.address = address;
        wallet.ledger = { ...ledger };
        wallet.label = label;
        await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
        if (pending) takeSessionRow(id);
        dropSessionSigner(id);
        return wallet;
    });
}

/**
 * A watched address gaining its definition, in place: the row keeps its id, name and place, and
 * now says what signs for it. Only a plain watched row of the same account takes one — never a
 * row with a key, never one that already carries a valid descriptor — except that a `delegated`
 * row, which says only that a route reaches it, takes a definition the address proves (a
 * multisig, a pure proxy). Null when there is none.
 */
export function attachSignerToWatched(
    address: string,
    signer: StoredSignerDescriptor,
    options: { readonly scope?: NetworkCacheScope } = {}
): Promise<StoredWallet | null> {
    return changeList(async () => {
        const session = sessionFor(options.scope);
        if (session) return attachInSession(session, address, signer);
        const { wallets } = await readWallets();
        const stored = wallets.find(w => isSameAccount(w.address, address));
        // A session's own row taking a definition kept for good (a multisig) is kept too.
        const pending = stored
            ? undefined
            : sessionRows().find(row => isSameAccount(row.address, address));
        const wallet = stored ?? (pending ? { ...pending } : undefined);
        // Judged as the session sees it: what a session proved of a stored row (a pure) is not
        // written over from here.
        if (!takesSigner(stored ? overlaid(stored) : wallet, signer) || !wallet) return null;
        wallet.signer = signer;
        if (pending) {
            delete wallet.ephemeral;
            wallets.push(wallet);
        }
        await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
        // Once stored: what a session held or gave the row gives way to what is kept for good.
        if (pending) takeSessionRow(pending.id);
        dropSessionSigner(wallet.id);
        return wallet;
    });
}

/**
 * `attachSignerToWatched`'s rule: a plain watched row of the account, or one whose descriptor the
 * definition replaces. Throws on a descriptor the address does not prove.
 */
function takesSigner(
    wallet: StoredWallet | undefined,
    signer: StoredSignerDescriptor
): wallet is StoredWallet {
    // Any descriptor already there stays: one this build reads is kept, and one a later
    // build wrote (a higher `v`) is that build's, never written over. One with no version at
    // all came from an earlier, unversioned build — `{ kind: 'pure' }`, a multisig without
    // `v` — which reads as a plain watched address; the definition the address proves
    // replaces it, as it replaces a route's `delegated`.
    const unversioned =
        wallet?.signer !== undefined && typeof (wallet.signer as { v?: unknown }).v !== 'number';
    const upgrade =
        wallet?.signer !== undefined &&
        (unversioned ||
            (signerDescriptorOf(wallet)?.kind === 'delegated' && signer.kind !== 'delegated'));
    if (wallet?.source !== 'viewonly' || (wallet.signer !== undefined && !upgrade)) return false;
    if (!isValidSignerDescriptor(signer, wallet.address)) {
        throw new Error('Invalid signer descriptor.');
    }
    return true;
}

/**
 * The same, for a memory-only session: its own row takes the descriptor; a stored row takes it in
 * the session only, the list on disk left as it is.
 */
async function attachInSession(
    session: SessionList,
    address: string,
    signer: StoredSignerDescriptor
): Promise<StoredWallet | null> {
    const own = session.rows.find(row => isSameAccount(row.address, address));
    if (own) {
        if (!takesSigner(own, signer)) return null;
        own.signer = signer;
        sessionChanged();
        return { ...own };
    }
    const stored = (await readWallets()).wallets.find(w => isSameAccount(w.address, address));
    const seen = stored ? overlaid(stored) : undefined;
    if (!takesSigner(seen, signer)) return null;
    session.signers.set(seen.id, signer);
    sessionChanged();
    return { ...seen, signer };
}

/** A session's row as it is stored: without its mark. */
function withoutSessionMark(row: StoredWallet): StoredWallet {
    const { ephemeral: _ephemeral, ...stored } = row;
    return stored;
}

/**
 * A session's watched row kept for good — a restore or a watch of its address here: stored
 * under the identity given (a file's: its id, creation time and pin; else the row's own) and
 * the name given, as a plain watched row. What the session proved of it (a route's `delegated`)
 * stays that session's, in memory, as a stored row's would. Null when it is no longer a session's
 * watched row, or its address is stored meanwhile.
 */
export function keepSessionRow(
    id: string,
    kept: {
        readonly id: string;
        readonly createdAt: string;
        readonly pinned?: false;
        readonly label: string;
    }
): Promise<StoredWallet | null> {
    return changeList(async () => {
        const session = sessionOfRow(id);
        const row = session?.rows.find(entry => entry.id === id);
        if (!session || row?.source !== 'viewonly') return null;
        const { wallets } = await readWallets();
        if (wallets.some(w => isSameAccount(w.address, row.address))) return null;
        const { signer, pinned: _pinned, ...plain } = withoutSessionMark(row);
        const stored: StoredWallet = {
            ...plain,
            id: kept.id,
            createdAt: kept.createdAt,
            label: kept.label,
            ...(kept.pinned === false ? { pinned: false } : {}),
        };
        wallets.push(stored);
        await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
        takeSessionRow(id);
        const proven = signer && isValidSignerDescriptor(signer, row.address) ? signer : null;
        if (proven) session.signers.set(stored.id, proven);
        sessionChanged();
        return proven ? { ...stored, signer: proven } : { ...stored };
    });
}

/** A session's row let go of, once it is stored. */
function takeSessionRow(id: string): void {
    const session = sessionOfRow(id);
    if (!session) return;
    session.rows.splice(
        session.rows.findIndex(row => row.id === id),
        1
    );
    sessionChanged();
}

export function updateWallet(
    id: string,
    /** `address` only respells the same account (another ss58 prefix), never moves the row. */
    patch: Partial<Pick<StoredWallet, 'label' | 'source' | 'cryptoType' | 'address' | 'pinned'>>
): Promise<void> {
    return changeList(async () => {
        const { wallets } = await readWallets();
        const leavesWatched = patch.source !== undefined && patch.source !== 'viewonly';
        const sessionRow = sessionOfRow(id)?.rows.find(entry => entry.id === id);
        const wallet = sessionRow ? { ...sessionRow } : wallets.find(w => w.id === id);
        if (!wallet) return;
        if (
            patch.source !== undefined &&
            patch.source !== wallet.source &&
            (patch.source === 'ledger' || wallet.source === 'ledger')
        ) {
            throw new Error('Ledger accounts cannot change wallet source.');
        }
        if (
            wallet.source === 'ledger' &&
            (((patch.source === 'ledger' || patch.cryptoType !== undefined) &&
                !isValidLedgerAccountDescriptor(wallet.ledger, wallet.address)) ||
                (patch.cryptoType !== undefined && patch.cryptoType !== 'ed25519'))
        ) {
            throw new Error('Invalid Ledger account descriptor.');
        }
        if (patch.address !== undefined && !isSameAccount(wallet.address, patch.address)) {
            throw new Error('A wallet keeps its account.');
        }
        if (leavesWatched) leaveWatched(wallet);
        if (patch.label !== undefined) wallet.label = patch.label;
        if (patch.source !== undefined) wallet.source = patch.source;
        if (patch.cryptoType !== undefined) wallet.cryptoType = patch.cryptoType;
        if (patch.address !== undefined) wallet.address = patch.address;
        if (patch.pinned === false) wallet.pinned = false;
        if (sessionRow && !leavesWatched) {
            Object.assign(sessionRow, wallet);
            sessionChanged();
            return;
        }
        // A key imported over a session's row is kept from then on, as any key is; what a
        // session gave a stored row goes with the watching.
        if (sessionRow) wallets.push(withoutSessionMark(wallet));
        await AsyncStorage.setItem(WALLETS_KEY, JSON.stringify(wallets));
        if (sessionRow) takeSessionRow(id);
        if (leavesWatched) dropSessionSigner(id);
    });
}
