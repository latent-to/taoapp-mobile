import { createIntentConsent } from '@/src/lib/transaction-intent';

describe('createIntentConsent', () => {
    function harness(options: { deviceConfirmed?: boolean } = {}) {
        const generation = { value: 1 };
        const confirmAndLease = jest.fn(async () => 'confirmed-lease');
        const leaseOnly = jest.fn(() => 'plain-lease');
        const consent = createIntentConsent({
            deviceConfirmed: options.deviceConfirmed ?? false,
            generationKey: () => generation.value,
            confirmAndLease,
            leaseOnly,
        });
        return { consent, confirmAndLease, leaseOnly, generation };
    }

    it('confirms exactly once across the signatures of one intent', async () => {
        const { consent, confirmAndLease, leaseOnly } = harness();
        await expect(consent()).resolves.toBe('confirmed-lease');
        await expect(consent()).resolves.toBe('plain-lease');
        await expect(consent()).resolves.toBe('plain-lease');
        expect(confirmAndLease).toHaveBeenCalledTimes(1);
        expect(leaseOnly).toHaveBeenCalledTimes(2);
    });

    it('asks again when the app-lock generation moved under the held consent', async () => {
        const { consent, confirmAndLease, generation } = harness();
        await consent();
        generation.value += 1; // backgrounded mid-intent: a new unlocked era
        await expect(consent()).resolves.toBe('confirmed-lease');
        expect(confirmAndLease).toHaveBeenCalledTimes(2);
    });

    it('a refused confirmation holds no consent — the next signature asks again', async () => {
        const { consent, confirmAndLease } = harness();
        confirmAndLease.mockRejectedValueOnce(new Error('cancelled'));
        await expect(consent()).rejects.toThrow('cancelled');
        await expect(consent()).resolves.toBe('confirmed-lease');
        expect(confirmAndLease).toHaveBeenCalledTimes(2);
    });

    it('device-confirmed intents never raise the in-app prompt but still take the lease', async () => {
        const { consent, confirmAndLease, leaseOnly } = harness({ deviceConfirmed: true });
        await expect(consent()).resolves.toBe('plain-lease');
        await consent();
        expect(confirmAndLease).not.toHaveBeenCalled();
        expect(leaseOnly).toHaveBeenCalledTimes(2);
    });
});
