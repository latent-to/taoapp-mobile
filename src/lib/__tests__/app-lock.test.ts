import type {
    AppLockAuthenticationClient,
    AppLockAuthenticationPrompt,
} from '../app-lock-authentication';
import type { AppLockPreferenceRepository } from '../app-lock-preference';
import type { AppLockBiometricTokenClient } from '../app-lock-biometric';
import {
    APP_LOCK_PIN_ATTEMPTS_KEY,
    APP_LOCK_PIN_RECORD_KEY,
    MAX_PIN_FAILURES,
    createAppLockPinRepository,
    createPinRecord,
    type AppLockPinRepository,
    type PinCryptoDependencies,
} from '../app-lock-pin';
import type { AppLockPreferenceStorage } from '../app-lock-preference';
import {
    acquireAppLockOperationLease,
    appLockReducer,
    AppLockOperationBlockedError,
    AppLockState,
    createAppLockController,
    executeWithAppLockOperationLease,
    isAppLockCovered,
    type AppLockPinPromptPresenter,
} from '../app-lock';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(next => {
        resolve = next;
    });
    return { promise, resolve };
}

const MINUTE = 60_000;
const PIN = '281459';
const WRONG_PIN = '281458';

// Deterministic, instant "KDF": hash = pin chars + salt[0]. Real derivation is
// pinned by app-lock-pin.test.ts; the controller only needs match/mismatch.
const fakeCrypto: PinCryptoDependencies = {
    derive: async (password, salt) =>
        Uint8Array.from({ length: 32 }, (_, index) => {
            return (password[index % password.length] + salt[0]) & 0xff;
        }),
    randomBytes: length => new Uint8Array(length).fill(5),
};

interface HarnessOptions {
    policy?: 'enabled' | 'disabled';
    pinSet?: boolean;
    biometricEnrolled?: boolean;
    enrollShowsSystemPrompt?: boolean;
    allowPasscode?: boolean;
    authentication?: { ok: true } | { ok: false; reason: 'cancelled' };
    capability?:
        | { available: true; enrolledLevel: 'biometric-strong' | 'device-credential' }
        | { available: false; reason: 'not-configured' | 'unavailable' };
}

async function createHarness(options: HarnessOptions = {}) {
    const storageMap = new Map<string, string>();
    const storageCalls: string[] = [];
    const storage: AppLockPreferenceStorage = {
        getItemAsync: jest.fn(async key => storageMap.get(key) ?? null),
        setItemAsync: jest.fn(async (key, value) => {
            storageCalls.push(`set:${key}`);
            storageMap.set(key, value);
        }),
        deleteItemAsync: jest.fn(async key => {
            storageCalls.push(`delete:${key}`);
            storageMap.delete(key);
        }),
    };
    const pinRepository: AppLockPinRepository = createAppLockPinRepository(storage);
    if (options.pinSet ?? true) {
        await pinRepository.writeRecord(await createPinRecord(PIN, fakeCrypto));
        storageCalls.length = 0;
    }

    const preferenceRepository: AppLockPreferenceRepository = {
        read: jest.fn().mockResolvedValue({
            ok: true,
            policy: options.policy ?? 'enabled',
            source: 'stored',
        }),
        write: jest.fn().mockResolvedValue({ ok: true }),
        reset: jest.fn().mockResolvedValue({ ok: true }),
    };
    const authenticationClient: AppLockAuthenticationClient = {
        getCapability: jest
            .fn()
            .mockResolvedValue(
                options.capability ?? { available: true, enrolledLevel: 'biometric-strong' }
            ),
        authenticate: jest.fn().mockResolvedValue(options.authentication ?? { ok: true }),
    };

    let enrolled = options.biometricEnrolled ?? true;
    const biometricTokenClient: AppLockBiometricTokenClient = {
        // Default true (the Android contract) keeps the suite's older
        // scenarios prompt-free; iOS-gate tests flip it off explicitly.
        enrollShowsSystemPrompt: options.enrollShowsSystemPrompt ?? true,
        isEnrolled: jest.fn(async () => enrolled),
        enroll: jest.fn(async () => {
            enrolled = true;
            return { ok: true } as const;
        }),
        authenticate: jest.fn(async () => ({ ok: true }) as const),
        remove: jest.fn(async () => {
            enrolled = false;
            return { ok: true } as const;
        }),
    };

    const allowPasscode = { value: options.allowPasscode ?? false };
    const deleteSubSettings = jest.fn(async () => {});
    const clock = { value: 1_000_000 };
    const controller = createAppLockController({
        preferenceRepository,
        authenticationClient,
        pinRepository,
        pinCrypto: fakeCrypto,
        biometricTokenClient,
        allowDevicePasscode: { getCached: () => allowPasscode.value },
        deleteSubSettings,
        now: () => clock.value,
    });

    const attempts = () => {
        const raw = storageMap.get(APP_LOCK_PIN_ATTEMPTS_KEY);
        return raw === undefined ? null : (JSON.parse(raw) as { failures: number });
    };

    return {
        controller,
        preferenceRepository,
        authenticationClient,
        biometricTokenClient,
        pinRepository,
        storage,
        storageMap,
        storageCalls,
        allowPasscode,
        deleteSubSettings,
        clock,
        attempts,
    };
}

// ─── Reducer, cover, leases (regression) ─────────────────────

