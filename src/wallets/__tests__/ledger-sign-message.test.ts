/**
 * A site's message on a Ledger: the device is asked for the account's own key first, then shown the
 * wrapped bytes; a site gets 64 bytes, and only when they are this account's signature of them.
 */
import { LedgerWalletAdapter } from '@/src/wallets/LedgerWalletAdapter';
import { buildLedgerDerivationPath } from '@/src/lib/ledger-account';
import { LedgerOperationError } from '@/src/types/ledger';
import { encodeAddress } from '@polkadot/util-crypto';
import { stringToU8a, u8aToHex, u8aWrapBytes } from '@polkadot/util';
import { ed25519 } from '@noble/curves/ed25519';

const secret = new Uint8Array(32).fill(3);
const publicKey = ed25519.getPublicKey(secret);
const account = {
    id: 'ledger-0',
    source: 'ledger' as const,
    address: encodeAddress(publicKey, 42),
    label: 'Ledger 0',
    createdAt: '2026-11-04',
    ledger: {
        version: 1 as const,
        protocol: 'generic' as const,
        app: 'Polkadot' as const,
        cryptoType: 'ed25519' as const,
        ss58Prefix: 42 as const,
        publicKey: u8aToHex(publicKey),
        derivationPath: buildLedgerDerivationPath(0, 0),
        accountIndex: 0,
        addressOffset: 0,
        deviceId: 'device-1',
    },
};
const message = stringToU8a('tao.app wants you to sign in');
const wrapped = u8aWrapBytes(message);

const answering = (event: unknown) => ({
    cancel: jest.fn(),
    subscribe: (next: (event: never) => void) => {
        next(event as never);
        return () => {};
    },
});
const signedAnswer = (bytes: Uint8Array) => {
    const answer = new Uint8Array(65);
    answer.set(ed25519.sign(bytes, secret), 1);
    return answer;
};

function fixture(signRaw: jest.Mock, devicePublicKey: Uint8Array = publicKey) {
    let connected = false;
    const sdk = {
        listenToAvailableDevices: jest.fn((next: (devices: unknown[]) => void) => {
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
        observeDeviceStatus: jest.fn((_id: string, next: (status: string) => void) => {
            next('ready');
            return () => {};
        }),
        getAddress: jest.fn(() =>
            answering({
                output: {
                    address: encodeAddress(devicePublicKey, 42),
                    publicKey: devicePublicKey,
                },
            })
        ),
        signTransaction: jest.fn(),
        signRaw,
    };
    const adapter = new LedgerWalletAdapter(async () => sdk as never, true);
    const options = { signal: new AbortController().signal, isCurrent: () => true };
    return { adapter, sdk, options };
}

const sign = async (f: ReturnType<typeof fixture>) => {
    await f.adapter.connect({ ...f.options, account });
    return f.adapter.signMessageBytes(message, { account, options: f.options });
};

it('shows the device the wrapped bytes at the account’s path and gives the site 64 bytes', async () => {
    const signRaw = jest.fn(() => answering({ output: signedAnswer(wrapped) }));
    const f = fixture(signRaw);
    const signature = await sign(f);
    expect(signRaw).toHaveBeenCalledWith('session-1', account.ledger.derivationPath, wrapped);
    expect(signature).toBe(u8aToHex(ed25519.sign(wrapped, secret)));
    await f.adapter.disconnect();
});

it('signs nothing on a device holding another key', async () => {
    const signRaw = jest.fn();
    const f = fixture(signRaw, new Uint8Array(32).fill(9));
    await expect(sign(f)).rejects.toBeInstanceOf(LedgerOperationError);
    expect(signRaw).not.toHaveBeenCalled();
    await f.adapter.disconnect();
});

it('says the person declined, and holds no signature', async () => {
    const f = fixture(jest.fn(() => answering({ error: new LedgerOperationError('rejected') })));
    await expect(sign(f)).rejects.toMatchObject({ code: 'rejected' });
    await f.adapter.disconnect();
});

it('refuses an answer that is not this account’s signature of these bytes', async () => {
    const f = fixture(jest.fn(() => answering({ output: signedAnswer(stringToU8a('other')) })));
    await expect(sign(f)).rejects.toMatchObject({ code: 'device-error' });
    await f.adapter.disconnect();
});
