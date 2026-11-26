let mockAsyncStorageData: Record<string, string> = {};
let mockSetItemError: Error | null = null;

jest.mock('@react-native-async-storage/async-storage', () => ({
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            if (mockSetItemError) throw mockSetItemError;
            mockAsyncStorageData[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockAsyncStorageData[key] ?? null),
        removeItem: jest.fn(async (key: string) => {
            delete mockAsyncStorageData[key];
        }),
    },
    __esModule: true,
}));

import { getWallets, setHiddenFromPortfolio, updateWallet } from '../wallet-store';
import { isShownInPortfolio } from '@/src/types/wallet';

beforeEach(() => {
    mockAsyncStorageData = {};
    mockSetItemError = null;
});

describe('getWallets crypto type hydration', () => {
    it('migrates legacy in-app wallets to sr25519 metadata', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([
            {
                id: 'legacy-local',
                label: 'Legacy local',
                source: 'created',
                address: '5legacy',
                createdAt: '2026-01-01T00:00:00.000Z',
            },
        ]);

        const wallets = await getWallets();

        expect(wallets[0].cryptoType).toBe('sr25519');
        expect(JSON.parse(mockAsyncStorageData['@taoapp:wallets'])[0].cryptoType).toBe('sr25519');
    });

    it('does not attach crypto metadata to view-only records', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([
            {
                id: 'viewonly',
                label: 'Watch',
                source: 'viewonly',
                address: '5viewonly',
                createdAt: '2026-01-01T00:00:00.000Z',
            },
        ]);

        const wallets = await getWallets();

        expect(wallets.map(wallet => wallet.cryptoType)).toEqual([undefined]);
        expect(mockAsyncStorageData['@taoapp:wallets']).not.toContain('cryptoType');
    });

    it('keeps parsed wallets available when best-effort migration persistence fails', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([
            {
                id: 'legacy-local',
                label: 'Legacy local',
                source: 'created',
                address: '5legacy',
                createdAt: '2026-01-01T00:00:00.000Z',
            },
        ]);
        mockSetItemError = new Error('storage unavailable');

        const wallets = await getWallets();

        expect(wallets).toHaveLength(1);
        expect(wallets[0].cryptoType).toBe('sr25519');
        expect(JSON.parse(mockAsyncStorageData['@taoapp:wallets'])[0].cryptoType).toBeUndefined();
    });

    it('normalizes unsupported persisted in-app crypto metadata to sr25519', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([
            {
                id: 'invalid-local',
                label: 'Invalid local',
                source: 'imported',
                address: '5invalid',
                createdAt: '2026-01-01T00:00:00.000Z',
                cryptoType: 'ecdsa',
            },
        ]);

        const wallets = await getWallets();

        expect(wallets[0].cryptoType).toBe('sr25519');
        expect(JSON.parse(mockAsyncStorageData['@taoapp:wallets'])[0].cryptoType).toBe('sr25519');
    });

    it('persists crypto metadata when upgrading a view-only wallet to imported', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([
            {
                id: 'viewonly',
                label: 'Watch',
                source: 'viewonly',
                address: '5viewonly',
                createdAt: '2026-01-01T00:00:00.000Z',
            },
        ]);

        await updateWallet('viewonly', {
            source: 'imported',
            cryptoType: 'ed25519',
            label: 'Imported',
        });

        expect(await getWallets()).toEqual([
            expect.objectContaining({
                id: 'viewonly',
                label: 'Imported',
                source: 'imported',
                cryptoType: 'ed25519',
            }),
        ]);
    });
});

describe('the migration write', () => {
    it('never puts back a list an account was added to meanwhile', async () => {
        const { addWallet } = require('../wallet-store') as typeof import('../wallet-store');
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([
            {
                id: 'legacy-local',
                label: 'Legacy local',
                source: 'created',
                address: '5legacy',
                createdAt: '2026-01-01T00:00:00.000Z',
            },
        ]);
        await Promise.all([
            addWallet({
                id: 'watch',
                label: 'Watch',
                source: 'viewonly',
                address: '5watch',
                createdAt: '2026-01-01T00:00:00.000Z',
            }),
            getWallets(),
        ]);
        const stored = JSON.parse(mockAsyncStorageData['@taoapp:wallets']);
        expect(stored.map((wallet: { id: string }) => wallet.id)).toEqual([
            'legacy-local',
            'watch',
        ]);
        expect(stored[0].cryptoType).toBe('sr25519');
    });
});

