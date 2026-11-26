import { LedgerWalletAdapter } from '@/src/wallets/LedgerWalletAdapter';
import { buildLedgerDerivationPath } from '@/src/lib/ledger-account';
import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';

const key = new Uint8Array(32).fill(1);
const address = encodeAddress(key, 42);
const wallet = (id = 'a', index = 0) => ({
    id,
    source: 'ledger' as const,
    address,
    label: id,
    createdAt: '2026-10-06',
    ledger: {
        version: 1 as const,
        protocol: 'generic' as const,
        app: 'Polkadot' as const,
        cryptoType: 'ed25519' as const,
        ss58Prefix: 42 as const,
        publicKey: u8aToHex(key),
        derivationPath: buildLedgerDerivationPath(index, 0),
        accountIndex: index,
        addressOffset: 0,
        deviceId: 'device-1',
    },
});
function fixture() {
    let connected = false,
        status = 'ready';
    const observers = new Set<(value: any) => void>();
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
            observers.add(next);
            next(status);
            return () => observers.delete(next);
        }),
        getAddress: jest.fn(() => ({
            cancel: jest.fn(),
            subscribe: (next: any) => {
                next({ output: { address, publicKey: key } });
                return () => {};
            },
        })),
        signTransaction: jest.fn(),
        signRaw: jest.fn(),
    };
    const adapter = new LedgerWalletAdapter(async () => sdk, true);
    const controller = new AbortController();
    const options = { signal: controller.signal, isCurrent: () => !controller.signal.aborted };
    return {
        adapter,
        sdk,
        options,
        controller,
        observers,
        emit: (s: string) => {
            status = s;
            for (const fn of [...observers]) fn(s);
        },
    };
}
it('switching idle accounts retains BLE and requires a fresh key check', async () => {
    const f = fixture();
    f.adapter.setActiveWallet(wallet());
    await f.adapter.connect(f.options);
    f.adapter.setActiveWallet(wallet('b', 1));
    expect(await f.adapter.checkSessionValid()).toBe(false);
    await f.adapter.connect(f.options);
    expect(f.sdk.connect).toHaveBeenCalledTimes(1);
    expect(f.sdk.getAddress).toHaveBeenCalledTimes(2);
    await f.adapter.disconnect();
});
it('names the connected device only for a connection whose key was proven', async () => {
    const f = fixture();
    f.adapter.setActiveWallet(wallet());
    expect(f.adapter.getConnectedDevice()).toBeNull();
    await f.adapter.connect(f.options);
    expect(f.adapter.getConnectedDevice()).toMatchObject({
        deviceId: 'device-1',
        deviceName: 'TEST',
    });
    // Another account on the same transport: nothing is proven for it until its own check.
    f.adapter.setActiveWallet(wallet('b', 1));
    expect(await f.adapter.checkSessionValid()).toBe(false);
    expect(f.adapter.getConnectedDevice()).toBeNull();
    await f.adapter.disconnect();
});
it('idle cancellation revokes account authority but permits verified reuse', async () => {
    const f = fixture();
    f.adapter.setActiveWallet(wallet());
    await f.adapter.connect(f.options);
    f.controller.abort();
    expect(f.adapter.getVerifiedSessionIdentity()).toBeNull();
    await f.adapter.connect({ signal: new AbortController().signal });
    expect(f.sdk.disconnect).not.toHaveBeenCalled();
    await f.adapter.disconnect();
});
it('a second connect verifies the account over the same transport', async () => {
    const f = fixture();
    f.adapter.setActiveWallet(wallet());
    await f.adapter.connect(f.options);
    await f.adapter.connect(f.options);
    expect(f.sdk.connect).toHaveBeenCalledTimes(1);
    expect(f.sdk.disconnect).not.toHaveBeenCalled();
    await f.adapter.disconnect();
});
it('one session observer survives reconnect and observes app readiness', async () => {
    const f = fixture();
    f.adapter.setActiveWallet(wallet());
    await f.adapter.connect(f.options);
    expect(f.observers.size).toBe(1);
    f.emit('open-app');
    expect(await f.adapter.checkSessionValid()).toBe(false);
    f.emit('ready');
    expect(await f.adapter.checkSessionValid()).toBe(true);
    await f.adapter.disconnect();
});
it('successful import releases import-only revocation without dropping readiness observation', async () => {
    const f = fixture();
    f.adapter.setActiveWallet(wallet());
    await f.adapter.connect(f.options);
    const receipt = await f.adapter.getAccount(0, 0, f.options);
    const w = { ...wallet(), ledger: receipt.descriptor };
    f.adapter.completeImport(receipt, w, f.options);
    expect(await f.adapter.checkSessionValid()).toBe(true);
    expect(f.observers.size).toBe(1);
    f.emit('open-app');
    expect(await f.adapter.checkSessionValid()).toBe(false);
    f.emit('ready');
    expect(await f.adapter.checkSessionValid()).toBe(true);
    expect(f.sdk.disconnect).not.toHaveBeenCalled();
    await f.adapter.disconnect();
});
it('saved device ID cannot authorize a different public key', async () => {
    const f = fixture();
    const other = new Uint8Array(32).fill(2);
    f.sdk.getAddress.mockImplementation(() => ({
        cancel: jest.fn(),
        subscribe: (next: any) => {
            next({ output: { address: encodeAddress(other, 42), publicKey: other } });
            return () => {};
        },
    }));
    f.adapter.setActiveWallet(wallet());
    await expect(f.adapter.connect(f.options)).rejects.toMatchObject({ code: 'wrong-account' });
    expect(f.adapter.getVerifiedSessionIdentity()).toBeNull();
    await f.adapter.disconnect();
});
it('a connection which resolves after cancellation is closed before retry can proceed', async () => {
    const f = fixture();
    let release!: (id: string) => void;
    let entered!: () => void;
    const started = new Promise<void>(r => {
        entered = r;
    });
    f.sdk.connect.mockImplementation(() => {
        entered();
        return new Promise(r => {
            release = r;
        });
    });
    f.adapter.setActiveWallet(wallet());
    const work = f.adapter.connect(f.options);
    const rejected = expect(work).rejects.toMatchObject({ code: 'cancelled' });
    await started;
    f.controller.abort();
    await rejected;
    expect(f.adapter.isCleanupPending()).toBe(true);
    release('late-session');
    await f.adapter.disconnect();
    expect(f.sdk.disconnect).toHaveBeenCalledWith('late-session');
    expect(f.adapter.isCleanupPending()).toBe(false);
});
it('waits for app readiness even while the public status is still checking the account', async () => {
    const f = fixture();
    f.emit('checking-app');
    f.adapter.setActiveWallet(wallet());
    const work = f.adapter.connect(f.options);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(f.adapter.getConnectionState().status).toBe('checking-app');
    expect(f.sdk.getAddress).not.toHaveBeenCalled();
    f.emit('ready');
    await work;
    expect(await f.adapter.checkSessionValid()).toBe(true);
    await f.adapter.disconnect();
});
it.each(['open-app', 'unlock-device'])('revokes unfinished import receipts on %s', async status => {
    const f = fixture();
    f.adapter.setActiveWallet(wallet());
    await f.adapter.connect(f.options);
    const receipt = await f.adapter.getAccount(0, 0, f.options);
    expect(f.adapter.canRegisterAccount(receipt, f.options.signal)).toBe(true);
    f.emit(status);
    expect(f.adapter.canRegisterAccount(receipt, f.options.signal)).toBe(false);
    await f.adapter.disconnect();
    expect(f.sdk.disconnect).toHaveBeenCalledTimes(1);
});

