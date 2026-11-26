import {
    ApduBuilder,
    CommandResultFactory,
    DeviceManagementKitBuilder,
    DeviceConnectionStateMachine,
    DeviceActionStatus,
    DeviceStatus,
    DeviceSessionStateType,
    isSuccessCommandResult,
    type ApduResponse,
    type Command,
    type DiscoveredDevice,
    type ExecuteDeviceActionReturnType,
    type DmkError,
    type DeviceActionIntermediateValue,
    type Transport,
    type TransportFactory,
} from '@ledgerhq/device-management-kit';
import {
    RNBleTransport,
    rnBleTransportIdentifier,
} from '@ledgerhq/device-transport-kit-react-native-ble';
import { Platform, PermissionsAndroid } from 'react-native';
import { BleManager, BleErrorCode } from 'react-native-ble-plx';
import { AndroidPermissionsService } from '@ledgerhq/device-transport-kit-react-native-ble/api/permissions/AndroidPermissionsService.js';
import { DefaultPermissionsService } from '@ledgerhq/device-transport-kit-react-native-ble/api/permissions/DefaultPermissionsService.js';
import { DEFAULT_MTU } from '@ledgerhq/device-transport-kit-react-native-ble/api/model/Const.js';
import { SignerPolkadotBuilder } from '@ledgerhq/device-signer-kit-polkadot';
import {
    LedgerOperationError,
    type LedgerDeviceStatus,
    type LedgerProgress,
} from '@/src/types/ledger';
import type { LedgerSdk, LedgerSdkAction } from './ledger-sdk-types';
import { LEDGER_APP_NAME } from '@/src/types/wallet';
import {
    assertSignRawStatus,
    signRawApdus,
    statusWordOf,
    type SignRawApdu,
} from '@/src/lib/ledger-sign-raw';

