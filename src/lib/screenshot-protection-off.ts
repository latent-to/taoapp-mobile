/**
 * What it takes to turn screenshot protection off.
 *
 * Turning it on is free; dropping it costs a fresh challenge. The one door that opens
 * without a credential is a device that provably has nothing to challenge with — its
 * enrollment says 'not-configured'. An authentication ERROR must never open that door:
 * a native hiccup on a protected device is not consent.
 */
import type {
    AppLockAuthenticationError,
    AppLockAuthenticationResult,
    AppLockCapability,
} from '@/src/lib/app-lock-authentication';

export type ScreenshotProtectionOffDecision =
    /** No passcode on the device: the person confirms in a plain dialog. */
    | { kind: 'confirm' }
    /** The challenge passed. */
    | { kind: 'turn-off' }
    /** The person dismissed the challenge; nothing to say. */
    | { kind: 'keep' }
    /** The challenge did not pass; protection stays on and the person is told why. */
    | { kind: 'refuse'; reason: Exclude<AppLockAuthenticationError, 'cancelled'> };

export async function decideScreenshotProtectionOff(device: {
    getCapability(): Promise<AppLockCapability>;
    requireFreshAuthentication(promptMessage: string): Promise<AppLockAuthenticationResult>;
}): Promise<ScreenshotProtectionOffDecision> {
    const capability = await device.getCapability();
    if (!capability.available && capability.reason === 'not-configured') {
        return { kind: 'confirm' };
    }
    const auth = await device.requireFreshAuthentication('Turn off screenshot protection');
    if (auth.ok) return { kind: 'turn-off' };
    if (auth.reason === 'cancelled') return { kind: 'keep' };
    return { kind: 'refuse', reason: auth.reason };
}
