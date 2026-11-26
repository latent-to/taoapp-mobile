/**
 * The PIN ceremony: pick → re-enter → (offer Face ID, strong biometrics only)
 * → commit — one component, because it now runs in two places: the WalletPin
 * settings screen and the unskippable gate at the head of wallet setup (no
 * in-app key may exist on this device without the PIN).
 *
 * Change mode adds the current-PIN step first (never Face ID — the PIN is the
 * credential being replaced, and it shares the one attempt counter with the
 * lock screen).
 *
 * Leaving at any step commits nothing; the commit itself is held by
 * usePreventRemove, and `onDone` fires from an effect only once the committed
 * state has rendered — navigation fired in the same breath as the commit
 * would be swallowed by its own prevent.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePreventRemove } from '@react-navigation/native';
import { AppButton } from '@/src/components/ui/AppButton';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { PinEntry, type PinEntryHandle } from '@/src/components/ui/PinEntry';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { useToast } from '@/src/contexts/ToastContext';
import { capitalized, useBiometricLabel } from '@/src/lib/biometric-label';
import { useAlwaysOnScreenshotProtection } from '@/src/lib/screenshot-protection';
import { isWeakPin } from '@/src/lib/app-lock-pin';
import { usePinLockoutStatus } from '@/src/hooks/usePinLockoutStatus';
import type { AppLockActionResult } from '@/src/lib/app-lock';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

type Step = 'current' | 'enter' | 'confirm' | 'biometric-offer';

const STEP_COPY: Record<Exclude<Step, 'biometric-offer'>, { title: string; hint: string }> = {
    // Named after the device's biometrics, so composed at render.
    current: { title: 'Enter your current PIN', hint: '' },
    enter: { title: 'Choose a PIN', hint: '4 to 8 digits. TAOApp asks for it before it opens.' },
    confirm: { title: 'Re-enter your PIN', hint: 'The same digits, once more.' },
};

function commitFailureMessage(result: AppLockActionResult): string | null {
    if (result.ok) return null;
    switch (result.reason) {
        case 'cancelled':
            return 'Confirm with your device to turn App Lock on.';
        case 'storage-error':
            return 'The PIN could not be saved. App Lock remains off.';
        case 'unavailable':
            return 'Device authentication is unavailable. Try again.';
        default:
            return 'App Lock was not set up. Try again.';
    }
}

interface PinCeremonyProps {
    mode: 'create' | 'change';
    /** The committed state has rendered; safe to navigate away. */
    onDone(result: 'created' | 'changed'): void;
    /** The commit window: the host should hide its back affordance while true. */
    onBusyChange?(busy: boolean): void;
}

