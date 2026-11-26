import type {
    AppLockAuthenticationClient,
    AppLockAuthenticationError,
    AppLockAuthenticationPrompt,
    AppLockAuthenticationResult,
    AppLockCapability,
} from './app-lock-authentication';
import type { AppLockPreferenceRepository } from './app-lock-preference';
import type { AppLockBiometricTokenClient } from './app-lock-biometric';
import {
    CLEAR_PIN_ATTEMPTS,
    computePinLockout,
    createPinRecord,
    failClosedPinAttempts,
    isValidPinFormat,
    isWeakPin,
    verifyPinAgainstRecord,
    type AppLockPinAttempts,
    type AppLockPinRecord,
    type AppLockPinRepository,
    type PinCryptoDependencies,
} from './app-lock-pin';
import { getBiometricLabel } from './biometric-label';

export type AppLockSession = 'locked' | 'authenticating' | 'unlocked';

/** Whether unlocking may be answered by the enrolled biometric token. */
export type AppLockBiometricUnlock = 'on' | 'off';

export type AppLockState =
    | { status: 'hydrating' }
    | { status: 'disabled' }
    | {
          status: 'enabled';
          session: AppLockSession;
          privacyCovered: boolean;
          generation: number;
          biometricUnlock: AppLockBiometricUnlock;
          /** The enrolled PIN's length; the lock surfaces draw exactly this many slots. */
          pinLength: number;
      }
    | { status: 'storage-error' };

export type AppLockEvent =
    | { type: 'hydrate-disabled' }
    | {
          type: 'hydrate-enabled';
          generation: number;
          biometricUnlock: AppLockBiometricUnlock;
          pinLength: number;
      }
    | { type: 'hydrate-error' }
    | { type: 'retry-hydration' }
    | { type: 'privacy-cover' }
    | { type: 'background' }
    | { type: 'active' }
    | { type: 'authentication-started'; generation: number }
    | { type: 'authentication-succeeded'; generation: number }
    | { type: 'authentication-failed'; generation: number }
    | {
          type: 'enable-committed';
          generation: number;
          biometricUnlock: AppLockBiometricUnlock;
          pinLength: number;
      }
    | { type: 'disable-committed' }
    /** A persistent fact, not a session fact — deliberately not generation-gated. */
    | { type: 'biometric-unlock-changed'; enabled: boolean }
    /** The PIN was replaced (possibly with another length) — unlocked-session fact. */
    | { type: 'pin-changed'; pinLength: number };

export type AppLockActionResult =
    | { ok: true }
    | {
          ok: false;
          reason:
              | AppLockAuthenticationError
              | 'disabled'
              | 'not-ready'
              | 'stale-generation'
              | 'storage-error'
              | 'invalid-pin'
              | 'weak-pin'
              | 'exhausted'
              | 'biometric-off';
      };

export type AppLifecycleState = 'active' | 'inactive' | 'background';

const APP_LOCK_OPERATION_LEASE = Symbol('app-lock-operation-lease');

export interface AppLockOperationLease {
    readonly policy: 'disabled' | 'enabled';
    readonly generation: number | null;
    readonly [APP_LOCK_OPERATION_LEASE]: true;
}

export class AppLockOperationBlockedError extends Error {
    readonly code = 'APP_LOCKED';

    constructor() {
        super('Unlock TAOApp before signing');
        this.name = 'AppLockOperationBlockedError';
    }
}

export function acquireAppLockOperationLease(state: AppLockState): AppLockOperationLease {
    if (state.status === 'disabled') {
        return Object.freeze({
            policy: 'disabled',
            generation: null,
            [APP_LOCK_OPERATION_LEASE]: true as const,
        });
    }
    if (state.status === 'enabled' && state.session === 'unlocked') {
        return Object.freeze({
            policy: 'enabled',
            generation: state.generation,
            [APP_LOCK_OPERATION_LEASE]: true as const,
        });
    }
    throw new AppLockOperationBlockedError();
}

export function executeWithAppLockOperationLease<T>(
    lease: AppLockOperationLease,
    operation: () => T
): T {
    if (lease[APP_LOCK_OPERATION_LEASE] !== true) {
        throw new AppLockOperationBlockedError();
    }
    return operation();
}

export function isAppLockCovered(state: AppLockState): boolean {
    return (
        state.status === 'hydrating' ||
        state.status === 'storage-error' ||
        (state.status === 'enabled' && (state.session !== 'unlocked' || state.privacyCovered))
    );
}

