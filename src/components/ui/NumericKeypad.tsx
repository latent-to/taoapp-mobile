/**
 * The app's own numeric pad, for any field where the system keyboard itself is the
 * bug class: an IME lives in its own window, covers the tab bar, races sheets for the
 * first responder, and on Android reads accessibility bounds that a lifted strip has
 * already left. This pad is ordinary layout — always where it is drawn, always in the
 * accessibility tree, one look on both platforms.
 *
 * It is not a text field and knows no screen: it emits `AmountKey`s and nothing else.
 * Wiring a new host takes three things, and only these three:
 *
 * - the field keeps `AppTextInput` but adds `showSoftInputOnFocus={false}` and
 *   `caretHidden` — focus still routes keys and a hardware keyboard still types;
 * - every key is applied with `applyAmountKey(value, key)` from `lib/amount-input`,
 *   so the pad answers to the same one input rule as the keyboard fields;
 * - a `testIDPrefix` names the host's keys for its flows.
 *
 * Both halves of the contract are pinned by `amount-input.test.ts`: this file may
 * never contain a text field, and every file that renders the pad must call
 * `applyAmountKey`.
 */
import React, { useCallback, useEffect, useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    alpha,
    amountFigures,
    chromeMaxFontMultiplier,
    componentSizes,
    spacing,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import type { AmountKey } from '@/src/lib/amount-input';
import { Icon } from '@/src/components/icons';

/** Held backspace starts repeating after this long... */
const REPEAT_DELAY_MS = 400;
/** ...and then deletes another character this often... */
const REPEAT_INTERVAL_MS = 100;
/**
 * ...and after this many repeats the hold means "everything": the run ends in one
 * clear of whatever is left, the way a held delete key graduates from characters to
 * the lot. Long enough that the sequential erase is seen first.
 */
const CLEAR_AFTER_REPEATS = 8;

type PadKey = AmountKey | 'spacer';

const AMOUNT_ROWS: readonly (readonly PadKey[])[] = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['.', '0', 'backspace'],
];

/** No decimal point (see `variant`). */
const PIN_ROWS: readonly (readonly PadKey[])[] = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['spacer', '0', 'backspace'],
];

interface NumericKeypadProps {
    /** A key was pressed: a digit, the point, or backspace (which repeats while held). */
    onKey: (key: AmountKey) => void;
    /**
     * Backspace was held past its repeats: the hold now means "everything", and the
     * host clears what is left of the field in one stroke.
     */
    onHoldClear?: () => void;
    /** Keys keep their place but stop answering; drawn in tertiary ink, never opacity. */
    disabled?: boolean;
    /** Prefixes every key's testID: `${testIDPrefix}-key-1`, `-key-point`, `-key-backspace`. */
    testIDPrefix: string;
    /**
     * 'amount' (default) is the contract documented above. 'pin' drops the
     * decimal point; every PIN surface holds unconditional screen-capture
     * protection, so the keys keep the same pressed tint the amount pad has.
     * A 'pin' host types secrets, not amounts, and is exempt from the
     * applyAmountKey rule (amount-input.test.ts knows the exemption).
     */
    variant?: 'amount' | 'pin';
}

function keyTestID(prefix: string, key: AmountKey): string {
    if (key === 'backspace') return `${prefix}-key-backspace`;
    if (key === '.') return `${prefix}-key-point`;
    return `${prefix}-key-${key}`;
}

function keyLabel(key: AmountKey): string {
    if (key === 'backspace') return 'Delete';
    if (key === '.') return 'Decimal point';
    return key;
}

