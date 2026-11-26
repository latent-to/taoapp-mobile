import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';
import {
    decodeWalletPositionSort,
    DEFAULT_WALLET_POSITION_SORT,
    type WalletPositionSort,
} from './position-sort';

const STORAGE_KEY = 'wallet_position_sort_v1';

/** A device display preference, independent of account and network. */
export const walletPositionSortStore = createPreferenceStore<WalletPositionSort>({
    read: async () => decodeWalletPositionSort(await getData<unknown>(STORAGE_KEY)),
    write: value => storeData(STORAGE_KEY, value),
    fallback: DEFAULT_WALLET_POSITION_SORT,
});