export function PinCeremony({ mode, onDone, onBusyChange }: PinCeremonyProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const { state, getCapability, getState, enable, changePin, readPinAttempts } = useAppLock();
    const { showToast } = useToast();
    const biometrics = useBiometricLabel();
    const enrolledPinLength = state.status === 'enabled' ? state.pinLength : undefined;
    useAlwaysOnScreenshotProtection(true);

    const [step, setStep] = useState<Step>(mode === 'change' ? 'current' : 'enter');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState<null | 'created' | 'changed'>(null);
    const [strongBiometric, setStrongBiometric] = useState(false);
    const entryRef = useRef<PinEntryHandle>(null);
    const currentPin = useRef('');
    const firstPin = useRef('');
    const commitInFlight = useRef(false);
    const lockoutView = usePinLockoutStatus(readPinAttempts);
    const { refresh: refreshAttempts } = lockoutView;

    // Backing out mid-flow must not leave a chosen PIN parked in memory.
    useEffect(() => {
        return () => {
            firstPin.current = '';
            currentPin.current = '';
        };
    }, []);

    useEffect(() => {
        onBusyChange?.(busy);
    }, [busy, onBusyChange]);

    useEffect(() => {
        let active = true;
        void getCapability().then(capability => {
            if (!active) return;
            setStrongBiometric(
                capability.available && capability.enrolledLevel === 'biometric-strong'
            );
        });
        return () => {
            active = false;
        };
    }, [getCapability]);

    // Nothing may interrupt the commit; cancellation any other time is free.
    usePreventRemove(busy, () => {});

    // Report from an effect, once the non-busy committed state has rendered.
    useEffect(() => {
        if (!done || busy) return;
        onDone(done);
    }, [busy, done, onDone]);

    const commit = useCallback(
        async (enableBiometricUnlock: boolean) => {
            if (commitInFlight.current) return;
            commitInFlight.current = true;
            setBusy(true);
            setError(null);
            try {
                if (mode === 'create') {
                    const result = await enable({ pin: firstPin.current, enableBiometricUnlock });
                    if (!result.ok) {
                        setStep('enter');
                        setError(commitFailureMessage(result));
                        return;
                    }
                    // The PIN is committed either way; a Face ID enroll that
                    // failed inside the ceremony must not pass in silence.
                    const committed = getState();
                    if (
                        enableBiometricUnlock &&
                        committed.status === 'enabled' &&
                        committed.biometricUnlock !== 'on'
                    ) {
                        showToast(
                            `Unlock with ${biometrics} was not turned on. Turn it on in Settings.`,
                            { type: 'info' }
                        );
                    }
                    setDone('created');
                    return;
                }
                const result = await changePin(currentPin.current, firstPin.current);
                if (!result.ok) {
                    setStep('current');
                    setError(
                        result.reason === 'invalid-pin'
                            ? 'Wrong PIN. Try again.'
                            : result.reason === 'lockout' || result.reason === 'exhausted'
                              ? null
                              : 'The PIN could not be changed. Try again.'
                    );
                    refreshAttempts();
                    return;
                }
                setDone('changed');
            } catch {
                setStep(mode === 'create' ? 'enter' : 'current');
                setError('Something went wrong. Try again.');
            } finally {
                firstPin.current = '';
                currentPin.current = '';
                commitInFlight.current = false;
                setBusy(false);
            }
        },
        [biometrics, changePin, enable, getState, mode, refreshAttempts, showToast]
    );

    const handleFilled = useCallback(
        async (pin: string) => {
            setError(null);
            if (step === 'current') {
                // Held locally; verified by changePin together with the commit,
                // so a wrong current PIN costs exactly one counted attempt.
                currentPin.current = pin;
                setStep('enter');
                entryRef.current?.clear();
                return;
            }
            if (step === 'enter') {
                if (isWeakPin(pin)) {
                    // Synchronous rejection: the two setError calls batch into
                    // one commit, so a repeated weak PIN would never register
                    // as an "arrival" — re-arm the entry by hand.
                    entryRef.current?.clear();
                    setError('That PIN is too easy to guess. Pick another.');
                    return;
                }
                firstPin.current = pin;
                setStep('confirm');
                entryRef.current?.clear();
                return;
            }
            // confirm
            if (pin !== firstPin.current) {
                firstPin.current = '';
                setStep('enter');
                setError("PINs didn't match. Start over.");
                return;
            }
            if (mode === 'create' && strongBiometric) {
                setStep('biometric-offer');
                return;
            }
            await commit(false);
        },
        [commit, mode, step, strongBiometric]
    );

    const changeLocked =
        mode === 'change' && step === 'current' && (lockoutView.waiting || lockoutView.exhausted);

    if (step === 'biometric-offer') {
        return (
            <View style={s.body}>
                <View style={s.icon} accessible={false}>
                    <Icon name="smile" role="mark" color={colors.accent.primary} />
                </View>
                <Text accessibilityRole="header" style={s.title}>
                    Unlock with {biometrics}?
                </Text>
                <Text style={s.hint}>
                    {capitalized(biometrics)} can answer for your PIN when opening the app. If that
                    ever fails or changes, the PIN still works.
                </Text>
                {error ? (
                    <Text accessibilityRole="alert" style={s.error}>
                        {error}
                    </Text>
                ) : null}
                <AppButton
                    variant="accent"
                    label={busy ? 'Setting up…' : `Use ${biometrics}`}
                    accessibilityLabel={`Use ${biometrics} to unlock`}
                    testID="wallet-pin-biometric-enable"
                    disabled={busy}
                    onPress={() => void commit(true)}
                />
                <AppButton
                    variant="neutral"
                    label="Not now"
                    accessibilityLabel={`Skip ${biometrics}`}
                    testID="wallet-pin-biometric-skip"
                    disabled={busy}
                    onPress={() => void commit(false)}
                />
            </View>
        );
    }

    return (
        <View style={s.body}>
            <View style={s.titleRow}>
                <Text accessibilityRole="header" style={s.title}>
                    {STEP_COPY[step].title}
                </Text>
                <HelpHint
                    topic={
                        mode === 'change' && step === 'current' ? 'wallet-pin-forgot' : 'wallet-pin'
                    }
                />
            </View>
            <Text style={s.hint}>
                {step === 'current'
                    ? `${capitalized(biometrics)} can’t answer for this step.`
                    : STEP_COPY[step].hint}
            </Text>
            {changeLocked ? (
                <Text accessibilityRole="alert" style={s.error}>
                    {lockoutView.statusLine}
                </Text>
            ) : null}
            <PinEntry
                key={step}
                ref={entryRef}
                length={
                    step === 'current'
                        ? enrolledPinLength
                        : step === 'confirm'
                          ? firstPin.current.length
                          : undefined
                }
                onFilled={pin => void handleFilled(pin)}
                error={error}
                disabled={busy || changeLocked}
                holdContinueSlot
                testIDPrefix={`wallet-pin-${step}`}
            />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // The whole ceremony sits vertically centered: dots, pad and words as
        // one block in the middle of the screen, not squeezed under the header.
        body: {
            flex: 1,

            justifyContent: 'center',
            gap: spacing.lg,
            // Optical center: the header above already weighs the top down.
            paddingBottom: spacing.xxl,
        },
        icon: {
            width: spacing.xxxl,
            height: spacing.xxxl,
            alignItems: 'center',
            justifyContent: 'center',
            alignSelf: 'center',
        },
        titleRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
        },
        title: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
            textAlign: 'center',
        },
        hint: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
            textAlign: 'center',
        },
    })
);
