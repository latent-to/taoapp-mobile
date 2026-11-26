import {
    createAppLockAuthenticationClient,
    LocalAuthenticationAdapter,
    mapAppLockAuthenticationError,
    mapAppLockCapability,
} from '../app-lock-authentication';

function createAdapter(): LocalAuthenticationAdapter & {
    getEnrolledLevelAsync: jest.Mock;
    authenticateAsync: jest.Mock;
} {
    return {
        getEnrolledLevelAsync: jest.fn().mockResolvedValue(3),
        authenticateAsync: jest.fn().mockResolvedValue({ success: true }),
    };
}

describe('App Lock capability mapping', () => {
    it('accepts device credentials and strong biometrics', () => {
        expect(mapAppLockCapability(1)).toEqual({
            available: true,
            enrolledLevel: 'device-credential',
        });
        expect(mapAppLockCapability(3)).toEqual({
            available: true,
            enrolledLevel: 'biometric-strong',
        });
    });

    it('allows weak biometrics only through the system credential fallback policy', () => {
        expect(mapAppLockCapability(2)).toEqual({
            available: true,
            enrolledLevel: 'biometric-weak',
        });
    });

    it('rejects a device without enrolled authentication', () => {
        expect(mapAppLockCapability(0)).toEqual({
            available: false,
            reason: 'not-configured',
        });
    });

    it('maps capability API failures to unavailable', async () => {
        const adapter = createAdapter();
        adapter.getEnrolledLevelAsync.mockRejectedValueOnce(new Error('native failure'));

        await expect(createAppLockAuthenticationClient(adapter).getCapability()).resolves.toEqual({
            available: false,
            reason: 'unavailable',
        });
    });
});

describe('App Lock authentication mapping', () => {
    it.each(['user_cancel', 'app_cancel', 'system_cancel', 'user_fallback'])(
        'maps %s to cancelled',
        error => {
            expect(mapAppLockAuthenticationError(error)).toBe('cancelled');
        }
    );

    it('maps recovery-relevant and terminal native errors', () => {
        expect(mapAppLockAuthenticationError('lockout')).toBe('lockout');
        expect(mapAppLockAuthenticationError('not_enrolled')).toBe('not-configured');
        expect(mapAppLockAuthenticationError('passcode_not_set')).toBe('not-configured');
        expect(mapAppLockAuthenticationError('not_available')).toBe('unavailable');
        expect(mapAppLockAuthenticationError('authentication_failed')).toBe('failed');
    });

    it('requests strong biometrics with device credential fallback', async () => {
        const adapter = createAdapter();
        const client = createAppLockAuthenticationClient(adapter);

        await expect(client.authenticate()).resolves.toEqual({ ok: true });
        expect(adapter.authenticateAsync).toHaveBeenCalledWith({
            promptMessage: 'Unlock TAOApp',
            promptSubtitle: 'Confirm it is you',
            cancelLabel: 'Cancel',
            disableDeviceFallback: false,
            biometricsSecurityLevel: 'strong',
        });
    });

    it('lets a caller name the action in the system prompt', async () => {
        const adapter = createAdapter();
        const client = createAppLockAuthenticationClient(adapter);

        await expect(client.authenticate({ message: 'Show seed phrase' })).resolves.toEqual({
            ok: true,
        });
        expect(adapter.authenticateAsync).toHaveBeenCalledWith(
            expect.objectContaining({
                promptMessage: 'Show seed phrase',
                promptSubtitle: 'Confirm it is you',
            })
        );
    });

    it('maps thrown native errors to unavailable', async () => {
        const adapter = createAdapter();
        adapter.authenticateAsync.mockRejectedValueOnce(new Error('native failure'));

        await expect(createAppLockAuthenticationClient(adapter).authenticate()).resolves.toEqual({
            ok: false,
            reason: 'unavailable',
        });
    });
});