/** Stored/display paths include the BIP32 root; Ledger's parser expects only the indices. */
function signerDerivationPath(path: string): string {
    return path.replace(/^m\//, '');
}

/** One exchange of a raw signature: the SDK has no such command. What it means is `ledger-sign-raw`. */
class SignRawCommand implements Command<ApduResponse> {
    readonly name = 'SignRaw';

    constructor(private readonly exchange: SignRawApdu) {}

    getApdu() {
        const { cla, ins, p1, p2, data } = this.exchange;
        return new ApduBuilder({ cla, ins, p1, p2 }).addBufferToData(data).build();
    }

    parseResponse(response: ApduResponse) {
        return CommandResultFactory<ApduResponse, void>({ data: response });
    }
}

function wrapAction<T, E extends DmkError, I extends DeviceActionIntermediateValue>(
    action: ExecuteDeviceActionReturnType<T, E, I>
): LedgerSdkAction<T> {
    return {
        cancel: () => action.cancel(),
        subscribe(next) {
            const subscription = action.observable.subscribe({
                next(state) {
                    if (state.status === DeviceActionStatus.Completed)
                        next({ output: state.output });
                    else if (state.status === DeviceActionStatus.Error) {
                        if (typeof __DEV__ !== 'undefined' && __DEV__) {
                            const error = state.error as {
                                name?: string;
                                message?: string;
                                stack?: string;
                                _tag?: string;
                                errorCode?: unknown;
                                statusCode?: unknown;
                                originalError?: { errorCode?: unknown; _tag?: string };
                            };
                            console.log('[Ledger] device action failed', {
                                message: error.message
                                    ?.replace(
                                        /(?:0x)?[a-fA-F0-9]{32,}|[1-9A-HJ-NP-Za-km-z]{47,49}/g,
                                        '[redacted]'
                                    )
                                    .slice(0, 300),
                                stack: error.stack?.split('\n').slice(1, 4).join(' | '),
                                name: error.name,
                                tag: error._tag,
                                errorCode: error.errorCode,
                                statusCode: error.statusCode,
                                causeTag: error.originalError?._tag,
                                causeCode: error.originalError?.errorCode,
                            });
                        }
                        next({ error: state.error });
                    } else if (state.status === DeviceActionStatus.Stopped)
                        next({ error: new LedgerOperationError('cancelled') });
                    else if (state.status === DeviceActionStatus.Pending) {
                        const interaction = String(
                            (state.intermediateValue as { requiredUserInteraction?: unknown })
                                .requiredUserInteraction ?? ''
                        ).toLowerCase();
                        const progress = (
                            {
                                'verify-address': 'verify-address',
                                'sign-transaction': 'approve-transaction',
                                'unlock-device': 'unlock-device',
                                'confirm-open-app': 'open-app',
                            } as Partial<Record<string, LedgerProgress>>
                        )[interaction];
                        // None/unknown interactions do not prove that the app is closed.
                        if (progress) next({ progress });
                    }
                },
                error: error => next({ error }),
            });
            return () => subscription.unsubscribe();
        },
    };
}

/** Tracks the same native manager used by RN BLE, including its fire-and-forget cleanup. */
class LedgerBleManager extends BleManager {
    private readonly cleanup = new Set<Promise<unknown>>();
    private cleanupError: unknown;
    private cleanupFailed = false;
    private ownsConnection = false;
    private readonly cancelledDisconnects = new Set<string>();

    beginConnection(): void {
        this.ownsConnection = true;
    }

    endConnection(): void {
        this.ownsConnection = false;
    }

    private track<T>(work: Promise<T>, fallback?: () => T, disconnectId?: string): Promise<T> {
        const tracked = work
            .catch(error => {
                if (
                    disconnectId &&
                    (error?.errorCode === BleErrorCode.OperationCancelled ||
                        error?.errorCode === BleErrorCode.DeviceNotConnected)
                ) {
                    this.cancelledDisconnects.add(disconnectId);
                } else {
                    this.cleanupFailed = true;
                    this.cleanupError = error;
                }
                if (fallback) return fallback();
                throw error;
            })
            .finally(() => this.cleanup.delete(tracked));
        this.cleanup.add(tracked);
        return tracked;
    }

    connectedDevices(...args: Parameters<BleManager['connectedDevices']>) {
        if (!this.ownsConnection) return super.connectedDevices(...args);
        // RN BLE can discard the _safeCancel promise on setup failure. Record the
        // failure for our owner, but let that internal task finish without an
        // unhandled rejection. finishCleanup still rejects; no retry is admitted.
        return this.track(super.connectedDevices(...args), () => []);
    }

    connectToDevice(...args: Parameters<BleManager['connectToDevice']>) {
        if (this.cleanupFailed) return Promise.reject(this.cleanupError);
        return super.connectToDevice(...args);
    }

    cancelDeviceConnection(...args: Parameters<BleManager['cancelDeviceConnection']>) {
        return this.track(super.cancelDeviceConnection(...args), undefined, args[0]);
    }

    async finishCleanup(): Promise<void> {
        // SDK awaits the returned tracked promise before this drain subscribes to it.
        // Its continuation can enqueue cancellation; drain that work too, not just a snapshot.
        while (this.cleanup.size) await Promise.allSettled([...this.cleanup]);
        if (this.cleanupFailed) throw this.cleanupError;
        // Native cancellation can race another disconnect. A cancelled promise
        // is harmless only after all cleanup settles and the device is absent.
        for (const deviceId of this.cancelledDisconnects) {
            if (await this.isDeviceConnected(deviceId))
                throw new LedgerOperationError('cleanup-failed');
            this.cancelledDisconnects.delete(deviceId);
        }
    }

    async closeFailedConnection(deviceId: string): Promise<void> {
        await this.finishCleanup();
        if (await this.isDeviceConnected(deviceId)) await this.cancelDeviceConnection(deviceId);
        await this.finishCleanup();
        if (await this.isDeviceConnected(deviceId))
            throw new LedgerOperationError('cleanup-failed');
    }
}

/** Constructed at most once by the adapter, only after an explicit native action. */
export async function createLedgerSdk(): Promise<LedgerSdk> {
    type Connection = {
        completed: Promise<void>;
        complete: () => void;
        fail: (error: unknown) => void;
        terminated: boolean;
        failed: boolean;
        disconnectedResult?: Awaited<ReturnType<Transport['disconnect']>>;
        close?: () => Promise<void>;
    };
    const connections = new Map<string, Connection>();
    const sessions = new Map<string, Connection>();
    let connecting = false;
    const transportFactory: TransportFactory = args => {
        const manager = new LedgerBleManager();
        const transport = new RNBleTransport(
            args.deviceModelDataSource,
            args.loggerServiceFactory,
            args.apduSenderServiceFactory,
            args.apduReceiverServiceFactory,
            manager,
            Platform,
            Platform.OS === 'android'
                ? new AndroidPermissionsService(PermissionsAndroid, Platform.Version)
                : new DefaultPermissionsService(),
            undefined,
            params => {
                let reconnecting: Promise<void> | undefined;
                let terminating = false;
                let disconnectListener: ReturnType<BleManager['onDeviceDisconnected']> | undefined;
                const assertLive = () => {
                    if (terminating) throw new LedgerOperationError('cancelled');
                };
                const reconnect = async () => {
                    await transport.stopDiscovering();
                    await manager.closeFailedConnection(params.deviceId);
                    // Match RN BLE 1.3.2: the first attempt plus five retries, a
                    // 2s native connect timeout, and its exported default MTU.
                    for (let attempt = 0; attempt < 6 && !terminating; attempt++) {
                        try {
                            const device = await manager.connectToDevice(params.deviceId, {
                                requestMTU: DEFAULT_MTU,
                                timeout: 2_000,
                            });
                            assertLive();
                            const usableDevice =
                                await device.discoverAllServicesAndCharacteristics();
                            assertLive();
                            const services = await usableDevice.services();
                            assertLive();
                            const infos = args.deviceModelDataSource.getBluetoothServicesInfos();
                            const info = services.map(service => infos[service.uuid]).find(Boolean);
                            if (!info) throw new LedgerOperationError('device-error');
                            disconnectListener = manager.onDeviceDisconnected(
                                params.deviceId,
                                (error, disconnected) => {
                                    disconnectListener?.remove();
                                    disconnectListener = undefined;
                                    if (
                                        !error &&
                                        disconnected?.id === params.deviceId &&
                                        !terminating
                                    )
                                        machine.eventDeviceDisconnected();
                                }
                            );
                            machine.setDependencies({
                                device: usableDevice,
                                manager,
                                internalDevice: { id: usableDevice.id, bleDeviceInfos: info },
                            });
                            await machine.setupConnection();
                            assertLive();
                            machine.eventDeviceConnected();
                            return;
                        } catch {
                            disconnectListener?.remove();
                            disconnectListener = undefined;
                            await transport.stopDiscovering();
                            // Routine connection/discovery/setup errors may retry only
                            // after actual cleanup; unknown cleanup failures escape.
                            await manager.closeFailedConnection(params.deviceId);
                        }
                    }
                    machine.closeConnection();
                };
                const machine = new DeviceConnectionStateMachine({
                    ...params,
                    tryToReconnect() {
                        // Own the entire operation. The vendor's RxJS callback is not
                        // invoked: unsubscribe cannot cancel its in-flight async work,
                        // and it can swallow services/setup errors as an Either Left.
                        reconnecting = reconnect().catch(error => {
                            connections.get(params.deviceId)?.fail(error);
                            machine.closeConnection();
                        });
                    },
                    onTerminated() {
                        terminating = true;
                        disconnectListener?.remove();
                        disconnectListener = undefined;
                        // A close/timeout stops further attempts and waits for the
                        // current native stage and its cleanup before SDK teardown.
                        void (reconnecting ?? Promise.resolve()).then(() => params.onTerminated());
                    },
                });
                return machine;
            }
        );
        const connected = new WeakMap<object, Connection>();
        const wrapped: Transport = {
            getIdentifier: () => transport.getIdentifier(),
            isSupported: () => transport.isSupported(),
            startDiscovering: () => transport.startDiscovering(),
            stopDiscovering: () => transport.stopDiscovering(),
            listenToAvailableDevices: () => transport.listenToAvailableDevices(),
            async connect(options) {
                for (;;) {
                    const previous = connections.get(options.deviceId);
                    if (!previous) break;
                    if (previous.failed) throw new LedgerOperationError('cleanup-failed');
                    await previous.completed;
                    if (connections.get(options.deviceId) === previous) {
                        connections.delete(options.deviceId);
                        break;
                    }
                }
                manager.beginConnection();
                let complete!: () => void;
                let reject!: (error: unknown) => void;
                const completed = new Promise<void>((resolve, fail) => {
                    complete = resolve;
                    reject = fail;
                });
                // A spontaneous disconnect can precede the adapter's cleanup waiter.
                void completed.catch(() => {});
                const connection: Connection = {
                    completed,
                    complete,
                    fail(error) {
                        connection.failed = true;
                        reject(error);
                    },
                    terminated: false,
                    failed: false,
                };
                connections.set(options.deviceId, connection);
                try {
                    const result = await transport.connect({
                        ...options,
                        onDisconnect(deviceId) {
                            if (connection.terminated) return;
                            connection.terminated = true;
                            if (typeof __DEV__ !== 'undefined' && __DEV__)
                                console.log('[Ledger] native disconnected', { at: Date.now() });
                            try {
                                // RN BLE removes its map entry before this callback; DMK must
                                // remove old sessions before a replacement connection may start.
                                options.onDisconnect(deviceId);
                                void manager.finishCleanup().then(() => {
                                    manager.endConnection();
                                    connection.complete();
                                }, connection.fail);
                            } catch (error) {
                                connection.fail(error);
                            }
                        },
                    });
                    result.ifRight(device => {
                        connected.set(device, connection);
                        connection.disconnectedResult = result.map(() => undefined);
                        connection.close = async () => {
                            await wrapped.disconnect({ connectedDevice: device });
                        };
                    });
                    if (result.isLeft()) {
                        await manager.closeFailedConnection(options.deviceId);
                        manager.endConnection();
                        connection.complete();
                    }
                    return result;
                } catch (error) {
                    try {
                        await manager.closeFailedConnection(options.deviceId);
                        manager.endConnection();
                        connection.complete();
                    } catch (cleanupError) {
                        connection.fail(cleanupError);
                        throw new LedgerOperationError('cleanup-failed');
                    }
                    throw error;
                }
            },
            async disconnect(options) {
                const connection = connected.get(options.connectedDevice);
                if (!connection) throw new LedgerOperationError('cleanup-failed');
                try {
                    if (connection.terminated && connection.disconnectedResult) {
                        await connection.completed;
                        return connection.disconnectedResult;
                    }
                    const result = await transport.disconnect(options);
                    // DMK 1.10.0 ignores a returned Left. Throw it so cleanup stays fail closed.
                    result.ifLeft(error => {
                        throw error;
                    });
                    await connection.completed;
                    return result;
                } catch (error) {
                    connection.fail(error);
                    throw error;
                }
            },
        };
        return wrapped;
    };
    const dmk = new DeviceManagementKitBuilder().addTransport(transportFactory).build();
    const disconnectSession = async (sessionId: string): Promise<void> => {
        const connection = sessions.get(sessionId);
        try {
            await dmk.disconnect({ sessionId });
        } catch (error) {
            // An absent DMK session alone is not proof that native teardown has ended.
            if (!(
                typeof error === 'object' &&
                error !== null &&
                '_tag' in error &&
                error._tag === 'DeviceSessionNotFound'
            ))
                throw error;
        }
        if (connection) await connection.completed;
        sessions.delete(sessionId);
    };
    const devices = new Map<string, DiscoveredDevice>();
    const signer = (sessionId: string) => new SignerPolkadotBuilder({ dmk, sessionId }).build();
    return {
        listenToAvailableDevices(next, error) {
            const subscription = dmk
                .listenToAvailableDevices({ transport: rnBleTransportIdentifier })
                .subscribe({
                    next(available) {
                        available.forEach(device => devices.set(device.id, device));
                        next(
                            available.map(device => ({
                                id: device.id,
                                name: device.name,
                                model: device.deviceModel.model,
                                modelName: device.deviceModel.name,
                            }))
                        );
                    },
                    error,
                });
            return () => subscription.unsubscribe();
        },
        stopDiscovering: () => dmk.stopDiscovering(),
        async connect(deviceId) {
            const device = devices.get(deviceId);
            if (!device) throw new LedgerOperationError('disconnected');
            if (connecting) throw new LedgerOperationError('busy');
            connecting = true;
            try {
                const sessionId = await dmk.connect({ device });
                const connection = connections.get(deviceId);
                if (!connection) throw new LedgerOperationError('cleanup-failed');
                sessions.set(sessionId, connection);
                if (connection.terminated || connection.failed) {
                    await disconnectSession(sessionId);
                    throw new LedgerOperationError('disconnected');
                }
                return sessionId;
            } catch (error) {
                // DMK adds the session before initialiseSession; that step can reject.
                // Close only sessions of this serialized native connection attempt.
                if (typeof __DEV__ !== 'undefined' && __DEV__) {
                    const detail = error as {
                        name?: string;
                        _tag?: string;
                        errorCode?: string | number;
                        originalError?: {
                            name?: string;
                            _tag?: string;
                            errorCode?: string | number;
                            code?: string | number;
                        };
                        err?: {
                            errorCode?: string | number;
                            iosErrorCode?: string | number;
                            reason?: string;
                        };
                    } | null;
                    console.log('[Ledger] connection failed', {
                        name: detail?.name,
                        tag: detail?._tag,
                        errorCode: detail?.errorCode,
                        causeName: detail?.originalError?.name,
                        causeTag: detail?.originalError?._tag,
                        causeCode:
                            detail?.originalError?.errorCode ??
                            detail?.originalError?.code ??
                            detail?.err?.errorCode,
                        iosCode: detail?.err?.iosErrorCode,
                    });
                }
                const connection = connections.get(deviceId);
                for (const device of dmk.listConnectedDevices()) {
                    if (device.id !== deviceId) continue;
                    if (connection) sessions.set(device.sessionId, connection);
                    await disconnectSession(device.sessionId);
                }
                // Construction can also fail before DMK registers its session.
                if (connection?.close && !connection.terminated && !connection.failed)
                    await connection.close();
                throw error;
            } finally {
                connecting = false;
            }
        },
        disconnect: disconnectSession,
        isConnected: sessionId =>
            dmk.listConnectedDevices().some(device => device.sessionId === sessionId),
        observeDeviceStatus(sessionId, next, error) {
            let lastStatus: LedgerDeviceStatus = 'checking-app';
            const subscription = dmk.getDeviceSessionState({ sessionId }).subscribe({
                next(state) {
                    if (state.deviceStatus === DeviceStatus.NOT_CONNECTED)
                        lastStatus = 'disconnected';
                    else if (state.deviceStatus === DeviceStatus.LOCKED)
                        lastStatus = 'unlock-device';
                    // A refresher command makes the session briefly BUSY; it does not
                    // mean the user closed the app. A new observer still starts unknown.
                    else if (state.deviceStatus === DeviceStatus.BUSY) {
                        /* Keep last observed state. */
                    } else if (
                        state.deviceStatus !== DeviceStatus.CONNECTED ||
                        state.sessionStateType === DeviceSessionStateType.Connected
                    )
                        lastStatus = 'checking-app';
                    else
                        lastStatus =
                            state.currentApp.name === LEDGER_APP_NAME ? 'ready' : 'open-app';
                    next(lastStatus);
                },
                error,
                complete: () => next('disconnected'),
            });
            return () => subscription.unsubscribe();
        },
        getAddress(sessionId, path, checkOnDevice) {
            return wrapAction(
                signer(sessionId).getAddress(signerDerivationPath(path), 42, {
                    checkOnDevice,
                })
            );
        },
        signTransaction(sessionId, path, blob, proof) {
            const action = wrapAction(
                signer(sessionId).signTransaction(signerDerivationPath(path), blob, proof)
            );
            return {
                cancel: () => action.cancel(),
                subscribe(next) {
                    return action.subscribe(event => {
                        if (
                            'output' in event &&
                            (event.output.length !== 65 || event.output[0] !== 0)
                        ) {
                            next({ error: new LedgerOperationError('device-error') });
                        } else next(event);
                    });
                },
            };
        },
        signRaw(sessionId, path, message) {
            let stopped = false;
            return {
                // A prompt already on the device stays there; its answer goes nowhere.
                cancel: () => {
                    stopped = true;
                },
                subscribe(next) {
                    let listening = true;
                    const run = async () => {
                        let answer: Uint8Array = new Uint8Array();
                        for (const exchange of signRawApdus(path, message)) {
                            if (stopped) throw new LedgerOperationError('cancelled');
                            const result = await dmk.sendCommand({
                                sessionId,
                                command: new SignRawCommand(exchange),
                            });
                            if (!isSuccessCommandResult(result)) throw result.error;
                            assertSignRawStatus(statusWordOf(result.data.statusCode));
                            answer = result.data.data;
                        }
                        return answer;
                    };
                    run().then(
                        output => {
                            if (listening) next({ output });
                        },
                        error => {
                            if (listening) next({ error });
                        }
                    );
                    return () => {
                        listening = false;
                    };
                },
            };
        },
    };
}
