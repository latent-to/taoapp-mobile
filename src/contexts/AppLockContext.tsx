import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { AppLockBoundary } from '@/src/components/AppLockBoundary';
import { FreshAuthOverlay, type FreshAuthRequest } from '@/src/components/FreshAuthOverlay';
import {
    appLockAuthenticationClient,
    type AppLockAuthenticationResult,
    type AppLockCapability,
} from '@/src/lib/app-lock-authentication';
import {
    allowDevicePasscodeStore,
    appLockPreferenceRepository,
    confirmTransactionsStore,
    deleteAppLockSubSettings,
} from '@/src/lib/app-lock-preference';
import { appLockPinCrypto, appLockPinRepository } from '@/src/lib/app-lock-pin';
import type { AppLockPinAttempts } from '@/src/lib/app-lock-pin';
import { appLockBiometricTokenClient } from '@/src/lib/app-lock-biometric';
import {
    resetWalletDataFromLockScreen,
    retryStagedWalletResetReload,
} from '@/src/lib/wallet-reset-runtime';
import {
    acquireAppLockOperationLease,
    createAppLockController,
    type AppLifecycleState,
    type AppLockActionResult,
    type AppLockController,
    type AppLockOperationLease,
    type AppLockPinPromptPresenter,
    type AppLockState,
} from '@/src/lib/app-lock';

interface AppLockContextValue {
    state: AppLockState;
    getState(): AppLockState;
    /**
     * The device's enrollment, with one rewrite: while App Lock is enabled a
     * bare "not-configured" becomes available — the wallet PIN is always there
     * to ask, so no caller may open a no-credential side door. Every other
     * answer (real biometric level, 'unavailable') passes through untouched.
     */
    getCapability(): Promise<AppLockCapability>;
    unlock(): Promise<AppLockActionResult>;
    unlockWithPin(pin: string): Promise<AppLockActionResult>;
    enable(options: { pin: string; enableBiometricUnlock: boolean }): Promise<AppLockActionResult>;
    disable(): Promise<AppLockActionResult>;
    changePin(currentPin: string, nextPin: string): Promise<AppLockActionResult>;
    setBiometricUnlock(enabled: boolean): Promise<AppLockActionResult>;
    retryHydration(): Promise<void>;
    acquireOperationLease(): AppLockOperationLease;
    readPinAttempts(): Promise<AppLockPinAttempts>;
    /**
     * A fresh "it is you" check for a sensitive action. App Lock off: the
     * system challenge, as always. On: the biometric token (or the system
     * sheet when the device-passcode sub-setting allows it), falling back to
     * the in-app PIN prompt. Never 'not-configured' while enabled. The prompt
     * names the action being confirmed.
     */
    requireFreshAuthentication(promptMessage: string): Promise<AppLockAuthenticationResult>;
    /** Registered by the fresh-auth overlay host; the controller calls into it. */
    setPinPromptPresenter(presenter: AppLockPinPromptPresenter | null): void;
}

const AppLockContext = createContext<AppLockContextValue | undefined>(undefined);

function isHandledAppState(state: AppStateStatus): state is AppLifecycleState {
    return state === 'active' || state === 'inactive' || state === 'background';
}

