import { Platform } from 'react-native';
import { hexToU8a, u8aToHex } from '@polkadot/util';
import {
    buildLedgerDerivationPath,
    isValidLedgerAccountDescriptor,
    ledgerDeviceFields,
    type LedgerDeviceFields,
} from '@/src/lib/ledger-account';
import type {
    LedgerAccountDescriptor,
    StoredWallet,
    TransactionPayload,
    WalletAdapter,
} from '@/src/types/wallet';
import {
    LedgerOperationError,
    normalizeLedgerError,
    type LedgerConnectionState,
    type LedgerDevice,
    type LedgerDeviceStatus,
    type LedgerOperationOptions,
    type VerifiedLedgerAccount,
} from '@/src/types/ledger';
import {
    assertLedgerPreparedTransaction,
    revalidateLedgerPreparedTransaction,
    verifyAndAssembleLedgerTransaction,
    type LedgerPreparedTransaction,
} from '@/src/lib/ledger-transaction';
import { ledgerMessageBytes, verifiedMessageSignature } from '@/src/lib/ledger-sign-raw';
import type { LedgerSdk, LedgerSdkAction, LedgerSdkFactory } from './ledger-sdk-types';
import { LEDGER_APP_NAME } from '@/src/types/wallet';

type Operation = {
    identity: object;
    options: LedgerOperationOptions;
    alive: boolean;
    busy: boolean;
    cleanups: Set<() => void>;
    observers: Set<() => void>;
    importStatus?: LedgerDeviceStatus;
    operationProgress?: LedgerConnectionState['operationProgress'];
    cancelled: Set<(error: LedgerOperationError) => void>;
    detach: () => void;
    timer?: ReturnType<typeof setTimeout>;
};

const CLEANUP_TIMEOUT_MS = 3_000;

/** A stored Ledger account, as much of it as the device needs. */
type LedgerAccountRow = Pick<StoredWallet, 'id' | 'source' | 'address' | 'ledger'>;

export class LedgerWalletAdapter implements WalletAdapter {
    readonly name = 'Ledger';
    private sdkPromise?: Promise<LedgerSdk>;
    private sdk?: LedgerSdk;
    private operation?: Operation;
    private session?: {
        id: string;
        deviceId: string;
        owner: Operation;
        verified: boolean;
        /** The account whose key this session proved: only that account may use it. */
        accountId?: string;
        status: LedgerDeviceStatus;
        unsubscribe?: () => void;
        observers: Set<() => void>;
    };
    private connectionState: LedgerConnectionState = { status: 'disconnected' };
    private readonly connectionListeners = new Set<() => void>();
    private teardown: Promise<void> = Promise.resolve();
    private pendingCleanups = 0;
    private cleanupFailed = false;
    private pendingConnections = new Set<Operation>();
    private activeWallet?: LedgerAccountRow;
    /** The account the device is working for: the active one, or a route's leaf. */
    private workingAccountId?: string;
    private selectedDevice?: LedgerDevice;
    private devices = new Map<string, LedgerDevice>();
    private receipts = new WeakMap<VerifiedLedgerAccount, Operation>();

    constructor(
        private readonly factory: LedgerSdkFactory = async () =>
            (await import('./ledger-sdk')).createLedgerSdk(),
        private readonly nativeAvailable = Platform.OS === 'ios' || Platform.OS === 'android'
    ) {}

    getConnectionState = (): LedgerConnectionState => this.connectionState;
    subscribeConnection = (listener: () => void): (() => void) => {
        this.connectionListeners.add(listener);
        return () => {
            this.connectionListeners.delete(listener);
        };
    };

    private publishConnection(
        status?: LedgerConnectionState['status'],
        errorCode?: LedgerConnectionState['errorCode']
    ): void {
        const session = this.session;
        const next: LedgerConnectionState = {
            accountId: this.workingAccountId ?? this.activeWallet?.id,
            status:
                status ??
                (!session || !session.owner.alive
                    ? 'disconnected'
                    : session.status === 'ready' && !session.verified
                      ? 'checking-app'
                      : session.status),
            ...(session?.owner.alive &&
            session.owner.busy &&
            session.status === 'ready' &&
            session.owner.operationProgress
                ? { operationProgress: session.owner.operationProgress }
                : {}),
            ...(errorCode ? { errorCode } : {}),
        };
        if (JSON.stringify(next) === JSON.stringify(this.connectionState)) return;
        this.connectionState = next;
        this.connectionListeners.forEach(listener => listener());
    }

