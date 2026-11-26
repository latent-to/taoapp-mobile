/**
 * Dev accounts: Alice, Bob, Charlie, Dave and Eve — the well-known accounts of every Substrate
 * development chain, lent by Developer mode on a chain verified not to be Finney's
 * (`devAccountsShown` in `src/backendless`). As in the browser extension, each is the public
 * development phrase hard-derived at its name, so anyone can spend what is sent to it.
 *
 * Only which of them are switched on is stored, by name. A key is derived in memory the first
 * time its account needs it and zero-filled the moment the account stops being shown — while
 * the chain is being verified too, though the account is not let go then. A dev
 * account is never written to the wallet store: it is not in a backup, and no restore makes
 * one. It carries its definition's name, not one from `resolveAccountLabel`.
 */
import { useEffect, useState } from 'react';
import {
    encodeAddress,
    keyExtractPath,
    keyFromPath,
    sr25519PairFromSeed,
} from '@polkadot/util-crypto';
import type { DerivedKeypair } from '@/src/lib/account-secret';
import { BITTENSOR_SS58_PREFIX, isSameAccount } from '@/src/lib/address-format';
import { miniSecretFromMnemonic } from '@/src/lib/mnemonic-seed';
import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';
import type { StoredWallet } from '@/src/types/wallet';

/** The development phrase every Substrate tool ships with; public by design. */
export const DEV_MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';

/** In the extension's order. The label is the account's name and its hard junction: `//Alice`. */
export const DEV_ACCOUNTS = [
    { name: 'alice', label: 'Alice' },
    { name: 'bob', label: 'Bob' },
    { name: 'charlie', label: 'Charlie' },
    { name: 'dave', label: 'Dave' },
    { name: 'eve', label: 'Eve' },
] as const;

export type DevAccountName = (typeof DEV_ACCOUNTS)[number]['name'];

const STORAGE_KEY = 'dev_accounts_v1';
const ID_PREFIX = 'dev-';
/** The extension's date for these accounts: they were never created, only derived. */
const CREATED_AT = '2024-01-01T00:00:00.000Z';

const labelOf = (name: DevAccountName) =>
    DEV_ACCOUNTS.find(account => account.name === name)!.label;

export function devAccountId(name: DevAccountName): string {
    return `${ID_PREFIX}${name}`;
}

/** The account's sr25519 pair. The caller owns `secretKey` and wipes it. */
export function deriveDevKeypair(name: DevAccountName): DerivedKeypair {
    const seed = miniSecretFromMnemonic(DEV_MNEMONIC);
    const root = sr25519PairFromSeed(seed);
    seed.fill(0);
    try {
        const { publicKey, secretKey } = keyFromPath(
            root,
            keyExtractPath(`//${labelOf(name)}`).path,
            'sr25519'
        );
        return { publicKey, secretKey };
    } finally {
        root.secretKey.fill(0);
    }
}

const addresses = new Map<DevAccountName, string>();

/** Public, so worked out once and kept. */
export function devAccountAddress(name: DevAccountName): string {
    let address = addresses.get(name);
    if (address === undefined) {
        const { publicKey, secretKey } = deriveDevKeypair(name);
        secretKey.fill(0);
        address = encodeAddress(publicKey, BITTENSOR_SS58_PREFIX);
        addresses.set(name, address);
    }
    return address;
}

/** The names a list holds, in the definition's order; anything else is dropped. */
function knownNames(names: readonly unknown[]): DevAccountName[] {
    return DEV_ACCOUNTS.map(account => account.name).filter(name => names.includes(name));
}

/** Which dev accounts are switched on — their names, nothing else. */
export const enabledDevAccountsStore = createPreferenceStore<readonly DevAccountName[]>({
    read: async () => {
        // A failed read is said as one (`hasReadError`), never as every switch off.
        const stored = await getData<unknown>(STORAGE_KEY, undefined, { throwOnError: true });
        return Array.isArray(stored) ? knownNames(stored) : null;
    },
    write: names => storeData(STORAGE_KEY, names),
    fallback: [],
});

/**
 * Whether a dev account of this address is switched on: its proxy records stay with it. Switches
 * that did not read count as on — what is kept never goes on a guess.
 */
export async function devAccountKeeps(address: string): Promise<boolean> {
    const enabled = await enabledDevAccountsStore.load();
    if (enabledDevAccountsStore.hasReadError()) return true;
    return enabled.some(name => isSameAccount(devAccountAddress(name), address));
}

/**
 * The addresses of the dev accounts switched on, whatever is shown right now: shown is empty on
 * Finney and for a moment on every network switch. Refuses when the switches did not read, so
 * nothing is judged ownerless on a guess.
 */
export async function switchedOnDevAddresses(): Promise<string[]> {
    const enabled = await enabledDevAccountsStore.load();
    if (enabledDevAccountsStore.hasReadError()) {
        throw new Error('The dev account switches could not be read');
    }
    return enabled.map(devAccountAddress);
}

/** The names with one switched on or off. */
export function withDevAccount(
    enabled: readonly DevAccountName[],
    name: DevAccountName,
    on: boolean
): DevAccountName[] {
    return knownNames(on ? [...enabled, name] : enabled.filter(candidate => candidate !== name));
}

/** Listed, with a key on demand. */
let shown: readonly StoredWallet[] = [];
/**
 * Not let go: the shown ones, and while the verdict is pending (`devAccountsVerdict`) the ones
 * switched on — out of the list and keyless, but not left as a hidden account is. Null until
 * the switches have been read: nothing may act on a dev account's absence before then.
 */