describe('an account of a source this build does not know', () => {
    const kept = {
        id: 'watch',
        label: 'Watch',
        source: 'viewonly',
        address: '5watch',
        createdAt: '2026-01-01T00:00:00.000Z',
    };
    const unknown = {
        id: 'walletconnect',
        label: 'Remote wallet',
        source: 'walletconnect',
        address: '5walletconnect',
        createdAt: '2026-01-01T00:00:00.000Z',
        connectedApp: 'Remote wallet',
    };
    const storedIds = () =>
        JSON.parse(mockAsyncStorageData['@taoapp:wallets']).map(
            (wallet: { id: string }) => wallet.id
        );

    it('is left out of the list and erased from disk', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([unknown, kept]);

        expect(await getWallets()).toEqual([kept]);
        expect(storedIds()).toEqual(['watch']);
    });

    it('includes a dev account: Developer mode lends it, the store never keeps it', async () => {
        const dev = { ...unknown, id: 'dev-alice', label: 'Alice', source: 'dev' };
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([dev, kept]);

        expect(await getWallets()).toEqual([kept]);
        expect(storedIds()).toEqual(['watch']);
    });

    it('never comes back with a later write, even when the erase itself failed', async () => {
        const { addWallet, renameWallet } =
            require('../wallet-store') as typeof import('../wallet-store');
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([unknown, kept]);
        mockSetItemError = new Error('storage unavailable');

        expect(await getWallets()).toEqual([kept]);
        expect(storedIds()).toEqual(['walletconnect', 'watch']);

        mockSetItemError = null;
        await renameWallet('watch', 'Renamed');
        expect(storedIds()).toEqual(['watch']);

        await addWallet({ ...kept, id: 'second', address: '5second', source: 'viewonly' });
        expect(storedIds()).toEqual(['watch', 'second']);
        expect(await getWallets()).not.toContainEqual(
            expect.objectContaining({ id: 'walletconnect' })
        );
    });

    it('cannot be changed back in by id', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([unknown]);

        await updateWallet('walletconnect', { label: 'Again' });
        await setHiddenFromPortfolio('walletconnect', true);

        expect(await getWallets()).toEqual([]);
        expect(storedIds()).toEqual([]);
    });
});

describe('showing an account in the portfolio', () => {
    const stored = {
        id: 'watch',
        label: 'Watch',
        source: 'viewonly' as const,
        address: '5watch',
        createdAt: '2026-01-01T00:00:00.000Z',
    };

    it('hides with the flag and shows again by removing the key, never writing false', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([stored]);

        await setHiddenFromPortfolio('watch', true);
        expect((await getWallets())[0].hiddenFromPortfolio).toBe(true);

        await setHiddenFromPortfolio('watch', false);
        const [shown] = await getWallets();
        expect(shown).toEqual(stored);
        expect(
            'hiddenFromPortfolio' in JSON.parse(mockAsyncStorageData['@taoapp:wallets'])[0]
        ).toBe(false);
    });

    it('leaves the list untouched for an account that is gone', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([stored]);
        await setHiddenFromPortfolio('missing', true);
        expect(await getWallets()).toEqual([stored]);
    });

    it('counts an account unless it was hidden', () => {
        expect(isShownInPortfolio({})).toBe(true);
        expect(isShownInPortfolio({ hiddenFromPortfolio: undefined })).toBe(true);
        expect(isShownInPortfolio({ hiddenFromPortfolio: true })).toBe(false);
    });
});

