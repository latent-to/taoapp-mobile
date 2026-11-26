/**
 * The dots, the pad, and the rules every PIN surface shares.
 *
 * The buffer lives here and nowhere else: in fixed mode it auto-submits on
 * the enrolled PIN's last digit, in choose-a-PIN mode (4–8 digits) a Continue
 * button submits at four or more. It empties itself the moment the app goes
 * to `background`, and blanks the dots while the app is merely `inactive` so
 * the app-switcher snapshot never shows how many digits are in. A rejection
 * (the `error` prop arriving) clears the buffer, shakes the dots and answers
 * with the error haptic — under reduced motion the shake is dropped, the
 * haptic and the words stay.
 *
 * Digits are never rendered as text and never logged; the only way one leaves
 * this component is the `onFilled` call.
 */
import React, {
    forwardRef,
    useCallback,
    useEffect,
    useImperativeHandle,
    useRef,
    useState,
} from 'react';
import { AccessibilityInfo, AppState, StyleSheet, Text, View } from 'react-native';
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { NumericKeypad } from '@/src/components/ui/NumericKeypad';
import { AppButton } from '@/src/components/ui/AppButton';
import type { AmountKey } from '@/src/lib/amount-input';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH } from '@/src/lib/app-lock-pin';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';
import { paneWidths } from '@/src/theme/window-layout';

export interface PinEntryHandle {
    /** Empties the buffer and re-arms entry (after the host handled a fill). */
    clear(): void;
}

interface PinEntryProps {
    /**
     * Fixed mode: the enrolled PIN's length — that many slots, auto-submit on
     * the last digit. Omitted (choose-a-PIN mode): 4–8 digits, dots grow as
     * typed, and a Continue button submits at four or more.
     */
    length?: number;
    /** Fires once per fill; entry re-arms via `clear()` or `error`. */
    onFilled(pin: string): void;
    /** One line under the dots; its arrival clears the buffer with a shake. */
    error?: string | null;
    /** Lockout or busy: the pad stops answering. */
    disabled?: boolean;
    /**
     * Hosts that alternate fixed and variable steps (the ceremony) keep the
     * Continue slot occupied on every step so the pad never jumps; fixed-only
     * hosts (the lock screen, the fresh-auth overlay) leave it out.
     */
    holdContinueSlot?: boolean;
    testIDPrefix: string;
}

const DOT_SIZE = spacing.md;
const SHAKE_DISTANCE = spacing.sm;

