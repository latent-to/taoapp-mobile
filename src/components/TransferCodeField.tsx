/**
 * The confirmation code of a single-account transfer, typed on the PIN pad (no point).
 *
 * The digits are shown, in the groups the extension shows them in, so the two screens can be read
 * against each other; the field is held off screen capture like the PIN pad. It submits on the
 * last digit, empties itself when the app goes to the background, and an error arriving clears it
 * with the error haptic, as a PIN does.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { NumericKeypad } from '@/src/components/ui/NumericKeypad';
import type { AmountKey } from '@/src/lib/amount-input';
import { useAlwaysOnScreenshotProtection } from '@/src/lib/screenshot-protection';
import { TRANSFER_CODE_DIGITS, TRANSFER_CODE_GROUP } from '@/src/lib/qr-transfer';
import { spacing, textStyles, typography, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** Stands for a digit not typed yet. */
const OPEN_SLOT = '·';

/** The typed digits and the open slots, in groups. */
export function formatTransferCode(typed: string): string {
    const slots = typed.padEnd(TRANSFER_CODE_DIGITS, OPEN_SLOT);
    const groups: string[] = [];
    for (let start = 0; start < slots.length; start += TRANSFER_CODE_GROUP) {
        groups.push(slots.slice(start, start + TRANSFER_CODE_GROUP));
    }
    return groups.join(' ');
}

interface Props {
    /** All digits are in. Fires once per fill; an `error` arriving re-arms the field. */
    onFilled: (code: string) => void;
    error?: string | null;
    disabled?: boolean;
    testIDPrefix: string;
}

export function TransferCodeField({
    onFilled,
    error = null,
    disabled = false,
    testIDPrefix,
}: Props) {
    const { colors } = useTheme();
    const s = styles(colors);
    const [typed, setTyped] = useState('');
    const [submitted, setSubmitted] = useState(false);
    useAlwaysOnScreenshotProtection(true);

    const clear = useCallback(() => {
        setTyped('');
        setSubmitted(false);
    }, []);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', next => {
            if (next === 'background') clear();
        });
        return () => subscription.remove();
    }, [clear]);

    // The error's arrival is the rejection: buzz and start over.
    const previousError = useRef<string | null>(null);
    useEffect(() => {
        const arrived = error !== null && error !== previousError.current;
        previousError.current = error;
        if (!arrived) return;
        clear();
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(
            () => undefined
        );
    }, [clear, error]);

    const handleKey = (key: AmountKey) => {
        if (submitted) return;
        if (key === 'backspace') {
            setTyped(current => current.slice(0, -1));
            return;
        }
        if (key === '.' || typed.length >= TRANSFER_CODE_DIGITS) return;
        const next = typed + key;
        setTyped(next);
        if (next.length === TRANSFER_CODE_DIGITS) {
            setSubmitted(true);
            onFilled(next);
            return;
        }
        AccessibilityInfo.announceForAccessibility(
            `${next.length} of ${TRANSFER_CODE_DIGITS} digits entered`
        );
    };

    return (
        <View style={s.container}>
            <Text
                style={s.code}
                accessibilityLabel={`${typed.length} of ${TRANSFER_CODE_DIGITS} digits entered`}
                testID={`${testIDPrefix}-value`}
            >
                {formatTransferCode(typed)}
            </Text>
            {error ? (
                <Text accessibilityRole="alert" style={s.error}>
                    {error}
                </Text>
            ) : null}
            <NumericKeypad
                variant="pin"
                onKey={handleKey}
                disabled={disabled || submitted}
                testIDPrefix={testIDPrefix}
            />
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        container: { width: '100%', gap: spacing.lg },
        code: {
            ...textStyles(colors).h3,
            fontFamily: typography.fontFamily.address,
            color: colors.text.primary,
            textAlign: 'center',
        },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
            textAlign: 'center',
        },
    })
);
