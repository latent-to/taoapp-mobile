import type { StoredWallet, TransactionPayload } from '@/src/types/wallet';
import * as inAppWallet from '@/src/lib/in-app-wallet';

jest.mock('expo-device', () => ({ isDevice: false }));

jest.mock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    setItemAsync: jest.fn(),
    getItemAsync: jest.fn(),
    deleteItemAsync: jest.fn(),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        getItem: jest.fn(),
        setItem: jest.fn(),
        removeItem: jest.fn(),
    },
}));

const mockGetAddress = jest.fn(async () => '5F3sa2TJAWMqDhXG6jhV4N8ko9xPpQ2sJsK7czj7Sc79Vn2M');
const mockSignMessage = jest.fn(async () => '0xmessage');
const mockSignTransaction = jest.fn(async () => '0xtransaction');

import { WalletRegistry } from '../WalletRegistry';

describe('local crypto scheme propagation', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(inAppWallet, 'getAddress').mockImplementation(mockGetAddress);
        jest.spyOn(inAppWallet, 'signMessage').mockImplementation(mockSignMessage);
        jest.spyOn(inAppWallet, 'signTransaction').mockImplementation(mockSignTransaction);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('uses StoredWallet ed25519 metadata for raw message signing', async () => {
        const wallet: StoredWallet = {
            id: 'ed-wallet',
            label: 'Ed wallet',
            source: 'imported',
            address: '5EdWallet',
            createdAt: '2026-01-01T00:00:00.000Z',
            cryptoType: 'ed25519',
        };
        const adapter = WalletRegistry.getInAppAdapter();

        WalletRegistry.setActiveInAppWallet(wallet);
        await adapter.connect();
        await adapter.signMessage('message');

        expect(mockSignMessage).toHaveBeenCalledWith(wallet.id, 'message', 'ed25519');
    });

    it('defaults legacy local metadata to sr25519 for transaction signing', async () => {
        const wallet: StoredWallet = {
            id: 'legacy-wallet',
            label: 'Legacy wallet',
            source: 'created',
            address: '5LegacyWallet',
            createdAt: '2026-01-01T00:00:00.000Z',
        };
        const adapter = WalletRegistry.getInAppAdapter();
        const payload = {} as TransactionPayload;

        WalletRegistry.setActiveInAppWallet(wallet);
        await adapter.connect();
        await adapter.signTransaction(payload);

        expect(mockSignTransaction).toHaveBeenCalledWith(wallet.id, payload, 'sr25519');
    });

    it('rejects non-local records at the in-app activation boundary', () => {
        const wallet: StoredWallet = {
            id: 'viewonly-wallet',
            label: 'Watch wallet',
            source: 'viewonly',
            address: '5ViewonlyWallet',
            createdAt: '2026-01-01T00:00:00.000Z',
        };

        expect(() => WalletRegistry.setActiveInAppWallet(wallet)).toThrow(
            'Only local wallets can activate the in-app adapter.'
        );
    });
});
