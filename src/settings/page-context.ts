/**
 * What a Settings page shares with its rows: the scroll view they lie in, the page's own
 * header search (the currency list), and the page's one arrival on its chosen row.
 */
import { createContext, type RefObject } from 'react';
import type { ScrollViewInstance } from 'react-native';
import type { SettingsItem, SettingsPageId } from './schema';
import { foldForMatch } from '@/src/lib/text-search';

/** The scroll view a Settings page lies in, for a row that brings itself into view. */
export const SettingsScrollContext = createContext<RefObject<ScrollViewInstance | null> | null>(
    null
);

/**
 * The query of a page's own header search (SettingsPage.search), filtering its rows by
 * title and keywords — the browser extension's currency search, grown into the tree.
 * Empty where a page carries no search.
 */
export const SettingsItemFilterContext = createContext('');

/**
 * A page's one arrival: whether it has already been brought to its chosen row. Held by
 * the page, not the row, so a row that remounts (a cleared search) or is chosen on the
 * page finds it spent.
 */
export const SettingsArrivalContext = createContext<RefObject<boolean> | null>(null);

/**
 * The Settings map's choice of page: a door of the map chooses it, and the map's screen opens
 * it — beside the map on a window with room, over it on one pane — so a fold keeps it.
 */
export const SettingsPaneChoiceContext = createContext<{
    /** The page the other pane shows: the chosen one, else the map's first. */
    chosen: SettingsPageId;
    choose: (page: SettingsPageId) => void;
    /** Beside its page: names only, and the door of the page shown wears the selection fill. */
    beside: boolean;
} | null>(null);

/**
 * A page drawn in the second pane, over the tab bar: its title stands in the list's band and
 * its foot keeps clear of the Savant dock.
 */
export const SettingsInPaneContext = createContext(false);

/**
 * Whether a row survives the page's own header search: a case-insensitive substring of
 * its title or keywords, as the browser extension filters its currency list. An empty
 * query keeps everything; a custom row has no words of its own and stays.
 */
export function matchesItemFilter(item: SettingsItem, query: string): boolean {
    const needle = foldForMatch(query.trim());
    if (needle === '') return true;
    if (item.kind === 'custom') return true;
    const keywords = item.kind === 'option' ? (item.keywords ?? []) : [];
    return [item.title, ...keywords].some(word => foldForMatch(word).includes(needle));
}
