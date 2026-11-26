/**
 * What the subnets table remembers between sessions: which columns the detailed
 * table shows, which single column stands beside the price in the simple view, and
 * which of the two views is open.
 *
 * All three go through the shared preference store, so a tap always beats a read
 * still in flight, writes land in the order they were made, and a write the disk
 * refuses rolls the value back instead of leaving the screen claiming a state the
 * next cold start would drop.
 */
import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';
import { DEFAULT_VISIBLE_COLUMNS, STORAGE_KEY } from './columns';

export type ViewMode = 'simple' | 'detailed';

const SIMPLE_COLUMN_STORAGE_KEY = 'subnet_screener_simple_column';

/** A device preference: learning the gesture is independent of account and network. */
export const tableSwipeHintSeenStore = createPreferenceStore<boolean>({
    read: async () => (await getData<unknown>('subnet_table_swipe_hint_dismissed_v1')) === true,
    write: value => storeData('subnet_table_swipe_hint_dismissed_v1', value),
    fallback: false,
});

/** The simple view's third column, beside the subnet and its price. */
export const DEFAULT_SIMPLE_COLUMN = 'price_1d_pct_change';

/** The detailed table's columns. An empty list on disk means "nothing chosen yet". */
export const visibleColumnsStore = createPreferenceStore<string[]>({
    read: async () => {
        const stored = await getData<string[]>(STORAGE_KEY);
        return stored !== null && stored.length > 0 ? stored : null;
    },
    write: value => storeData(STORAGE_KEY, value),
    fallback: [...DEFAULT_VISIBLE_COLUMNS],
});

export const simpleColumnStore = createPreferenceStore<string>({
    read: async () => {
        const stored = await getData<string>(SIMPLE_COLUMN_STORAGE_KEY);
        return typeof stored === 'string' && stored.length > 0 ? stored : null;
    },
    write: value => storeData(SIMPLE_COLUMN_STORAGE_KEY, value),
    fallback: DEFAULT_SIMPLE_COLUMN,
});
