import {
    accountFilterChips,
    accountFilterTags,
    accountsOnPhone,
    filterAccounts,
    filterAccountsByKinds,
    sortAccountsByLabel,
} from '@/src/lib/account-list';
import type { BadgeKind } from '@/src/theme';
import type { StoredWallet } from '@/src/types/wallet';

const wallet = (label: string, address: string): StoredWallet => ({
    id: address,
    label,
    source: 'viewonly',
    address,
    createdAt: '2026-08-20T00:00:00.000Z',
});

describe('sortAccountsByLabel', () => {
    it('orders by label regardless of case', () => {
        const sorted = sortAccountsByLabel([
            wallet('zeta', '5A'),
            wallet('Alpha', '5B'),
            wallet('beta', '5C'),
        ]);
        expect(sorted.map(item => item.label)).toEqual(['Alpha', 'beta', 'zeta']);
    });

    it('sorts embedded numbers naturally', () => {
        const sorted = sortAccountsByLabel([wallet('Wallet 10', '5A'), wallet('Wallet 2', '5B')]);
        expect(sorted.map(item => item.label)).toEqual(['Wallet 2', 'Wallet 10']);
    });

    it('breaks ties on address so equal labels keep a stable order', () => {
        const sorted = sortAccountsByLabel([
            wallet('Watch wallet', '5C'),
            wallet('Watch wallet', '5A'),
            wallet('Watch wallet', '5B'),
        ]);
        expect(sorted.map(item => item.address)).toEqual(['5A', '5B', '5C']);
    });

    it('does not mutate the input', () => {
        const input = [wallet('zeta', '5A'), wallet('alpha', '5B')];
        sortAccountsByLabel(input);
        expect(input.map(item => item.label)).toEqual(['zeta', 'alpha']);
    });
});

describe('accountsOnPhone', () => {
    it('adds the stored rows the network in view does not show, each row once', () => {
        const shown = [
            wallet('Main', '5A'),
            { ...wallet('Session', '5S'), ephemeral: true as const },
        ];
        const stored = [wallet('Main', '5A'), wallet('Pure elsewhere', '5P')];
        expect(accountsOnPhone(shown, stored).map(item => item.id)).toEqual(['5A', '5S', '5P']);
    });

    it('keeps the shown row where a stored one has its id', () => {
        const shown = [{ ...wallet('Main', '5A'), label: 'Main (overlay)' }];
        expect(accountsOnPhone(shown, [wallet('Main', '5A')])).toEqual(shown);
    });
});

describe('filterAccounts', () => {
    const wallets = [
        wallet('Treasury', '5HiFDVNX4ivCJFt9RvgRCtQKmAPgAXGX8BRgX3XKqfY9fFve'),
        wallet('Cold storage', '5FdwvGkJNqbvfVZtwf1rcUKJ4gdNrjWCZUYe87o2zVgTxkS4'),
    ];

    it('keeps everything for a blank query', () => {
        expect(filterAccounts(wallets, '')).toHaveLength(2);
        expect(filterAccounts(wallets, '   ')).toHaveLength(2);
    });

    it('matches on label, ignoring case', () => {
        expect(filterAccounts(wallets, 'treas').map(item => item.label)).toEqual(['Treasury']);
        expect(filterAccounts(wallets, 'STORAGE').map(item => item.label)).toEqual([
            'Cold storage',
        ]);
    });

    it('matches on address', () => {
        expect(filterAccounts(wallets, '5Fdwv').map(item => item.label)).toEqual(['Cold storage']);
    });

    it('returns nothing when there is no match', () => {
        expect(filterAccounts(wallets, 'nope')).toEqual([]);
    });
});

describe('the filter by kind', () => {
    const mark = { type: 'Any', count: 1 };

    it('tags an account by its kind, and Proxy where it is the real of relations', () => {
        expect(accountFilterTags(null, null)).toEqual([]);
        expect(accountFilterTags(null, mark)).toEqual(['proxy']);
        expect(accountFilterTags('multisig', mark)).toEqual(['multisig', 'proxy']);
        expect(accountFilterTags('ledger', mark)).toEqual(['ledger', 'proxy']);
        expect(accountFilterTags('watch', mark)).toEqual(['watch', 'proxy']);
        expect(accountFilterTags('dev', null)).toEqual(['dev']);
    });

    it('never tags a pure as a Proxy: its mark names its controllers', () => {
        expect(accountFilterTags('pure', mark)).toEqual(['pure']);
    });

    const tags: Record<string, readonly BadgeKind[]> = {
        '5K': [],
        '5L': ['ledger'],
        '5W': ['watch', 'proxy'],
        '5P': ['pure'],
        '5D': ['dev'],
        '5V': ['watch'],
    };
    const tagsOf = (item: StoredWallet) => tags[item.address] ?? [];
    const list = Object.keys(tags).map(address => wallet(address, address));

    it('counts each kind the list holds, in filter order, and none it does not', () => {
        expect(accountFilterChips(list, tagsOf)).toEqual([
            { kind: 'pure', count: 1 },
            { kind: 'proxy', count: 1 },
            { kind: 'ledger', count: 1 },
            { kind: 'watch', count: 2 },
            { kind: 'dev', count: 1 },
        ]);
        expect(accountFilterChips([wallet('5K', '5K')], tagsOf)).toEqual([]);
    });

    it('keeps everything when no kind is chosen', () => {
        expect(filterAccountsByKinds(list, new Set(), tagsOf)).toBe(list);
    });

    it('keeps an account under any chosen kind', () => {
        const kept = filterAccountsByKinds(list, new Set<BadgeKind>(['ledger', 'proxy']), tagsOf);
        expect(kept.map(item => item.address)).toEqual(['5L', '5W']);
        expect(
            filterAccountsByKinds(list, new Set<BadgeKind>(['watch']), tagsOf).map(
                item => item.address
            )
        ).toEqual(['5W', '5V']);
    });

    it('never keeps a plain key under a kind', () => {
        expect(
            filterAccountsByKinds(list, new Set<BadgeKind>(ACCOUNT_KINDS), tagsOf).map(
                item => item.address
            )
        ).not.toContain('5K');
    });
});

const ACCOUNT_KINDS: BadgeKind[] = ['pure', 'proxy', 'multisig', 'ledger', 'watch', 'dev'];