export const PinEntry = forwardRef<PinEntryHandle, PinEntryProps>(function PinEntry(
    { length, onFilled, error = null, disabled = false, holdContinueSlot = false, testIDPrefix },
    ref
) {
    const { colors } = useTheme();
    const s = styles(colors);
    // The keys keep a phone's spread on a window with room, not the column's.
    const { phone } = useWindowLayout();
    const reducedMotion = useReducedMotion();

    const [typedCount, setTypedCount] = useState(0);
    const [submitted, setSubmitted] = useState(false);
    // The actual digits stay out of React state: a ref leaves no stale copies
    // in previous renders' props or devtools snapshots.
    const buffer = useRef('');
    // Blank the dots while not active: the switcher snapshot is taken then.
    const [appActive, setAppActive] = useState(AppState.currentState === 'active');

    const shake = useSharedValue(0);
    const shakeStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: shake.value }],
    }));

    const clear = useCallback(() => {
        buffer.current = '';
        setTypedCount(0);
        setSubmitted(false);
    }, []);

    useImperativeHandle(ref, () => ({ clear }), [clear]);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', next => {
            setAppActive(next === 'active');
            if (next === 'background') clear();
        });
        return () => subscription.remove();
    }, [clear]);

    // The error's ARRIVAL is the rejection: shake, buzz, start over.
    const previousError = useRef<string | null>(null);
    useEffect(() => {
        const arrived = error !== null && error !== previousError.current;
        previousError.current = error;
        if (!arrived) return;
        clear();
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        if (!reducedMotion) {
            shake.value = withSequence(
                withTiming(-SHAKE_DISTANCE, { duration: 50 }),
                withTiming(SHAKE_DISTANCE, { duration: 50 }),
                withTiming(-SHAKE_DISTANCE / 2, { duration: 50 }),
                withTiming(0, { duration: 50 })
            );
        }
    }, [clear, error, reducedMotion, shake]);

    const capacity = length ?? PIN_MAX_LENGTH;

    const handleKey = useCallback(
        (key: AmountKey) => {
            if (key === 'backspace') {
                if (submitted || buffer.current.length === 0) return;
                buffer.current = buffer.current.slice(0, -1);
                setTypedCount(buffer.current.length);
                return;
            }
            if (key === '.') return; // the pin variant never emits it
            if (submitted || buffer.current.length >= capacity) return;
            buffer.current += key;
            const filled = buffer.current.length;
            setTypedCount(filled);
            if (length !== undefined && filled === length) {
                setSubmitted(true);
                onFilled(buffer.current);
                return;
            }
            AccessibilityInfo.announceForAccessibility(
                length !== undefined
                    ? `${filled} of ${length} digits entered`
                    : `${filled} digits entered`
            );
        },
        [capacity, length, onFilled, submitted]
    );

    const handleContinue = useCallback(() => {
        if (submitted || buffer.current.length < PIN_MIN_LENGTH) return;
        setSubmitted(true);
        onFilled(buffer.current);
    }, [onFilled, submitted]);

    return (
        <View style={[s.container, !phone && s.phoneWide]}>
            <Animated.View
                style={[s.dots, shakeStyle]}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
            >
                {Array.from(
                    // Fixed mode shows the enrolled length's slots; choose-a-PIN
                    // mode grows a dot per typed digit (min slots so the row
                    // never looks empty). The dots never carry the error color:
                    // a rejection empties the buffer, so a red dot could only
                    // ever paint the NEXT attempt's digits — the shake, haptic
                    // and the line below are the rejection signal.
                    { length: length ?? Math.max(typedCount, PIN_MIN_LENGTH) },
                    (_, index) => {
                        const filled = appActive && index < typedCount;
                        return <View key={index} style={[s.dot, filled && s.dotFilled]} />;
                    }
                )}
            </Animated.View>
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
            {length === undefined || holdContinueSlot ? (
                // In a slot-holding host the Continue block renders on fixed
                // steps too — invisible and inert — so the pad sits at the
                // same height on every step.
                <View
                    style={length === undefined ? null : s.continueGhost}
                    pointerEvents={length === undefined ? 'auto' : 'none'}
                    accessibilityElementsHidden={length !== undefined}
                    importantForAccessibility={
                        length === undefined ? 'auto' : 'no-hide-descendants'
                    }
                >
                    <AppButton
                        variant="accent"
                        label="Continue"
                        accessibilityLabel="Continue with this PIN"
                        testID={`${testIDPrefix}-continue`}
                        disabled={
                            length !== undefined ||
                            disabled ||
                            submitted ||
                            typedCount < PIN_MIN_LENGTH
                        }
                        onPress={handleContinue}
                    />
                </View>
            ) : null}
        </View>
    );
});

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        container: {
            width: '100%',
            gap: spacing.lg,
        },
        phoneWide: {
            maxWidth: paneWidths.phonePad,
            alignSelf: 'center',
        },
        dots: {
            flexDirection: 'row',
            justifyContent: 'center',
            gap: spacing.base,
        },
        // A circle, not a corner — the raw full radius is correct here.
        dot: {
            width: DOT_SIZE,
            height: DOT_SIZE,
            borderRadius: DOT_SIZE / 2,
            borderWidth: 1,
            borderColor: colors.border.medium,
        },
        dotFilled: {
            backgroundColor: colors.accent.primary,
            borderColor: colors.accent.primary,
        },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
            textAlign: 'center',
        },
        continueGhost: {
            opacity: 0,
        },
    })
);