export function NumericKeypad({
    onKey,
    onHoldClear,
    disabled = false,
    testIDPrefix,
    variant = 'amount',
}: NumericKeypadProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    // Every key reaches the host's handler as it is now, never as it was when the finger
    // went down: a held backspace repeats from a timer made at press-in, and a handler
    // captured there would edit the text the field showed at press-in on every tick —
    // one character gone, then nothing, until the hold cleared the lot.
    const keyHandler = useRef(onKey);
    keyHandler.current = onKey;
    const emit = useCallback((key: AmountKey) => {
        Haptics.selectionAsync();
        keyHandler.current(key);
    }, []);

    // Held backspace repeats, the way every keyboard's does, and a hold that outlasts
    // its repeats graduates to clearing the lot. The press fires the first delete on
    // touch-down; release, or the keys going disabled, stops the run.
    const repeatDelay = useRef<ReturnType<typeof setTimeout> | null>(null);
    const repeatRun = useRef<ReturnType<typeof setInterval> | null>(null);
    const stopRepeat = useCallback(() => {
        if (repeatDelay.current) clearTimeout(repeatDelay.current);
        if (repeatRun.current) clearInterval(repeatRun.current);
        repeatDelay.current = null;
        repeatRun.current = null;
    }, []);
    const holdClear = useRef(onHoldClear);
    holdClear.current = onHoldClear;
    const startBackspace = useCallback(() => {
        // A press owns the field alone. If an earlier press never saw its release —
        // a cancelled gesture can swallow one — its timers are still in these refs,
        // and writing over them would orphan a run nothing could ever stop: a loop
        // eating every keystroke as it lands, buzzing on each pass.
        stopRepeat();
        emit('backspace');
        let repeats = 0;
        repeatDelay.current = setTimeout(() => {
            // The run holds its own handle and dies by it. Killing it through the
            // refs would kill whatever press owns them by then, not this run.
            const run = setInterval(() => {
                repeats += 1;
                if (repeats > CLEAR_AFTER_REPEATS && holdClear.current) {
                    clearInterval(run);
                    if (repeatRun.current === run) repeatRun.current = null;
                    // The graduation is a bigger event than a keystroke, and says so.
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    holdClear.current();
                    return;
                }
                emit('backspace');
            }, REPEAT_INTERVAL_MS);
            repeatRun.current = run;
        }, REPEAT_DELAY_MS);
    }, [emit, stopRepeat]);
    useEffect(() => stopRepeat, [stopRepeat]);
    useEffect(() => {
        if (disabled) stopRepeat();
    }, [disabled, stopRepeat]);

    // Assistive activation does not run the touch-down/release sequence. Keep it
    // separate so a normal release can never delete a second character.
    const activateBackspace = useCallback(() => {
        if (disabled) return;
        stopRepeat();
        emit('backspace');
    }, [disabled, emit, stopRepeat]);

    const ink = disabled ? colors.text.tertiary : colors.text.primary;
    const rows = variant === 'pin' ? PIN_ROWS : AMOUNT_ROWS;

    return (
        <View style={s.pad}>
            {rows.map(row => (
                <View key={row.join('')} style={s.row}>
                    {row.map(key =>
                        key === 'spacer' ? (
                            <View key={key} style={s.key} accessible={false} />
                        ) : (
                            <Pressable
                                key={key}
                                style={({ pressed }) => [
                                    s.key,
                                    pressed && !disabled && s.keyPressed,
                                ]}
                                disabled={disabled}
                                {...(key === 'backspace'
                                    ? {
                                          onPressIn: startBackspace,
                                          onPressOut: stopRepeat,
                                          accessibilityActions:
                                              Platform.OS === 'android'
                                                  ? [{ name: 'activate' as const }]
                                                  : undefined,
                                          onAccessibilityAction:
                                              Platform.OS === 'android'
                                                  ? event => {
                                                        if (
                                                            event.nativeEvent.actionName ===
                                                            'activate'
                                                        ) {
                                                            activateBackspace();
                                                        }
                                                    }
                                                  : undefined,
                                          onAccessibilityTap: activateBackspace,
                                      }
                                    : { onPress: () => emit(key) })}
                                accessibilityRole="button"
                                accessibilityLabel={keyLabel(key)}
                                accessibilityState={{ disabled }}
                                testID={keyTestID(testIDPrefix, key)}
                            >
                                {key === 'backspace' ? (
                                    <Icon name="backspace" role="control" color={ink} />
                                ) : (
                                    <Text
                                        style={[s.keyFace, { color: ink }]}
                                        maxFontSizeMultiplier={chromeMaxFontMultiplier}
                                    >
                                        {key}
                                    </Text>
                                )}
                            </Pressable>
                        )
                    )}
                </View>
            ))}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        pad: {
            gap: spacing.sm,
        },
        row: {
            flexDirection: 'row',
            gap: spacing.sm,
        },
        // Bare glyphs, the way a PIN pad draws its digits: everyone knows this
        // layout by heart, so the keys need no painted affordance — surfaces on
        // this page belong to the content, and twelve tiles outweighed all of it.
        key: {
            flex: 1,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: layout.radius.control,
        },
        // Under the finger the key answers with the accent's own tint — the same
        // wash the amount cards and the share chips wear — lit while pressed or
        // held, gone on release.
        keyPressed: {
            backgroundColor: colors.accent.primary + alpha.tint,
        },
        keyFace: {
            ...amountFigures,
            fontSize: typography.fontSize.xxl,
        },
    })
);
