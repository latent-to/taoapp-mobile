// The tree is data; what draws it is not under test here.
jest.mock('@/src/components/SettingsMevRelaySection', () => ({
    SettingsMevRelaySection: 'MevRelay',
    useMevShieldLine: () => undefined,
}));
jest.mock('@/src/components/SettingsLedgerDevices', () => ({
    SettingsLedgerAdd: 'LedgerAdd',
    SettingsLedgerDevices: 'LedgerDevices',
}));
jest.mock('@/src/components/SettingsNotificationsSection', () => ({
    SettingsNotificationsSection: 'Notifications',
    SettingsPushTestToken: 'PushTestToken',
}));
jest.mock('@/src/components/SettingsWalletReset', () => ({ SettingsWalletReset: 'Reset' }));
jest.mock('@/src/components/SettingsChangePin', () => ({ SettingsChangePin: 'ChangePin' }));
jest.mock('@/src/components/SettingsWatchSection', () => ({ SettingsWatchSection: 'Watch' }));
jest.mock('@/src/components/SettingsConnectedSitesSection', () => ({
    SettingsConnectedSitesSection: 'ConnectedSites',
}));
jest.mock('@/src/components/SettingsDevAccounts', () => ({ SettingsDevAccounts: 'DevAccounts' }));
jest.mock('@/src/components/ui/FlagMark', () => ({ flagMark: () => 'Flag' }));
jest.mock(
    '../items',
    () =>
        new Proxy(
            { __esModule: true },
            {
                get: (target, key) =>
                    key in target ? target[key as keyof typeof target] : () => undefined,
            }
        )
);

import { matchesItemFilter } from '../page-context';
import type { SettingsContext, SettingsItem, SettingsPage, SettingsPageId } from '../schema';
import { SETTINGS_PAGES, SETTINGS_ROOT } from '../tree';
import { MORE_SECTIONS } from '@/src/more/tree';
import { TAB_BAR_ICONS } from '@/src/navigation/tab-icons';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';

const pageIds = Object.keys(SETTINGS_PAGES) as SettingsPageId[];
const itemsOf = (page: SettingsPage): SettingsItem[] =>
    page.sections.flatMap(section => section.items);
const allItems = [SETTINGS_ROOT, ...pageIds.map(id => SETTINGS_PAGES[id])].flatMap(itemsOf);

