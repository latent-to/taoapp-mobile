/**
 * The stored package is the only copy of what it holds, so the store must never replace it
 * with less: writes merge, concurrent writes all land, and an unreadable store is an error
 * rather than a fresh start.
 */

const mockStorage: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
    },
}));

import { encodeAddress } from '@polkadot/util-crypto';
import {
    keepInRecoveryPackage,
    loadRecoveryPackage,
    WALLET_RECOVERY_KEY,
} from '@/src/lib/wallet-recovery-store';
import { validateUntrustedDefinitions } from '@/src/lib/wallet-recovery';

const watched = (byte: number) =>
    validateUntrustedDefinitions({
        source: 'backup',
        accounts: [
            {
                id: `w${byte}`,
                label: `W${byte}`,
                address: encodeAddress(new Uint8Array(32).fill(byte), 42),
                signer: { kind: 'watch_only' },
            },
        ],
        networks: {},
    });

beforeEach(() => {
    for (const key of Object.keys(mockStorage)) delete mockStorage[key];
});

it('starts empty and keeps everything written to it', async () => {
    expect((await loadRecoveryPackage()).accounts).toEqual({});
    await Promise.all([keepInRecoveryPackage(watched(1)), keepInRecoveryPackage(watched(2))]);
    expect(Object.keys((await loadRecoveryPackage()).accounts)).toHaveLength(2);
});

it('refuses to treat an unreadable store as empty', async () => {
    mockStorage[WALLET_RECOVERY_KEY] = '{"schema":99}';
    await expect(keepInRecoveryPackage(watched(1))).rejects.toThrow();
    expect(mockStorage[WALLET_RECOVERY_KEY]).toBe('{"schema":99}');
});
