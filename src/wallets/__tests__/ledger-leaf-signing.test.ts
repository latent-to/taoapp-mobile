/**
 * A route's leaf on a Ledger signs as itself, not as whichever Ledger account is active: the
 * device is asked for the leaf's own key at the leaf's own path, and only that key may sign.
 */
import { LedgerWalletAdapter } from '@/src/wallets/LedgerWalletAdapter';
import { buildLedgerDerivationPath } from '@/src/lib/ledger-account';
import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';

jest.mock('@/src/lib/ledger-transaction', () => ({
    assertLedgerPreparedTransaction: jest.fn(),
    revalidateLedgerPreparedTransaction: jest.fn(async () => undefined),
    verifyAndAssembleLedgerTransaction: () => '0xsigned-by-leaf',
}));

const leafKey = new Uint8Array(32).fill(1);
const activeKey = new Uint8Array(32).fill(2);
const row = (id: string, publicKey: Uint8Array, index: number) => ({
    id,
    source: 'ledger' as const,
    address: encodeAddress(publicKey, 42),
    label: id,
    createdAt: '2026-10-15',
    ledger: {
        version: 1 as const,
        protocol: 'generic' as const,
        app: 'Polkadot' as const,
        cryptoType: 'ed25519' as const,
        ss58Prefix: 42 as const,
        publicKey: u8aToHex(publicKey),
        derivationPath: buildLedgerDerivationPath(index, 0),
        accountIndex: index,
        addressOffset: 0,
        deviceId: 'device-1',
    },
});
const leaf = row('leaf', leafKey, 1);
const active = row('active', activeKey, 0);

function fixture() {
    let connected = false;
    const sdk = {
        listenToAvailableDevices: jest.fn((next: any) => {
            next([{ id: 'device-1', name: 'TEST', model: 'nanoX' }]);
            return () => {};
        }),
        stopDiscovering: jest.fn(async () => {}),
        connect: jest.fn(async () => {
            connected = true;
            return 'session-1';
        }),
        disconnect: jest.fn(async () => {
            connected = false;
        }),
        isConnected: jest.fn(() => connected),
        observeDeviceStatus: jest.fn((_id: string, next: any) => {
            next('ready');
            return () => {};
        }),
        // The device holds the leaf's key at the leaf's path.
        getAddress: jest.fn(() => ({
            cancel: jest.fn(),
            subscribe: (next: any) => {
                next({ output: { address: leaf.address, publicKey: leafKey } });
                return () => {};
            },
        })),
        signTransaction: jest.fn(() => ({
            cancel: jest.fn(),
            subscribe: (next: any) => {
                next({ output: new Uint8Array(65) });
                return () => {};
            },
        })),
    };
    const adapter = new LedgerWalletAdapter(async () => sdk as never, true);
    adapter.setActiveWallet(active);
    const options = { signal: new AbortController().signal, isCurrent: () => true };
    return { adapter, sdk, options };
}

const prepared = { blobHex: '0x00', proofHex: '0x00' } as never;
const payload = (address: string) => ({ address, mode: 1 }) as never;

it('connects and signs as the leaf named; the active account is never shown connected through it', async () => {
    const f = fixture();
    await expect(f.adapter.connect({ ...f.options, account: leaf })).resolves.toBe(leaf.address);
    await expect(
        f.adapter.signTransaction(payload(leaf.address), {
            prepared,
            options: f.options,
            account: leaf,
        })
    ).resolves.toBe('0xsigned-by-leaf');
    expect(f.sdk.signTransaction).toHaveBeenCalledTimes(1);
    // The device worked for the leaf: nothing it proved is the active account's.
    expect(f.adapter.getConnectionState().accountId).toBe('leaf');
    expect(f.adapter.getVerifiedSessionIdentity()).toBeNull();
    expect(await f.adapter.checkSessionValid()).toBe(false);
    expect(f.adapter.getConnectedDevice()).toBeNull();
    await f.adapter.disconnect();
});

it('without the leaf named, the active account’s key is required and the device refuses', async () => {
    const f = fixture();
    await f.adapter.connect({ ...f.options, account: leaf });
    await expect(
        f.adapter.signTransaction(payload(leaf.address), { prepared, options: f.options })
    ).rejects.toMatchObject({ code: 'wrong-account' });
    await expect(f.adapter.connect(f.options)).rejects.toMatchObject({ code: 'wrong-account' });
    expect(f.sdk.signTransaction).not.toHaveBeenCalled();
    await f.adapter.disconnect();
});

it('a leaf whose payload names another address is refused before the device', async () => {
    const f = fixture();
    await f.adapter.connect({ ...f.options, account: leaf });
    await expect(
        f.adapter.signTransaction(payload(active.address), {
            prepared,
            options: f.options,
            account: leaf,
        })
    ).rejects.toMatchObject({ code: 'wrong-account' });
    expect(f.sdk.signTransaction).not.toHaveBeenCalled();
    await f.adapter.disconnect();
});
