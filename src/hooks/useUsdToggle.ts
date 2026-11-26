/**
 * The app's money — dollars or the network's own token — for any screen that shows or
 * changes it. One value for the whole app (`usdModeStore`): a change made on one screen
 * is on every other in the same frame, and a screen added later needs nothing but this.
 */

import { useCallback } from 'react';
import { useToast } from '@/src/contexts/ToastContext';
import { type CurrencyWriteResult, usdModeStore } from '@/src/lib/currency-preference';
import { usePreference, usePreferenceLoaded } from '@/src/lib/preference-store';

export function useUsdToggle() {
    const isUsdMode = usePreference(usdModeStore);
    const isHydrated = usePreferenceLoaded(usdModeStore);
    const { showToast } = useToast();

    // The choice shows at once; a write the disk refuses is rolled back by the store, and
    // said here — once, the same way wherever the change was made.
    const setUsdMode = useCallback(
        async (value: boolean): Promise<CurrencyWriteResult> => {
            const ok = await usdModeStore.set(value);
            if (!ok) {
                showToast('Currency display could not be changed', {
                    type: 'error',
                    position: 'bottom',
                });
            }
            return { ok, value };
        },
        [showToast]
    );

    // From the store, not this render's copy: two quick taps are two changes.
    const toggleUsdMode = useCallback(() => setUsdMode(!usdModeStore.getCached()), [setUsdMode]);

    return { isUsdMode, isHydrated, setUsdMode, toggleUsdMode };
}