export function AppLockProvider({ children }: { children: React.ReactNode }) {
    const controllerRef = useRef<AppLockController | null>(null);
    if (!controllerRef.current) {
        controllerRef.current = createAppLockController({
            preferenceRepository: appLockPreferenceRepository,
            authenticationClient: appLockAuthenticationClient,
            pinRepository: appLockPinRepository,
            pinCrypto: appLockPinCrypto,
            biometricTokenClient: appLockBiometricTokenClient,
            allowDevicePasscode: allowDevicePasscodeStore,
            deleteSubSettings: deleteAppLockSubSettings,
        });
    }
    const controller = controllerRef.current;

    const subscribe = useCallback(
        (listener: () => void) => controller.subscribe(listener),
        [controller]
    );
    const getSnapshot = useCallback(() => controller.getState(), [controller]);
    const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

    // ─── Fresh-auth PIN prompt host ──────────────────────────
    const [freshAuthRequest, setFreshAuthRequest] = useState<FreshAuthRequest | null>(null);
    const freshAuthRef = useRef<FreshAuthRequest | null>(null);
    const nextFreshAuthId = useRef(0);

    useEffect(() => {
        controller.setPinPromptPresenter({
            requestPin: (prompt, verifyPin, retryBiometric) => {
                // One prompt at a time — a second caller is told 'cancelled'
                // rather than queued behind a surface it never asked for.
                if (freshAuthRef.current) return Promise.resolve('cancelled');
                return new Promise(resolve => {
                    const request: FreshAuthRequest = {
                        id: ++nextFreshAuthId.current,
                        message: prompt.message,
                        verifyPin,
                        retryBiometric,
                        settle: answer => {
                            if (freshAuthRef.current?.id !== request.id) return;
                            freshAuthRef.current = null;
                            setFreshAuthRequest(null);
                            resolve(answer);
                        },
                    };
                    freshAuthRef.current = request;
                    setFreshAuthRequest(request);
                });
            },
        });
        return () => controller.setPinPromptPresenter(null);
    }, [controller]);

    // The request dies only on a REAL lock — the session leaving 'unlocked'.
    // Never on a privacy cover: 'inactive' arrives from the Face ID sheet
    // itself, the notification shade, an incoming call; cancelling there
    // would abort the flow at its own peak. Load-bearing also for stacking:
    // once the lock surface is up, this unmounts the overlay beneath it.
    useEffect(() => {
        const request = freshAuthRef.current;
        if (!request) return;
        if (state.status === 'enabled' && state.session === 'unlocked') return;
        request.settle('cancelled');
    }, [state]);

    useEffect(() => {
        let active = true;

        // The sub-settings feed the unlock split and the signing chokepoint
        // through getCached(); the first automatic Face ID must not run
        // before the passcode answer is in, or a cold start would skip the
        // fallback the person turned on.
        void Promise.all([
            controller.hydrate(),
            allowDevicePasscodeStore.load(),
            confirmTransactionsStore.load(),
        ]).then(() => {
            // Self-heal an interrupted disable: a sub-setting that survived
            // its parent would keep prompting with its Settings row gone.
            if (
                controller.getState().status === 'disabled' &&
                (allowDevicePasscodeStore.getCached() || confirmTransactionsStore.getCached())
            ) {
                void deleteAppLockSubSettings().catch(() => {});
            }
            const hydratedState = controller.getState();
            if (
                active &&
                AppState.currentState === 'active' &&
                hydratedState.status === 'enabled' &&
                hydratedState.session === 'locked'
            ) {
                void controller.attemptAutomaticUnlock();
            }
        });

        const subscription = AppState.addEventListener('change', nextState => {
            if (!isHandledAppState(nextState)) return;
            const { shouldAttemptAutomaticUnlock } = controller.handleAppStateChange(nextState);
            if (shouldAttemptAutomaticUnlock) {
                void controller.attemptAutomaticUnlock();
            }
        });

        return () => {
            active = false;
            subscription.remove();
        };
    }, [controller]);

    // Stable identity: consumers hang effects off this, and recreating it on
    // every privacy-cover flip would refire native capability probes.
    const getCapability = useCallback(() => controller.getEffectiveCapability(), [controller]);

    const value = useMemo<AppLockContextValue>(
        () => ({
            state,
            getState: () => controller.getState(),
            getCapability,
            unlock: () => controller.unlock(),
            unlockWithPin: pin => controller.unlockWithPin(pin),
            enable: options => controller.enable(options),
            disable: () => controller.disable(),
            changePin: (currentPin, nextPin) => controller.changePin(currentPin, nextPin),
            setBiometricUnlock: enabled => controller.setBiometricUnlock(enabled),
            retryHydration: () => controller.retryHydration(),
            acquireOperationLease: () => acquireAppLockOperationLease(controller.getState()),
            readPinAttempts: () => controller.readPinAttempts(),
            requireFreshAuthentication: promptMessage =>
                controller.requireFreshAuthentication({ message: promptMessage }),
            setPinPromptPresenter: presenter => controller.setPinPromptPresenter(presenter),
        }),
        [controller, getCapability, state]
    );

    return (
        <AppLockContext.Provider value={value}>
            <AppLockBoundary
                state={state}
                unlock={value.unlock}
                unlockWithPin={value.unlockWithPin}
                readPinAttempts={value.readPinAttempts}
                requireDeviceOwner={() =>
                    controller.requireDeviceOwner({ message: 'Reset wallet data' })
                }
                resetWalletData={resetWalletDataFromLockScreen}
                retryStagedResetReload={() => {
                    void retryStagedWalletResetReload().catch(() => {});
                }}
                retryHydration={value.retryHydration}
            >
                {children}
            </AppLockBoundary>
            <FreshAuthOverlay
                request={freshAuthRequest}
                pinLength={state.status === 'enabled' ? state.pinLength : 6}
                readPinAttempts={value.readPinAttempts}
            />
        </AppLockContext.Provider>
    );
}

export function useAppLock(): AppLockContextValue {
    const context = useContext(AppLockContext);
    if (!context) {
        throw new Error('useAppLock must be used within AppLockProvider');
    }
    return context;
}
