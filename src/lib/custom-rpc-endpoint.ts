/**
 * The node a developer last connected to, offered again the next time Custom is chosen.
 *
 * Their own setting, not the network's: kept whatever network is in use and across launches,
 * written only once a connection to it succeeded.
 */
import { DEFAULT_CUSTOM_RPC_ENDPOINT } from '@/src/lib/custom-rpc';
import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

const STORAGE_KEY = 'custom_rpc_endpoint';

export const lastCustomRpcEndpointStore = createPreferenceStore<string>({
    read: async () => {
        const stored = await getData<unknown>(STORAGE_KEY);
        return typeof stored === 'string' ? stored : null;
    },
    write: value => storeData(STORAGE_KEY, value),
    fallback: DEFAULT_CUSTOM_RPC_ENDPOINT,
});