export function appLockReducer(state: AppLockState, event: AppLockEvent): AppLockState {
    switch (event.type) {
        case 'hydrate-disabled':
            return { status: 'disabled' };
        case 'hydrate-enabled':
            return {
                status: 'enabled',
                session: 'locked',
                privacyCovered: true,
                generation: event.generation,
                biometricUnlock: event.biometricUnlock,
                pinLength: event.pinLength,
            };
        case 'hydrate-error':
            return { status: 'storage-error' };
        case 'retry-hydration':
            return { status: 'hydrating' };
        case 'enable-committed':
            return {
                status: 'enabled',
                session: 'unlocked',
                privacyCovered: false,
                generation: event.generation,
                biometricUnlock: event.biometricUnlock,
                pinLength: event.pinLength,
            };
        case 'disable-committed':
            return { status: 'disabled' };
        default:
            break;
    }

    if (state.status !== 'enabled') return state;

    switch (event.type) {
        case 'privacy-cover':
            return { ...state, privacyCovered: true };
        case 'background':
            return {
                ...state,
                session: 'locked',
                privacyCovered: true,
                generation: state.generation + 1,
            };
        case 'active':
            return { ...state, privacyCovered: state.session !== 'unlocked' };
        case 'authentication-started':
            return event.generation === state.generation && state.session === 'locked'
                ? { ...state, session: 'authenticating', privacyCovered: true }
                : state;
        case 'authentication-succeeded':
            return event.generation === state.generation && state.session === 'authenticating'
                ? { ...state, session: 'unlocked', privacyCovered: false }
                : state;
        case 'authentication-failed':
            return event.generation === state.generation && state.session === 'authenticating'
                ? { ...state, session: 'locked', privacyCovered: true }
                : state;
        case 'biometric-unlock-changed':
            return { ...state, biometricUnlock: event.enabled ? 'on' : 'off' };
        case 'pin-changed':
            return { ...state, pinLength: event.pinLength };
        default:
            return state;
    }
}

/**
 * How the fresh-authentication PIN prompt reaches the screen. The UI layer
 * (AppLockProvider) registers one; the controller hands it the caller's prompt
 * and a verify callback that runs the shared attempt machinery. The presenter
 * settles with 'verified' only after that callback said so; everything else —
 * cancel, lockout the user walked away from, a backgrounding — is 'cancelled'.
 */
export interface AppLockPinPromptPresenter {
    requestPin(
        prompt: AppLockAuthenticationPrompt,
        verifyPin: (pin: string) => Promise<PinVerifyOutcome>,
        /** Re-runs the biometric challenge; null when no token is enrolled. */
        retryBiometric: (() => Promise<boolean>) | null
    ): Promise<'verified' | 'cancelled'>;
}

export type DeviceOwnerGateResult =
    | { kind: 'passed' }
    /** Nothing enrolled on the device — there is nobody to challenge. */
    | { kind: 'skipped' }
    | { kind: 'cancelled' }
    | { kind: 'lockout' }
    /** The sheet ran and did not pass — a wrong face is this, not 'unavailable'. */
    | { kind: 'failed' }
    /** The capability probe itself failed; only this counts toward any bypass. */
    | { kind: 'unavailable' };

export type PinVerifyOutcome =
    | { kind: 'verified' }
    | { kind: 'invalid-pin'; attempts: AppLockPinAttempts }
    | { kind: 'lockout'; attempts: AppLockPinAttempts }
    | { kind: 'exhausted'; attempts: AppLockPinAttempts }
    | { kind: 'storage-error' };

export interface AppLockController {
    getState(): AppLockState;
    subscribe(listener: (state: AppLockState) => void): () => void;
    hydrate(): Promise<void>;
    retryHydration(): Promise<void>;
    /** Biometric unlock only; never surfaces PIN errors on its own. */
    unlock(): Promise<AppLockActionResult>;
    unlockWithPin(pin: string): Promise<AppLockActionResult>;
    attemptAutomaticUnlock(): Promise<AppLockActionResult>;
    enable(options: { pin: string; enableBiometricUnlock: boolean }): Promise<AppLockActionResult>;
    disable(): Promise<AppLockActionResult>;
    changePin(currentPin: string, nextPin: string): Promise<AppLockActionResult>;
    setBiometricUnlock(enabled: boolean): Promise<AppLockActionResult>;
    /**
     * A fresh "it is you" check for a sensitive action. App Lock disabled:
     * the system challenge, as always. Enabled: the biometric token (or the
     * system sheet when the device-passcode sub-setting allows it), falling
     * back to the in-app PIN prompt. Never returns 'not-configured' while
     * enabled — the PIN is always there to ask.
     */
    requireFreshAuthentication(
        prompt: AppLockAuthenticationPrompt
    ): Promise<AppLockAuthenticationResult>;
    setPinPromptPresenter(presenter: AppLockPinPromptPresenter | null): void;
    /**
     * The device's enrollment, with one policy rewrite: while App Lock is
     * enabled a bare 'not-configured' reports available — the wallet PIN is
     * always there to ask, so no caller may open a no-credential side door.
     */
    getEffectiveCapability(): Promise<AppLockCapability>;
    /**
     * The Forgot-PIN gate: a plain device-owner check, NOT the PIN-routed
     * fresh auth (which would be circular for someone who forgot the PIN).
     * Always the system sheet with the device-passcode fallback, whatever the
     * in-app passcode sub-setting says — this answers "does this person own
     * the device", not "may this session unlock". Skipped only when the
     * device has nothing enrolled at all.
     */
    requireDeviceOwner(prompt: AppLockAuthenticationPrompt): Promise<DeviceOwnerGateResult>;
    /** Current counter for a surface's countdown; corrupt reads come back fail-closed. */
    readPinAttempts(): Promise<AppLockPinAttempts>;
    handleAppStateChange(nextState: AppLifecycleState): {
        shouldAttemptAutomaticUnlock: boolean;
    };
}

