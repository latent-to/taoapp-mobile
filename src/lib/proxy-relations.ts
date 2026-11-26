/**
 * Proxy and multisig state as the chain holds it, read on one pinned block.
 *
 * Relations are chain facts, never the wallet's: these readers are called right before a route
 * is shown or signed, every read in one call on the same block, so what is checked is one state
 * of the chain and not a mix of two. Accounts are named by their 32-byte public key in lowercase
 * hex — the same form the structural call reader gives — whatever spelling they were asked by.
 *
 * Pure apart from the reader it is handed; values are decoded by the runtime's own metadata.
 */
import { hexToU8a, isHex, u8aToHex } from '@polkadot/util';
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto';
import { Binary } from '@polkadot-api/substrate-bindings';
import { accountKeyOf } from './address-format';
import { coldkeySwapKeys, coldkeySwapStateOf, type ColdkeySwapState } from './chain-guards';
import type { SubtensorStorageCodec } from './subtensor-storage-codec';

/** Reads pinned to `blockHash`; built by the client for one block and dropped after. */
export interface PinnedStateReader {
    /** The verified chain the block belongs to. */
    readonly genesisHash: string;
    readonly blockHash: string;
    /** That block's height: what an announcement's maturity is counted against. */
    readonly blockNumber: number;
    /** The runtime of that block, the one `storage` decodes by. */
    readonly specVersion: number;
    readonly storage: SubtensorStorageCodec;
    /**
     * Values of these keys at the pinned block, every one of them: an absent key maps to null,
     * and an answer that leaves a key out is an error, never read as absent.
     */
    getStorageBatch(keysHex: readonly string[]): Promise<Map<string, string | null>>;
    /** Keys under a prefix at the pinned block, a page at a time. */
    getKeysPaged(prefixHex: string, count: number, startKeyHex: string): Promise<string[]>;
}

/** An account's public key, lowercase hex. */
export type PublicKeyHex = string;

export interface ProxyRelation {
    readonly delegate: PublicKeyHex;
    /** The `ProxyType` name as the runtime spells it (`Staking`, `Any`). */
    readonly proxyType: string;
    /** Blocks an announced call must wait before it can run; 0 for none. */
    readonly delay: number;
}

export interface AccountProxies {
    readonly relations: readonly ProxyRelation[];
    /** Reserved on the account for its proxy list, in rao. */
    readonly depositRao: bigint;
}

export interface ProxyAnnouncement {
    readonly real: PublicKeyHex;
    readonly callHash: string;
    /** The block it was announced at; it matures `delay` blocks later. */
    readonly height: number;
}

export interface DelegateAnnouncements {
    readonly announcements: readonly ProxyAnnouncement[];
    /** Reserved on the delegate for its announcements, in rao. */
    readonly depositRao: bigint;
}

export interface MultisigOperation {
    readonly callHash: string;
    /** Block and extrinsic index of the first approval: every later approval must name it. */
    readonly when: { readonly height: number; readonly index: number };
    readonly depositRao: bigint;
    /** Who opened it and holds the deposit; the only account that can cancel it. */
    readonly depositor: PublicKeyHex;
    readonly approvals: readonly PublicKeyHex[];
}

export interface RouteGuards {
    readonly coldkeySwap: ReadonlyMap<PublicKeyHex, ColdkeySwapState>;
    /** The block safe mode runs until, or null when the chain is not in safe mode. */
    readonly safeModeUntil: number | null;
}

/** An account in any accepted spelling (SS58 or 32-byte hex) as its public key. */
export function publicKeyOf(account: string): PublicKeyHex {
    if (isHex(account) && hexToU8a(account).length === 32) return account.toLowerCase();
    // No address: decoded again, so the decoder's own error is what is thrown.
    return accountKeyOf(account) ?? u8aToHex(decodeAddress(account));
}

const accountOf = (value: unknown, what: string): PublicKeyHex => {
    if (typeof value !== 'string') throw new Error(`${what} is not an account`);
    return publicKeyOf(value);
};

const bigOf = (value: unknown, what: string): bigint => {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
    throw new Error(`${what} is not an integer`);
};

const numberOf = (value: unknown, what: string): number => {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
    throw new Error(`${what} is not a block number`);
};

const hashOf = (value: unknown, what: string): string => {
    if (value instanceof Binary) return value.asHex().toLowerCase();
    throw new Error(`${what} is not a hash`);
};

const variantName = (value: unknown, what: string): string => {
    const variant = value as { type?: unknown };
    if (typeof variant?.type !== 'string') throw new Error(`${what} is not a variant`);
    return variant.type;
};

/** Every key under a prefix at the pinned block, read a page at a time. */
export async function keysUnder(reader: PinnedStateReader, prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let start = prefix;
    for (;;) {
        const page = await reader.getKeysPaged(prefix, KEYS_PAGE, start);
        keys.push(...page);
        if (page.length < KEYS_PAGE) return keys;
        start = page[page.length - 1];
    }
}

