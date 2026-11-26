import { WELCOME_PREFERENCE_KEY, createWelcomePreferenceRepository } from '../welcome-preference';

function storage(initial: string | null = null) {
    let value = initial;
    return {
        getItem: jest.fn(async () => value),
        setItem: jest.fn(async (_key: string, next: string) => {
            value = next;
        }),
    };
}

describe('welcome preference', () => {
    it('shows Welcome on a clean install and skips it on the next launch after completion', async () => {
        const installStorage = storage();
        const firstLaunch = createWelcomePreferenceRepository(installStorage);

        await expect(firstLaunch.read()).resolves.toBe('unseen');
        expect(installStorage.setItem).toHaveBeenCalledWith(WELCOME_PREFERENCE_KEY, 'unseen');
        await expect(firstLaunch.complete()).resolves.toEqual({ ok: true });
        expect(installStorage.setItem).toHaveBeenLastCalledWith(
            WELCOME_PREFERENCE_KEY,
            'completed'
        );

        const nextLaunch = createWelcomePreferenceRepository(installStorage);
        await expect(nextLaunch.read()).resolves.toBe('completed');
        expect(installStorage.setItem).toHaveBeenCalledTimes(2);
    });

    it.each(['unseen', 'completed'] as const)('preserves a saved %s status', async preference => {
        const existingStorage = storage(preference);
        const repository = createWelcomePreferenceRepository(existingStorage);

        await expect(repository.read()).resolves.toBe(preference);
        expect(existingStorage.setItem).not.toHaveBeenCalled();
    });

    it('repairs invalid values and defaults storage failures to completed', async () => {
        const invalidStorage = storage('invalid');
        await expect(createWelcomePreferenceRepository(invalidStorage).read()).resolves.toBe(
            'completed'
        );
        expect(invalidStorage.setItem).toHaveBeenCalledWith(WELCOME_PREFERENCE_KEY, 'completed');

        await expect(
            createWelcomePreferenceRepository({
                getItem: async () => {
                    throw new Error('disk unavailable');
                },
                setItem: async () => {},
            }).read()
        ).resolves.toBe('completed');

        await expect(
            createWelcomePreferenceRepository({
                getItem: async () => null,
                setItem: async () => {
                    throw new Error('disk unavailable');
                },
            }).read()
        ).resolves.toBe('completed');
    });

    it('reports failure when completion cannot be saved', async () => {
        const repository = createWelcomePreferenceRepository({
            getItem: async () => null,
            setItem: async () => {
                throw new Error('disk unavailable');
            },
        });
        await expect(repository.complete()).resolves.toEqual({ ok: false });
    });

    it('marks a factory reset as unseen', async () => {
        const resetStorage = storage('completed');
        const repository = createWelcomePreferenceRepository(resetStorage);

        await expect(repository.reset()).resolves.toEqual({ ok: true });
        expect(resetStorage.setItem).toHaveBeenCalledWith(WELCOME_PREFERENCE_KEY, 'unseen');
        await expect(repository.read()).resolves.toBe('unseen');
    });
});