describe('App Lock reducer', () => {
    const unlocked: AppLockState = {
        status: 'enabled',
        session: 'unlocked',
        privacyCovered: false,
        generation: 4,
        biometricUnlock: 'on',
        pinLength: 6,
    };

    it('covers immediately on inactive and invalidates on background without grace', () => {
        const covered = appLockReducer(unlocked, { type: 'privacy-cover' });
        expect(covered).toEqual({ ...unlocked, privacyCovered: true });

        expect(appLockReducer(covered, { type: 'background' })).toEqual({
            ...unlocked,
            session: 'locked',
            privacyCovered: true,
            generation: 5,
        });
    });

    it('rejects authentication results from stale generations', () => {
        const authenticating: AppLockState = {
            ...unlocked,
            session: 'authenticating',
            privacyCovered: true,
            generation: 5,
        };
        expect(
            appLockReducer(authenticating, { type: 'authentication-succeeded', generation: 4 })
        ).toBe(authenticating);
    });

    it('keeps failures locked and applies biometric changes in any enabled session', () => {
        const authenticating: AppLockState = {
            ...unlocked,
            session: 'authenticating',
            privacyCovered: true,
            generation: 2,
        };
        expect(
            appLockReducer(authenticating, { type: 'authentication-failed', generation: 2 })
        ).toMatchObject({ session: 'locked', privacyCovered: true });

        expect(
            appLockReducer(unlocked, { type: 'biometric-unlock-changed', enabled: false })
        ).toMatchObject({ biometricUnlock: 'off', session: 'unlocked' });
        expect(
            appLockReducer(
                { status: 'disabled' },
                {
                    type: 'biometric-unlock-changed',
                    enabled: false,
                }
            )
        ).toEqual({ status: 'disabled' });
    });
});

describe('App Lock cover policy and leases', () => {
    const enabled = (
        session: 'locked' | 'unlocked' | 'authenticating',
        privacyCovered: boolean
    ): AppLockState => ({
        status: 'enabled',
        session,
        privacyCovered,
        generation: 1,
        biometricUnlock: 'off',
        pinLength: 6,
    });

    it('covers hydration, storage errors, locked sessions, and privacy transitions', () => {
        expect(isAppLockCovered({ status: 'hydrating' })).toBe(true);
        expect(isAppLockCovered({ status: 'storage-error' })).toBe(true);
        expect(isAppLockCovered(enabled('locked', true))).toBe(true);
        expect(isAppLockCovered(enabled('unlocked', true))).toBe(true);
        expect(isAppLockCovered({ status: 'disabled' })).toBe(false);
        expect(isAppLockCovered(enabled('unlocked', false))).toBe(false);
    });

    it('authorizes operation starts only while disabled or unlocked', () => {
        expect(acquireAppLockOperationLease({ status: 'disabled' })).toMatchObject({
            policy: 'disabled',
            generation: null,
        });
        expect(acquireAppLockOperationLease(enabled('unlocked', false))).toMatchObject({
            policy: 'enabled',
            generation: 1,
        });
        for (const state of [
            { status: 'hydrating' } as const,
            { status: 'storage-error' } as const,
            enabled('locked', true),
            enabled('authenticating', true),
        ]) {
            expect(() => acquireAppLockOperationLease(state)).toThrow(AppLockOperationBlockedError);
        }
    });

    it('lets an operation started before lock finish and rejects a new one after', async () => {
        const unlocked = enabled('unlocked', false);
        const lease = acquireAppLockOperationLease(unlocked);
        const completion = deferred<string>();
        const started = executeWithAppLockOperationLease(lease, () => completion.promise);
        const locked = appLockReducer(unlocked, { type: 'background' });
        expect(() => acquireAppLockOperationLease(locked)).toThrow(AppLockOperationBlockedError);
        completion.resolve('signed');
        await expect(started).resolves.toBe('signed');
    });
});

// ─── Hydration ───────────────────────────────────────────────

describe('hydration', () => {
    it('hydrates disabled without prompting', async () => {
        const harness = await createHarness({ policy: 'disabled' });
        await harness.controller.hydrate();
        expect(harness.controller.getState()).toEqual({ status: 'disabled' });
        expect(harness.authenticationClient.authenticate).not.toHaveBeenCalled();
        expect(harness.biometricTokenClient.authenticate).not.toHaveBeenCalled();
    });

    it('sweeps a PIN record orphaned by an interrupted disable', async () => {
        // A disable whose cleanup failed leaves the hash in the keychain,
        // where it would outlive even a reinstall; disabled hydration must
        // retire it (best-effort, non-blocking).
        const harness = await createHarness({ policy: 'disabled', pinSet: true });
        await harness.controller.hydrate();
        expect(harness.controller.getState()).toEqual({ status: 'disabled' });
        // The sweep is fire-and-forget; let its microtasks settle.
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(harness.storageMap.has(APP_LOCK_PIN_RECORD_KEY)).toBe(false);
        expect(harness.biometricTokenClient.remove).toHaveBeenCalled();
    });

    it('leaves the keychain alone when disabled hydration finds no record', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        await harness.controller.hydrate();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(harness.biometricTokenClient.remove).not.toHaveBeenCalled();
    });

    it('hydrates enabled locked with the biometric marker decides the shortcut', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        expect(harness.controller.getState()).toEqual({
            status: 'enabled',
            session: 'locked',
            privacyCovered: true,
            generation: 1,
            biometricUnlock: 'off',
            pinLength: 6,
        });
    });

    it('treats enabled-without-record as disabled and self-heals the flag only', async () => {
        const harness = await createHarness({ pinSet: false });
        await harness.controller.hydrate();
        expect(harness.controller.getState()).toEqual({ status: 'disabled' });
        expect(harness.preferenceRepository.write).toHaveBeenCalledWith('disabled');
        // Non-destructive: nothing deleted.
        expect(harness.storage.deleteItemAsync).not.toHaveBeenCalled();
    });

    it('does not self-heal when the record read fails — that is a storage error', async () => {
        const harness = await createHarness();
        jest.spyOn(harness.pinRepository, 'readRecord');
        (harness.storage.getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
            if (key === APP_LOCK_PIN_RECORD_KEY) throw new Error('keychain');
            return null;
        });
        await harness.controller.hydrate();
        expect(harness.controller.getState()).toEqual({ status: 'storage-error' });
        expect(harness.preferenceRepository.write).not.toHaveBeenCalled();
    });

    it('a stale hydrate does not self-heal after a retry supersedes it', async () => {
        const harness = await createHarness({ pinSet: false });
        const firstFlagRead = deferred<{ ok: true; policy: 'enabled'; source: 'stored' }>();
        (harness.preferenceRepository.read as jest.Mock)
            .mockReturnValueOnce(firstFlagRead.promise)
            .mockResolvedValueOnce({ ok: true, policy: 'disabled', source: 'stored' });

        const first = harness.controller.hydrate();
        const second = harness.controller.retryHydration();
        firstFlagRead.resolve({ ok: true, policy: 'enabled', source: 'stored' });
        await Promise.all([first, second]);

        expect(harness.controller.getState()).toEqual({ status: 'disabled' });
        // The superseded hydrate must not have written anything.
        expect(harness.preferenceRepository.write).not.toHaveBeenCalled();
    });

    it('blocks on flag read failure and recovers through retry', async () => {
        const harness = await createHarness();
        (harness.preferenceRepository.read as jest.Mock)
            .mockResolvedValueOnce({ ok: false, reason: 'invalid-value' })
            .mockResolvedValueOnce({ ok: true, policy: 'disabled', source: 'stored' });
        await harness.controller.hydrate();
        expect(harness.controller.getState()).toEqual({ status: 'storage-error' });
        await harness.controller.retryHydration();
        expect(harness.controller.getState()).toEqual({ status: 'disabled' });
    });
});