    private monitorSession(session: NonNullable<LedgerWalletAdapter['session']>): void {
        const unsubscribe = this.sdk!.observeDeviceStatus(
            session.id,
            status => {
                if (this.session !== session) return;
                session.status = status;
                if (status === 'disconnected') {
                    this.invalidate(session.owner, new LedgerOperationError('disconnected'));
                    this.dropSession(session.owner);
                } else {
                    session.observers.forEach(listener => listener());
                    this.publishConnection();
                }
            },
            error => {
                if (this.session !== session) return;
                this.invalidate(session.owner, normalizeLedgerError(error));
                this.dropSession(session.owner);
            }
        );
        if (this.session === session) session.unsubscribe = unsubscribe;
        else unsubscribe();
    }

    isAvailable(): Promise<boolean> {
        return Promise.resolve(this.nativeAvailable);
    }

    /** Public read access survives missing/invalid persisted descriptors; device use does not. */
    setActiveWallet(wallet: Pick<StoredWallet, 'id' | 'source' | 'address' | 'ledger'>): void {
        if (wallet.source !== 'ledger') throw new LedgerOperationError('invalid-account');
        const previous = this.activeWallet;
        if (
            previous?.id !== wallet.id ||
            previous?.address !== wallet.address ||
            previous?.ledger?.derivationPath !== wallet.ledger?.derivationPath ||
            previous?.ledger?.publicKey !== wallet.ledger?.publicKey ||
            previous?.ledger?.app !== wallet.ledger?.app
        ) {
            if (this.operation) this.invalidate(this.operation, undefined, true);
            if (this.session && this.session.deviceId !== wallet.ledger?.deviceId)
                this.dropSession(this.session.owner);
        }
        this.activeWallet = { ...wallet, ledger: wallet.ledger ? { ...wallet.ledger } : undefined };
        this.workingAccountId = undefined;
        this.publishConnection();
    }

    /** Whether the session proved the active account's own key. */
    private provenForActive(session: NonNullable<LedgerWalletAdapter['session']>): boolean {
        return session.accountId !== undefined && session.accountId === this.activeWallet?.id;
    }

    getAddress(): Promise<string | null> {
        return Promise.resolve(this.activeWallet?.address ?? null);
    }
    getSupportedChains(): string[] {
        return [];
    }

    private assert(op: Operation): void {
        if (
            !op.alive ||
            this.operation !== op ||
            op.options.signal?.aborted ||
            op.options.isCurrent?.() === false
        ) {
            this.invalidate(op);
            throw new LedgerOperationError('cancelled');
        }
    }

    private dropSession(op: Operation): void {
        if (this.session?.owner !== op) return;
        const session = this.session;
        const id = session.id;
        this.session = undefined;
        this.devices.delete(session.deviceId);
        session.unsubscribe?.();
        this.enqueueCleanup(async () => {
            await this.sdk?.disconnect(id);
        });
        this.publishConnection();
    }

    private enqueueCleanup(cleanup: () => Promise<void>): void {
        this.pendingCleanups += 1;
        this.teardown = this.teardown
            .then(cleanup)
            .catch(error => {
                if (typeof __DEV__ !== 'undefined' && __DEV__) {
                    console.log('[Ledger] cleanup failed', {
                        name: error?.name,
                        tag: error?._tag,
                        code: error?.code,
                        errorCode: error?.errorCode,
                        iosCode: error?.iosErrorCode,
                    });
                }
                this.cleanupFailed = true;
            })
            .finally(() => {
                this.pendingCleanups -= 1;
            });
    }

    /** Native connect has no public abort-before-session API. Retry stays serialized. */
    isCleanupPending(): boolean {
        return this.pendingCleanups > 0 || [...this.pendingConnections].some(op => !op.alive);
    }

