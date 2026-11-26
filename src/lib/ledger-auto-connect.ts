import {
    createPreferenceStore,
    usePreference,
    usePreferenceLoaded,
} from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

const PREFERENCE_KEY = 'ledger_auto_connect_v1';
export const ledgerAutoConnectStore = createPreferenceStore<boolean>({
    read: async () => {
        const stored = await getData<boolean>(PREFERENCE_KEY, undefined, { throwOnError: true });
        return stored === null ? null : stored !== false;
    },
    write: enabled => storeData(PREFERENCE_KEY, enabled),
    fallback: false,
});

/** Only a loaded, explicit on preference authorizes automatic Bluetooth work. */
export function useLedgerAutoConnectEnabled(): boolean {
    const enabled = usePreference(ledgerAutoConnectStore);
    return usePreferenceLoaded(ledgerAutoConnectStore) && enabled;
}