// ─── PIN unlock ──────────────────────────────────────────────

describe('unlockWithPin', () => {
    it('unlocks on the right PIN and clears the counter', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({ ok: true });
        expect(harness.controller.getState()).toMatchObject({ session: 'unlocked' });
        expect(harness.attempts()).toEqual({ failures: 0, lastFailureAt: null });
    });

    it('charges the attempt BEFORE verifying and stays locked on a wrong PIN', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await expect(harness.controller.unlockWithPin(WRONG_PIN)).resolves.toEqual({
            ok: false,
            reason: 'invalid-pin',
        });
        expect(harness.controller.getState()).toMatchObject({ session: 'locked' });
        expect(harness.attempts()).toMatchObject({ failures: 1 });
        // The increment write happened before any verification could finish:
        // the first attempts write carries failures=1 (never a post-KDF write).
        const firstAttemptsWrite = (harness.storage.setItemAsync as jest.Mock).mock.calls.find(
            ([key]) => key === APP_LOCK_PIN_ATTEMPTS_KEY
        );
        expect(JSON.parse(firstAttemptsWrite?.[1] as string)).toMatchObject({ failures: 1 });
    });

    it('rejects a malformed PIN without charging an attempt', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await expect(harness.controller.unlockWithPin('123')).resolves.toEqual({
            ok: false,
            reason: 'invalid-pin',
        });
        expect(harness.attempts()).toBeNull();
    });

    it('refuses during a lockout without charging, and honors clock rollback', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        for (let attempt = 0; attempt < 5; attempt += 1) {
            await harness.controller.unlockWithPin(WRONG_PIN);
        }
        expect(harness.attempts()).toMatchObject({ failures: 5 });
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({
            ok: false,
            reason: 'lockout',
        });
        expect(harness.attempts()).toMatchObject({ failures: 5 });

        // Clock rolls back: the wait restarts and the restart is persisted.
        harness.clock.value -= 10 * MINUTE;
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({
            ok: false,
            reason: 'lockout',
        });
        const persisted = JSON.parse(
            harness.storageMap.get(APP_LOCK_PIN_ATTEMPTS_KEY) as string
        ) as { lastFailureAt: number };
        expect(persisted.lastFailureAt).toBe(harness.clock.value);

        // After the full wait the correct PIN goes through.
        harness.clock.value += MINUTE;
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({ ok: true });
    });

    it('exhausts at the ceiling whatever the clock says', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        for (let attempt = 0; attempt < MAX_PIN_FAILURES; attempt += 1) {
            await harness.controller.unlockWithPin(WRONG_PIN);
            harness.clock.value += 61 * MINUTE; // waits never block the loop
        }
        harness.clock.value += 365 * 24 * 60 * MINUTE;
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({
            ok: false,
            reason: 'exhausted',
        });
    });

    it('returns storage-error and never verifies when the charge cannot be written', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        (harness.storage.setItemAsync as jest.Mock).mockImplementation(async (key: string) => {
            if (key === APP_LOCK_PIN_ATTEMPTS_KEY) throw new Error('disk full');
        });
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({
            ok: false,
            reason: 'storage-error',
        });
        expect(harness.controller.getState()).toMatchObject({ session: 'locked' });
    });

    it('keeps the charge but rejects the result when backgrounded mid-verify', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        let releaseDerive!: () => void;
        const slowCrypto: PinCryptoDependencies = {
            ...fakeCrypto,
            derive: (password, salt) =>
                new Promise(resolve => {
                    releaseDerive = () => resolve(fakeCrypto.derive(password, salt, 1, 32));
                }),
        };
        // Rebuild with a stallable KDF.
        const stalled = await createHarness({ biometricEnrolled: false });
        const controller = createAppLockController({
            preferenceRepository: stalled.preferenceRepository,
            authenticationClient: stalled.authenticationClient,
            pinRepository: stalled.pinRepository,
            pinCrypto: slowCrypto,
            biometricTokenClient: stalled.biometricTokenClient,
            allowDevicePasscode: { getCached: () => false },
            deleteSubSettings: jest.fn(async () => {}),
            now: () => stalled.clock.value,
        });
        await controller.hydrate();
        const unlock = controller.unlockWithPin(WRONG_PIN);
        await new Promise(resolve => setTimeout(resolve, 0));
        // The charge is already on disk while the KDF is still running —
        // this, not the final state, is what "increment before verify" means.
        expect(stalled.attempts()).toMatchObject({ failures: 1 });
        controller.handleAppStateChange('background');
        releaseDerive();
        await expect(unlock).resolves.toEqual({ ok: false, reason: 'stale-generation' });
        expect(controller.getState()).toMatchObject({ session: 'locked' });
        // The charge survives: a kill cannot refund a guess.
        expect(stalled.attempts()).toMatchObject({ failures: 1 });
        void harness;
    });

    it('substitutes a fail-closed counter for a corrupt one and persists it once', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        harness.storageMap.set(APP_LOCK_PIN_ATTEMPTS_KEY, 'garbage');
        await harness.controller.hydrate();
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({
            ok: false,
            reason: 'lockout',
        });
        expect(harness.attempts()).toEqual({
            failures: 9,
            lastFailureAt: harness.clock.value,
        });
        // A later read does not re-stamp the substitute.
        harness.clock.value += 30 * MINUTE;
        await expect(harness.controller.readPinAttempts()).resolves.toMatchObject({
            failures: 9,
        });
        expect(harness.attempts()).toMatchObject({
            lastFailureAt: harness.clock.value - 30 * MINUTE,
        });
    });
});

