/**
 * The start-page preference: which tab the app opens on. One store for the whole app, so
 * the disk is read once per launch and the Settings row and the tab navigator see the same
 * value in the same frame. What the stored value means — including values written against
 * tabs that have since been renamed — is decided by the pure decoder in `lib/default-page`.
 */

import { storeData, getData } from '@/src/lib/storage';
import { decodeDefaultPage, type DefaultPage } from '@/src/lib/default-page';
import {
    createPreferenceStore,
    usePreference,
    usePreferenceLoaded,
} from '@/src/lib/preference-store';

const DEFAULT_PAGE_STORAGE_KEY = 'app_default_page';

export type { DefaultPage };

export const defaultPageStore = createPreferenceStore<DefaultPage>({
    read: async () => {
        const saved = await getData<unknown>(DEFAULT_PAGE_STORAGE_KEY);
        return saved === null || saved === undefined ? null : decodeDefaultPage(saved);
    },
    write: page => storeData(DEFAULT_PAGE_STORAGE_KEY, page),
    fallback: 'Auto',
});

export function useDefaultPage() {
    const defaultPage = usePreference(defaultPageStore);
    const isLoading = !usePreferenceLoaded(defaultPageStore);
    return {
        defaultPage,
        isLoading,
        /** Resolves false when the disk refused; the store has already rolled back. */
        setDefaultPage: (page: DefaultPage) => defaultPageStore.set(page),
    };
}
