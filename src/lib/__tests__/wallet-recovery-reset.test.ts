/**
 * "Delete wallet data" is the one path allowed to remove the saved multisig and proxy data.
 * It clears every AsyncStorage key but its own journal; this pins that the package is among them.
 */

const mockStorage: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage[key] = value;
        }),
        removeItem: jest.fn(async (key: string) => {
            delete mockStorage[key];
        }),
        getAllKeys: jest.fn(async () => Object.keys(mockStorage)),
        multiRemove: jest.fn(async (keys: string[]) => {
            keys.forEach(key => delete mockStorage[key]);
        }),
    },
}));

jest.mock('@/src/lib/welcome-preference', () => ({
    welcomePreferenceRepository: { reset: jest.fn(async () => ({ ok: true })) },
}));

import {
    finalizePendingWalletReset,
    stagePendingWalletReset,
} from '@/src/lib/wallet-reset-pending';
import { WALLET_RECOVERY_KEY } from '@/src/lib/wallet-recovery-store';

it('removes the saved multisig and proxy data with the rest of the wallet', async () => {
    mockStorage[WALLET_RECOVERY_KEY] = '{"schema":1}';
    await stagePendingWalletReset();
    expect(await finalizePendingWalletReset()).toBe(true);
    expect(mockStorage[WALLET_RECOVERY_KEY]).toBeUndefined();
});
