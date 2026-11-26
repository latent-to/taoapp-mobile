import { cryptoWaitReady, decodeAddress, signatureVerify } from '@polkadot/util-crypto';
import { hexToU8a, stringToU8a, u8aToHex, u8aWrapBytes } from '@polkadot/util';
import type { TransactionPayload } from '@/src/types/wallet';

let mockSecureStoreData: Record<string, string> = {};
let mockAsyncStorageData: Record<string, string> = {};

jest.mock('expo-device', () => ({ isDevice: false }));
jest.mock('expo-secure-store', () => ({
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    setItemAsync: jest.fn(async (key: string, value: string) => {
        mockSecureStoreData[key] = value;
    }),
    getItemAsync: jest.fn(async (key: string) => mockSecureStoreData[key] ?? null),
    deleteItemAsync: jest.fn(async (key: string) => {
        delete mockSecureStoreData[key];
    }),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockAsyncStorageData[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockAsyncStorageData[key] ?? null),
        removeItem: jest.fn(async (key: string) => {
            delete mockAsyncStorageData[key];
        }),
    },
}));

import { awaitDevAccountsVerdict, devAccountAddress, showDevAccounts } from '../dev-accounts';
import {
    getAddress,
    hasWallet,
    signMessage,
    signPayload,
    signWrappedBytes,
} from '../in-app-wallet';
import { InAppWalletAdapter } from '@/src/wallets/InAppWalletAdapter';

const PAYLOAD: TransactionPayload = {
    address: '',
    blockHash: '0x91b171bb158e2d3848fa23a9f1c25182fb8e20313b2c1eb49219da7a70ce90c3',
    blockNumber: '0x00',
    era: '0x4502',
    genesisHash: '0x91b171bb158e2d3848fa23a9f1c25182fb8e20313b2c1eb49219da7a70ce90c3',
    method: '0x0741016642d9ccd8346c403aa4c3fa9823b3b4a86e11ebc38e3a36bfaee1efee7509030c',
    nonce: '0x04',
    specVersion: '0xbc',
    tip: '0x00',
    transactionVersion: '0x04',
    signedExtensions: [
        'CheckNonZeroSender',
        'CheckSpecVersion',
        'CheckTxVersion',
        'CheckGenesis',
        'CheckMortality',
        'CheckNonce',
        'CheckWeight',
        'ChargeTransactionPayment',
        'SudoTransactionExtension',
        'CheckShieldedTxValidity',
        'SubtensorTransactionExtension',
        'DrandPriority',
        'CheckMetadataHash',
    ],
    version: 4,
    withSignedTransaction: true,
};

beforeAll(async () => {
    await cryptoWaitReady();
}, 30000);

beforeEach(() => {
    mockSecureStoreData = {};
    mockAsyncStorageData = {};
    showDevAccounts(['alice']);
});

afterAll(() => showDevAccounts([]));

describe('a shown dev account', () => {
    const alice = () => devAccountAddress('alice');

    it('is an account of this device, under its own address', async () => {
        expect(await getAddress('dev-alice')).toBe(alice());
        expect(await hasWallet('dev-alice')).toBe(true);
        const adapter = new InAppWalletAdapter();
        adapter.setActiveWallet('dev-alice', 'sr25519');
        await expect(adapter.connect()).resolves.toBe(alice());
    });

    it('signs a message and a site’s bytes as itself', async () => {
        const message = 'sign in as alice';
        const signature = await signMessage('dev-alice', message);
        expect(
            signatureVerify(u8aWrapBytes(stringToU8a(message)), signature, alice()).isValid
        ).toBe(true);

        const bytes = stringToU8a('site bytes');
        const siteSignature = await signWrappedBytes('dev-alice', alice(), bytes);
        expect(signatureVerify(u8aWrapBytes(bytes), siteSignature, alice()).isValid).toBe(true);
    });

    it('signs a transaction from its own address, and refuses one built for another', async () => {
        const { signature, signedExtrinsic } = await signPayload('dev-alice', {
            ...PAYLOAD,
            address: alice(),
        });
        expect(hexToU8a(signature)[0]).toBe(0x01);
        expect(signedExtrinsic).toContain(u8aToHex(decodeAddress(alice())).slice(2));
        expect(signedExtrinsic).toContain(signature.slice(2));

        await expect(
            signPayload('dev-alice', { ...PAYLOAD, address: devAccountAddress('bob') })
        ).rejects.toThrow('Nothing was signed');
    });

    it('keeps nothing of its key in storage', async () => {
        await signMessage('dev-alice', 'anything');
        expect(mockSecureStoreData).toEqual({});
        expect(mockAsyncStorageData).toEqual({});
    });
});

describe('a hidden dev account', () => {
    it('is no account at all, and signs nothing', async () => {
        showDevAccounts([]);
        expect(await getAddress('dev-alice')).toBeNull();
        expect(await hasWallet('dev-alice')).toBe(false);
        await expect(signMessage('dev-alice', 'anything')).rejects.toThrow(
            'This dev account is switched off. Nothing was signed.'
        );
        await expect(
            signPayload('dev-alice', { ...PAYLOAD, address: devAccountAddress('alice') })
        ).rejects.toThrow('This dev account is switched off. Nothing was signed.');
    });

    it('signs nothing while the chain is being checked, and says so', async () => {
        awaitDevAccountsVerdict(['alice']);
        expect(await getAddress('dev-alice')).toBeNull();
        await expect(signMessage('dev-alice', 'anything')).rejects.toThrow(
            'This network is still being checked. Nothing was signed.'
        );
        expect(mockSecureStoreData).toEqual({});
    });

    it('signs nothing before the switches are read, and says the network is being checked', async () => {
        awaitDevAccountsVerdict(null);
        await expect(signMessage('dev-alice', 'anything')).rejects.toThrow(
            'This network is still being checked. Nothing was signed.'
        );
        expect(mockSecureStoreData).toEqual({});
    });

    it('stays hidden when another is shown', async () => {
        showDevAccounts(['bob']);
        expect(await getAddress('dev-alice')).toBeNull();
        expect(await getAddress('dev-bob')).toBe(devAccountAddress('bob'));
    });
});
