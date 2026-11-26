import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import {
    MORE_GROUPS,
    MORE_SECTIONS,
    PENDING_DOOR,
    moreDoors,
    visibleSections,
    type MoreSection,
} from '@/src/more/tree';
import type { SettingsContext } from '@/src/settings/schema';
import { ICONS } from '@/src/icons';

const rowsOf = (id: string) => MORE_SECTIONS.find(section => section.id === id)!.rows;
const contextWith = (dappConnect: boolean, directProxyFilters = true): SettingsContext => ({
    capabilities: { ...TAO_NETWORK_PROFILES.finney.capabilities, dappConnect, directProxyFilters },
    platformOS: 'ios',
    networkId: 'finney',
    devAccountsShown: false,
});

/** The hub's destinations need no account; only Connect a site asks the network. */
describe('the More tree', () => {
    it('orders Wallet, Tools and App', () => {
        expect(MORE_SECTIONS.map(section => [section.id, section.title])).toEqual([
            ['wallet', 'Wallet'],
            ['tools', 'Tools'],
            ['app', 'App'],
        ]);
    });

    it('keeps the accounts, their Ledgers, their backups and connecting a site together', () => {
        // Re-pinned 2026-10-09: Coldkey identity left for Tools and Connect a site came in
        // second, after Manage accounts.
        // 2026-10-15: the routed doors sit after Connect a site, before the Ledgers.
        // 2026-10-15: Pending joins them, after Proxies.
        // 2026-10-19: Find my proxies became the Search of Act as another account, and
        // adding a proxy, a pure proxy or a multisig moved to Add account.
        // Branch review (2026-10-21): Proxies left the hub for the account's own actions sheet,
        // as the extension opens an account's proxies from the account.
        // 2026-10-26: Pending left the tiles for its own section heading the hub.
        const [manageAccounts, ...gated] = rowsOf('wallet').slice(0, 2);
        const restOfWallet = rowsOf('wallet').slice(2);
        for (const row of gated) expect(typeof row.visible).toBe('function');
        const plain = gated.map(({ visible: _visible, ...row }) => row);
        expect([manageAccounts, ...plain, ...restOfWallet]).toEqual([
            {
                id: 'manage-accounts',
                title: 'Manage accounts',
                icon: 'accounts',
                testID: 'manage-accounts-door',
                target: { kind: 'root', route: 'Accounts' },
            },
            {
                id: 'connect-site',
                title: 'Connect to site',
                icon: 'scan-qr',
                testID: 'connect-site-door',
                target: { kind: 'root', route: 'ConnectSite' },
            },
            {
                id: 'ledger',
                title: 'Ledger devices',
                icon: 'ledger',
                testID: 'ledger-door',
                target: { kind: 'root', route: 'SettingsPage', params: { page: 'Ledger' } },
            },
            {
                id: 'backup-restore',
                title: 'Backup & Restore',
                icon: 'restore',
                testID: 'backup-restore-door',
                target: { kind: 'root', route: 'SettingsPage', params: { page: 'BackupRestore' } },
            },
            {
                id: 'activity',
                title: 'Activity',
                icon: 'activity',
                testID: 'activity-door',
                target: { kind: 'root', route: 'Activity' },
            },
        ]);
        expect(MORE_SECTIONS.every(section => !('shown' in section))).toBe(true);
    });

    it('shows Connect a site only where sites can connect', () => {
        const connectSite = rowsOf('wallet').find(row => row.id === 'connect-site')!;
        expect(connectSite.visible?.(contextWith(true))).toBe(true);
        expect(connectSite.visible?.(contextWith(false))).toBe(false);
        // Pending asks for the network's proxy rules; every other door is always there.
        expect(PENDING_DOOR.visible?.(contextWith(true, true))).toBe(true);
        expect(PENDING_DOOR.visible?.(contextWith(true, false))).toBe(false);
        const others = moreDoors(contextWith(true)).filter(
            row => row.id !== 'connect-site' && row.id !== 'pending'
        );
        expect(others.every(row => row.visible === undefined)).toBe(true);
    });

    it('draws only the doors a network has, and no group left without one', () => {
        const ids = (sections: MoreSection[]) =>
            sections.map(section => [section.id, section.rows.map(row => row.id)]);
        expect(ids(visibleSections(MORE_SECTIONS, contextWith(true)))).toEqual(ids(MORE_SECTIONS));
        const without = visibleSections(MORE_SECTIONS, contextWith(false));
        expect(without.find(section => section.id === 'wallet')!.rows.map(row => row.id)).toEqual([
            'manage-accounts',
            'ledger',
            'backup-restore',
            'activity',
        ]);
        const unrouted = visibleSections(MORE_SECTIONS, contextWith(false, false));
        expect(unrouted.find(section => section.id === 'wallet')!.rows.map(row => row.id)).toEqual([
            'manage-accounts',
            'ledger',
            'backup-restore',
            'activity',
        ]);
        const lone: MoreSection = {
            id: 'lone',
            title: 'Lone',
            rows: [{ ...rowsOf('wallet').find(row => row.id === 'connect-site')!, id: 'lone-row' }],
        };
        expect(ids(visibleSections([lone, MORE_SECTIONS[2]], contextWith(false)))).toEqual(
            ids([MORE_SECTIONS[2]])
        );
        // A door to a group stands while its group has a door to show.
        const behind: MoreSection = { id: 'behind', title: 'Behind', rows: [rowsOf('tools')[0]] };
        expect(ids(visibleSections([behind], contextWith(true)))).toEqual([['behind', ['root']]]);
        expect(ids(visibleSections([lone], contextWith(true)))).toEqual([['lone', ['lone-row']]]);
    });

    it('keeps claiming dividends and Baskets beside each other, behind the Root door', () => {
        expect(MORE_GROUPS.root.rows.map(row => [row.title, row.target])).toEqual([
            ['Claim dividends', { kind: 'root', route: 'ClaimRoot' }],
            ['Baskets', { kind: 'root', route: 'Baskets' }],
        ]);
        // Rows, not tiles: each says in one line what it is for, beside its 44 mark.
        expect(MORE_GROUPS.root.rows.map(row => row.description)).toEqual([
            'Paid into your root stake',
            "Buy into a validator's basket",
        ]);
        expect(rowsOf('tools')[0]).toMatchObject({
            id: 'root',
            title: 'Root',
            testID: 'root-door',
            target: { kind: 'group', group: 'root' },
        });
    });

    it('names every door for Savant: each group’s doors after its own', () => {
        expect(moreDoors(contextWith(true)).map(row => row.id)).toEqual([
            'pending',
            ...rowsOf('wallet').map(row => row.id),
            'root',
            'claim-root',
            'baskets',
            ...rowsOf('tools')
                .slice(1)
                .map(row => row.id),
            ...rowsOf('app').map(row => row.id),
        ]);
    });

    it('gathers the on-chain tools: the two identities side by side, then the hotkeys', () => {
        expect(rowsOf('tools').map(row => row.id)).toEqual([
            'root',
            'locked-stake',
            'coldkey-identity',
            'subnet-admin',
            'my-validators',
        ]);
        expect(rowsOf('tools').map(row => [row.title, row.target])).toEqual([
            ['Root', { kind: 'group', group: 'root' }],
            ['Locked stake', { kind: 'root', route: 'LockedStake' }],
            [
                'Coldkey identity',
                { kind: 'root', route: 'IdentityEdit', params: { target: 'coldkey' } },
            ],
            ['Subnet identity', { kind: 'root', route: 'SubnetAdmin' }],
            ['My validators', { kind: 'root', route: 'MyValidators' }],
        ]);
    });

    it('ends with the app: Settings, Developers beside it, and About', () => {
        expect(MORE_SECTIONS[2].rows.map(row => [row.title, row.target])).toEqual([
            ['Settings', { kind: 'more', route: 'Settings' }],
            ['Developers', { kind: 'root', route: 'Developer' }],
            ['About', { kind: 'root', route: 'AppAbout' }],
        ]);
    });

    it('names every mark of the hub from the one icon set', () => {
        // The hub draws its tiles and the Pending door from `src/icons`, by meaning.
        const icons = [PENDING_DOOR, ...MORE_SECTIONS.flatMap(section => section.rows)].map(
            row => row.icon
        );
        expect(icons.filter(icon => typeof icon !== 'string' || !(icon in ICONS))).toEqual([]);
    });

    it('draws no two doors with the same mark', () => {
        const icons = moreDoors(contextWith(true)).map(row => row.icon);
        expect(new Set(icons).size).toBe(icons.length);
    });

    it('has no Network duplicates', () => {
        // Pending, kept out while it did not exist (2026-10-05), is a door since 2026-10-15.
        const routes = moreDoors(contextWith(true)).map(row =>
            row.target.kind === 'group' ? row.target.group : row.target.route
        );
        expect(routes).not.toContain('Validators');
        expect(routes).not.toContain('Halvings');
    });

    it('gives every door its own id and testID', () => {
        const rows = moreDoors(contextWith(true));
        expect(new Set(rows.map(row => row.id)).size).toBe(rows.length);
        expect(new Set(rows.map(row => row.testID)).size).toBe(rows.length);
    });
});
