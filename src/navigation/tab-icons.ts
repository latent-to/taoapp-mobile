import type { IconName } from '@/src/icons';
import type { ModeTabParamList } from './ModeTabNavigator';

/**
 * Each tab's icon, the one source for the tab bar and for every list that names a tab (the
 * start page), so a tab looks the same wherever it is chosen. Each fills its own part when its
 * tab is selected.
 */
export const TAB_BAR_ICONS: Record<keyof ModeTabParamList, IconName> = {
    Metrics: 'tab-metrics',
    Subnets: 'tab-subnets',
    Swap: 'swap',
    Wallet: 'wallet',
    More: 'tab-more',
};
