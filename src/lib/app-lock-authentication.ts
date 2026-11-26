export type AppLockAuthenticationError =
    'cancelled' | 'lockout' | 'not-configured' | 'failed' | 'unavailable';

export type AppLockAuthenticationResult =
    { ok: true } | { ok: false; reason: AppLockAuthenticationError };

export type AppLockCapability =
    | {
          available: true;
          enrolledLevel: 'device-credential' | 'biometric-weak' | 'biometric-strong';
      }
    | { available: false; reason: 'not-configured' | 'unavailable' };

/**
 * Words the system dialog leads with. App Lock's own unlock says "Unlock TAO.app";
 * an action that reads a secret must instead name the action being confirmed, or the
 * dialog reads as the app relocking itself.
 */
export interface AppLockAuthenticationPrompt {
    message: string;
    subtitle?: string;
}

export interface AppLockAuthenticationClient {
    getCapability(): Promise<AppLockCapability>;
    authenticate(prompt?: AppLockAuthenticationPrompt): Promise<AppLockAuthenticationResult>;
}

type NativeAuthenticationResult =
    { success: true } | { success: false; error: string; warning?: string };

export interface LocalAuthenticationAdapter {
    getEnrolledLevelAsync(): Promise<number>;
    authenticateAsync(options: {
        promptMessage: string;
        promptSubtitle: string;
        cancelLabel: string;
        disableDeviceFallback: boolean;
        biometricsSecurityLevel: 'strong';
    }): Promise<NativeAuthenticationResult>;
}

export function mapAppLockAuthenticationError(error: string): AppLockAuthenticationError {
    if (
        error === 'user_cancel' ||
        error === 'app_cancel' ||
        error === 'system_cancel' ||
        error === 'user_fallback'
    ) {
        return 'cancelled';
    }
    if (error === 'lockout') return 'lockout';
    if (error === 'not_enrolled' || error === 'passcode_not_set') return 'not-configured';
    if (error === 'not_available' || error === 'invalid_context' || error === 'no_space') {
        return 'unavailable';
    }
    return 'failed';
}

export function mapAppLockCapability(level: number): AppLockCapability {
    if (level === 1) return { available: true, enrolledLevel: 'device-credential' };
    if (level === 2) return { available: true, enrolledLevel: 'biometric-weak' };
    if (level === 3) return { available: true, enrolledLevel: 'biometric-strong' };
    return { available: false, reason: 'not-configured' };
}

export function createAppLockAuthenticationClient(
    adapter: LocalAuthenticationAdapter
): AppLockAuthenticationClient {
    return {
        async getCapability() {
            try {
                return mapAppLockCapability(await adapter.getEnrolledLevelAsync());
            } catch {
                return { available: false, reason: 'unavailable' };
            }
        },

        async authenticate(prompt) {
            try {
                const result = await adapter.authenticateAsync({
                    promptMessage: prompt?.message ?? 'Unlock TAOApp',
                    promptSubtitle: prompt?.subtitle ?? 'Confirm it is you',
                    cancelLabel: 'Cancel',
                    disableDeviceFallback: false,
                    biometricsSecurityLevel: 'strong',
                });
                return result.success
                    ? { ok: true }
                    : { ok: false, reason: mapAppLockAuthenticationError(result.error) };
            } catch {
                return { ok: false, reason: 'unavailable' };
            }
        },
    };
}

const localAuthenticationAdapter: LocalAuthenticationAdapter = {
    async getEnrolledLevelAsync() {
        const { requireOptionalNativeModule } =
            require('expo-modules-core') as typeof import('expo-modules-core');
        if (!requireOptionalNativeModule('ExpoLocalAuthentication')) {
            throw new Error('ExpoLocalAuthentication is not available in this native runtime.');
        }
        const LocalAuthentication =
            require('expo-local-authentication') as typeof import('expo-local-authentication');
        return LocalAuthentication.getEnrolledLevelAsync();
    },

    async authenticateAsync(options) {
        const { requireOptionalNativeModule } =
            require('expo-modules-core') as typeof import('expo-modules-core');
        if (!requireOptionalNativeModule('ExpoLocalAuthentication')) {
            throw new Error('ExpoLocalAuthentication is not available in this native runtime.');
        }
        const LocalAuthentication =
            require('expo-local-authentication') as typeof import('expo-local-authentication');
        return LocalAuthentication.authenticateAsync(options);
    },
};

export const appLockAuthenticationClient = createAppLockAuthenticationClient(
    localAuthenticationAdapter
);