let held: readonly StoredWallet[] | null = null;
const keys = new Map<DevAccountName, DerivedKeypair>();
const shownListeners = new Set<() => void>();
const heldListeners = new Set<() => void>();

function wipeKey(name: DevAccountName): void {
    const key = keys.get(name);
    if (!key) return;
    key.secretKey.fill(0);
    key.publicKey.fill(0);
    keys.delete(name);
}

const sameAccounts = (a: readonly StoredWallet[] | null, b: readonly StoredWallet[] | null) =>
    a === null || b === null
        ? a === b
        : a.length === b.length && a.every((wallet, i) => wallet.id === b[i].id);

function accountsOf(names: readonly DevAccountName[]): readonly StoredWallet[] {
    return knownNames(names).map(name => ({
        id: devAccountId(name),
        label: labelOf(name),
        source: 'dev',
        address: devAccountAddress(name),
        createdAt: CREATED_AT,
        cryptoType: 'sr25519',
    }));
}

/**
 * The key of every account not shown is zero-filled here, before anyone hears of the change;
 * each list's listeners hear once, and only when it changed.
 */
function publish(
    nextShown: readonly StoredWallet[],
    nextHeld: readonly StoredWallet[] | null
): void {
    for (const name of [...keys.keys()]) {
        if (!nextShown.some(wallet => wallet.id === devAccountId(name))) wipeKey(name);
    }
    const shownChanged = !sameAccounts(shown, nextShown);
    const heldChanged = !sameAccounts(held, nextHeld);
    if (shownChanged) shown = nextShown;
    if (heldChanged) held = nextHeld;
    if (shownChanged) shownListeners.forEach(listener => listener());
    if (heldChanged) heldListeners.forEach(listener => listener());
}

/**
 * A verdict: which dev accounts are shown — none while they are hidden. They are also all that
 * is held; one left out is let go.
 */
export function showDevAccounts(names: readonly DevAccountName[]): void {
    const next = accountsOf(names);
    publish(next, next);
}

/**
 * No verdict yet: nothing is shown and no key is kept, but the accounts switched on are held
 * until a verdict says which are shown — or, while the switches are not read, null: unknown.
 */
export function awaitDevAccountsVerdict(switchedOn: readonly DevAccountName[] | null): void {
    publish([], switchedOn === null ? null : accountsOf(switchedOn));
}

export function getShownDevAccounts(): readonly StoredWallet[] {
    return shown;
}

export function subscribeShownDevAccounts(listener: () => void): () => void {
    shownListeners.add(listener);
    return () => {
        shownListeners.delete(listener);
    };
}

export function getHeldDevAccounts(): readonly StoredWallet[] | null {
    return held;
}

export function subscribeHeldDevAccounts(listener: () => void): () => void {
    heldListeners.add(listener);
    return () => {
        heldListeners.delete(listener);
    };
}

function useLive<T>(get: () => T, subscribe: (listener: () => void) => () => void): T {
    const [current, setCurrent] = useState(get);
    useEffect(() => {
        const update = () => setCurrent(get());
        update();
        return subscribe(update);
    }, [get, subscribe]);
    return current;
}

/** The shown dev accounts, live. */
export function useShownDevAccounts(): readonly StoredWallet[] {
    return useLive(getShownDevAccounts, subscribeShownDevAccounts);
}

/** The held dev accounts, live; null while unknown. */
export function useHeldDevAccounts(): readonly StoredWallet[] | null {
    return useLive(getHeldDevAccounts, subscribeHeldDevAccounts);
}

/** The dev account an id names; null for any other id. */
export function devAccountNameOf(walletId: string): DevAccountName | null {
    return DEV_ACCOUNTS.find(account => devAccountId(account.name) === walletId)?.name ?? null;
}

function shownName(walletId: string): DevAccountName | null {
    if (!shown.some(wallet => wallet.id === walletId)) return null;
    return devAccountNameOf(walletId);
}

/** A shown dev account's address; null for any other id. */
export function shownDevAccountAddress(walletId: string): string | null {
    return shown.find(wallet => wallet.id === walletId)?.address ?? null;
}

/**
 * A copy of a shown dev account's key pair, derived the first time it is asked for; null for
 * any other id, a hidden dev account included. The caller wipes the copy.
 */
export function shownDevAccountKeypair(walletId: string): DerivedKeypair | null {
    const name = shownName(walletId);
    if (name === null) return null;
    let key = keys.get(name);
    if (!key) {
        key = deriveDevKeypair(name);
        keys.set(name, key);
    }
    return { publicKey: key.publicKey.slice(), secretKey: key.secretKey.slice() };
}

/** The stored accounts, then the dev accounts given not already among them (watched, say). */
export function withShownDevAccounts(
    stored: StoredWallet[],
    dev: readonly StoredWallet[]
): StoredWallet[] {
    const lent = dev.filter(
        account => !stored.some(wallet => isSameAccount(wallet.address, account.address))
    );
    return lent.length === 0 ? stored : [...stored, ...lent];
}

/**
 * Where the app goes when its active account is a dev account gone from the list: a stored
 * account at the same address (one restored or imported in its place), else the account it was
 * on before (the stored selection — a dev account is never stored as one), else the first
 * stored account, else none.
 */
export function accountAfterDevAccount(
    stored: readonly StoredWallet[],
    devAddress: string,
    storedActiveId: string | null
): StoredWallet | null {
    return (
        stored.find(wallet => isSameAccount(wallet.address, devAddress)) ??
        stored.find(wallet => wallet.id === storedActiveId) ??
        stored[0] ??
        null
    );
}