it('serializes passive scan cleanup before reconnect and never treats an advertisement as ready', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    const f = fixture();
    let release!: () => void;
    const stopped = new Promise<void>(resolve => {
        release = resolve;
    });
    f.sdk.stopDiscovering.mockImplementationOnce(() => stopped);
    f.adapter.setActiveWallet(wallet());
    let work: Promise<string> | undefined;
    const available = jest.fn(() => {
        work = f.adapter.connect(f.options);
    });
    f.adapter.watchSavedDevice(available, jest.fn(), f.options);
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(f.adapter.getConnectionState().status).toBe('disconnected');
    await jest.advanceTimersByTimeAsync(0);
    expect(available).toHaveBeenCalledTimes(1);
    expect(f.sdk.connect).not.toHaveBeenCalled();
    expect(f.adapter.getVerifiedSessionIdentity()).toBeNull();
    release();
    await work;
    expect(await f.adapter.checkSessionValid()).toBe(true);
    await f.adapter.disconnect();
    jest.useRealTimers();
});

it('preempting a passive scan also cancels its pending advertisement handoff', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    const f = fixture();
    f.adapter.setActiveWallet(wallet());
    const available = jest.fn();
    f.adapter.watchSavedDevice(available, jest.fn(), f.options, Date.now() + 30_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    // Import/manual scanning is a replacement owner, even without aborting the old signal.
    const stop = f.adapter.discoverDevices(jest.fn(), jest.fn());
    await new Promise<void>(resolve => setImmediate(resolve));
    await jest.advanceTimersByTimeAsync(29_999);
    expect(available).not.toHaveBeenCalled();
    expect(f.sdk.connect).not.toHaveBeenCalled();
    stop();
    await f.adapter.disconnect();
    jest.useRealTimers();
});