export function createAppLockController(dependencies: {
    preferenceRepository: AppLockPreferenceRepository;
    authenticationClient: AppLockAuthenticationClient;
    pinRepository: AppLockPinRepository;
    pinCrypto: PinCryptoDependencies;
    biometricTokenClient: AppLockBiometricTokenClient;
    allowDevicePasscode: { getCached(): boolean };
    /**
     * Retires the lock's sub-settings (allow device passcode, confirm
     * transactions) when the lock itself turns off: their rows hide with the
     * parent, and a surviving "confirm transactions" would keep prompting on
     * every signature with no way left to turn it off.
     */
    deleteSubSettings(): Promise<void>;
    now?: () => number;
}): AppLockController {
    const now = dependencies.now ?? Date.now;
    let state: AppLockState = { status: 'hydrating' };
    let generationCounter = 0;
    let authenticationEpoch = 0;
    let hydrationRequest = 0;
    /** Which unlock path is in flight — the two must never interleave their session events. */
    let unlockKind: 'biometric' | 'pin' | null = null;
    let biometricFlight: Promise<UnlockFlightResult> | null = null;
    /**
     * Non-zero while a SYSTEM surface may be up: the event-bound dialog, a
     * protected token read, an enroll write. A depth counter, not a boolean —
     * one section's exit must not blind the heuristic to another still up.
     * The AppState heuristic reads this; a PIN KDF in flight is not a prompt
     * and must not eat auto-unlocks. The queue serializes the sections
     * themselves: Android throws on overlapping BiometricPrompt/protected
     * keystore operations.
     */
    let systemPromptDepth = 0;
    let systemPromptQueue: Promise<unknown> = Promise.resolve();
    /** Serializes every read-modify-write of the attempts counter. */
    let attemptsQueue: Promise<unknown> = Promise.resolve();
    /** In-memory stand-in when a corrupt counter could not be re-persisted. */
    let frozenAttempts: AppLockPinAttempts | null = null;
    let pinPromptPresenter: AppLockPinPromptPresenter | null = null;
    /** enable()/disable() are policy ceremonies; only one runs at a time. */
    let policyChangeInFlight = false;
    let lastAutomaticGeneration: number | null = null;
    let promptSawInactive = false;
    let promptSawBackground = false;
    const listeners = new Set<(nextState: AppLockState) => void>();

    type UnlockFlightResult = AppLockActionResult & { generation?: number };

    const dispatch = (event: AppLockEvent) => {
        const nextState = appLockReducer(state, event);
        if (nextState === state) return;
        state = nextState;
        if (state.status === 'enabled') {
            generationCounter = Math.max(generationCounter, state.generation);
        }
        listeners.forEach(listener => listener(state));
    };

    const runWithAttemptsLock = <T>(operation: () => Promise<T>): Promise<T> => {
        const run = attemptsQueue.then(operation, operation);
        attemptsQueue = run.catch(() => {});
        return run;
    };

    const runWithSystemPrompt = <T>(operation: () => Promise<T>): Promise<T> => {
        // Counted from the moment of the request, not the moment the queue
        // reaches it: a queued prompt WILL show, and the AppState heuristic
        // must already treat the app as under a system surface.
        systemPromptDepth += 1;
        const run = systemPromptQueue.then(operation).finally(() => {
            systemPromptDepth -= 1;
        });
        systemPromptQueue = run.catch(() => {});
        return run;
    };

    const readAttemptsFailClosed = async (): Promise<AppLockPinAttempts> => {
        if (frozenAttempts) return frozenAttempts;
        const read = await dependencies.pinRepository.readAttempts();
        if (read.ok) return read.attempts;
        // A counter that cannot be read must not hand out attempts: substitute
        // the 60-minute tier and persist it ONCE — re-stamping `now` on every
        // read would be a lockout that never counts down.
        const substitute = failClosedPinAttempts(now());
        const write = await dependencies.pinRepository.writeAttempts(substitute);
        if (!write.ok) frozenAttempts = substitute;
        return substitute;
    };

    /**
     * The one attempt machine: lockout check, increment BEFORE the KDF (a
     * killed process cannot refund a guess), reset on success. The counter
     * lock covers only the read-modify-write — never the KDF.
     */
    const verifyPinWithAttempts = async (
        pin: string,
        record: AppLockPinRecord
    ): Promise<PinVerifyOutcome> => {
        const charged = await runWithAttemptsLock(
            async (): Promise<
                { proceed: true } | { proceed: false; outcome: PinVerifyOutcome }
            > => {
                const attempts = await readAttemptsFailClosed();
                const lockout = computePinLockout(attempts, now());
                if (lockout.exhausted)
                    return { proceed: false, outcome: { kind: 'exhausted', attempts } };
                if (lockout.normalizedLastFailureAt !== null) {
                    // Clock ran backwards: persist the restarted wait so it sticks.
                    const normalized = {
                        ...attempts,
                        lastFailureAt: lockout.normalizedLastFailureAt,
                    };
                    await dependencies.pinRepository.writeAttempts(normalized);
                    return { proceed: false, outcome: { kind: 'lockout', attempts: normalized } };
                }
                if (lockout.lockedOut)
                    return { proceed: false, outcome: { kind: 'lockout', attempts } };
                const incremented = { failures: attempts.failures + 1, lastFailureAt: now() };
                const write = await dependencies.pinRepository.writeAttempts(incremented);
                if (!write.ok) return { proceed: false, outcome: { kind: 'storage-error' } };
                frozenAttempts = null;
                return { proceed: true };
            }
        );
        if (!charged.proceed) return charged.outcome;

        let matched: boolean;
        try {
            matched = await verifyPinAgainstRecord(pin, record, dependencies.pinCrypto);
        } catch {
            // A native KDF failure must not wedge the surface or hang a
            // caller awaiting this promise. The attempt stays charged — a
            // crash cannot refund a guess, and neither can an error.
            return { kind: 'storage-error' };
        }

        return runWithAttemptsLock(async (): Promise<PinVerifyOutcome> => {
            if (matched) {
                // A refused reset is retried on the next success; the stale
                // counter can only make the lock stricter, never looser.
                await dependencies.pinRepository.writeAttempts(CLEAR_PIN_ATTEMPTS);
                return { kind: 'verified' };
            }
            const attempts = await readAttemptsFailClosed();
            return computePinLockout(attempts, now()).exhausted
                ? { kind: 'exhausted', attempts }
                : { kind: 'invalid-pin', attempts };
        });
    };

    const clearAttemptCounter = (): Promise<void> =>
        runWithAttemptsLock(async () => {
            frozenAttempts = null;
            await dependencies.pinRepository.writeAttempts(CLEAR_PIN_ATTEMPTS);
        });

    const readPinRecord = async (): Promise<AppLockPinRecord | null> => {
        const read = await dependencies.pinRepository.readRecord();
        return read.ok ? read.record : null;
    };

    /** The split the device-passcode sub-setting decides. */
    const authenticateBiometric = async (
        prompt: AppLockAuthenticationPrompt
    ): Promise<AppLockActionResult> => {
        if (dependencies.allowDevicePasscode.getCached()) {
            // Event-bound system sheet, device passcode allowed — the person
            // opted into device-level strength; the token is not consulted, so
            // enrollment changes go unnoticed on this path (help copy says so).
            const result = await runWithSystemPrompt(() =>
                dependencies.authenticationClient.authenticate(prompt)
            );
            if (!result.ok) return { ok: false, reason: result.reason };
            // Passing the sheet proves the device owner no weaker than the
            // Forgot-PIN gate does — without this, an exhausted counter would
            // be permanent for exactly the users whose unlock never reads the
            // token.
            await clearAttemptCounter();
            return { ok: true };
        }
        const result = await runWithSystemPrompt(() =>
            dependencies.biometricTokenClient.authenticate(prompt)
        );
        if (result.ok) {
            // The token came back: the OS matched the exact biometric set the
            // person enrolled. That proves the owner no weaker than the PIN
            // does, so it also clears the failure counter (and un-bricks a
            // counter a thief burned through on a grabbed phone). Awaited, so
            // nothing reads the stale counter after this success returns.
            await clearAttemptCounter();
            return { ok: true };
        }
        if (result.reason === 'invalidated') {
            // The biometric set changed. Turn the shortcut off and NEVER
            // silently re-enroll — a re-enroll would bind whatever faces the
            // device holds now, a thief's included. Settings is the way back.
            await dependencies.biometricTokenClient.remove();
            dispatch({ type: 'biometric-unlock-changed', enabled: false });
            return { ok: false, reason: 'failed' };
        }
        return { ok: false, reason: result.reason === 'cancelled' ? 'cancelled' : 'failed' };
    };

    const runBiometricUnlock = (): Promise<UnlockFlightResult> => {
        if (biometricFlight) return biometricFlight;

        const generation = state.status === 'enabled' ? state.generation : undefined;
        if (state.status === 'enabled' && state.session === 'locked') {
            dispatch({ type: 'authentication-started', generation: state.generation });
        }
        promptSawInactive = false;
        promptSawBackground = false;

        unlockKind = 'biometric';
        biometricFlight = authenticateBiometric({
            message: 'Unlock TAOApp',
            subtitle: 'Confirm it is you',
        })
            .then(result => ({ ...result, generation }))
            .finally(() => {
                biometricFlight = null;
                unlockKind = null;
            });
        return biometricFlight;
    };

    const unlock = async (): Promise<AppLockActionResult> => {
        if (state.status === 'disabled') return { ok: false, reason: 'disabled' };
        if (state.status !== 'enabled') return { ok: false, reason: 'not-ready' };
        if (state.session === 'unlocked') return { ok: true };
        // No token enrolled: nothing to run, no dispatch — the lock screen
        // simply shows the PIN pad, and automatic unlock stays silent. Its
        // own reason, not 'not-configured': that one means the DEVICE has
        // nothing enrolled, and callers word it accordingly.
        if (state.biometricUnlock !== 'on') return { ok: false, reason: 'biometric-off' };
        if (unlockKind === 'pin') return { ok: false, reason: 'not-ready' };

        const generation = state.generation;
        const result = await runBiometricUnlock();
        if (
            result.generation !== generation ||
            state.status !== 'enabled' ||
            state.generation !== generation
        ) {
            return { ok: false, reason: 'stale-generation' };
        }
        dispatch({
            type: result.ok ? 'authentication-succeeded' : 'authentication-failed',
            generation,
        });
        if (result.ok) return { ok: true };
        return { ok: false, reason: result.reason };
    };

    const unlockWithPin = async (pin: string): Promise<AppLockActionResult> => {
        if (state.status === 'disabled') return { ok: false, reason: 'disabled' };
        if (state.status !== 'enabled') return { ok: false, reason: 'not-ready' };
        if (state.session === 'unlocked') return { ok: true };
        if (unlockKind !== null) return { ok: false, reason: 'not-ready' };
        if (!isValidPinFormat(pin)) return { ok: false, reason: 'invalid-pin' };

        const generation = state.generation;
        // Claimed BEFORE the first await: a second call in the same tick must
        // see the exclusion, or one human entry gets charged twice.
        unlockKind = 'pin';
        try {
            const record = await readPinRecord();
            if (!record) return { ok: false, reason: 'storage-error' };
            dispatch({ type: 'authentication-started', generation });
            const outcome = await verifyPinWithAttempts(pin, record);
            if (state.status !== 'enabled' || state.generation !== generation) {
                // Backgrounded mid-verify: the attempt stays charged — by
                // design, a kill cannot refund a guess.
                return { ok: false, reason: 'stale-generation' };
            }
            dispatch({
                type:
                    outcome.kind === 'verified'
                        ? 'authentication-succeeded'
                        : 'authentication-failed',
                generation,
            });
            switch (outcome.kind) {
                case 'verified':
                    return { ok: true };
                case 'invalid-pin':
                    return { ok: false, reason: 'invalid-pin' };
                case 'lockout':
                    return { ok: false, reason: 'lockout' };
                case 'exhausted':
                    return { ok: false, reason: 'exhausted' };
                case 'storage-error':
                    return { ok: false, reason: 'storage-error' };
            }
        } finally {
            unlockKind = null;
        }
    };

    /** The fresh system challenge used where App Lock itself is not the credential. */
    const authenticateSystemFresh = async (
        prompt: AppLockAuthenticationPrompt
    ): Promise<AppLockAuthenticationResult> => {
        const startedEpoch = authenticationEpoch;
        const result = await runWithSystemPrompt(() =>
            dependencies.authenticationClient.authenticate(prompt)
        );
        if (authenticationEpoch !== startedEpoch) {
            // The app was backgrounded under the prompt: a grant that old
            // authorizes nothing.
            return { ok: false, reason: 'cancelled' };
        }
        return result;
    };

    const requireFreshAuthentication = async (
        prompt: AppLockAuthenticationPrompt
    ): Promise<AppLockAuthenticationResult> => {
        if (state.status !== 'enabled') {
            // App Lock off (or unreadable): exactly the behavior this app has
            // always had — the system decides who the person is.
            return authenticateSystemFresh(prompt);
        }
        if (state.session !== 'unlocked') return { ok: false, reason: 'cancelled' };
        const startedGeneration = state.generation;
        const startedEpoch = authenticationEpoch;
        const grantStillFresh = () =>
            state.status === 'enabled' &&
            state.session === 'unlocked' &&
            state.generation === startedGeneration &&
            authenticationEpoch === startedEpoch;

        if (state.biometricUnlock === 'on') {
            const biometric = await authenticateBiometric(prompt);
            // A grant that straddles a backgrounding authorizes nothing —
            // the session it was asked for is gone (same rule as the system
            // path and the PIN path below).
            if (biometric.ok) {
                return grantStillFresh() ? { ok: true } : { ok: false, reason: 'cancelled' };
            }
            // Anything short of success falls through to the PIN — a
            // misclassified error can only ask for the PIN, never skip it.
        }

        const record = await readPinRecord();
        if (!record) return { ok: false, reason: 'unavailable' };
        const presenter = pinPromptPresenter;
        if (!presenter) return { ok: false, reason: 'unavailable' };
        // Locked while the biometric step was up: do not raise a PIN prompt
        // over the lock screen for a session that no longer exists.
        if (!grantStillFresh()) return { ok: false, reason: 'cancelled' };

        const generation = startedGeneration;
        const retryBiometric =
            state.biometricUnlock === 'on'
                ? async () => (await authenticateBiometric(prompt)).ok && grantStillFresh()
                : null;
        const answer = await presenter.requestPin(
            prompt,
            pin => verifyPinWithAttempts(pin, record),
            retryBiometric
        );
        if (state.status !== 'enabled' || state.generation !== generation) {
            return { ok: false, reason: 'cancelled' };
        }
        return answer === 'verified' ? { ok: true } : { ok: false, reason: 'cancelled' };
    };

    const controller: AppLockController = {
        getState: () => state,

        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },

        async hydrate() {
            const request = ++hydrationRequest;
            const [flag, record, enrolled] = await Promise.all([
                dependencies.preferenceRepository.read(),
                dependencies.pinRepository.readRecord(),
                dependencies.biometricTokenClient.isEnrolled(),
            ]);
            if (request !== hydrationRequest) return;
            if (!flag.ok) {
                dispatch({ type: 'hydrate-error' });
                return;
            }
            if (flag.policy === 'disabled') {
                if (record.ok && record.record !== null) {
                    // A disable whose cleanup was interrupted left the PIN
                    // hash (and possibly the token) orphaned in the keychain,
                    // where it outlives even a reinstall. Best-effort sweep;
                    // failures stay inert and retry on the next launch.
                    void dependencies.pinRepository.deleteRecord().catch(() => {});
                    void dependencies.pinRepository.deleteAttempts().catch(() => {});
                    void dependencies.biometricTokenClient.remove().catch(() => {});
                }
                dispatch({ type: 'hydrate-disabled' });
                return;
            }
            if (!record.ok) {
                // The flag says enabled but the record cannot be READ: a
                // transient keychain failure must not tear the lock down.
                dispatch({ type: 'hydrate-error' });
                return;
            }
            if (record.record === null) {
                // Enabled with no PIN on record: pre-release storage, or a
                // crash between enable()'s two writes. Converge to disabled —
                // non-destructively; the orphaned keys are inert.
                if (request === hydrationRequest) {
                    await dependencies.preferenceRepository.write('disabled');
                }
                if (request !== hydrationRequest) return;
                dispatch({ type: 'hydrate-disabled' });
                return;
            }
            dispatch({
                type: 'hydrate-enabled',
                generation: ++generationCounter,
                biometricUnlock: enrolled ? 'on' : 'off',
                pinLength: record.record.length,
            });
        },

        async retryHydration() {
            dispatch({ type: 'retry-hydration' });
            await controller.hydrate();
        },

        unlock,

        unlockWithPin,

        async attemptAutomaticUnlock() {
            if (state.status !== 'enabled') return { ok: false, reason: 'not-ready' };
            if (state.biometricUnlock !== 'on') return { ok: false, reason: 'biometric-off' };
            if (lastAutomaticGeneration === state.generation) {
                return { ok: false, reason: 'not-ready' };
            }
            lastAutomaticGeneration = state.generation;
            return unlock();
        },

        async enable({ pin, enableBiometricUnlock }) {
            if (state.status !== 'disabled') return { ok: false, reason: 'not-ready' };
            if (!isValidPinFormat(pin)) return { ok: false, reason: 'invalid-pin' };
            if (isWeakPin(pin)) return { ok: false, reason: 'weak-pin' };
            if (policyChangeInFlight) return { ok: false, reason: 'not-ready' };
            policyChangeInFlight = true;
            try {
                return await enableCeremony(pin, enableBiometricUnlock);
            } finally {
                policyChangeInFlight = false;
            }
        },

        async disable() {
            if (state.status !== 'enabled') return { ok: false, reason: 'not-ready' };
            if (policyChangeInFlight) return { ok: false, reason: 'not-ready' };
            policyChangeInFlight = true;
            try {
                return await disableCeremony();
            } finally {
                policyChangeInFlight = false;
            }
        },

        async changePin(currentPin, nextPin) {
            if (policyChangeInFlight) return { ok: false, reason: 'not-ready' };
            policyChangeInFlight = true;
            try {
                return await changePinCeremony(currentPin, nextPin);
            } finally {
                policyChangeInFlight = false;
            }
        },

        async setBiometricUnlock(enabled) {
            if (policyChangeInFlight) return { ok: false, reason: 'not-ready' };
            policyChangeInFlight = true;
            try {
                return await setBiometricUnlockAction(enabled);
            } finally {
                policyChangeInFlight = false;
            }
        },

        requireFreshAuthentication,

        setPinPromptPresenter(presenter) {
            pinPromptPresenter = presenter;
        },

        async getEffectiveCapability() {
            const capability = await dependencies.authenticationClient.getCapability();
            if (
                !capability.available &&
                capability.reason === 'not-configured' &&
                state.status === 'enabled'
            ) {
                return { available: true, enrolledLevel: 'device-credential' };
            }
            return capability;
        },

        async requireDeviceOwner(prompt) {
            const capability = await dependencies.authenticationClient.getCapability();
            if (!capability.available) {
                return capability.reason === 'not-configured'
                    ? { kind: 'skipped' }
                    : { kind: 'unavailable' };
            }
            const result = await authenticateSystemFresh(prompt);
            if (result.ok) return { kind: 'passed' };
            switch (result.reason) {
                case 'cancelled':
                    return { kind: 'cancelled' };
                case 'lockout':
                    return { kind: 'lockout' };
                case 'not-configured':
                    return { kind: 'skipped' };
                case 'unavailable':
                default:
                    // Only the capability PROBE's failure is the creditable
                    // 'unavailable' (handled above, before the sheet). A sheet
                    // run that errors — and the client maps every thrown
                    // exception to 'unavailable' — must not be farmable into
                    // the anti-brick bypass: a genuinely broken sensor keeps
                    // earning credit through the probe on the next attempt.
                    // A deliberate wrong face is 'failed' for the same reason.
                    return { kind: 'failed' };
            }
        },

        readPinAttempts() {
            return runWithAttemptsLock(readAttemptsFailClosed);
        },

        handleAppStateChange(nextState) {
            return handleAppStateChangeImpl(nextState);
        },
    };

    async function enableCeremony(
        pin: string,
        enableBiometricUnlock: boolean
    ): Promise<AppLockActionResult> {
        // A hydrate still in flight must not overwrite what this commits.
        hydrationRequest += 1;
        // Turning the lock ON is itself a sensitive act: without this
        // gate, anyone holding an unlocked phone could set a PIN the
        // owner does not know. Only a device with nothing enrolled at
        // all proceeds unchallenged — there is nobody to ask.
        const capability = await dependencies.authenticationClient.getCapability();
        if (!capability.available && capability.reason === 'unavailable') {
            return { ok: false, reason: 'unavailable' };
        }
        if (capability.available) {
            const gate = await authenticateSystemFresh({
                message: 'Turn on App Lock',
                subtitle: 'Confirm it is you',
            });
            if (!gate.ok) return { ok: false, reason: gate.reason };
        }

        const startedAuthenticationEpoch = authenticationEpoch;
        let record: AppLockPinRecord;
        try {
            record = await createPinRecord(pin, dependencies.pinCrypto);
        } catch {
            return { ok: false, reason: 'invalid-pin' };
        }
        const writeRecord = await dependencies.pinRepository.writeRecord(record);
        if (!writeRecord.ok) return { ok: false, reason: 'storage-error' };
        const writeFlag = await dependencies.preferenceRepository.write('enabled');
        if (!writeFlag.ok) {
            // Roll the record back so storage keeps the invariant
            // "enabled ⇒ record exists" from both sides.
            await dependencies.pinRepository.deleteRecord();
            return { ok: false, reason: 'storage-error' };
        }
        await dependencies.pinRepository.writeAttempts(CLEAR_PIN_ATTEMPTS);
        frozenAttempts = null;

        let biometricUnlock: AppLockBiometricUnlock = 'off';
        if (enableBiometricUnlock) {
            // An explicit, labelled step in the UI — on Android this write
            // shows the system biometric prompt itself.
            const enrolled = await runWithSystemPrompt(() =>
                dependencies.biometricTokenClient.enroll()
            );
            if (enrolled.ok) biometricUnlock = 'on';
        }

        if (authenticationEpoch !== startedAuthenticationEpoch) {
            // Backgrounded during the ceremony: come up locked.
            dispatch({
                type: 'hydrate-enabled',
                generation: ++generationCounter,
                biometricUnlock,
                pinLength: pin.length,
            });
            return { ok: true };
        }
        dispatch({
            type: 'enable-committed',
            generation: ++generationCounter,
            biometricUnlock,
            pinLength: pin.length,
        });
        return { ok: true };
    }

    async function disableCeremony(): Promise<AppLockActionResult> {
        if (state.status !== 'enabled') return { ok: false, reason: 'not-ready' };
        // As in enable: a hydrate still in flight must not overwrite what
        // this commits.
        hydrationRequest += 1;
        const previousGeneration = state.generation;
        const authentication = await requireFreshAuthentication({
            message: 'Turn off App Lock',
        });
        if (!authentication.ok) return { ok: false, reason: authentication.reason };
        if (state.status !== 'enabled' || state.generation !== previousGeneration) {
            return { ok: false, reason: 'stale-generation' };
        }
        const write = await dependencies.preferenceRepository.write('disabled');
        if (!write.ok) return { ok: false, reason: 'storage-error' };
        // Flag first: a crash mid-cleanup leaves disabled + orphans, which
        // hydrate treats as disabled. Cleanup is best-effort.
        await dependencies.pinRepository.deleteRecord();
        await dependencies.pinRepository.deleteAttempts();
        await dependencies.biometricTokenClient.remove();
        // The children go with the parent: their rows just disappeared from
        // Settings, and the signing chokepoint reads the stored flag whether
        // or not the lock stands. Best-effort like the rest of the cleanup.
        await dependencies.deleteSubSettings().catch(() => {});
        frozenAttempts = null;
        dispatch({ type: 'disable-committed' });
        return { ok: true };
    }

    async function changePinCeremony(
        currentPin: string,
        nextPin: string
    ): Promise<AppLockActionResult> {
        if (state.status !== 'enabled' || state.session !== 'unlocked') {
            return { ok: false, reason: 'not-ready' };
        }
        if (!isValidPinFormat(nextPin)) return { ok: false, reason: 'invalid-pin' };
        if (isWeakPin(nextPin)) return { ok: false, reason: 'weak-pin' };
        if (!isValidPinFormat(currentPin)) return { ok: false, reason: 'invalid-pin' };
        const startedAuthenticationEpoch = authenticationEpoch;

        const record = await readPinRecord();
        if (!record) return { ok: false, reason: 'storage-error' };

        // The current PIN goes through the full attempt machinery: an
        // unlocked phone is not a free PIN oracle.
        const outcome = await verifyPinWithAttempts(currentPin, record);
        if (outcome.kind !== 'verified') {
            switch (outcome.kind) {
                case 'invalid-pin':
                    return { ok: false, reason: 'invalid-pin' };
                case 'lockout':
                    return { ok: false, reason: 'lockout' };
                case 'exhausted':
                    return { ok: false, reason: 'exhausted' };
                case 'storage-error':
                    return { ok: false, reason: 'storage-error' };
            }
        }

        let next: AppLockPinRecord;
        try {
            next = await createPinRecord(nextPin, dependencies.pinCrypto);
        } catch {
            return { ok: false, reason: 'invalid-pin' };
        }
        if (authenticationEpoch !== startedAuthenticationEpoch) {
            // Backgrounded during the slow derivations: the app locked under
            // this ceremony. Unlike enable — whose only honest outcome was
            // committing the brand-new PIN locked — aborting here is free:
            // the old record stands, the old PIN unlocks, and the person
            // simply asks again.
            return { ok: false, reason: 'stale-generation' };
        }
        const write = await dependencies.pinRepository.writeRecord(next);
        if (!write.ok) return { ok: false, reason: 'storage-error' };
        // The committed length must reach every surface now: the lock screen
        // and the fresh-auth overlay draw their slots (and auto-submit) from
        // state.pinLength, and a stale length would charge guaranteed
        // failures against the new PIN.
        dispatch({ type: 'pin-changed', pinLength: nextPin.length });
        await dependencies.pinRepository.writeAttempts(CLEAR_PIN_ATTEMPTS);
        frozenAttempts = null;

        // The biometric token stays as it is: it is bound to the device's
        // biometric set, not to the PIN — the challenge is the protected
        // read itself — so a PIN change has nothing to rotate, and an
        // unnecessary delete-and-rewrite could only turn Face ID off.
        return { ok: true };
    }

    async function setBiometricUnlockAction(enabled: boolean): Promise<AppLockActionResult> {
        if (state.status !== 'enabled' || state.session !== 'unlocked') {
            return { ok: false, reason: 'not-ready' };
        }
        if (!enabled) {
            const removed = await dependencies.biometricTokenClient.remove();
            if (!removed.ok) return { ok: false, reason: 'storage-error' };
            dispatch({ type: 'biometric-unlock-changed', enabled: false });
            return { ok: true };
        }
        // Turning the shortcut ON is consented at the system sheet. Where the
        // protected write authenticates itself (Android), that prompt is the
        // gate; where it cannot (iOS — the keychain guards reads only), the
        // sheet is raised here first, so the toggle never flips silently.
        // Consent, not sensor proof: the sheet may be satisfied by the device
        // passcode fallback, and the token stays bound to the biometric set
        // either way. The onboarding ceremony needs no second sheet — its own
        // device-owner gate ran moments before its enroll.
        if (!dependencies.biometricTokenClient.enrollShowsSystemPrompt) {
            const gate = await authenticateSystemFresh({
                message: `Turn on ${getBiometricLabel()} unlock`,
                subtitle: 'Confirm it is you',
            });
            if (!gate.ok) return { ok: false, reason: gate.reason };
        }
        const enrolled = await runWithSystemPrompt(() =>
            dependencies.biometricTokenClient.enroll()
        );
        if (!enrolled.ok) {
            return {
                ok: false,
                reason:
                    enrolled.reason === 'cancelled'
                        ? 'cancelled'
                        : enrolled.reason === 'unavailable'
                          ? 'unavailable'
                          : 'storage-error',
            };
        }
        dispatch({ type: 'biometric-unlock-changed', enabled: true });
        return { ok: true };
    }

    function handleAppStateChangeImpl(nextState: AppLifecycleState): {
        shouldAttemptAutomaticUnlock: boolean;
    } {
        if (nextState === 'inactive') {
            if (systemPromptDepth > 0) promptSawInactive = true;
            dispatch({ type: 'privacy-cover' });
            return { shouldAttemptAutomaticUnlock: false };
        }

        if (nextState === 'background') {
            const hadSystemPrompt = systemPromptDepth > 0;
            if (hadSystemPrompt) promptSawBackground = true;
            authenticationEpoch += 1;
            dispatch({ type: 'background' });
            if (hadSystemPrompt && state.status === 'enabled') {
                // A prompt that was up when the app left: do not re-raise
                // it automatically on return.
                lastAutomaticGeneration = state.generation;
            }
            return { shouldAttemptAutomaticUnlock: false };
        }

        if (promptSawInactive && !promptSawBackground) {
            promptSawInactive = false;
            dispatch({ type: 'active' });
            return { shouldAttemptAutomaticUnlock: false };
        }

        promptSawInactive = false;
        promptSawBackground = false;
        dispatch({ type: 'active' });
        return {
            shouldAttemptAutomaticUnlock:
                state.status === 'enabled' &&
                state.session === 'locked' &&
                state.biometricUnlock === 'on' &&
                lastAutomaticGeneration !== state.generation,
        };
    }

    return controller;
}
