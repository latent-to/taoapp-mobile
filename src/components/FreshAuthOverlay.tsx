/**
 * The in-app PIN prompt behind `requireFreshAuthentication`.
 *
 * Hosted at the root by AppLockProvider — never inside a sheet's tree — and
 * drawn with the same window technique as the lock cover: FullWindowOverlay
 * on iOS (which renders above presented native modals) and a full-screen
 * Modal on Android (dialogs stack in show order; this one mounts only while
 * a request is pending, i.e. after any sheet, so it lands on top).
 *
 * One request at a time; its promise always resolves, never rejects. The
 * request dies only on a real lock — the session leaving 'unlocked' — never
 * on a mere privacy cover: `inactive` arrives from the Face ID sheet itself,
 * from the notification shade, from an incoming call, and cancelling on it
 * would abort the flow at its own peak.
 */
import React, { useCallback, useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { PinEntry, type PinEntryHandle } from '@/src/components/ui/PinEntry';
import {
    appLayout,
    componentSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { useBiometricLabel } from '@/src/lib/biometric-label';
import { memoStyles } from '@/src/theme/styles-cache';
import { useAlwaysOnScreenshotProtection } from '@/src/lib/screenshot-protection';
import type { AppLockPinAttempts } from '@/src/lib/app-lock-pin';
import { usePinLockoutStatus } from '@/src/hooks/usePinLockoutStatus';
import type { PinVerifyOutcome } from '@/src/lib/app-lock';
import { Icon } from '@/src/components/icons';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';
import { pageSides } from '@/src/theme/window-layout';

export interface FreshAuthRequest {
    id: number;
    /** The caller's words: "Show seed phrase", "Confirm transaction"… */
    message: string;
    verifyPin(pin: string): Promise<PinVerifyOutcome>;
    /** Re-runs the biometric challenge; null when no token is enrolled. */
    retryBiometric: (() => Promise<boolean>) | null;
    settle(answer: 'verified' | 'cancelled'): void;
}

function OverlayContent({
    request,
    pinLength,
    readPinAttempts,
}: {
    request: FreshAuthRequest;
    pinLength: number;
    readPinAttempts(): Promise<AppLockPinAttempts>;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    // On a window with room the prompt stands in the column, clear of a rail.
    const { columnInset } = useWindowLayout();
    const biometrics = useBiometricLabel();
    const entryRef = useRef<PinEntryHandle>(null);
    const [error, setError] = useState<string | null>(null);
    // A double-tap on "Use Face ID" would queue a second system sheet.
    const [retryInFlight, setRetryInFlight] = useState(false);
    // Initial read included: a lockout burned elsewhere must show its
    // countdown here immediately, not after one swallowed entry.
    const { waiting, exhausted, statusLine, noteAttempts } = usePinLockoutStatus(readPinAttempts);

    const handleFilled = useCallback(
        async (pin: string) => {
            setError(null);
            try {
                const outcome = await request.verifyPin(pin);
                switch (outcome.kind) {
                    case 'verified':
                        request.settle('verified');
                        return;
                    case 'invalid-pin':
                        noteAttempts(outcome.attempts);
                        setError('Wrong PIN. Try again.');
                        return;
                    case 'lockout':
                    case 'exhausted':
                        noteAttempts(outcome.attempts);
                        entryRef.current?.clear();
                        return;
                    case 'storage-error':
                        setError('The PIN could not be checked. Try again.');
                        return;
                }
            } catch {
                // A rejected verify must never leave the request hanging.
                setError('The PIN could not be checked. Try again.');
            }
        },
        [noteAttempts, request]
    );

    return (
        <View
            style={[s.surface, pageSides(appLayout.screenPadding, columnInset)]}
            accessibilityViewIsModal
            importantForAccessibility="yes"
        >
            <View style={s.content}>
                <View style={s.icon} accessible={false}>
                    <Icon name="locked" role="mark" color={colors.accent.primary} />
                </View>
                <Text accessibilityRole="header" style={s.title}>
                    {request.message}
                </Text>
                {statusLine ? (
                    <Text accessibilityLiveRegion="polite" style={s.waitLine}>
                        {statusLine}
                    </Text>
                ) : (
                    <Text style={s.subtitle}>Enter your PIN to confirm.</Text>
                )}
                <PinEntry
                    ref={entryRef}
                    length={pinLength}
                    onFilled={pin => void handleFilled(pin)}
                    error={error}
                    // Face ID in flight silences the pad, as on the lock
                    // screen: a PIN auto-submitting mid-challenge could
                    // charge the shared counter a success just cleared.
                    disabled={waiting || exhausted || retryInFlight}
                    testIDPrefix="fresh-auth"
                />
                {request.retryBiometric ? (
                    <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={`Use ${biometrics}`}
                        accessibilityState={{ disabled: retryInFlight }}
                        activeOpacity={0.8}
                        disabled={retryInFlight}
                        onPress={() => {
                            setRetryInFlight(true);
                            void request
                                .retryBiometric?.()
                                .then(ok => {
                                    if (ok) request.settle('verified');
                                })
                                .finally(() => setRetryInFlight(false));
                        }}
                        style={s.cancelButton}
                        testID="fresh-auth-face-id"
                    >
                        <Text style={s.cancelLabel}>
                            {retryInFlight ? 'Authenticating…' : `Use ${biometrics}`}
                        </Text>
                    </TouchableOpacity>
                ) : null}
                <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Cancel"
                    activeOpacity={0.8}
                    onPress={() => request.settle('cancelled')}
                    style={s.cancelButton}
                    testID="fresh-auth-cancel"
                >
                    <Text style={s.cancelLabel}>Cancel</Text>
                </TouchableOpacity>
            </View>
        </View>
    );
}

export function FreshAuthOverlay({
    request,
    pinLength,
    readPinAttempts,
}: {
    request: FreshAuthRequest | null;
    pinLength: number;
    readPinAttempts(): Promise<AppLockPinAttempts>;
}) {
    useAlwaysOnScreenshotProtection(request !== null);
    if (!request) return null;

    const body = (
        <OverlayContent
            key={request.id}
            request={request}
            pinLength={pinLength}
            readPinAttempts={readPinAttempts}
        />
    );

    if (Platform.OS === 'ios') {
        return (
            <FullWindowOverlay unstable_accessibilityContainerViewIsModal>
                <View style={baseStyles.fill}>{body}</View>
            </FullWindowOverlay>
        );
    }
    return (
        <Modal
            animationType="none"
            hardwareAccelerated
            navigationBarTranslucent
            onRequestClose={() => request.settle('cancelled')}
            presentationStyle="fullScreen"
            statusBarTranslucent
            transparent={false}
            visible
        >
            {body}
        </Modal>
    );
}

const baseStyles = StyleSheet.create({
    fill: { flex: 1 },
});

const styles = memoStyles((colors: ColorPalette) =>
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
        },
        icon: {
            width: spacing.xxxl,
            height: spacing.xxxl,
            alignItems: 'center',
            justifyContent: 'center',
        },
        title: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
            textAlign: 'center',
        },
        subtitle: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        waitLine: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        cancelButton: {
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.md,
        },
        cancelLabel: {
            ...textStyles(colors).body,
            color: colors.accent.primary,
        },
    })
);
