/**
 * The lock surface: everything a locked TAOApp may show.
 *
 * It mounts OUTSIDE the NavigationContainer and above Toast/Help providers, so
 * every word here is a self-contained string literal and every flow switches
 * content inline — never a nested native Modal, never a navigation call.
 *
 * Views: the PIN pad (with Face ID on top when enrolled), the inline
 * Forgot-PIN reset, the storage-error surface (which also carries the
 * Forgot-PIN escape: a corrupt PIN record survives an iOS reinstall, and a
 * surface without the escape would be a permanent brick), and the plain
 * privacy cover over an unlocked session.
 *
 * Android's back button reaches a native Modal only through onRequestClose —
 * a BackHandler registered inside one is never called — so
 * back-routing lives on the Modal itself.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Keyboard,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { LaunchNetwork } from '@/src/components/welcome/LaunchNetwork';
import { useReducedMotion } from 'react-native-reanimated';
import { PinEntry, type PinEntryHandle } from '@/src/components/ui/PinEntry';
import { AppButton } from '@/src/components/ui/AppButton';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import {
    cinematicColors,
    DarkTheme,
    componentSizes,
    type ColorPalette,
    spacing,
    textStyles,
    useTheme,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    isAppLockCovered,
    type AppLockActionResult,
    type AppLockState,
    type DeviceOwnerGateResult,
} from '@/src/lib/app-lock';
import type { AppLockPinAttempts } from '@/src/lib/app-lock-pin';
import { usePinLockoutStatus } from '@/src/hooks/usePinLockoutStatus';
import {
    isWalletResetConfirmed,
    WalletResetError,
    WALLET_RESET_CONFIRMATION,
} from '@/src/lib/wallet-reset';
import { useAlwaysOnScreenshotProtection } from '@/src/lib/screenshot-protection';
import { capitalized, useBiometricLabel } from '@/src/lib/biometric-label';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';
import { pageSides } from '@/src/theme/window-layout';

interface AppLockBoundaryProps {
    children: React.ReactNode;
    state: AppLockState;
    unlock(): Promise<AppLockActionResult>;
    unlockWithPin(pin: string): Promise<AppLockActionResult>;
    readPinAttempts(): Promise<AppLockPinAttempts>;
    requireDeviceOwner(): Promise<DeviceOwnerGateResult>;
    resetWalletData(): Promise<void>;
    retryStagedResetReload(): void;
    retryHydration(): Promise<void>;
}

type LockView = 'pin' | 'forgot';
type ForgotPhase = 'gate' | 'confirm' | 'deleting' | 'restart-required';

function pinFailureMessage(result: AppLockActionResult): string | null {
    if (result.ok) return null;
    switch (result.reason) {
        case 'invalid-pin':
            return 'Wrong PIN. Try again.';
        case 'lockout':
        case 'exhausted':
            // The countdown line owns these states.
            return null;
        case 'storage-error':
            return 'The PIN could not be checked. Try again.';
        case 'not-ready':
            return null;
        default:
            return 'Unlock was interrupted. Try again.';
    }
}

// ─── PIN view ────────────────────────────────────────────────

function PinSurface({
    state,
    unlock,
    unlockWithPin,
    readPinAttempts,
    onForgot,
}: {
    state: AppLockState & { status: 'enabled' };
    unlock(): Promise<AppLockActionResult>;
    unlockWithPin(pin: string): Promise<AppLockActionResult>;
    readPinAttempts(): Promise<AppLockPinAttempts>;
    onForgot(): void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const entryRef = useRef<PinEntryHandle>(null);
    const biometrics = useBiometricLabel();
    const [error, setError] = useState<string | null>(null);
    const [faceIdChanged, setFaceIdChanged] = useState(false);
    const { waiting, exhausted, statusLine, refresh } = usePinLockoutStatus(
        readPinAttempts,
        state.generation
    );

    const handleFilled = useCallback(
        async (pin: string) => {
            setError(null);
            try {
                const result = await unlockWithPin(pin);
                if (result.ok) return;
                refresh();
                const message = pinFailureMessage(result);
                // The error's arrival clears and shakes the entry; states the
                // countdown line owns still need the buffer re-armed.
                if (message) setError(message);
                else entryRef.current?.clear();
            } catch {
                // A rejected verify must never wedge the pad.
                setError('The PIN could not be checked. Try again.');
            }
        },
        [refresh, unlockWithPin]
    );

    const handleFaceId = useCallback(async () => {
        try {
            const result = await unlock();
            if (!result.ok) refresh();
        } catch {
            refresh();
        }
    }, [refresh, unlock]);

    // Invalidation is a state fact, not an error string: the shortcut turning
    // itself off while this surface is up is the one thing that means
    // "the biometric set changed" — a plain failed match does not flip it.
    const sawBiometricOn = useRef(state.biometricUnlock === 'on');
    useEffect(() => {
        if (state.biometricUnlock === 'on') {
            sawBiometricOn.current = true;
            return;
        }
        if (sawBiometricOn.current) {
            sawBiometricOn.current = false;
            setFaceIdChanged(true);
        }
    }, [state.biometricUnlock]);

    const isAuthenticating = state.session === 'authenticating';
    // The exhausted words promise only what is on screen: the Face ID rescue
    // exists only while the shortcut is enrolled.
    // Already standing on the lock screen: the shared exhausted message's
    // "lock the app" instruction belongs to the unlocked surfaces, and the
    // way out here is the control right below.
    const shownStatusLine = exhausted
        ? state.biometricUnlock === 'on'
            ? `No attempts left. Unlock with ${biometrics}, or use 'Forgot PIN?' below.`
            : "No attempts left. Use 'Forgot PIN?' below to reset."
        : statusLine;

    return (
        <View style={s.content}>
            <View style={s.iconContainer} accessible={false}>
                <Icon name="locked" role="mark" color={colors.accent.primary} />
            </View>
            <Text accessibilityRole="header" style={s.title}>
                TAOApp is locked
            </Text>
            {shownStatusLine ? (
                <Text accessibilityLiveRegion="polite" style={s.waitLine}>
                    {shownStatusLine}
                </Text>
            ) : faceIdChanged ? (
                <Text accessibilityRole="alert" style={s.waitLine}>
                    {capitalized(biometrics)} changed on this phone, so this shortcut was turned
                    off. Enter your PIN; turn it back on in Settings.
                </Text>
            ) : (
                <Text style={s.description}>Enter your wallet PIN.</Text>
            )}
            <PinEntry
                ref={entryRef}
                length={state.pinLength}
                onFilled={pin => void handleFilled(pin)}
                error={error}
                disabled={isAuthenticating || waiting || exhausted}
                testIDPrefix="app-lock"
            />
            {state.biometricUnlock === 'on' ? (
                <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`Unlock with ${biometrics}`}
                    activeOpacity={0.8}
                    disabled={isAuthenticating}
                    onPress={() => void handleFaceId()}
                    style={s.textButton}
                    testID="app-lock-face-id"
                >
                    <Text style={s.textButtonLabel}>
                        {isAuthenticating ? 'Authenticating…' : `Use ${biometrics}`}
                    </Text>
                </TouchableOpacity>
            ) : null}
            <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Forgot PIN"
                accessibilityState={{ disabled: isAuthenticating }}
                activeOpacity={0.8}
                // Not during a Face ID flight: its success would land under
                // the forgot surface and read as an aborted reset.
                disabled={isAuthenticating}
                onPress={onForgot}
                style={s.textButton}
                testID="app-lock-forgot"
            >
                <Text style={s.forgotLabel}>Forgot PIN?</Text>
            </TouchableOpacity>
        </View>
    );
}

// ─── Forgot-PIN view ─────────────────────────────────────────

function gateFailureMessage(gate: DeviceOwnerGateResult): string | null {
    switch (gate.kind) {
        case 'passed':
        case 'skipped':
        case 'cancelled':
            return null;
        case 'lockout':
            return 'Device authentication is locked. Try again later.';
        case 'failed':
            return 'Could not confirm it is you. Try again.';
        case 'unavailable':
            return 'Your device could not confirm it is you.';
    }
}

function ForgotSurface({
    requireDeviceOwner,
    resetWalletData,
    retryStagedResetReload,
    onBack,
    onPointOfNoReturnChange,
}: {
    requireDeviceOwner(): Promise<DeviceOwnerGateResult>;
    resetWalletData(): Promise<void>;
    retryStagedResetReload(): void;
    onBack(): void;
    /**
     * True while leaving is no longer an option: the deletion is running or
     * already past its commit barrier, and only the reload finishes it. The
     * host must pin the surface — Android back included — exactly as the
     * in-UI Back control already hides itself.
     */
    onPointOfNoReturnChange(blocked: boolean): void;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const [phase, setPhase] = useState<ForgotPhase>('gate');
    const pastPointOfNoReturn = phase === 'deleting' || phase === 'restart-required';
    useEffect(() => {
        onPointOfNoReturnChange(pastPointOfNoReturn);
        return () => onPointOfNoReturnChange(false);
    }, [onPointOfNoReturnChange, pastPointOfNoReturn]);
    const [gateError, setGateError] = useState<string | null>(null);
    const gateFailures = useRef(0);
    const [confirmation, setConfirmation] = useState('');
    const [resetError, setResetError] = useState<string | null>(null);
    const inFlight = useRef(false);

    const handleGate = useCallback(async () => {
        if (inFlight.current) return;
        inFlight.current = true;
        try {
            const gate = await requireDeviceOwner();
            if (gate.kind === 'passed' || gate.kind === 'skipped') {
                setGateError(null);
                setPhase('confirm');
                return;
            }
            if (gate.kind === 'cancelled') return;
            // The gate is there against vandals, not thieves; a PROBE that
            // keeps failing must not make a forgotten PIN a permanent brick.
            // Only genuine 'unavailable' counts — a deliberately failed sheet
            // ('failed') buys no credit toward the bypass.
            if (gate.kind === 'unavailable') {
                gateFailures.current += 1;
                if (gateFailures.current >= 3) {
                    setGateError(null);
                    setPhase('confirm');
                    return;
                }
            }
            setGateError(gateFailureMessage(gate));
        } finally {
            inFlight.current = false;
        }
    }, [requireDeviceOwner]);

    const handleDelete = useCallback(async () => {
        if (inFlight.current) return;
        inFlight.current = true;
        Keyboard.dismiss();
        setPhase('deleting');
        setResetError(null);
        try {
            await resetWalletData();
            // Success: the JS runtime is reloading under us — stay in
            // 'deleting' and let the teardown take the surface away.
            return;
        } catch (error) {
            // Where the reset stopped decides the words. Before the commit
            // barrier NOTHING was deleted — saying "data is deleted" there
            // would send someone restarting into an intact wallet they were
            // just told is gone.
            if (error instanceof WalletResetError && error.stage === 'reload') {
                setPhase('restart-required');
                setResetError(null);
                return;
            }
            setPhase('confirm');
            setResetError('Wallet data could not be reset completely. Try again.');
        } finally {
            inFlight.current = false;
        }
    }, [resetWalletData]);

    const confirmed = isWalletResetConfirmed(confirmation);

    return (
        // Neither cover resizes for the keyboard (FullWindowOverlay on iOS,
        // the statusBarTranslucent Modal on Android), so avoidance lives
        // here: the visible area shrinks by the keyboard and the centered
        // content — field and confirm button together — stays inside it.
        <KeyboardAvoidingView behavior="padding" style={s.forgotAvoider}>
            <ScrollView
                style={s.forgotScroll}
                contentContainerStyle={s.forgotContent}
                keyboardShouldPersistTaps="handled"
            >
                <Text accessibilityRole="header" style={s.title}>
                    Forgot your PIN?
                </Text>
                <Text style={s.description}>
                    The PIN can't be recovered. Delete the wallet data on this phone, then restore
                    your accounts from their seed phrases.
                </Text>
                <Text style={s.warning}>Accounts without a saved phrase can't be restored.</Text>

                {phase === 'gate' ? (
                    <>
                        {gateError ? (
                            <Text accessibilityRole="alert" style={s.error}>
                                {gateError}
                            </Text>
                        ) : null}
                        <AppButton
                            variant="neutral"
                            label="Continue"
                            accessibilityLabel="Confirm with your device to continue"
                            testID="app-lock-forgot-gate"
                            onPress={() => void handleGate()}
                        />
                    </>
                ) : null}

                {phase === 'confirm' || phase === 'deleting' ? (
                    <>
                        <View style={s.field}>
                            <FieldLabel title="Type DELETE to confirm" />
                            <AppTextInput
                                value={confirmation}
                                onChangeText={setConfirmation}
                                editable={phase === 'confirm'}
                                autoCapitalize="characters"
                                autoCorrect={false}
                                placeholder={WALLET_RESET_CONFIRMATION}
                                placeholderTextColor={colors.text.tertiary}
                                accessibilityLabel="Type DELETE to confirm wallet reset"
                                testID="app-lock-forgot-input"
                                style={s.input}
                            />
                        </View>
                        {resetError ? (
                            <Text accessibilityRole="alert" style={s.error}>
                                {resetError}
                            </Text>
                        ) : null}
                        <AppButton
                            variant="danger"
                            label={phase === 'deleting' ? 'Deleting…' : 'Delete all wallet data'}
                            accessibilityLabel="Permanently delete all wallet data"
                            testID="app-lock-forgot-confirm"
                            disabled={!confirmed || phase === 'deleting'}
                            onPress={() => void handleDelete()}
                        />
                    </>
                ) : null}

                {phase === 'restart-required' ? (
                    <>
                        <Text accessibilityRole="alert" style={s.error}>
                            Wallet data is deleted. Close and reopen TAOApp to finish the reset, or
                            restart it now.
                        </Text>
                        <AppButton
                            variant="neutral"
                            label="Restart now"
                            accessibilityLabel="Restart TAOApp"
                            testID="app-lock-forgot-restart"
                            onPress={retryStagedResetReload}
                        />
                    </>
                ) : null}

                {!pastPointOfNoReturn ? (
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel="Back to PIN entry"
                        activeOpacity={0.8}
                        onPress={onBack}
                        style={s.textButton}
                        testID="app-lock-forgot-back"
                    >
                        <Text style={s.textButtonLabel}>Back</Text>
                    </TouchableOpacity>
                ) : null}
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

// ─── Surface dispatch ────────────────────────────────────────

function AppLockSurface({
    state,
    view,
    onViewChange,
    unlock,
    unlockWithPin,
    readPinAttempts,
    requireDeviceOwner,
    resetWalletData,
    retryStagedResetReload,
    retryHydration,
    animateBackground,
    onResetPointOfNoReturnChange,
}: {
    state: AppLockState;
    view: LockView;
    onViewChange(view: LockView): void;
    unlock(): Promise<AppLockActionResult>;
    unlockWithPin(pin: string): Promise<AppLockActionResult>;
    readPinAttempts(): Promise<AppLockPinAttempts>;
    requireDeviceOwner(): Promise<DeviceOwnerGateResult>;
    resetWalletData(): Promise<void>;
    retryStagedResetReload(): void;
    retryHydration(): Promise<void>;
    animateBackground: boolean;
    onResetPointOfNoReturnChange(blocked: boolean): void;
}) {
    // Every App Lock screen stands on the launch reveal's ground and draws its
    // waiting network — one look for the lock, the privacy cover and the
    // errors. The screen stays opaque; on that ground it reads in the dark
    // palette whatever the theme. Under Reduce Motion the points stand still,
    // as the reveal's do.
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // On a window with room the lock's words and buttons stand in the column, clear of a rail.
    const { columnInset } = useWindowLayout();
    const still = useReducedMotion();
    const [retrying, setRetrying] = useState(false);

    if (state.status === 'hydrating') {
        return (
            <View
                style={baseStyles.hydratingSurface}
                accessibilityLabel="TAOApp is loading"
                accessibilityViewIsModal
                importantForAccessibility="yes"
            />
        );
    }

    const renderBody = () => {
        if (view === 'forgot') {
            return (
                <ForgotSurface
                    requireDeviceOwner={requireDeviceOwner}
                    resetWalletData={resetWalletData}
                    retryStagedResetReload={retryStagedResetReload}
                    onBack={() => onViewChange('pin')}
                    onPointOfNoReturnChange={onResetPointOfNoReturnChange}
                />
            );
        }

        if (state.status === 'storage-error') {
            return (
                <View style={s.content}>
                    <Text accessibilityRole="header" style={s.title}>
                        App Lock unavailable
                    </Text>
                    <Text style={s.description}>
                        TAOApp could not read your App Lock data. Retry before accessing the wallet.
                    </Text>
                    <AppButton
                        variant="accent"
                        label={retrying ? 'Retrying…' : 'Retry'}
                        accessibilityLabel="Retry App Lock"
                        testID="app-lock-storage-error-retry"
                        disabled={retrying}
                        style={s.fullWidthButton}
                        onPress={() => {
                            setRetrying(true);
                            void retryHydration().finally(() => setRetrying(false));
                        }}
                    />
                    <Text style={s.recoveryText}>
                        TAOApp will not disable App Lock or delete wallet data by itself. If
                        retrying never helps, the way back in is Forgot PIN below.
                    </Text>
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel="Forgot PIN"
                        activeOpacity={0.8}
                        onPress={() => onViewChange('forgot')}
                        style={s.textButton}
                        testID="app-lock-storage-error-forgot"
                    >
                        <Text style={s.forgotLabel}>Forgot PIN?</Text>
                    </TouchableOpacity>
                </View>
            );
        }

        if (state.status === 'enabled' && state.session === 'unlocked') {
            // Privacy cover over a live session: branding only, no pad.
            return (
                <View style={s.content}>
                    <View style={s.iconContainer} accessible={false}>
                        <Icon name="locked" role="mark" color={colors.accent.primary} />
                    </View>
                    <Text accessibilityRole="header" style={s.title}>
                        TAOApp
                    </Text>
                </View>
            );
        }

        if (state.status === 'enabled') {
            return (
                <PinSurface
                    state={state}
                    unlock={unlock}
                    unlockWithPin={unlockWithPin}
                    readPinAttempts={readPinAttempts}
                    onForgot={() => onViewChange('forgot')}
                />
            );
        }

        return null;
    };

    return (
        <View
            style={[
                s.surface,
                pageSides(layout.screenPadding, columnInset),
                baseStyles.launchGround,
            ]}
            accessibilityViewIsModal
            importantForAccessibility="yes"
        >
            <LaunchNetwork still={still || !animateBackground} />
            {renderBody()}
        </View>
    );
}

function StaticCover() {
    return (
        <View
            style={[baseStyles.staticCover, { backgroundColor: cinematicColors.background }]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        />
    );
}

// ─── Boundary ────────────────────────────────────────────────

export function AppLockBoundary({
    children,
    state,
    unlock,
    unlockWithPin,
    readPinAttempts,
    requireDeviceOwner,
    resetWalletData,
    retryStagedResetReload,
    retryHydration,
}: AppLockBoundaryProps) {
    const [view, setView] = useState<LockView>('pin');
    const covered = isAppLockCovered(state);
    // The forgot flow pins the surface regardless of the session: the return
    // to the app may auto-unlock with Face ID, and a dropped cover would
    // unmount a reset mid-deletion — the wallet on screen while its data
    // dies in the background, and a failed reload with nobody left to show
    // "Restart now". Leaving is the person's Back, never an unlock's.
    const surfaceUp = covered || view === 'forgot';
    const pinSurfaceUp =
        covered && view !== 'forgot' && state.status === 'enabled' && state.session !== 'unlocked';
    // The pad must never be recordable, whatever the capture preference says.
    useAlwaysOnScreenshotProtection(pinSurfaceUp || view === 'forgot');

    useEffect(() => {
        if (!surfaceUp) setView('pin');
    }, [surfaceUp]);

    // Past the reset's commit barrier the forgot surface is the only way to
    // finish (the reload); until then back may leave it freely.
    const resetPastPointOfNoReturn = useRef(false);
    const handleResetPointOfNoReturnChange = useCallback((blocked: boolean) => {
        resetPastPointOfNoReturn.current = blocked;
    }, []);

    const handleRequestClose = useCallback(() => {
        // Android back inside the cover: leave 'forgot', never the lock —
        // unless the reset is running or waiting on its restart, where the
        // PIN pad would be a dead end over already-deleted data.
        if (resetPastPointOfNoReturn.current) return;
        setView(current => (current === 'forgot' ? 'pin' : current));
    }, []);

    // Always dark, as its ground: every control on it reads the dark palette (`DarkTheme`).
    const renderSurface = (animateBackground: boolean) => (
        <DarkTheme>
            <AppLockSurface
                state={state}
                view={view}
                onViewChange={setView}
                unlock={unlock}
                unlockWithPin={unlockWithPin}
                readPinAttempts={readPinAttempts}
                requireDeviceOwner={requireDeviceOwner}
                resetWalletData={resetWalletData}
                retryStagedResetReload={retryStagedResetReload}
                retryHydration={retryHydration}
                animateBackground={animateBackground}
                onResetPointOfNoReturnChange={handleResetPointOfNoReturnChange}
            />
        </DarkTheme>
    );

    return (
        <View style={baseStyles.container}>
            {children}
            {surfaceUp ? (
                // A static backstop under the real surface: it only shows in
                // the frames while the window-level cover mounts or tears
                // down. Not the interactive surface — mounting that twice
                // would double its AppState listeners, timers and testIDs.
                <View style={[StyleSheet.absoluteFill, baseStyles.inlineCover]}>
                    <StaticCover />
                </View>
            ) : null}
            {Platform.OS === 'ios' ? (
                surfaceUp ? (
                    <FullWindowOverlay unstable_accessibilityContainerViewIsModal>
                        <View style={baseStyles.fullWindowCover}>{renderSurface(true)}</View>
                    </FullWindowOverlay>
                ) : null
            ) : (
                <Modal
                    animationType="none"
                    hardwareAccelerated
                    navigationBarTranslucent
                    onRequestClose={handleRequestClose}
                    presentationStyle="fullScreen"
                    statusBarTranslucent
                    transparent={false}
                    visible={surfaceUp}
                >
                    {renderSurface(true)}
                </Modal>
            )}
        </View>
    );
}

const baseStyles = StyleSheet.create({
    container: {
        flex: 1,
    },
    inlineCover: {
        zIndex: 1,
    },
    fullWindowCover: {
        flex: 1,
    },
    hydratingSurface: {
        flex: 1,
        backgroundColor: cinematicColors.background,
    },
    staticCover: {
        flex: 1,
    },
    launchGround: {
        backgroundColor: cinematicColors.background,
    },
});

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        surface: {
            flex: 1,
            backgroundColor: colors.background.primary,
            paddingVertical: spacing.xl,
            justifyContent: 'center',
        },
        content: {
            width: '100%',
            alignItems: 'center',
            gap: spacing.base,
            zIndex: 1,
        },
        // Scrollable on purpose: the cover Modal is statusBarTranslucent on
        // Android, which opts out of keyboard resize — without the scroll a
        // small screen could not reach the field under the keyboard.
        forgotAvoider: {
            flex: 1,
            width: '100%',
            justifyContent: 'center',
            zIndex: 1,
        },
        // Grows no further than its content, but SHRINKS to the avoider's
        // viewport: content taller than what the keyboard leaves must become
        // scrollable, not overflow out of reach.
        forgotScroll: {
            flexGrow: 0,
            flexShrink: 1,
        },
        forgotContent: {
            width: '100%',
            gap: spacing.base,
            paddingTop: spacing.xxl,
            paddingBottom: spacing.xxxl,
        },
        iconContainer: {
            width: spacing.xxxl,
            height: spacing.xxxl,
            alignItems: 'center',
            justifyContent: 'center',
            alignSelf: 'center',
        },
        title: {
            ...textStyles(colors).h2,
            color: colors.text.primary,
            textAlign: 'center',
        },
        description: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        warning: {
            ...textStyles(colors).body,
            color: colors.status.warning,
            textAlign: 'center',
        },
        waitLine: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
            textAlign: 'center',
        },
        field: {
            width: '100%',
            gap: spacing.sm,
        },
        input: {
            width: '100%',
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
            paddingHorizontal: spacing.base,
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
        fullWidthButton: {
            width: '100%',
            marginTop: spacing.sm,
        },
        textButton: {
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            alignSelf: 'center',
            paddingHorizontal: spacing.md,
        },
        textButtonLabel: {
            ...textStyles(colors).body,
            color: colors.accent.primary,
        },
        forgotLabel: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
        },
        recoveryText: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
    })
);