// ─── Biometric unlock ────────────────────────────────────────

describe('unlock (biometric)', () => {
    it('answers not-configured with no prompt when the shortcut is off', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        const states: AppLockState[] = [];
        harness.controller.subscribe(state => states.push(state));
        await expect(harness.controller.unlock()).resolves.toEqual({
            ok: false,
            reason: 'biometric-off',
        });
        expect(states).toHaveLength(0);
        expect(harness.authenticationClient.authenticate).not.toHaveBeenCalled();
        expect(harness.biometricTokenClient.authenticate).not.toHaveBeenCalled();
    });

    it('uses the token client when device passcode is not allowed — and resets the counter', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        harness.storageMap.set(
            APP_LOCK_PIN_ATTEMPTS_KEY,
            JSON.stringify({ failures: 19, lastFailureAt: harness.clock.value })
        );
        await expect(harness.controller.unlock()).resolves.toEqual({ ok: true });
        expect(harness.biometricTokenClient.authenticate).toHaveBeenCalledTimes(1);
        expect(harness.authenticationClient.authenticate).not.toHaveBeenCalled();
        // The token read proved the owner; the burned counter clears.
        await expect(harness.controller.readPinAttempts()).resolves.toEqual({
            failures: 0,
            lastFailureAt: null,
        });
    });

    it('uses the system sheet when device passcode is allowed — and that success also clears the counter', async () => {
        const harness = await createHarness({ allowPasscode: true });
        await harness.controller.hydrate();
        harness.storageMap.set(
            APP_LOCK_PIN_ATTEMPTS_KEY,
            JSON.stringify({ failures: 7, lastFailureAt: 1 })
        );
        await expect(harness.controller.unlock()).resolves.toEqual({ ok: true });
        expect(harness.authenticationClient.authenticate).toHaveBeenCalledTimes(1);
        expect(harness.biometricTokenClient.authenticate).not.toHaveBeenCalled();
        // Passing the sheet proves the device owner exactly as the Forgot
        // gate does — without this, exhausted would be permanent for
        // allow-passcode users whose unlock never reads the token.
        expect(harness.attempts()).toEqual({ failures: 0, lastFailureAt: null });
    });

    it('turns the shortcut off on invalidation and never silently re-enrolls', async () => {
        const harness = await createHarness();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockResolvedValue({
            ok: false,
            reason: 'invalidated',
        });
        await harness.controller.hydrate();
        await expect(harness.controller.unlock()).resolves.toEqual({
            ok: false,
            reason: 'failed',
        });
        expect(harness.biometricTokenClient.remove).toHaveBeenCalled();
        expect(harness.controller.getState()).toMatchObject({ biometricUnlock: 'off' });

        // The next PIN success does NOT re-enroll (Settings is the way back).
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({ ok: true });
        expect(harness.biometricTokenClient.enroll).not.toHaveBeenCalled();
    });

    it('shares one flight between concurrent biometric unlocks', async () => {
        const harness = await createHarness();
        const flight = deferred<{ ok: true }>();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockReturnValue(flight.promise);
        await harness.controller.hydrate();
        const first = harness.controller.unlock();
        const second = harness.controller.unlock();
        await Promise.resolve();
        expect(harness.biometricTokenClient.authenticate).toHaveBeenCalledTimes(1);
        flight.resolve({ ok: true });
        await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
        expect(harness.controller.getState()).toMatchObject({ session: 'unlocked' });
    });

    it('mutually excludes the PIN and biometric paths without charging attempts', async () => {
        const harness = await createHarness();
        const flight = deferred<{ ok: true }>();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockReturnValue(flight.promise);
        await harness.controller.hydrate();
        const biometric = harness.controller.unlock();
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({
            ok: false,
            reason: 'not-ready',
        });
        expect(harness.attempts()).toBeNull();
        flight.resolve({ ok: true });
        await expect(biometric).resolves.toEqual({ ok: true });
    });

    it('rejects a result that lands after background advanced the generation', async () => {
        const harness = await createHarness();
        const flight = deferred<{ ok: true }>();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockReturnValue(flight.promise);
        await harness.controller.hydrate();
        const unlock = harness.controller.unlock();
        harness.controller.handleAppStateChange('background');
        flight.resolve({ ok: true });
        await expect(unlock).resolves.toEqual({ ok: false, reason: 'stale-generation' });
        expect(harness.controller.getState()).toMatchObject({
            session: 'locked',
            generation: 2,
        });
    });
});

// ─── Lifecycle heuristics ────────────────────────────────────