    private async waitForCleanup(): Promise<void> {
        if (this.cleanupFailed) throw new LedgerOperationError('cleanup-failed');
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                this.teardown,
                new Promise<never>((_, reject) => {
                    timer = setTimeout(
                        () => reject(new LedgerOperationError('cleanup-pending')),
                        CLEANUP_TIMEOUT_MS
                    );
                }),
            ]);
            if (this.cleanupFailed) throw new LedgerOperationError('cleanup-failed');
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    private finish(op: Operation): void {
        if (op.timer) clearTimeout(op.timer);
        op.timer = undefined;
        for (const cleanup of op.cleanups) {
            try {
                cleanup();
            } catch {
                /* Always continue owned teardown. */
            }
        }
        op.cleanups.clear();
        op.busy = false;
        op.operationProgress = undefined;
    }

    private invalidate(
        op: Operation,
        error = new LedgerOperationError('cancelled'),
        preserveIdle = false
    ): void {
        if (!op.alive) return;
        const keepSession = preserveIdle && !op.busy && op.importStatus === undefined;
        op.alive = false;
        if (this.session?.owner === op) this.session.verified = false;
        op.detach();
        // Notify operation consumers before detaching observers, including idle import UI.
        op.cancelled.forEach(reject => reject(error));
        op.cancelled.clear();
        for (const cleanup of op.observers) {
            try {
                cleanup();
            } catch {
                /* Continue owned teardown if a native observer throws. */
            }
        }
        op.observers.clear();
        this.finish(op);
        if (!keepSession) this.dropSession(op);
        this.publishConnection(undefined, error.code === 'cancelled' ? undefined : error.code);
    }

    private begin(options: LedgerOperationOptions, transferSession = false): Operation {
        if (this.operation?.busy) throw new LedgerOperationError('busy');
        const previous = this.operation;
        const session = transferSession ? this.session : undefined;
        const op: Operation = {
            identity: Object.freeze({}),
            options,
            alive: true,
            busy: true,
            cleanups: new Set(),
            observers: new Set(),
            cancelled: new Set(),
            detach: () => {},
        };
        this.operation = op;
        if (session) session.owner = op;
        if (previous) this.invalidate(previous);
        if (!transferSession && this.session) this.dropSession(this.session.owner);
        const abort = () => this.invalidate(op, undefined, true);
        options.signal?.addEventListener('abort', abort, { once: true });
        op.detach = () => options.signal?.removeEventListener('abort', abort);
        this.assert(op);
        const timeout = Math.min(Math.max(options.timeoutMs ?? 60_000, 1), 120_000);
        op.timer = setTimeout(
            () => this.invalidate(op, new LedgerOperationError('timeout')),
            timeout
        );
        return op;
    }

    private async wait<T>(op: Operation, promise: Promise<T>): Promise<T> {
        this.assert(op);
        let rejectCancellation!: (error: LedgerOperationError) => void;
        const cancellation = new Promise<never>((_, reject) => {
            rejectCancellation = reject;
        });
        op.cancelled.add(rejectCancellation);
        try {
            const result = await Promise.race([promise, cancellation]);
            this.assert(op);
            return result;
        } finally {
            op.cancelled.delete(rejectCancellation);
        }
    }

    private async getSdk(op: Operation): Promise<LedgerSdk> {
        if (!this.nativeAvailable) throw new LedgerOperationError('unavailable');
        this.sdkPromise ??= this.factory().then(sdk => {
            this.sdk = sdk;
            return sdk;
        });
        return this.wait(op, this.sdkPromise);
    }

    private progress(
        op: Operation,
        progress: Parameters<NonNullable<LedgerOperationOptions['onProgress']>>[0]
    ): void {
        this.assert(op);
        op.operationProgress =
            progress === 'verify-address' || progress === 'approve-transaction'
                ? progress
                : undefined;
        this.publishConnection(
            this.session?.verified || op.operationProgress ? undefined : progress
        );
        op.options.onProgress?.(progress);
    }

    /** Discovery never auto-selects. Cleanup affects only this scan, even after selection. */
    discoverDevices(
        onDevices: (devices: LedgerDevice[]) => void,
        onError: (error: LedgerOperationError) => void,
        options: LedgerOperationOptions = {}
    ): () => void {
        return this.startDiscovery(onDevices, onError, options);
    }

    /** Foreground passive discovery is cancellable ownership, never connection readiness. */
    watchSavedDevice(
        onAvailable: () => void,
        onError: (error: LedgerOperationError) => void,
        options: LedgerOperationOptions,
        retryAfter = 0
    ): () => void {
        const deviceId = this.activeWallet?.ledger?.deviceId;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let stopped = false;
        const stop = this.startDiscovery(
            devices => {
                if (!devices.some(device => device.id === deviceId)) {
                    if (timer) clearTimeout(timer);
                    timer = undefined;
                    return;
                }
                if (timer) return;
                // Defer even synchronous SDK emissions until the scan owns its cleanup.
                timer = setTimeout(
                    () => {
                        if (stopped || options.signal?.aborted || options.isCurrent?.() === false)
                            return;
                        cancel();
                        onAvailable();
                    },
                    Math.max(0, retryAfter - Date.now())
                );
            },
            error => {
                cancel();
                onError(error);
            },
            options,
            true
        );
        const cancel = () => {
            stopped = true;
            if (timer) clearTimeout(timer);
            options.signal?.removeEventListener('abort', cancel);
            stop();
        };
        this.operation!.cleanups.add(() => {
            stopped = true;
            if (timer) clearTimeout(timer);
            options.signal?.removeEventListener('abort', cancel);
        });
        options.signal?.addEventListener('abort', cancel, { once: true });
        if (options.signal?.aborted) cancel();
        return cancel;
    }

    private startDiscovery(
        onDevices: (devices: LedgerDevice[]) => void,
        onError: (error: LedgerOperationError) => void,
        options: LedgerOperationOptions,
        passive = false
    ): () => void {
        // Selecting a device must be allowed to replace an active scan.
        const op = this.begin({ ...options, timeoutMs: options.timeoutMs ?? 30_000 });
        op.busy = false;
        if (passive) {
            clearTimeout(op.timer);
            op.timer = undefined;
        }
        this.devices.clear();
        void (async () => {
            try {
                await this.wait(op, this.waitForCleanup());
                const sdk = await this.getSdk(op);
                if (!passive) this.progress(op, 'scanning');
                const unsubscribe = sdk.listenToAvailableDevices(
                    devices => {
                        try {
                            this.assert(op);
                            devices.forEach(device => this.devices.set(device.id, device));
                            onDevices(passive ? devices : [...this.devices.values()]);
                        } catch {
                            /* An invalidated scan cannot publish devices. */
                        }
                    },
                    error => {
                        if (!op.alive) return;
                        this.invalidate(op, normalizeLedgerError(error));
                    }
                );
                const cleanup = () => {
                    unsubscribe();
                    this.enqueueCleanup(() => sdk.stopDiscovering());
                };
                if (!op.alive) cleanup();
                else op.cleanups.add(cleanup);
                // Keep a waiter so scan timeout/cancel reaches the error callback.
                await this.wait(op, new Promise<never>(() => {}));
            } catch (error) {
                const wasCurrent = this.operation === op;
                this.invalidate(op);
                if (wasCurrent && normalizeLedgerError(error).code !== 'cancelled')
                    onError(normalizeLedgerError(error));
            }
        })();
        return () => this.invalidate(op);
    }

    async selectDevice(deviceId: string, options: LedgerOperationOptions = {}): Promise<void> {
        const device = this.devices.get(deviceId);
        if (!device) throw new LedgerOperationError('disconnected');
        const op = this.begin(options);
        try {
            await this.wait(op, this.waitForCleanup());
            const sdk = await this.getSdk(op);
            this.enqueueCleanup(() => sdk.stopDiscovering());
            await this.wait(op, this.waitForCleanup());
            this.progress(op, 'connecting');
            this.pendingConnections.add(op);
            const connection = sdk
                .connect(deviceId)
                .then(async id => {
                    if (!op.alive || this.operation !== op) {
                        await sdk.disconnect(id).catch(() => {
                            this.cleanupFailed = true;
                        });
                        throw new LedgerOperationError('cancelled');
                    }
                    this.session = {
                        id,
                        deviceId,
                        owner: op,
                        verified: false,
                        status: 'checking-app',
                        observers: new Set(),
                    };
                    this.monitorSession(this.session);
                    return id;
                })
                .finally(() => {
                    this.pendingConnections.delete(op);
                });
            // DMK cannot cancel connect before it returns a session ID. A retry waits for
            // that late session's cleanup, so it cannot overlap or lose its connection.
            this.teardown = Promise.all([this.teardown, connection.catch(() => {})]).then(() => {});
            await this.wait(op, connection);
            this.selectedDevice = device;
            this.finish(op);
        } catch (error) {
            this.invalidate(op, normalizeLedgerError(error));
            throw normalizeLedgerError(error);
        }
    }

    /** Observe only this operation's session; cancellation/transfer removes the listener. */
    observeDeviceStatus(
        next: (status: LedgerDeviceStatus) => void,
        onError: (error: LedgerOperationError) => void
    ): () => void {
        const session = this.session;
        const sdk = this.sdk;
        if (!session || !sdk || !sdk.isConnected(session.id)) {
            onError(new LedgerOperationError('disconnected'));
            return () => {};
        }
        const op = session.owner;
        this.assert(op);
        let closed = false;
        let unsubscribe: (() => void) | undefined;
        const cleanup = () => {
            if (closed) return;
            closed = true;
            unsubscribe?.();
            op.observers.delete(cleanup);
            op.cancelled.delete(failed);
        };
        const failed = (error: LedgerOperationError) => {
            if (closed) return;
            cleanup();
            onError(error);
        };
        op.observers.add(cleanup);
        op.cancelled.add(failed);
        try {
            const emit = () => {
                if (closed || !op.alive || this.session !== session) return;
                try {
                    this.assert(op);
                    next(session.status);
                } catch (error) {
                    failed(normalizeLedgerError(error));
                }
            };
            session.observers.add(emit);
            unsubscribe = () => {
                session.observers.delete(emit);
            };
            emit();
            if (closed) unsubscribe();
        } catch (error) {
            cleanup();
            throw normalizeLedgerError(error);
        }
        return cleanup;
    }

    private async addressAction(
        op: Operation,
        descriptor: Pick<LedgerAccountDescriptor, 'derivationPath'>,
        checkOnDevice: boolean
    ) {
        const sdk = await this.getSdk(op);
        const session = this.session;
        if (!session || session.owner !== op || !sdk.isConnected(session.id))
            throw new LedgerOperationError('disconnected');
        this.progress(op, 'checking-app');
        await this.runAction<void>(op, {
            cancel() {},
            subscribe: next =>
                this.observeDeviceStatus(
                    status => {
                        if (status === 'disconnected')
                            next({ error: new LedgerOperationError('disconnected') });
                        else if (status === 'ready') next({ output: undefined });
                        else next({ progress: status });
                    },
                    error => next({ error })
                ),
        });
        if (!sdk.isConnected(session.id)) throw new LedgerOperationError('disconnected');
        if (checkOnDevice) this.progress(op, 'verify-address');
        const action = sdk.getAddress(session.id, descriptor.derivationPath, checkOnDevice);
        return this.runAction(op, action);
    }

    private runAction<T>(op: Operation, action: LedgerSdkAction<T>): Promise<T> {
        let unsubscribe: (() => void) | undefined;
        let finished = false;
        const cleanup = () => {
            if (finished) return;
            finished = true;
            unsubscribe?.();
            action.cancel();
        };
        op.cleanups.add(cleanup);
        const result = new Promise<T>((resolve, reject) => {
            unsubscribe = action.subscribe(event => {
                if (!op.alive || finished) return;
                try {
                    this.assert(op);
                    if ('output' in event) resolve(event.output);
                    else if ('error' in event) reject(normalizeLedgerError(event.error));
                    else this.progress(op, event.progress);
                } catch (error) {
                    reject(error);
                }
            });
            if (finished) unsubscribe();
        });
        return this.wait(op, result).finally(() => {
            cleanup();
            op.cleanups.delete(cleanup);
        });
    }

    /** Readiness and receipt revocation have one owner, independent of the UI subscriber. */
    private observeImport(op: Operation): void {
        if (op.importStatus !== undefined) return;
        op.importStatus = 'checking-app';
        let wasReady = false;
        this.observeDeviceStatus(
            status => {
                if (op.importStatus === undefined) return;
                op.importStatus = status;
                if (status === 'ready') wasReady = true;
                if (wasReady && (status === 'open-app' || status === 'unlock-device'))
                    this.invalidate(op, new LedgerOperationError('cancelled'));
            },
            error => this.invalidate(op, error)
        );
    }

    async getAccount(
        accountIndex: number,
        addressOffset: number,
        options: LedgerOperationOptions
    ): Promise<VerifiedLedgerAccount> {
        const derivationPath = buildLedgerDerivationPath(accountIndex, addressOffset);
        if (this.operation?.busy) throw new LedgerOperationError('busy');
        const op =
            this.session?.owner.options.signal === options.signal && this.session?.owner.alive
                ? this.session.owner
                : this.begin(options, true);
        this.assert(op);
        op.options = options;
        op.busy = true;
        if (op.timer) clearTimeout(op.timer);
        op.timer = setTimeout(
            () => this.invalidate(op, new LedgerOperationError('timeout')),
            Math.min(Math.max(options.timeoutMs ?? 60_000, 1), 120_000)
        );
        try {
            this.observeImport(op);
            this.assert(op);
            const result = await this.addressAction(op, { derivationPath }, false);
            const descriptor: LedgerAccountDescriptor = {
                version: 1,
                protocol: 'generic',
                cryptoType: 'ed25519',
                ss58Prefix: 42,
                accountIndex,
                addressOffset,
                app: LEDGER_APP_NAME,
                derivationPath,
                publicKey: u8aToHex(result.publicKey),
                ...(this.selectedDevice ? ledgerDeviceFields(this.selectedDevice) : {}),
            };
            if (!isValidLedgerAccountDescriptor(descriptor, result.address))
                throw new LedgerOperationError('invalid-account');
            this.assert(op);
            const receipt = Object.freeze({
                address: result.address,
                descriptor: Object.freeze(descriptor),
            });
            this.assert(op);
            this.receipts.set(receipt, op);
            this.finish(op);
            return receipt;
        } catch (error) {
            const normalized = normalizeLedgerError(error);
            this.invalidate(op, normalized);
            throw normalized;
        }
    }

    canRegisterAccount(account: VerifiedLedgerAccount, signal: AbortSignal): boolean {
        const op = this.receipts.get(account);
        if (!op || op.options.signal !== signal) return false;
        try {
            this.assert(op);
            return (
                this.session?.owner === op &&
                op.importStatus === 'ready' &&
                this.sdk?.isConnected(this.session.id) === true &&
                isValidLedgerAccountDescriptor(account.descriptor, account.address)
            );
        } catch {
            return false;
        }
    }

    /** Transfer a persisted import to the active account without closing its proven device session. */
    completeImport(
        account: VerifiedLedgerAccount,
        wallet: StoredWallet,
        options: LedgerOperationOptions & { signal: AbortSignal }
    ): void {
        if (
            !this.canRegisterAccount(account, options.signal) ||
            wallet.source !== 'ledger' ||
            wallet.address !== account.address ||
            !isValidLedgerAccountDescriptor(wallet.ledger, wallet.address) ||
            wallet.ledger?.publicKey !== account.descriptor.publicKey ||
            wallet.ledger?.derivationPath !== account.descriptor.derivationPath
        )
            throw new LedgerOperationError('invalid-account');
        const session = this.session!;
        this.assert(session.owner);
        this.activeWallet = { ...wallet, ledger: { ...wallet.ledger! } };
        session.owner.options = options;
        session.owner.importStatus = undefined;
        for (const cleanup of session.owner.observers) cleanup();
        session.verified = true;
        session.accountId = wallet.id;
        this.workingAccountId = undefined;
        this.publishConnection();
        // Import receipts are consumed; retaining the connection does not retain import authority.
        this.receipts = new WeakMap();
    }

    cancelOperation(signal: AbortSignal, preserveIdle = true): void {
        if (this.operation?.options.signal === signal)
            this.invalidate(this.operation, undefined, preserveIdle);
    }

    /**
     * Reconnect never trusts BLE identity: re-read and compare the exact saved derivation/key.
     * `account` names another Ledger account than the active one — the leaf of a route, signing
     * for the account in view — whose own device and key are proved the same way.
     */
    async connect(
        options: LedgerOperationOptions & { deviceId?: string; account?: LedgerAccountRow } = {}
    ): Promise<string> {
        const wallet = options.account ?? this.activeWallet;
        if (
            !wallet?.ledger ||
            wallet.source !== 'ledger' ||
            !isValidLedgerAccountDescriptor(wallet.ledger, wallet.address)
        )
            throw new LedgerOperationError('invalid-account');
        this.workingAccountId = wallet.id;
        const deviceId = options.deviceId ?? wallet.ledger.deviceId;
        if (!deviceId) throw new LedgerOperationError('disconnected');
        if (!this.devices.has(deviceId)) {
            // An explicit reconnect may scan for the saved hint. It still proves the key below.
            const op = this.begin({ ...options, timeoutMs: options.timeoutMs ?? 30_000 });
            try {
                await this.wait(op, this.waitForCleanup());
                const sdk = await this.getSdk(op);
                this.progress(op, 'scanning');
                let unsubscribe: (() => void) | undefined;
                let finished = false;
                const found = new Promise<void>((resolve, reject) => {
                    unsubscribe = sdk.listenToAvailableDevices(devices => {
                        if (!op.alive) return;
                        devices.forEach(device => this.devices.set(device.id, device));
                        if (devices.some(device => device.id === deviceId)) resolve();
                    }, reject);
                });
                const cleanup = () => {
                    finished = true;
                    unsubscribe?.();
                    this.enqueueCleanup(() => sdk.stopDiscovering());
                };
                op.cleanups.add(cleanup);
                if (finished) unsubscribe?.();
                await this.wait(op, found);
                this.finish(op);
            } catch (error) {
                this.invalidate(op);
                throw normalizeLedgerError(error);
            }
        }
        // Reconnect hints are ephemeral. Discovery must have actually seen this ID.
        if (
            !this.session ||
            this.session.deviceId !== deviceId ||
            !this.sdk?.isConnected(this.session.id)
        )
            await this.selectDevice(deviceId, options);
        const op = this.begin(options, true);
        try {
            const result = await this.addressAction(op, wallet.ledger, false);
            const descriptor = { ...wallet.ledger, publicKey: u8aToHex(result.publicKey) };
            if (
                !isValidLedgerAccountDescriptor(descriptor, result.address) ||
                descriptor.publicKey.toLowerCase() !== wallet.ledger.publicKey.toLowerCase() ||
                result.address !== wallet.address
            ) {
                throw new LedgerOperationError('wrong-account');
            }
            this.assert(op);
            if (this.session) {
                this.session.verified = true;
                this.session.accountId = wallet.id;
            }
            this.finish(op);
            this.publishConnection();
            return wallet.address;
        } catch (error) {
            this.invalidate(op, normalizeLedgerError(error));
            throw normalizeLedgerError(error);
        }
    }

    /** The device of the verified connection, as a descriptor records it; null without one. */
    getConnectedDevice(): LedgerDeviceFields | null {
        const session = this.session;
        const device = this.selectedDevice;
        if (
            !session?.verified ||
            !this.provenForActive(session) ||
            !session.owner.alive ||
            device?.id !== session.deviceId
        )
            return null;
        return ledgerDeviceFields(device);
    }

    async checkSessionValid(): Promise<boolean> {
        const session = this.session;
        if (!session?.verified || !this.provenForActive(session) || !session.owner.alive)
            return false;
        const wallet = this.activeWallet;
        if (!wallet?.ledger || !isValidLedgerAccountDescriptor(wallet.ledger, wallet.address)) {
            this.invalidate(session.owner);
            return false;
        }
        try {
            this.assert(session.owner);
            if (!this.sdk?.isConnected(session.id)) {
                this.invalidate(session.owner, new LedgerOperationError('disconnected'));
                return false;
            }
            return session.status === 'ready';
        } catch {
            return false;
        }
    }

    /** Opaque verified connection/action owner; never a device ID or native session ID. */
    getVerifiedSessionIdentity(): object | null {
        const session = this.session;
        if (
            !session?.verified ||
            !this.provenForActive(session) ||
            !session.owner.alive ||
            session.status !== 'ready' ||
            !this.sdk?.isConnected(session.id)
        )
            return null;
        try {
            this.assert(session.owner);
            return session.owner.identity;
        } catch {
            return null;
        }
    }

    /** A completed signature releases device ownership; the request still owns publication. */
    retainConnection(options: LedgerOperationOptions): void {
        if (!this.session?.verified || !this.session.owner.alive)
            throw new LedgerOperationError('disconnected');
        const op = this.begin(options, true);
        this.finish(op);
        this.publishConnection();
    }

    async disconnect(): Promise<void> {
        if (this.operation) this.invalidate(this.operation);
        if (this.session) this.dropSession(this.session.owner);
        await this.waitForCleanup();
    }

    async disconnectAddress(address: string): Promise<boolean> {
        if (this.activeWallet?.address !== address) return false;
        await this.disconnect();
        return true;
    }

    async signMessage(_message: string): Promise<string> {
        throw new LedgerOperationError('unsupported');
    }

    /** The device reads this account's key and it is compared; only then is it asked to sign. */
    private async proveOnDevice(
        op: Operation,
        wallet: LedgerAccountRow,
        ledger: LedgerAccountDescriptor
    ) {
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'adapter:address-start');
        const result = await this.addressAction(op, ledger, false);
        if (typeof __DEV__ !== 'undefined' && __DEV__)
            console.log('[LedgerTiming]', Date.now(), 'adapter:address-done');
        if (
            u8aToHex(result.publicKey).toLowerCase() !== ledger.publicKey.toLowerCase() ||
            !isValidLedgerAccountDescriptor(
                { ...ledger, publicKey: u8aToHex(result.publicKey) },
                result.address
            ) ||
            result.address !== wallet.address
        )
            throw new LedgerOperationError('wrong-account');
        const sdk = await this.getSdk(op);
        const session = this.session;
        if (!session || session.owner !== op || !sdk.isConnected(session.id))
            throw new LedgerOperationError('disconnected');
        return { result, sdk, session };
    }

    /** A site's message or sign-in, already read and checked by the caller, on the device's screen. */
    async signMessageBytes(
        message: Uint8Array,
        request: { account: LedgerAccountRow; options?: LedgerOperationOptions }
    ): Promise<string> {
        const { account: wallet, options = {} } = request;
        if (
            !wallet.ledger ||
            wallet.source !== 'ledger' ||
            !isValidLedgerAccountDescriptor(wallet.ledger, wallet.address)
        )
            throw new LedgerOperationError('wrong-account');
        this.workingAccountId = wallet.id;
        const op = this.begin(options, true);
        try {
            const { result, sdk, session } = await this.proveOnDevice(op, wallet, wallet.ledger);
            // Transport setup remains bounded. Human review ends only on explicit
            // cancellation or the device's answer.
            if (op.timer) clearTimeout(op.timer);
            op.timer = undefined;
            this.progress(op, 'approve-transaction');
            const wrapped = ledgerMessageBytes(message);
            const answer = await this.runAction(
                op,
                sdk.signRaw(session.id, wallet.ledger.derivationPath, wrapped)
            );
            const signature = verifiedMessageSignature(
                answer,
                wrapped,
                result.publicKey,
                wallet.address
            );
            this.assert(op);
            session.verified = true;
            session.accountId = wallet.id;
            this.finish(op);
            this.publishConnection();
            return signature;
        } catch (error) {
            this.invalidate(op);
            throw error instanceof LedgerOperationError
                ? error
                : new Error(error instanceof Error ? error.message : 'Ledger signing failed');
        }
    }

    /**
     * Only the active client's opaque, mode1 preparation may enter the device boundary. `account`
     * signs as another Ledger account than the active one (a route's leaf); its key is read from
     * the device and compared, as the active one's is.
     */
    async signTransaction(
        payload: TransactionPayload,
        request?: {
            prepared: LedgerPreparedTransaction;
            options?: LedgerOperationOptions;
            account?: LedgerAccountRow;
        }
    ): Promise<string> {
        if (!request) throw new LedgerOperationError('unsupported');
        const { prepared, options = {} } = request;
        // Includes full-blob length and immutable binding checks before any native action.
        assertLedgerPreparedTransaction(prepared, payload);
        const wallet = request.account ?? this.activeWallet;
        if (
            !wallet?.ledger ||
            wallet.source !== 'ledger' ||
            !isValidLedgerAccountDescriptor(wallet.ledger, wallet.address) ||
            wallet.address !== payload.address
        )
            throw new LedgerOperationError('wrong-account');
        this.workingAccountId = wallet.id;
        const op = this.begin(options, true);
        try {
            const { result, sdk, session } = await this.proveOnDevice(op, wallet, wallet.ledger);
            await this.wait(op, revalidateLedgerPreparedTransaction(prepared));
            // Transport setup remains bounded. Human review ends only on explicit
            // cancellation/device result; the original era is checked again afterwards.
            if (op.timer) clearTimeout(op.timer);
            op.timer = undefined;
            if (typeof __DEV__ !== 'undefined' && __DEV__)
                console.log('[LedgerTiming]', Date.now(), 'adapter:device-sign-start');
            this.progress(op, 'approve-transaction');
            const signature = await this.runAction(
                op,
                sdk.signTransaction(
                    session.id,
                    wallet.ledger.derivationPath,
                    hexToU8a(prepared.blobHex),
                    hexToU8a(prepared.proofHex)
                )
            );
            if (typeof __DEV__ !== 'undefined' && __DEV__)
                console.log('[LedgerTiming]', Date.now(), 'adapter:device-sign-returned');
            assertLedgerPreparedTransaction(prepared, payload);
            const extrinsic = verifyAndAssembleLedgerTransaction(
                prepared,
                result.publicKey,
                signature
            );
            this.assert(op);
            if (typeof __DEV__ !== 'undefined' && __DEV__)
                console.log('[LedgerTiming]', Date.now(), 'adapter:signature-verified');
            session.verified = true;
            session.accountId = wallet.id;
            this.finish(op);
            this.publishConnection();
            return extrinsic;
        } catch (error) {
            this.invalidate(op);
            throw error instanceof LedgerOperationError
                ? error
                : new Error(error instanceof Error ? error.message : 'Ledger signing failed');
        }
    }
}