/** Whom each of these accounts has made its proxies, and what they hold for it. */
export async function readProxies(
    reader: PinnedStateReader,
    accounts: readonly string[]
): Promise<Map<PublicKeyHex, AccountProxies>> {
    const keys = accounts.map(account => ({
        account: publicKeyOf(account),
        key: reader.storage.key('Proxy', 'Proxies', accountSs58(account)),
    }));
    const values = await reader.getStorageBatch(keys.map(entry => entry.key));
    const out = new Map<PublicKeyHex, AccountProxies>();
    for (const { account, key } of keys) {
        const [list, deposit] = reader.storage.value(
            'Proxy',
            'Proxies',
            values.get(key) ?? null
        ) as [unknown[], unknown];
        out.set(account, {
            relations: list.map((entry, at) => {
                const definition = entry as Record<string, unknown>;
                return {
                    delegate: accountOf(definition.delegate, `proxy[${at}].delegate`),
                    proxyType: variantName(definition.proxy_type, `proxy[${at}].proxy_type`),
                    delay: numberOf(definition.delay, `proxy[${at}].delay`),
                };
            }),
            depositRao: bigOf(deposit, 'proxy deposit'),
        });
    }
    return out;
}

/** What each of these delegates has announced, against any real. */
export async function readAnnouncements(
    reader: PinnedStateReader,
    delegates: readonly string[]
): Promise<Map<PublicKeyHex, DelegateAnnouncements>> {
    const keys = delegates.map(delegate => ({
        delegate: publicKeyOf(delegate),
        key: reader.storage.key('Proxy', 'Announcements', accountSs58(delegate)),
    }));
    const values = await reader.getStorageBatch(keys.map(entry => entry.key));
    const out = new Map<PublicKeyHex, DelegateAnnouncements>();
    for (const { delegate, key } of keys) {
        out.set(
            delegate,
            announcementsOf(reader.storage.value('Proxy', 'Announcements', values.get(key) ?? null))
        );
    }
    return out;
}

/** A delegate's `Proxy.Announcements` value, decoded by the codec of the block it was read at. */
export function announcementsOf(value: unknown): DelegateAnnouncements {
    const [list, deposit] = value as [unknown[], unknown];
    return {
        announcements: list.map((entry, at) => {
            const announcement = entry as Record<string, unknown>;
            return {
                real: accountOf(announcement.real, `announcement[${at}].real`),
                callHash: hashOf(announcement.call_hash, `announcement[${at}].call_hash`),
                height: numberOf(announcement.height, `announcement[${at}].height`),
            };
        }),
        depositRao: bigOf(deposit, 'announcement deposit'),
    };
}

const KEYS_PAGE = 1000;

/** Every operation pending on this multisig: one prefix scan, one batched read. */
export async function readMultisigOperations(
    reader: PinnedStateReader,
    multisig: string
): Promise<MultisigOperation[]> {
    const keys = await keysUnder(
        reader,
        reader.storage.key('Multisig', 'Multisigs', accountSs58(multisig))
    );
    if (keys.length === 0) return [];
    const values = await reader.getStorageBatch(keys);
    return keys.map(key => {
        const [, hash] = reader.storage.keyArgs('Multisig', 'Multisigs', key);
        const raw = values.get(key) ?? null;
        if (raw === null) throw new Error('A pending multisig operation vanished mid-read');
        return multisigOperationOf(
            hashOf(hash, 'multisig call hash'),
            reader.storage.value('Multisig', 'Multisigs', raw)
        );
    });
}

/**
 * One `Multisig.Multisigs` value, decoded by the codec of the block it was read at: the operation
 * open under `callHash`.
 */
export function multisigOperationOf(callHash: string, value: unknown): MultisigOperation {
    const operation = value as Record<string, unknown>;
    const when = operation.when as Record<string, unknown>;
    const approvals = operation.approvals;
    if (!Array.isArray(approvals)) throw new Error('approvals is not a list');
    return {
        callHash,
        when: {
            height: numberOf(when?.height, 'when.height'),
            index: numberOf(when?.index, 'when.index'),
        },
        depositRao: bigOf(operation.deposit, 'multisig deposit'),
        depositor: accountOf(operation.depositor, 'depositor'),
        approvals: approvals.map((approval, at) => accountOf(approval, `approval[${at}]`)),
    };
}

/**
 * Which of these (real, delegate) pairs have the real's consent to pay the delegate's fees
 * (`Proxy.RealPaysFeeConsentV1`), as `real:delegate` keys of public keys.
 */
export async function readRealPaysFeeConsents(
    reader: PinnedStateReader,
    pairs: readonly { readonly real: string; readonly delegate: string }[]
): Promise<Set<string>> {
    const keyed = pairs.map(pair => ({
        id: `${publicKeyOf(pair.real)}:${publicKeyOf(pair.delegate)}`,
        key: reader.storage.key(
            'Proxy',
            'RealPaysFeeConsentV1',
            accountSs58(pair.real),
            accountSs58(pair.delegate)
        ),
    }));
    const values = await reader.getStorageBatch(keyed.map(entry => entry.key));
    return new Set(
        keyed.filter(entry => (values.get(entry.key) ?? null) !== null).map(entry => entry.id)
    );
}