describe('app-state heuristics', () => {
    it('suppresses the inactive/active recursion caused by a system prompt', async () => {
        const harness = await createHarness();
        const flight = deferred<{ ok: true }>();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockReturnValue(flight.promise);
        await harness.controller.hydrate();
        const unlock = harness.controller.unlock();
        expect(harness.controller.handleAppStateChange('inactive')).toEqual({
            shouldAttemptAutomaticUnlock: false,
        });
        expect(harness.controller.handleAppStateChange('active')).toEqual({
            shouldAttemptAutomaticUnlock: false,
        });
        expect(harness.controller.getState()).toMatchObject({ session: 'authenticating' });
        flight.resolve({ ok: true });
        await unlock;
        expect(harness.controller.getState()).toMatchObject({ session: 'unlocked' });
    });

    it('does not let a PIN verify in flight eat the automatic unlock', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        let releaseDerive!: () => void;
        const slow = createAppLockController({
            preferenceRepository: harness.preferenceRepository,
            authenticationClient: harness.authenticationClient,
            pinRepository: harness.pinRepository,
            pinCrypto: {
                ...fakeCrypto,
                derive: (password, salt) =>
                    new Promise(resolve => {
                        releaseDerive = () => resolve(fakeCrypto.derive(password, salt, 1, 32));
                    }),
            },
            biometricTokenClient: harness.biometricTokenClient,
            allowDevicePasscode: { getCached: () => false },
            deleteSubSettings: jest.fn(async () => {}),
            now: () => harness.clock.value,
        });
        await slow.hydrate();
        const unlock = slow.unlockWithPin(PIN);
        await new Promise(resolve => setTimeout(resolve, 0));
        // A KDF is not a system prompt: backgrounding during it must not mark
        // the next generation as already-prompted.
        slow.handleAppStateChange('background');
        releaseDerive();
        await unlock;
        expect(slow.handleAppStateChange('active')).toEqual({
            shouldAttemptAutomaticUnlock: true,
        });
    });

    it('does not automatically retry after a prompt backgrounds and settles', async () => {
        const harness = await createHarness();
        const flight = deferred<{ ok: true }>();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockReturnValue(flight.promise);
        await harness.controller.hydrate();
        const unlock = harness.controller.attemptAutomaticUnlock();
        harness.controller.handleAppStateChange('background');
        flight.resolve({ ok: true });
        await expect(unlock).resolves.toEqual({ ok: false, reason: 'stale-generation' });
        expect(harness.controller.handleAppStateChange('active')).toEqual({
            shouldAttemptAutomaticUnlock: false,
        });
        await expect(harness.controller.attemptAutomaticUnlock()).resolves.toEqual({
            ok: false,
            reason: 'not-ready',
        });
    });

    it('prompts automatically at most once per generation', async () => {
        const harness = await createHarness();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockResolvedValue({
            ok: false,
            reason: 'cancelled',
        });
        await harness.controller.hydrate();
        await expect(harness.controller.attemptAutomaticUnlock()).resolves.toEqual({
            ok: false,
            reason: 'cancelled',
        });
        await expect(harness.controller.attemptAutomaticUnlock()).resolves.toEqual({
            ok: false,
            reason: 'not-ready',
        });
    });

    it('never requests an automatic attempt when the shortcut is off', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        expect(harness.controller.handleAppStateChange('active')).toEqual({
            shouldAttemptAutomaticUnlock: false,
        });
        await expect(harness.controller.attemptAutomaticUnlock()).resolves.toEqual({
            ok: false,
            reason: 'biometric-off',
        });
    });

    it('requests one automatic prompt for a normal active transition while locked', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        expect(harness.controller.handleAppStateChange('active')).toEqual({
            shouldAttemptAutomaticUnlock: true,
        });
    });
});

// ─── Enable / disable ────────────────────────────────────────

describe('enable', () => {
    it('gates on the system, then writes record before flag', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        const order: string[] = [];
        (harness.authenticationClient.authenticate as jest.Mock).mockImplementation(async () => {
            order.push('gate');
            return { ok: true };
        });
        (harness.storage.setItemAsync as jest.Mock).mockImplementation(
            async (key: string, value: string) => {
                order.push(`set:${key}`);
                harness.storageMap.set(key, value);
            }
        );
        (harness.preferenceRepository.write as jest.Mock).mockImplementation(async () => {
            order.push('flag');
            return { ok: true };
        });
        await harness.controller.hydrate();
        await expect(
            harness.controller.enable({ pin: PIN, enableBiometricUnlock: false })
        ).resolves.toEqual({ ok: true });
        expect(order[0]).toBe('gate');
        expect(order.indexOf(`set:${APP_LOCK_PIN_RECORD_KEY}`)).toBeLessThan(order.indexOf('flag'));
        expect(harness.controller.getState()).toMatchObject({
            status: 'enabled',
            session: 'unlocked',
            biometricUnlock: 'off',
        });
    });

    it('rejects weak and malformed pins without touching storage or the system', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        await harness.controller.hydrate();
        await expect(
            harness.controller.enable({ pin: '123456', enableBiometricUnlock: false })
        ).resolves.toEqual({ ok: false, reason: 'weak-pin' });
        await expect(
            harness.controller.enable({ pin: '123', enableBiometricUnlock: false })
        ).resolves.toEqual({ ok: false, reason: 'invalid-pin' });
        expect(harness.authenticationClient.authenticate).not.toHaveBeenCalled();
        expect(harness.storage.setItemAsync).not.toHaveBeenCalled();
    });

    it('skips the gate only on a device with nothing enrolled', async () => {
        const harness = await createHarness({
            policy: 'disabled',
            pinSet: false,
            capability: { available: false, reason: 'not-configured' },
        });
        await harness.controller.hydrate();
        await expect(
            harness.controller.enable({ pin: PIN, enableBiometricUnlock: false })
        ).resolves.toEqual({ ok: true });
        expect(harness.authenticationClient.authenticate).not.toHaveBeenCalled();
    });

    it('refuses when the capability probe fails', async () => {
        const harness = await createHarness({
            policy: 'disabled',
            pinSet: false,
            capability: { available: false, reason: 'unavailable' },
        });
        await harness.controller.hydrate();
        await expect(
            harness.controller.enable({ pin: PIN, enableBiometricUnlock: false })
        ).resolves.toEqual({ ok: false, reason: 'unavailable' });
    });

    it('rolls the record back when the flag write fails', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        (harness.preferenceRepository.write as jest.Mock).mockResolvedValueOnce({
            ok: false,
            reason: 'write-error',
        });
        await harness.controller.hydrate();
        await expect(
            harness.controller.enable({ pin: PIN, enableBiometricUnlock: false })
        ).resolves.toEqual({ ok: false, reason: 'storage-error' });
        expect(harness.storageMap.has(APP_LOCK_PIN_RECORD_KEY)).toBe(false);
        expect(harness.controller.getState()).toEqual({ status: 'disabled' });
    });

    it('treats a failed biometric enroll as non-fatal', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        (harness.biometricTokenClient.enroll as jest.Mock).mockResolvedValue({
            ok: false,
            reason: 'cancelled',
        });
        await harness.controller.hydrate();
        await expect(
            harness.controller.enable({ pin: PIN, enableBiometricUnlock: true })
        ).resolves.toEqual({ ok: true });
        expect(harness.controller.getState()).toMatchObject({
            status: 'enabled',
            biometricUnlock: 'off',
        });
    });

    it('comes up locked when backgrounded during the ceremony', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        const flagWrite = deferred<{ ok: true }>();
        const writeStarted = deferred<void>();
        (harness.preferenceRepository.write as jest.Mock).mockImplementation(() => {
            writeStarted.resolve();
            return flagWrite.promise;
        });
        await harness.controller.hydrate();
        const enable = harness.controller.enable({ pin: PIN, enableBiometricUnlock: false });
        await writeStarted.promise;
        harness.controller.handleAppStateChange('background');
        flagWrite.resolve({ ok: true });
        await expect(enable).resolves.toEqual({ ok: true });
        expect(harness.controller.getState()).toMatchObject({
            status: 'enabled',
            session: 'locked',
            privacyCovered: true,
        });
    });

    it('aborts without writing when backgrounded during the gate', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        const gate = deferred<{ ok: true }>();
        (harness.authenticationClient.authenticate as jest.Mock).mockReturnValue(gate.promise);
        await harness.controller.hydrate();
        const enable = harness.controller.enable({ pin: PIN, enableBiometricUnlock: false });
        await new Promise(resolve => setTimeout(resolve, 0));
        harness.controller.handleAppStateChange('background');
        gate.resolve({ ok: true });
        await expect(enable).resolves.toEqual({ ok: false, reason: 'cancelled' });
        expect(harness.preferenceRepository.write).not.toHaveBeenCalled();
        expect(harness.controller.getState()).toEqual({ status: 'disabled' });
    });

    it('refuses a concurrent enable while one is in flight', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        const gate = deferred<{ ok: true }>();
        (harness.authenticationClient.authenticate as jest.Mock).mockReturnValue(gate.promise);
        await harness.controller.hydrate();
        const first = harness.controller.enable({ pin: PIN, enableBiometricUnlock: false });
        await new Promise(resolve => setTimeout(resolve, 0));
        await expect(
            harness.controller.enable({ pin: PIN, enableBiometricUnlock: false })
        ).resolves.toEqual({ ok: false, reason: 'not-ready' });
        gate.resolve({ ok: true });
        await expect(first).resolves.toEqual({ ok: true });
        expect(harness.preferenceRepository.write).toHaveBeenCalledTimes(1);
    });
});

