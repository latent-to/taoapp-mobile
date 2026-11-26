import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

/** How the More page draws its doors. */
export type MoreView = 'tiles' | 'list';

const STORAGE_KEY = 'more_view';

/** A device display preference, independent of account and network; anything unknown reads as tiles. */
export const moreViewStore = createPreferenceStore<MoreView>({
    read: async () => ((await getData<unknown>(STORAGE_KEY)) === 'list' ? 'list' : 'tiles'),
    write: value => storeData(STORAGE_KEY, value),
    fallback: 'tiles',
});