describe('the Settings tree', () => {
    it('shows push token tools in development and hides them in production', () => {
        const section = SETTINGS_PAGES.Notifications.sections.find(s =>
            s.items.some(item => item.id === 'push-test-token')
        );
        expect(section?.visible).toBeDefined();
        const previous = Object.getOwnPropertyDescriptor(globalThis, '__DEV__');
        try {
            Object.defineProperty(globalThis, '__DEV__', { value: true, configurable: true });
            expect(section?.visible?.({} as SettingsContext)).toBe(true);
            Object.defineProperty(globalThis, '__DEV__', { value: false, configurable: true });
            expect(section?.visible?.({} as SettingsContext)).toBe(false);
        } finally {
            if (previous) Object.defineProperty(globalThis, '__DEV__', previous);
            else Reflect.deleteProperty(globalThis, '__DEV__');
        }
    });

    it('marks the three backup flows as Add account marks the same ones', () => {
        expect(
            itemsOf(SETTINGS_PAGES.BackupRestore).map(item => [
                item.id,
                'icon' in item ? item.icon : undefined,
            ])
        ).toEqual([
            ['accounts-backup-row', 'backup'],
            ['accounts-transfer-row', 'transfer-from-extension'],
            ['accounts-restore-row', 'restore'],
            // The door to removing what restores kept: a list, not itself the act.
            ['accounts-kept-records-row', 'delete'],
        ]);
    });

    it('parts a Ledger’s devices from how the app connects to them with a line', () => {
        expect(
            SETTINGS_PAGES.Ledger.sections.map(section => [section.title, section.ruledAbove])
        ).toEqual([
            ['Devices', undefined],
            ['Connection', true],
            [undefined, undefined],
        ]);
    });

    it('opens Ledger devices on its "Devices" caption, the page’s first box, over the devices', () => {
        const page = SETTINGS_PAGES.Ledger;
        expect(page.title).toBe('Ledger devices');
        const [first] = page.sections;
        expect(first.title).toBe('Devices');
        expect(first.items.map(item => item.id)).toEqual(['ledger-devices']);
    });

    it('keeps account backup and restore on their page, and account management out', () => {
        const backup = itemsOf(SETTINGS_PAGES.BackupRestore).map(item => item.id);
        expect(backup).toEqual([
            'accounts-backup-row',
            'accounts-transfer-row',
            'accounts-restore-row',
            'accounts-kept-records-row',
        ]);
        expect(allItems.map(item => item.id)).not.toContain('accounts-row');
        expect(itemsOf(SETTINGS_ROOT).map(item => item.id)).toContain('security-door');
    });

    it('groups existing settings and keeps Savant behind its own page', () => {
        expect(SETTINGS_ROOT.sections.map(section => section.title)).toEqual([
            'Wallet',
            'Appearance',
            'Amounts',
            'App',
            'Trading',
            undefined,
        ]);
        const [wallet, appearance, amounts, app, trading, danger] = SETTINGS_ROOT.sections;
        // Connected sites opens from Connect to site, its one door (2026-10-26).
        expect(wallet.items.map(item => item.id)).toEqual(['security-door']);
        expect(appearance.items.map(item => item.id)).toEqual(['theme-toggle', 'background-door']);
        expect(amounts.items.map(item => item.id)).toEqual([
            'currency-display-toggle',
            'fiat-currency-door',
        ]);
        expect(app.items.map(item => item.id)).toEqual([
            'default-page-dropdown',
            'savant-door',
            'notifications-door',
        ]);
        expect(trading.items.map(item => item.id)).toEqual([
            'advanced-controls-door',
            'mev-shield-door',
        ]);
        expect(danger.tone).toBe('destructive');
        expect(itemsOf(SETTINGS_PAGES.Savant).map(item => item.id)).toEqual([
            'ask-savant-bar-toggle',
            'ask-savant-style',
        ]);
        expect('Appearance' in SETTINGS_PAGES).toBe(false);
        // Background: two switches, each with its one line under its name.
        const background = itemsOf(SETTINGS_PAGES.Background);
        expect(background.map(item => item.id)).toEqual([
            'background-account-pages',
            'background-other-pages',
        ]);
        expect(background.map(item => item.kind === 'switch' && item.descriptionLines)).toEqual([
            1, 1,
        ]);
        // Savant's page explains what its field can do besides asking, beside its title; the
        // door to it carries no mark of its own.
        expect(SETTINGS_PAGES.Savant.help).toBe('savant-commands');
        expect(app.items.find(item => item.id === 'savant-door')).not.toHaveProperty('help');
        const context = (dappConnect: boolean) => ({
            capabilities: { ...TAO_NETWORK_PROFILES.finney.capabilities, dappConnect },
            platformOS: 'ios',
            networkId: 'finney',
            devAccountsShown: false,
        });
        expect(SETTINGS_PAGES.ConnectedSites.visible?.(context(true))).toBe(true);
        expect(SETTINGS_PAGES.ConnectedSites.visible?.(context(false))).toBe(false);
        const savantDoor = app.items[1];
        const savantContext = (enabled: boolean) => ({
            ...context(true),
            capabilities: enabled
                ? TAO_NETWORK_PROFILES.finney.capabilities
                : TAO_NETWORK_PROFILES.testnet.capabilities,
        });
        expect(savantDoor.visible?.(savantContext(true))).toBe(true);
        expect(savantDoor.visible?.(savantContext(false))).toBe(false);
        expect(SETTINGS_PAGES.Savant.visible?.(savantContext(false))).toBe(false);
    });

    it('keeps a Dev accounts page, with its (?), only where the dev accounts are shown', () => {
        const page = SETTINGS_PAGES.DevAccounts;
        expect(page.title).toBe('Dev accounts');
        expect(page.help).toBe('dev-accounts');
        const context = (devAccountsShown: boolean) => ({
            capabilities: TAO_NETWORK_PROFILES.testnet.capabilities,
            platformOS: 'ios',
            networkId: 'testnet',
            devAccountsShown,
        });
        expect(page.visible?.(context(true))).toBe(true);
        expect(page.visible?.(context(false))).toBe(false);
        expect(page.sections.flatMap(section => section.items)).toEqual([
            { kind: 'custom', id: 'dev-accounts', Component: 'DevAccounts' },
        ]);
    });

    it('draws each start page as its tab does, and Auto as the automatic mark', () => {
        const icons = SETTINGS_PAGES.StartPage.sections[0].items.map(item =>
            item.kind === 'option' ? [item.title, item.icon] : null
        );
        expect(icons).toEqual([
            ['Auto', 'auto'],
            ['Metrics', TAB_BAR_ICONS.Metrics],
            ['Subnets', TAB_BAR_ICONS.Subnets],
            ['Swap', TAB_BAR_ICONS.Swap],
            ['Wallet', TAB_BAR_ICONS.Wallet],
        ]);
    });

    it('keeps the security toggles behind the Security door, and wallet deletion apart', () => {
        const root = itemsOf(SETTINGS_ROOT);
        const door = root.find(item => item.id === 'security-door');
        expect(door).toEqual(expect.objectContaining({ kind: 'page', page: 'Security' }));
        // The door only opens the page: no switch that guards the wallet stands on the root.
        const toggles = ['screenshot-protection-toggle', 'app-lock-toggle'];
        expect(root.filter(item => toggles.includes(item.id))).toEqual([]);
        const security = itemsOf(SETTINGS_PAGES.Security);
        expect(security.find(item => item.id === 'screenshot-protection-toggle')?.kind).toBe(
            'switch'
        );
        const lockDoor = security.find(item => item.id === 'app-lock-door');
        expect(lockDoor).toEqual(expect.objectContaining({ kind: 'page', page: 'AppLock' }));
        expect(
            itemsOf(SETTINGS_PAGES.AppLock).find(item => item.id === 'app-lock-toggle')?.kind
        ).toBe('switch');
        // Deleting the wallet is the danger zone's one row, last on the root, apart from them.
        const danger = SETTINGS_ROOT.sections.at(-1)!;
        expect(danger.tone).toBe('destructive');
        expect(danger.items).toEqual([{ kind: 'custom', id: 'wallet-reset', Component: 'Reset' }]);
    });

    it('reaches backup export and restore from More, beside the accounts', () => {
        const wallet = MORE_SECTIONS.find(section =>
            section.rows.some(row => row.id === 'manage-accounts')
        )!;
        expect(wallet.rows.find(row => row.id === 'backup-restore')?.target).toEqual({
            kind: 'root',
            route: 'SettingsPage',
            params: { page: 'BackupRestore' },
        });
        // More is its one door: Settings itself does not open the page.
        const settingsDoors = allItems.flatMap(item => (item.kind === 'page' ? [item.page] : []));
        expect(settingsDoors).not.toContain('BackupRestore');
        const routeOf = (id: string) => {
            const item = itemsOf(SETTINGS_PAGES.BackupRestore).find(row => row.id === id);
            return item?.kind === 'route' ? item.route : undefined;
        };
        expect(routeOf('accounts-backup-row')).toEqual({ name: 'BackupExport' });
        expect(routeOf('accounts-restore-row')).toEqual({
            name: 'WalletSetup',
            params: { initialRoute: 'RestoreBackup' },
        });
    });

    it('names every row once', () => {
        const ids = allItems.map(item => item.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('opens every page from somewhere, and has no page that is never opened', () => {
        // A page's door is in the tree, or in the More hub, or on a screen of its own that is
        // not a page of the tree: Dev accounts on Developers, Connected sites on Connect to site
        // (both doors pressed in settings-page-doors).
        const opened = new Set<string>([
            'DevAccounts',
            'ConnectedSites',
            ...allItems.flatMap(item => (item.kind === 'page' ? [item.page] : [])),
            ...MORE_SECTIONS.flatMap(section =>
                section.rows.flatMap(row =>
                    row.target.kind === 'root' && row.target.route === 'SettingsPage'
                        ? [row.target.params.page]
                        : []
                )
            ),
        ]);
        expect([...opened].sort()).toEqual([...pageIds].sort());
    });

    it('keeps Settings a map: only the currency list filters itself', () => {
        expect(SETTINGS_ROOT.search).toBeUndefined();
        expect(pageIds.filter(id => SETTINGS_PAGES[id].search !== undefined)).toEqual([
            'FiatCurrency',
        ]);
    });
});

describe('a page\u2019s own header search (matchesItemFilter)', () => {
    const euro = {
        kind: 'option',
        id: 'fiat-currency-option-eur',
        title: 'Euro (EUR)',
        keywords: ['eur', 'euro', '\u20ac'],
        useOption: () => ({ selected: false, onSelect: () => undefined }),
    } as const;

    it('matches by name, code and symbol, whatever the case \u2014 as the extension filters', () => {
        for (const query of ['euro', 'EUR', 'eur', '\u20ac', 'Euro (', 'ur']) {
            expect(matchesItemFilter(euro, query)).toBe(true);
        }
        expect(matchesItemFilter(euro, 'yen')).toBe(false);
        expect(matchesItemFilter(euro, 'usd')).toBe(false);
    });

    it('finds a name an English keyboard cannot type, marks folded away', () => {
        const zloty = {
            ...euro,
            title: 'Polish Złoty (PLN)',
            keywords: ['pln', 'polish złoty', 'zł'],
        };
        expect(matchesItemFilter(zloty, 'zloty')).toBe(true);
        expect(matchesItemFilter(zloty, 'ZLOTY')).toBe(true);
        expect(matchesItemFilter(zloty, 'złoty')).toBe(true);
    });

    it('keeps everything on an empty or blank query', () => {
        expect(matchesItemFilter(euro, '')).toBe(true);
        expect(matchesItemFilter(euro, '   ')).toBe(true);
    });
});