describe('disable', () => {
    it('passes the fresh-auth failure through and deletes nothing', async () => {
        const harness = await createHarness();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockResolvedValue({
            ok: false,
            reason: 'cancelled',
        });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        // No presenter registered: the PIN fallback is unavailable.
        await expect(harness.controller.disable()).resolves.toEqual({
            ok: false,
            reason: 'unavailable',
        });
        expect(harness.storageMap.has(APP_LOCK_PIN_RECORD_KEY)).toBe(true);
        expect(harness.controller.getState()).toMatchObject({ status: 'enabled' });
    });

    it('keeps the lock when the flag write fails, cleans up after it succeeds', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        (harness.preferenceRepository.write as jest.Mock).mockResolvedValueOnce({
            ok: false,
            reason: 'write-error',
        });
        await expect(harness.controller.disable()).resolves.toEqual({
            ok: false,
            reason: 'storage-error',
        });
        expect(harness.controller.getState()).toMatchObject({ status: 'enabled' });

        await expect(harness.controller.disable()).resolves.toEqual({ ok: true });
        expect(harness.controller.getState()).toEqual({ status: 'disabled' });
        expect(harness.storageMap.has(APP_LOCK_PIN_RECORD_KEY)).toBe(false);
        expect(harness.biometricTokenClient.remove).toHaveBeenCalled();
    });

    it('retires the sub-settings with the lock', async () => {
        // Their rows hide with the parent, and a surviving "confirm
        // transactions" flag would keep prompting on every signature with
        // no control left to turn it off.
        const harness = await createHarness();
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        await expect(harness.controller.disable()).resolves.toEqual({ ok: true });
        expect(harness.deleteSubSettings).toHaveBeenCalledTimes(1);
    });
});

// ─── changePin / setBiometricUnlock ──────────────────────────

describe('changePin', () => {
    it('publishes the new length to every surface immediately', async () => {
        // The lock screen and the fresh-auth overlay draw their slots (and
        // auto-submit) from state.pinLength: a stale length after a 4→8
        // change would charge guaranteed failures against the new PIN.
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        await expect(harness.controller.changePin(PIN, '90517283')).resolves.toEqual({
            ok: true,
        });
        expect(harness.controller.getState()).toMatchObject({ pinLength: 8 });
    });

    it('requires an unlocked session', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        await expect(harness.controller.changePin(PIN, '905172')).resolves.toEqual({
            ok: false,
            reason: 'not-ready',
        });
    });

    it('charges a wrong current PIN and honors the lockout', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        await expect(harness.controller.changePin(WRONG_PIN, '905172')).resolves.toEqual({
            ok: false,
            reason: 'invalid-pin',
        });
        expect(harness.attempts()).toMatchObject({ failures: 1 });
        harness.storageMap.set(
            APP_LOCK_PIN_ATTEMPTS_KEY,
            JSON.stringify({ failures: 5, lastFailureAt: harness.clock.value })
        );
        await expect(harness.controller.changePin(PIN, '905172')).resolves.toEqual({
            ok: false,
            reason: 'lockout',
        });
    });

    // Re-pinned 2026-10-09: the token no longer rotates on a PIN change. It
    // is bound to the device's biometric set, not to the PIN — the challenge
    // is the protected read itself — so the rotation added nothing, and its
    // delete-before-write could silently turn Face ID off when the rewrite
    // failed.
    it('rotates the record with a new salt, resets attempts, leaves the token alone', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        const before = harness.storageMap.get(APP_LOCK_PIN_RECORD_KEY);
        await expect(harness.controller.changePin(PIN, '905172')).resolves.toEqual({ ok: true });
        expect(harness.storageMap.get(APP_LOCK_PIN_RECORD_KEY)).not.toBe(before);
        expect(harness.attempts()).toEqual({ failures: 0, lastFailureAt: null });
        expect(harness.biometricTokenClient.enroll).not.toHaveBeenCalled();
        expect(harness.biometricTokenClient.remove).not.toHaveBeenCalled();
        expect(harness.controller.getState()).toMatchObject({ biometricUnlock: 'on' });
        // The new PIN unlocks after a relock.
        harness.controller.handleAppStateChange('background');
        await expect(harness.controller.unlockWithPin('905172')).resolves.toEqual({ ok: true });
    });

    it('aborts a change the app locked under, keeping the old PIN', async () => {
        // Backgrounding mid-derivation must not land a new hash under the
        // lock: the person would face a lock screen expecting a PIN whose
        // commit they never saw, and burn the shared counter on the old one.
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        const before = harness.storageMap.get(APP_LOCK_PIN_RECORD_KEY);
        const parked = deferred<void>();
        (harness.storage.getItemAsync as jest.Mock).mockImplementationOnce(async (key: string) => {
            await parked.promise;
            return harness.storageMap.get(key) ?? null;
        });
        const change = harness.controller.changePin(PIN, '905172');
        await new Promise(resolve => setTimeout(resolve, 0));
        harness.controller.handleAppStateChange('background');
        parked.resolve();
        await expect(change).resolves.toEqual({ ok: false, reason: 'stale-generation' });
        expect(harness.storageMap.get(APP_LOCK_PIN_RECORD_KEY)).toBe(before);
        // The old PIN still unlocks.
        await expect(harness.controller.unlockWithPin(PIN)).resolves.toEqual({ ok: true });
    });

    it('rejects a weak next PIN before any verification', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        await expect(harness.controller.changePin(PIN, '111111')).resolves.toEqual({
            ok: false,
            reason: 'weak-pin',
        });
        expect(harness.attempts()).toEqual({ failures: 0, lastFailureAt: null });
    });
});