describe('updateLedgerDevice', () => {
    const { encodeAddress } = require('@polkadot/util-crypto');
    const { u8aToHex } = require('@polkadot/util');
    const { updateLedgerDevice } = require('../wallet-store') as typeof import('../wallet-store');
    const key = new Uint8Array(32).fill(7);
    const ledgerAccount = {
        id: 'ledger-a',
        label: 'Ledger',
        source: 'ledger',
        address: encodeAddress(key, 42),
        createdAt: '2026-10-07',
        cryptoType: 'ed25519',
        ledger: {
            version: 1,
            protocol: 'generic',
            app: 'Polkadot',
            cryptoType: 'ed25519',
            ss58Prefix: 42,
            publicKey: u8aToHex(key),
            derivationPath: "m/44'/354'/0'/0'/0'",
            accountIndex: 0,
            addressOffset: 0,
            deviceId: 'old-device',
            deviceModel: 'nanoS',
            deviceName: 'Old name',
        },
    };
    const stored = () => JSON.parse(mockAsyncStorageData['@taoapp:wallets'])[0];

    beforeEach(() => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([ledgerAccount]);
    });

    it('replaces the device and nothing else', async () => {
        const updated = await updateLedgerDevice('ledger-a', {
            deviceId: 'new-device',
            deviceModel: 'nanoX',
            deviceModelName: 'Ledger Nano X',
        });
        expect(updated?.ledger).toEqual({
            ...ledgerAccount.ledger,
            deviceId: 'new-device',
            deviceModel: 'nanoX',
            deviceModelName: 'Ledger Nano X',
            // A name the new device does not advertise is not carried over from the old one.
            deviceName: undefined,
        });
        expect(stored().ledger.deviceName).toBeUndefined();
        expect(stored().ledger.publicKey).toBe(ledgerAccount.ledger.publicKey);
        expect(stored().ledger.derivationPath).toBe(ledgerAccount.ledger.derivationPath);
    });

    it('writes nothing for the device already recorded', async () => {
        const before = mockAsyncStorageData['@taoapp:wallets'];
        expect(
            await updateLedgerDevice('ledger-a', {
                deviceId: 'old-device',
                deviceModel: 'nanoS',
                deviceName: 'Old name',
            })
        ).toBeNull();
        expect(mockAsyncStorageData['@taoapp:wallets']).toBe(before);
    });

    it('writes nothing that would not pass the import check, nor for a missing account', async () => {
        expect(
            await updateLedgerDevice('ledger-a', { deviceId: 'new-device', deviceName: '  ' })
        ).toBeNull();
        expect(stored().ledger.deviceId).toBe('old-device');
        expect(await updateLedgerDevice('gone', { deviceId: 'new-device' })).toBeNull();
    });

    it('keeps a rename and a hide made while the device is being recorded', async () => {
        const { renameWallet } = require('../wallet-store') as typeof import('../wallet-store');
        await Promise.all([
            updateLedgerDevice('ledger-a', { deviceId: 'new-device', deviceModel: 'nanoX' }),
            renameWallet('ledger-a', 'Cold'),
            setHiddenFromPortfolio('ledger-a', true),
        ]);
        expect(stored()).toMatchObject({
            label: 'Cold',
            hiddenFromPortfolio: true,
            ledger: { deviceId: 'new-device', deviceModel: 'nanoX' },
        });
    });

    it('goes on with the next change after one fails', async () => {
        const { addWallet, renameWallet } =
            require('../wallet-store') as typeof import('../wallet-store');
        await expect(addWallet(ledgerAccount as never)).rejects.toThrow('already exists');
        await renameWallet('ledger-a', 'After');
        expect(stored().label).toBe('After');
    });
});

describe('upgradeWatchedToLedger', () => {
    const { encodeAddress } = require('@polkadot/util-crypto');
    const { u8aToHex } = require('@polkadot/util');
    const { upgradeWatchedToLedger } =
        require('../wallet-store') as typeof import('../wallet-store');
    const key = new Uint8Array(32).fill(8);
    const ledgerAddress = encodeAddress(key, 42);
    const descriptor = {
        version: 1,
        protocol: 'generic',
        app: 'Polkadot',
        cryptoType: 'ed25519',
        ss58Prefix: 42,
        publicKey: u8aToHex(key),
        derivationPath: "m/44'/354'/0'/0'/0'",
        accountIndex: 0,
        addressOffset: 0,
    } as const;
    const watched = (address: string) => ({
        id: 'watched',
        label: 'Watched',
        source: 'viewonly',
        address,
        createdAt: '2026-10-09',
    });
    const stored = () => JSON.parse(mockAsyncStorageData['@taoapp:wallets'])[0];

    it('upgrades a watched address typed under another prefix, and keeps the Ledger form', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([watched(encodeAddress(key, 0))]);
        const upgraded = await upgradeWatchedToLedger('watched', ledgerAddress, descriptor, 'Nano');
        expect(upgraded).toMatchObject({ source: 'ledger', address: ledgerAddress, label: 'Nano' });
        expect(stored()).toMatchObject({ id: 'watched', source: 'ledger', address: ledgerAddress });
    });

    it('refuses another account', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([
            watched(encodeAddress(new Uint8Array(32).fill(9), 42)),
        ]);
        expect(
            await upgradeWatchedToLedger('watched', ledgerAddress, descriptor, 'Nano')
        ).toBeNull();
        expect(stored().source).toBe('viewonly');
    });
});

describe('updateWallet: an address is respelled, never moved', () => {
    const { encodeAddress } = jest.requireActual(
        '@polkadot/util-crypto'
    ) as typeof import('@polkadot/util-crypto');
    const key = `0x${'11'.repeat(32)}`;
    const other = `0x${'22'.repeat(32)}`;

    it('takes the same account under another ss58 prefix, and refuses another account', async () => {
        mockAsyncStorageData['@taoapp:wallets'] = JSON.stringify([
            {
                id: 'watched',
                label: 'Watch',
                source: 'viewonly',
                address: encodeAddress(key, 0),
                createdAt: '2026-01-01T00:00:00.000Z',
            },
        ]);
        await updateWallet('watched', { source: 'imported', address: encodeAddress(key, 42) });
        expect((await getWallets())[0]).toMatchObject({
            source: 'imported',
            address: encodeAddress(key, 42),
        });
        await expect(
            updateWallet('watched', { address: encodeAddress(other, 42) })
        ).rejects.toThrow('keeps its account');
        expect((await getWallets())[0].address).toBe(encodeAddress(key, 42));
    });
});
