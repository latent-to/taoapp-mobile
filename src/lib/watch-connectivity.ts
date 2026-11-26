import { NativeModules, Platform } from 'react-native';

import { encodeWatchSnapshot, type WatchSnapshot } from './watch-snapshot';

export type WatchConnectivityState =
    | 'unavailable'
    | 'notPaired'
    | 'notInstalled'
    | 'activating'
    | 'queued'
    | 'sent'
    | 'current'
    | 'coalesced'
    | 'staleRejected'
    | 'invalidSnapshot'
    | 'transferFailure';

export interface WatchConnectivityStatus {
    state: WatchConnectivityState;
    updatedAt: number;
    errorCode?: string;
    latestPublisherId?: string;
    latestRevision?: number;
    latestGeneratedAt?: number;
    lastSuccessfulSyncAt?: number;
    activationState?: number;
    isPaired?: boolean;
    isWatchAppInstalled?: boolean;
    hasContentPending?: boolean;
}

interface NativeWatchConnectivityModule {
    publishSnapshot(snapshot: Record<string, unknown>): Promise<WatchConnectivityStatus>;
    getStatus(): Promise<WatchConnectivityStatus>;
}

const unavailable = (): WatchConnectivityStatus => ({
    state: 'unavailable',
    updatedAt: Date.now(),
});

function nativeModule(): NativeWatchConnectivityModule | undefined {
    if (Platform.OS !== 'ios') return undefined;
    return NativeModules.TAOWatchConnectivity as NativeWatchConnectivityModule | undefined;
}

function isolatedFailure(error: unknown): WatchConnectivityStatus {
    const code =
        error && typeof error === 'object' && 'code' in error
            ? String(error.code)
            : 'nativeBridgeFailure';
    return { state: 'transferFailure', updatedAt: Date.now(), errorCode: code };
}

export async function publishWatchSnapshot(
    snapshot: WatchSnapshot
): Promise<WatchConnectivityStatus> {
    const encoded = encodeWatchSnapshot(snapshot);
    const module = nativeModule();
    if (!module) return unavailable();
    try {
        return await module.publishSnapshot(encoded);
    } catch (error) {
        return isolatedFailure(error);
    }
}

export async function getWatchConnectivityStatus(): Promise<WatchConnectivityStatus> {
    const module = nativeModule();
    if (!module) return unavailable();
    try {
        return await module.getStatus();
    } catch (error) {
        return isolatedFailure(error);
    }
}
