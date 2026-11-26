/**
 * Which fiat currency the app speaks when it speaks fiat at all. A second, independent
 * axis beside `usdModeStore` (TAO | fiat): the boolean says whether figures are fiat,
 * this store says which fiat they are. USD is the fallback and needs no exchange rate;
 * the app waits for this read before its first frame, so a saved choice is never shown
 * as dollars first.
 */
import { DEFAULT_FIAT_CODE, isKnownFiatCode } from '@/src/lib/fiat-currencies';
import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

const FIAT_CURRENCY_STORAGE_KEY = 'fiat_currency_code';

export const fiatCurrencyStore = createPreferenceStore<string>({
    read: async () => {
        const stored = await getData<unknown>(FIAT_CURRENCY_STORAGE_KEY);
        // A code the table no longer carries is not a choice worth keeping: it reads as
        // the fallback rather than throwing the UI into a currency it cannot format.
        return isKnownFiatCode(stored) ? stored : null;
    },
    write: value => storeData(FIAT_CURRENCY_STORAGE_KEY, value),
    fallback: DEFAULT_FIAT_CODE,
});