/** An account's balances in rao at the pinned block, as `System.Account` stores them. */
export interface PinnedBalances {
    readonly free: bigint;
    readonly reserved: bigint;
    readonly frozen: bigint;
}

/** Each account's free, reserved and frozen balance at the pinned block; absent reads as zero. */
export async function readAccountBalances(
    reader: PinnedStateReader,
    accounts: readonly string[]
): Promise<Map<PublicKeyHex, PinnedBalances>> {
    const keys = [...new Set(accounts.map(publicKeyOf))].map(account => ({
        account,
        key: reader.storage.key('System', 'Account', accountSs58(account)),
    }));
    const values = await reader.getStorageBatch(keys.map(entry => entry.key));
    const out = new Map<PublicKeyHex, PinnedBalances>();
    for (const { account, key } of keys) {
        const info = reader.storage.value('System', 'Account', values.get(key) ?? null) as {
            data?: Record<string, unknown>;
        };
        out.set(account, {
            free: bigOf(info?.data?.free, 'free balance'),
            reserved: bigOf(info?.data?.reserved, 'reserved balance'),
            frozen: bigOf(info?.data?.frozen, 'frozen balance'),
        });
    }
    return out;
}

/**
 * Each hotkey's owning coldkey at the pinned block, or null when it has none. The chain asks
 * `Owner::try_get`, so only a stored entry is an owner — never the map's default account.
 */
export async function readHotkeyOwners(
    reader: PinnedStateReader,
    hotkeys: readonly string[]
): Promise<Map<PublicKeyHex, PublicKeyHex | null>> {
    const keys = [...new Set(hotkeys.map(publicKeyOf))].map(hotkey => ({
        hotkey,
        key: reader.storage.key('SubtensorModule', 'Owner', accountSs58(hotkey)),
    }));
    const values = await reader.getStorageBatch(keys.map(entry => entry.key));
    const out = new Map<PublicKeyHex, PublicKeyHex | null>();
    for (const { hotkey, key } of keys) {
        const value = values.get(key) ?? null;
        out.set(
            hotkey,
            value === null
                ? null
                : accountOf(reader.storage.value('SubtensorModule', 'Owner', value), 'owner')
        );
    }
    return out;
}

/** The two storage keys of each account's coldkey swap. */
function coldkeySwapEntries(accounts: readonly string[]) {
    return [...new Set(accounts.map(publicKeyOf))].map(account => {
        const bytes = hexToU8a(account);
        return {
            account,
            announcement: coldkeySwapKeys.announcement(bytes),
            dispute: coldkeySwapKeys.dispute(bytes),
        };
    });
}

/** Each account's swap from those keys' values; one whose dispute does not read is left out. */
function coldkeySwapsFrom(
    entries: ReturnType<typeof coldkeySwapEntries>,
    values: ReadonlyMap<string, string | null>
): Map<PublicKeyHex, ColdkeySwapState> {
    const swaps = new Map<PublicKeyHex, ColdkeySwapState>();
    for (const entry of entries) {
        const state = coldkeySwapStateOf(
            values.get(entry.announcement) ?? null,
            values.get(entry.dispute) ?? null
        );
        // A dispute that does not read as a block is left unknown: the route is refused unread.
        if (state !== undefined) swaps.set(entry.account, state);
    }
    return swaps;
}

/** Each account's coldkey swap at the pinned block — no other pallet asked. */
export async function readColdkeySwaps(
    reader: PinnedStateReader,
    accounts: readonly string[]
): Promise<Map<PublicKeyHex, ColdkeySwapState>> {
    const entries = coldkeySwapEntries(accounts);
    const values = await reader.getStorageBatch(
        entries.flatMap(entry => [entry.announcement, entry.dispute])
    );
    return coldkeySwapsFrom(entries, values);
}

/** The guards over every account a route passes through, and safe mode, at the pinned block. */
export async function readRouteGuards(
    reader: PinnedStateReader,
    accounts: readonly string[]
): Promise<RouteGuards> {
    const safeModeKey = reader.storage.key('SafeMode', 'EnteredUntil');
    const swapKeys = coldkeySwapEntries(accounts);
    const values = await reader.getStorageBatch([
        safeModeKey,
        ...swapKeys.flatMap(entry => [entry.announcement, entry.dispute]),
    ]);
    const coldkeySwap = coldkeySwapsFrom(swapKeys, values);
    const until = reader.storage.value('SafeMode', 'EnteredUntil', values.get(safeModeKey) ?? null);
    return {
        coldkeySwap,
        safeModeUntil:
            until === undefined || until === null ? null : numberOf(until, 'EnteredUntil'),
    };
}

/**
 * An account in the SS58 form the storage codec takes for its keys: any spelling goes in as
 * the generic-prefix address, which the codec only reads the 32 bytes back out of.
 */
export function accountSs58(account: string): string {
    return isHex(account) ? encodeAddress(hexToU8a(account), 42) : account;
}
