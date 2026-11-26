import type { ProxyMark } from '@/src/lib/proxy-relationships';
import { matchesQuery } from '@/src/lib/text-search';
import type { BadgeKind } from '@/src/theme';
import type { StoredWallet } from '@/src/types/wallet';

// One collation for every phone and for the tests alike: the phone's own language never
// reorders the list (`localeCompare` with no locale follows it).
const LABEL_ORDER = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
// Equal labels part by address, every letter's case counted, as one fixed order too.
const ADDRESS_ORDER = new Intl.Collator('en');

/**
 * Accounts ordered by label for every account list (switcher sheet and the
 * Accounts manager), so the same wallet sits in the same place everywhere.
 * Case-insensitive, digit-aware ("Wallet 2" before "Wallet 10"); equal labels
 * fall back to address so the order stays stable across renders.
 */
export function compareAccountsByLabel(
    a: { label: string; address: string },
    b: { label: string; address: string }
): number {
    return LABEL_ORDER.compare(a.label, b.label) || ADDRESS_ORDER.compare(a.address, b.address);
}

export function sortAccountsByLabel(wallets: StoredWallet[]): StoredWallet[] {
    return [...wallets].sort(compareAccountsByLabel);
}

/** Case-insensitive match on label or address; a blank query keeps everything. */
export function filterAccounts(wallets: StoredWallet[], query: string): StoredWallet[] {
    if (!query.trim()) return wallets;
    return wallets.filter(wallet => matchesQuery(query, wallet.label, wallet.address));
}

/** The kinds a list of accounts is filtered by, in the extension's order and ours last. */
export const ACCOUNT_FILTER_ORDER: readonly BadgeKind[] = [
    'pure',
    'proxy',
    'multisig',
    'ledger',
    'watch',
    'dev',
];

/**
 * What a filter calls each kind: the kind, not the account (a badge says `Pure proxy`,
 * `Ledger: Nano X`), as the extension's chips do.
 */
export const ACCOUNT_FILTER_WORDS: Record<BadgeKind, string> = {
    pure: 'Pure',
    proxy: 'Proxy',
    multisig: 'Multisig',
    ledger: 'Ledger',
    watch: 'Watch',
    dev: 'Dev',
    // No phone row wears it: the kind of a QR signer kept from a backup (`keptBadgeOf`).
    vault: 'QR signer',
};

/** What a filter by kind reads of an account: its tags. */
export type AccountFilterTagsOf = (wallet: StoredWallet) => readonly BadgeKind[];

/**
 * The kinds an account is filtered under: its badge's kind, and Proxy where it is the real of
 * relations — never on a pure, whose mark names its controllers (the badge draws none either).
 * A plain key on this phone has none.
 */
export function accountFilterTags(
    kind: BadgeKind | null,
    proxyMark: ProxyMark | null
): BadgeKind[] {
    const tags: BadgeKind[] = kind ? [kind] : [];
    if (proxyMark && kind !== 'pure') tags.push('proxy');
    return tags;
}

/** The kinds a list holds, each with how many of its accounts it names, in filter order. */
export function accountFilterChips(
    wallets: readonly StoredWallet[],
    tagsOf: AccountFilterTagsOf
): { kind: BadgeKind; count: number }[] {
    const counts = new Map<BadgeKind, number>();
    for (const wallet of wallets) {
        for (const tag of tagsOf(wallet)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return ACCOUNT_FILTER_ORDER.flatMap(kind => {
        const count = counts.get(kind) ?? 0;
        return count > 0 ? [{ kind, count }] : [];
    });
}

/** The accounts under any chosen kind; none chosen keeps everything. */
export function filterAccountsByKinds(
    wallets: StoredWallet[],
    chosen: ReadonlySet<BadgeKind>,
    tagsOf: AccountFilterTagsOf
): StoredWallet[] {
    if (chosen.size === 0) return wallets;
    return wallets.filter(wallet => tagsOf(wallet).some(tag => chosen.has(tag)));
}

/**
 * Every account on this phone, for a duplicate check: the rows the network in view shows and the
 * stored ones it does not (a pure proxy of another network). Each row once.
 */
export function accountsOnPhone(
    shown: readonly StoredWallet[],
    stored: readonly StoredWallet[]
): StoredWallet[] {
    const ids = new Set(shown.map(wallet => wallet.id));
    return [...shown, ...stored.filter(wallet => !ids.has(wallet.id))];
}
