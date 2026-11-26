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
    '@/src/settings/items',
    () =>
        new Proxy(
            { __esModule: true },
            {
                get: (target, key) =>
                    key in target ? target[key as keyof typeof target] : () => undefined,
            }
        )
);

import { savantCommandCatalog } from '@/src/components/savant/savant-command-catalog';
import { resolveSavantCommand } from '@/src/lib/savant-commands';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import type { SettingsContext } from '@/src/settings/schema';
import type { SubnetScreenerItem } from '@/src/types/api';

const contextWith = (dappConnect: boolean): SettingsContext => ({
    capabilities: { ...TAO_NETWORK_PROFILES.finney.capabilities, dappConnect },
    platformOS: 'ios',
    networkId: 'finney',
    devAccountsShown: false,
});
const subnets = [{ netuid: 14, subnet_name: 'Taoshi' }] as SubnetScreenerItem[];

describe('savant command catalog', () => {
    it('names the More doors and Settings pages by the titles they show', () => {
        const catalog = savantCommandCatalog(contextWith(true), subnets);
        const doors = catalog.moreRows.map(row => row.title);
        expect(doors).toEqual(expect.arrayContaining(['Manage accounts', 'Settings', 'About']));
        const pages = catalog.settingsPages.map(page => page.title);
        expect(pages).toEqual(expect.arrayContaining(['App Lock', 'Fiat currency']));
        expect(catalog.subnets).toEqual([{ netuid: 14, name: 'Taoshi' }]);
    });

    it('names every currency the app can show amounts in, by code and name', () => {
        const catalog = savantCommandCatalog(contextWith(true), subnets);
        expect(catalog.currencies.length).toBeGreaterThan(40);
        expect(catalog.currencies).toContainEqual({ code: 'eur', name: 'Euro' });
        expect(resolveSavantCommand('set currency to pln', catalog)).toEqual({
            kind: 'currency',
            code: 'pln',
        });
    });

    it('names the Dev accounts page only while the dev accounts are shown', () => {
        const titles = (devAccountsShown: boolean) =>
            savantCommandCatalog(
                { ...contextWith(true), devAccountsShown },
                subnets
            ).settingsPages.map(page => page.title);
        expect(titles(true)).toContain('Dev accounts');
        expect(titles(false)).not.toContain('Dev accounts');
    });

    it('leaves out what this network does not show', () => {
        const catalog = savantCommandCatalog(contextWith(false), subnets);
        expect(catalog.moreRows.map(row => row.title)).not.toContain('Connect to site');
        expect(catalog.settingsPages.map(page => page.id)).not.toContain('ConnectedSites');
        expect(
            resolveSavantCommand(
                'open connect to site',
                savantCommandCatalog(contextWith(false), [])
            )
        ).toBeNull();
    });

    it('opens the real trees from typed text', () => {
        const catalog = savantCommandCatalog(contextWith(true), subnets);
        expect(resolveSavantCommand('open settings', catalog)).toEqual({
            kind: 'more',
            target: { kind: 'more', route: 'Settings' },
        });
        expect(resolveSavantCommand('open backup & restore', catalog)).toEqual({
            kind: 'more',
            target: { kind: 'root', route: 'SettingsPage', params: { page: 'BackupRestore' } },
        });
        expect(resolveSavantCommand('open app lock', catalog)).toEqual({
            kind: 'settings',
            page: 'AppLock',
        });
        expect(resolveSavantCommand('open savant', catalog)).toBeNull();
    });
});