describe('setBiometricUnlock', () => {
    it('enrolls on enable and removes on disable', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        await expect(harness.controller.setBiometricUnlock(true)).resolves.toEqual({ ok: true });
        expect(harness.controller.getState()).toMatchObject({ biometricUnlock: 'on' });
        await expect(harness.controller.setBiometricUnlock(false)).resolves.toEqual({ ok: true });
        expect(harness.controller.getState()).toMatchObject({ biometricUnlock: 'off' });
    });

    it('maps a cancelled enroll', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        (harness.biometricTokenClient.enroll as jest.Mock).mockResolvedValue({
            ok: false,
            reason: 'cancelled',
        });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        await expect(harness.controller.setBiometricUnlock(true)).resolves.toEqual({
            ok: false,
            reason: 'cancelled',
        });
    });

    it('raises its own system gate before enrolling where the write cannot (iOS)', async () => {
        const harness = await createHarness({
            biometricEnrolled: false,
            enrollShowsSystemPrompt: false,
        });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        (harness.authenticationClient.authenticate as jest.Mock).mockClear();
        await expect(harness.controller.setBiometricUnlock(true)).resolves.toEqual({ ok: true });
        expect(harness.authenticationClient.authenticate).toHaveBeenCalledTimes(1);
        expect(
            (harness.authenticationClient.authenticate as jest.Mock).mock.invocationCallOrder[0]
        ).toBeLessThan(
            (harness.biometricTokenClient.enroll as jest.Mock).mock.invocationCallOrder[0]
        );
    });

    it('a refused gate leaves the shortcut off and never enrolls', async () => {
        const harness = await createHarness({
            biometricEnrolled: false,
            enrollShowsSystemPrompt: false,
        });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        (harness.authenticationClient.authenticate as jest.Mock).mockResolvedValue({
            ok: false,
            reason: 'cancelled',
        });
        await expect(harness.controller.setBiometricUnlock(true)).resolves.toEqual({
            ok: false,
            reason: 'cancelled',
        });
        expect(harness.biometricTokenClient.enroll).not.toHaveBeenCalled();
        expect(harness.controller.getState()).toMatchObject({ biometricUnlock: 'off' });
    });

    it('disable stays free of any prompt', async () => {
        const harness = await createHarness({ enrollShowsSystemPrompt: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        (harness.authenticationClient.authenticate as jest.Mock).mockClear();
        await expect(harness.controller.setBiometricUnlock(false)).resolves.toEqual({ ok: true });
        expect(harness.authenticationClient.authenticate).not.toHaveBeenCalled();
    });
});

// ─── Fresh authentication ────────────────────────────────────

describe('requireFreshAuthentication', () => {
    const PROMPT: AppLockAuthenticationPrompt = { message: 'Show seed phrase' };

    it('uses the system path verbatim while App Lock is disabled', async () => {
        const harness = await createHarness({ policy: 'disabled', pinSet: false });
        await harness.controller.hydrate();
        await expect(harness.controller.requireFreshAuthentication(PROMPT)).resolves.toEqual({
            ok: true,
        });
        expect(harness.authenticationClient.authenticate).toHaveBeenCalledWith(PROMPT);
        expect(harness.biometricTokenClient.authenticate).not.toHaveBeenCalled();
    });

    it('answers with the token and never reaches the presenter on success', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        const presenter: AppLockPinPromptPresenter = { requestPin: jest.fn() };
        harness.controller.setPinPromptPresenter(presenter);
        await expect(harness.controller.requireFreshAuthentication(PROMPT)).resolves.toEqual({
            ok: true,
        });
        expect(harness.biometricTokenClient.authenticate).toHaveBeenCalledWith(PROMPT);
        expect(presenter.requestPin).not.toHaveBeenCalled();
    });

    it('falls back to the PIN presenter when the biometric is cancelled', async () => {
        const harness = await createHarness();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockResolvedValue({
            ok: false,
            reason: 'cancelled',
        });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        const presenter: AppLockPinPromptPresenter = {
            requestPin: jest.fn(async (prompt, verifyPin) => {
                expect(prompt).toEqual(PROMPT);
                const outcome = await verifyPin(PIN);
                expect(outcome).toEqual({ kind: 'verified' });
                return 'verified';
            }),
        };
        harness.controller.setPinPromptPresenter(presenter);
        await expect(harness.controller.requireFreshAuthentication(PROMPT)).resolves.toEqual({
            ok: true,
        });
    });

    it('maps a cancelled presenter to cancelled and a missing one to unavailable', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        await expect(harness.controller.requireFreshAuthentication(PROMPT)).resolves.toEqual({
            ok: false,
            reason: 'unavailable',
        });
        harness.controller.setPinPromptPresenter({
            requestPin: jest.fn(async () => 'cancelled' as const),
        });
        await expect(harness.controller.requireFreshAuthentication(PROMPT)).resolves.toEqual({
            ok: false,
            reason: 'cancelled',
        });
    });

    it('never answers not-configured while enabled', async () => {
        // Even with no biometric and a presenter that cancels, the reason set
        // stays within {cancelled, lockout, failed, unavailable}.
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        harness.controller.setPinPromptPresenter({
            requestPin: async () => 'cancelled',
        });
        const result = await harness.controller.requireFreshAuthentication(PROMPT);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason).not.toBe('not-configured');
    });

    it('answers cancelled without any prompt while the session is locked', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        await expect(harness.controller.requireFreshAuthentication(PROMPT)).resolves.toEqual({
            ok: false,
            reason: 'cancelled',
        });
        expect(harness.biometricTokenClient.authenticate).not.toHaveBeenCalled();
    });

    it('verify failures inside the presenter share the one counter', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        harness.controller.setPinPromptPresenter({
            requestPin: async (_prompt, verifyPin) => {
                const outcome = await verifyPin(WRONG_PIN);
                expect(outcome).toMatchObject({ kind: 'invalid-pin' });
                return 'cancelled';
            },
        });
        await harness.controller.requireFreshAuthentication(PROMPT);
        expect(harness.attempts()).toMatchObject({ failures: 1 });
    });
});

