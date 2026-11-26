import { NativeModules, Platform } from 'react-native';

import { getWatchConnectivityStatus, publishWatchSnapshot } from '../watch-connectivity';
import { createWatchSnapshot } from '../watch-snapshot';

const snapshot = (overrides: Record<string, unknown> = {}) =>
    createWatchSnapshot({
        publisherId: 'publisher-a',
        revision: 1,
        generatedAt: 10_000,
        privacyMode: 'publicOnly',
        fiatCode: 'usd',
        taoPriceUsd: 400,
        taoPriceChange24hPercent: 1.5,
        taoPriceObservedAt: 9_000,
        ...overrides,
    });

describe('watch connectivity bridge', () => {
    const originalPlatform = Platform.OS;

    beforeEach(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
        delete NativeModules.TAOWatchConnectivity;
    });

    afterAll(() => {
        Object.defineProperty(Platform, 'OS', {
            configurable: true,
            value: originalPlatform,
        });
    });

    it('validates and publishes a property-list-safe snapshot asynchronously', async () => {
        const publishSnapshot = jest.fn().mockResolvedValue({
            state: 'sent',
            updatedAt: 11_000,
        });
        NativeModules.TAOWatchConnectivity = { publishSnapshot };

        await expect(publishWatchSnapshot(snapshot())).resolves.toEqual({
            state: 'sent',
            updatedAt: 11_000,
        });
        expect(publishSnapshot).toHaveBeenCalledWith(snapshot());
    });

    it('rejects malformed data before invoking native code', async () => {
        const publishSnapshot = jest.fn();
        NativeModules.TAOWatchConnectivity = { publishSnapshot };

        await expect(
            publishWatchSnapshot({ ...snapshot(), secret: 'never' } as never)
        ).rejects.toThrow('unsupported field');
        expect(publishSnapshot).not.toHaveBeenCalled();
    });

    it('isolates native failures and absent native binaries', async () => {
        await expect(publishWatchSnapshot(snapshot())).resolves.toMatchObject({
            state: 'unavailable',
        });

        NativeModules.TAOWatchConnectivity = {
            publishSnapshot: jest.fn().mockRejectedValue({ code: 'WCErrorDeliveryFailed' }),
            getStatus: jest.fn().mockRejectedValue(new Error('not available')),
        };
        await expect(publishWatchSnapshot(snapshot())).resolves.toMatchObject({
            state: 'transferFailure',
            errorCode: 'WCErrorDeliveryFailed',
        });
        await expect(getWatchConnectivityStatus()).resolves.toMatchObject({
            state: 'transferFailure',
            errorCode: 'nativeBridgeFailure',
        });
    });

    it('is inert on non-iOS platforms', async () => {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
        NativeModules.TAOWatchConnectivity = {
            publishSnapshot: jest.fn(),
            getStatus: jest.fn(),
        };

        await expect(publishWatchSnapshot(snapshot())).resolves.toMatchObject({
            state: 'unavailable',
        });
        expect(NativeModules.TAOWatchConnectivity.publishSnapshot).not.toHaveBeenCalled();
    });
});
