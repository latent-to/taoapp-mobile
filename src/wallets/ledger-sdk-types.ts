import type { LedgerDevice, LedgerDeviceStatus, LedgerProgress } from '@/src/types/ledger';

export interface LedgerSdkAction<T> {
    subscribe(
        next: (event: { progress: LedgerProgress } | { output: T } | { error: unknown }) => void
    ): () => void;
    cancel(): void;
}

export interface LedgerSdk {
    listenToAvailableDevices(
        next: (devices: LedgerDevice[]) => void,
        error: (error: unknown) => void
    ): () => void;
    stopDiscovering(): Promise<void>;
    connect(deviceId: string): Promise<string>;
    disconnect(sessionId: string): Promise<void>;
    isConnected(sessionId: string): boolean;
    observeDeviceStatus(
        sessionId: string,
        next: (status: LedgerDeviceStatus) => void,
        error: (error: unknown) => void
    ): () => void;
    getAddress(
        sessionId: string,
        path: string,
        checkOnDevice: boolean
    ): LedgerSdkAction<{ address: string; publicKey: Uint8Array }>;
    /** Internal seam for Task5: full blob + proof, no transaction serializer or publication here. */
    signTransaction(
        sessionId: string,
        path: string,
        blob: Uint8Array,
        proof: Uint8Array
    ): LedgerSdkAction<Uint8Array>;
    /** A message as the device is to sign it, already wrapped; the app's 65-byte answer. */
    signRaw(sessionId: string, path: string, message: Uint8Array): LedgerSdkAction<Uint8Array>;
}

export type LedgerSdkFactory = () => Promise<LedgerSdk>;