describe('hardening', () => {
    it('maps a rejected KDF to storage-error without wedging the session', async () => {
        const harness = await createHarness({ biometricEnrolled: false });
        const failing = createAppLockController({
            preferenceRepository: harness.preferenceRepository,
            authenticationClient: harness.authenticationClient,
            pinRepository: harness.pinRepository,
            pinCrypto: {
                ...fakeCrypto,
                derive: async () => {
                    throw new Error('native module gone');
                },
            },
            biometricTokenClient: harness.biometricTokenClient,
            allowDevicePasscode: { getCached: () => false },
            deleteSubSettings: jest.fn(async () => {}),
            now: () => harness.clock.value,
        });
        await failing.hydrate();
        await expect(failing.unlockWithPin(PIN)).resolves.toEqual({
            ok: false,
            reason: 'storage-error',
        });
        // The session is back to locked, not stuck authenticating; the
        // attempt stays charged.
        expect(failing.getState()).toMatchObject({ session: 'locked' });
        expect(harness.attempts()).toMatchObject({ failures: 1 });
    });

    it('requireDeviceOwner maps the gate outcomes and never consults the in-app toggle', async () => {
        const harness = await createHarness({ allowPasscode: false });
        await harness.controller.hydrate();
        await expect(
            harness.controller.requireDeviceOwner({ message: 'Reset wallet data' })
        ).resolves.toEqual({ kind: 'passed' });
        expect(harness.authenticationClient.authenticate).toHaveBeenCalledWith({
            message: 'Reset wallet data',
        });

        (harness.authenticationClient.getCapability as jest.Mock).mockResolvedValueOnce({
            available: false,
            reason: 'not-configured',
        });
        await expect(
            harness.controller.requireDeviceOwner({ message: 'Reset wallet data' })
        ).resolves.toEqual({ kind: 'skipped' });

        (harness.authenticationClient.getCapability as jest.Mock).mockResolvedValueOnce({
            available: false,
            reason: 'unavailable',
        });
        await expect(
            harness.controller.requireDeviceOwner({ message: 'Reset wallet data' })
        ).resolves.toEqual({ kind: 'unavailable' });

        // Re-pinned 2026-10-08: a SHEET-run 'unavailable' is no longer
        // creditable toward the Forgot-PIN anti-brick bypass — the client
        // maps every thrown exception to 'unavailable', which made the
        // bypass farmable. Only the capability probe's 'unavailable'
        // (asserted above) earns credit; a broken sensor keeps earning it
        // through the probe on the next attempt.
        for (const [reason, kind] of [
            ['cancelled', 'cancelled'],
            ['lockout', 'lockout'],
            ['failed', 'failed'],
            ['unavailable', 'failed'],
        ] as const) {
            (harness.authenticationClient.authenticate as jest.Mock).mockResolvedValueOnce({
                ok: false,
                reason,
            });
            await expect(
                harness.controller.requireDeviceOwner({ message: 'Reset wallet data' })
            ).resolves.toEqual({ kind });
        }
    });

    it('latches changePin and disable against concurrent ceremonies', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        // Park the ceremony on its first storage read (the token no longer
        // rotates, so the slow point is the ceremony's own verify).
        const parked = deferred<void>();
        (harness.storage.getItemAsync as jest.Mock).mockImplementationOnce(async (key: string) => {
            await parked.promise;
            return harness.storageMap.get(key) ?? null;
        });
        const change = harness.controller.changePin(PIN, '905172');
        await new Promise(resolve => setTimeout(resolve, 0));
        await expect(harness.controller.disable()).resolves.toEqual({
            ok: false,
            reason: 'not-ready',
        });
        await expect(harness.controller.setBiometricUnlock(false)).resolves.toEqual({
            ok: false,
            reason: 'not-ready',
        });
        parked.resolve();
        await expect(change).resolves.toEqual({ ok: true });
    });

    it('rejects a fresh-auth biometric grant that straddled a backgrounding', async () => {
        const harness = await createHarness();
        await harness.controller.hydrate();
        await harness.controller.unlockWithPin(PIN);
        const read = deferred<{ ok: true }>();
        (harness.biometricTokenClient.authenticate as jest.Mock).mockReturnValue(read.promise);
        const fresh = harness.controller.requireFreshAuthentication({
            message: 'Show seed phrase',
        });
        await new Promise(resolve => setTimeout(resolve, 0));
        harness.controller.handleAppStateChange('background');
        read.resolve({ ok: true });
        await expect(fresh).resolves.toEqual({ ok: false, reason: 'cancelled' });
    });
});
