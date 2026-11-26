import type {
    AppLockAuthenticationResult,
    AppLockCapability,
} from '@/src/lib/app-lock-authentication';
import { decideScreenshotProtectionOff } from '@/src/lib/screenshot-protection-off';

function device(capability: AppLockCapability, auth: AppLockAuthenticationResult) {
    return {
        getCapability: jest.fn(async () => capability),
        requireFreshAuthentication: jest.fn(async (_prompt: string) => auth),
    };
}

const enrolled: AppLockCapability = { available: true, enrolledLevel: 'biometric-strong' };

describe('turning screenshot protection off', () => {
    it('asks for a plain confirmation only on a device with nothing enrolled', async () => {
        const phone = device({ available: false, reason: 'not-configured' }, { ok: true });

        await expect(decideScreenshotProtectionOff(phone)).resolves.toEqual({ kind: 'confirm' });
        expect(phone.requireFreshAuthentication).not.toHaveBeenCalled();
    });

    it('still challenges when the capability check itself is unavailable', async () => {
        // An error is not an empty device: it must not open the credential-free door.
        const phone = device({ available: false, reason: 'unavailable' }, { ok: true });

        await expect(decideScreenshotProtectionOff(phone)).resolves.toEqual({ kind: 'turn-off' });
        expect(phone.requireFreshAuthentication).toHaveBeenCalledWith(
            'Turn off screenshot protection'
        );
    });

    it('turns off after a passed challenge', async () => {
        await expect(
            decideScreenshotProtectionOff(device(enrolled, { ok: true }))
        ).resolves.toEqual({ kind: 'turn-off' });
    });

    it('keeps protection silently when the person cancels', async () => {
        await expect(
            decideScreenshotProtectionOff(device(enrolled, { ok: false, reason: 'cancelled' }))
        ).resolves.toEqual({ kind: 'keep' });
    });

    it.each(['failed', 'lockout', 'unavailable', 'not-configured'] as const)(
        'refuses, never confirms, when the challenge ends in %s',
        async reason => {
            await expect(
                decideScreenshotProtectionOff(device(enrolled, { ok: false, reason }))
            ).resolves.toEqual({ kind: 'refuse', reason });
        }
    );
});
