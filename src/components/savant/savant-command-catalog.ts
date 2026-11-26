import { moreDoors, type MoreRow } from '@/src/more/tree';
import { isShown, type SettingsContext, type SettingsPageId } from '@/src/settings/schema';
import { SETTINGS_PAGES } from '@/src/settings/tree';
import type { SavantCommandCatalog } from '@/src/lib/savant-commands';
import type { SubnetScreenerItem } from '@/src/types/api';
import { FIAT_CURRENCIES } from '@/src/lib/fiat-currencies';

/**
 * What the Ask Savant bar can name on this network, read from the trees the app is drawn
 * from: the More doors and the Settings pages this network shows, by the titles they show,
 * the subnets the app holds and the currencies it shows amounts in. Nothing is listed twice; a
 * hidden door is not here.
 */
export function savantCommandCatalog(
    context: SettingsContext,
    subnets: readonly SubnetScreenerItem[]
): SavantCommandCatalog<MoreRow['target']> {
    return {
        moreRows: moreDoors(context).map(row => ({ title: row.title, target: row.target })),
        settingsPages: (Object.keys(SETTINGS_PAGES) as SettingsPageId[])
            .filter(id => isShown(SETTINGS_PAGES[id], context))
            .map(id => ({ id, title: SETTINGS_PAGES[id].title })),
        subnets: subnets.map(subnet => ({ netuid: subnet.netuid, name: subnet.subnet_name })),
        currencies: FIAT_CURRENCIES.map(currency => ({ code: currency.code, name: currency.name })),
    };
}
