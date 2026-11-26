import Constants from 'expo-constants';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { isPhysicalDevice } from './environment';
import { secureGetItem, secureSetItem, secureRemoveItem } from './secure-storage';

const baseUrl: string = (Constants.expoConfig?.extra?.notificationsApiUrl || '').replace(
    /\/+$/,
    ''
);
export const notificationsServiceConfigured = baseUrl.length > 0;
const storageKey = `notifications_installation_v1_${bytesToHex(sha256(baseUrl))}`;
const fallbackKey = `@${storageKey}`;

interface Installation {
    installation_id: string;
    secret: string;
    network_id: string;
}

class RegistrationError extends Error {
    constructor(readonly status: number) {
        super(`Notifications service returned HTTP ${status}`);
    }
}

function isInstallation(value: unknown): value is Installation {
    if (!value || typeof value !== 'object') return false;
    const record = value as Record<string, unknown>;
    return (
        typeof record.installation_id === 'string' &&
        /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(record.installation_id) &&
        typeof record.secret === 'string' &&
        record.secret.length > 0 &&
        typeof record.network_id === 'string' &&
        /^0x[0-9a-f]{64}$/i.test(record.network_id)
    );
}

async function request(path: string, method: string, body?: unknown, installation?: Installation) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
        const response = await fetch(`${baseUrl}/api/mobile${path}`, {
            method,
            headers: {
                'Content-Type': 'application/json',
                ...(installation && {
                    'X-Installation-Id': installation.installation_id,
                    'X-Installation-Secret': installation.secret,
                }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: controller.signal,
        });
        if (!response.ok) throw new RegistrationError(response.status);
        return (await response.json()) as unknown;
    } finally {
        clearTimeout(timeout);
    }
}

async function register(pushToken: string, appVersion: string): Promise<void> {
    if (!notificationsServiceConfigured || !isPhysicalDevice) {
        throw new Error(
            'Notifications registration requires a configured service and a real device'
        );
    }

    const stored = await secureGetItem(storageKey, fallbackKey);
    const installation: unknown = stored ? JSON.parse(stored) : null;
    if (isInstallation(installation)) {
        try {
            await request(
                '/devices',
                'PATCH',
                {
                    push_token: pushToken,
                    app_version: appVersion,
                },
                installation
            );
            if (__DEV__) console.log('[NotificationsService] Installation updated');
            return;
        } catch (error) {
            if (!(error instanceof RegistrationError) || error.status !== 401) throw error;
            await secureRemoveItem(storageKey, fallbackKey);
        }
    }

    const AppIntegrity = require('@expo/app-integrity') as typeof import('@expo/app-integrity');
    if (!AppIntegrity.isSupported) throw new Error('App Attest is unavailable on this device');
    const response = await request('/devices/challenge', 'GET');
    if (
        !response ||
        typeof response !== 'object' ||
        !('challenge' in response) ||
        typeof response.challenge !== 'string' ||
        !response.challenge
    ) {
        throw new Error('Invalid notifications attestation challenge');
    }

    const keyId = await AppIntegrity.generateKeyAsync();
    const attestation = await AppIntegrity.attestKeyAsync(keyId, response.challenge);
    const registered = await request('/devices', 'POST', {
        platform: 'ios',
        app_version: appVersion,
        push_token: pushToken,
        attestation: { challenge: response.challenge, key_id: keyId, attestation },
    });
    if (!isInstallation(registered)) throw new Error('Invalid notifications registration response');
    await secureSetItem(storageKey, fallbackKey, JSON.stringify({ ...registered, key_id: keyId }));
    if (__DEV__)
        console.log('[NotificationsService] Installation registered; attestation submitted');
}

// Permission changes and foreground refreshes can request registration together.
let pending = Promise.resolve();
export function registerNotificationsInstallation(pushToken: string, appVersion: string) {
    const current = pending.then(() => register(pushToken, appVersion));
    pending = current.catch(() => undefined);
    return current;
}
