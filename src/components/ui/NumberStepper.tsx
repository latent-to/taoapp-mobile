/**
 * A whole number, one step down or up: "− 2 +", never below `min` or above `max`. Where it is
 * `editable` the number is typed in on the system's number pad as well — digits only; left empty
 * or out of bounds, it settles on the nearest bound when the field is left. One adjustable
 * control for screen readers.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    alpha,
    componentSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface NumberStepperProps {
    readonly value: number;
    readonly min: number;
    readonly max: number;
    onChange(value: number): void;
    /** What it counts, said to a screen reader ("Approvals needed"). */
    readonly label: string;
    /** After the number, in a quieter ink ("of 3"); and how the value is read out. */
    readonly suffix?: string;
    /** The number is typed in too, on the number pad. */
    readonly editable?: boolean;
    readonly disabled?: boolean;
    readonly testID?: string;
}

export function NumberStepper({
    value,
    min,
    max,
    onChange,
    label,
    suffix,
    editable = false,
    disabled = false,
    testID,
}: NumberStepperProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const clamp = (next: number) => Math.min(Math.max(min, next), Math.max(min, max));
    const shown = clamp(value);
    const canLower = !disabled && shown > min;
    const canRaise = !disabled && shown < max;
    // What is being typed; the value itself changes only with a whole number in bounds.
    const [draft, setDraft] = useState(String(shown));
    // A step replaces what is typed, too: the pad stays up through a tap on − or +, and the
    // field, still focused, would otherwise keep showing — and settle back on — the old number;
    // and the caret goes after the new number, where the pad types — not where it was.
    const [caretAtEnd, setCaretAtEnd] = useState(false);
    const step = (by: number) => {
        const next = clamp(shown + by);
        setDraft(String(next));
        setCaretAtEnd(true);
        onChange(next);
    };
    const [typing, setTyping] = useState(false);
    useEffect(() => {
        if (!typing) setDraft(String(shown));
    }, [shown, typing]);
    const spoken = suffix ? `${shown} ${suffix}` : String(shown);

    const button = (direction: 'less' | 'more') => {
        const enabled = direction === 'less' ? canLower : canRaise;
        return (
            <TouchableOpacity
                style={[s.button, !enabled && s.buttonOff]}
                disabled={!enabled}
                onPress={() => step(direction === 'less' ? -1 : 1)}
                // Read alone only when the field is typed in: the whole stepper is then not one
                // adjustable element, and each button must say what it does.
                importantForAccessibility={editable ? 'auto' : 'no'}
                accessibilityRole="button"
                accessibilityLabel={`${direction === 'less' ? 'Decrease' : 'Increase'} ${label}`}
                accessibilityState={{ disabled: !enabled }}
                testID={testID ? `${testID}-${direction}` : undefined}
            >
                <Icon
                    name={direction === 'less' ? 'remove' : 'add'}
                    role="control"
                    color={enabled ? colors.accent.primary : colors.text.tertiary}
                />
            </TouchableOpacity>
        );
    };

    return (
        <View
            style={s.row}
            testID={testID}
            accessible={!editable}
            accessibilityRole="adjustable"
            accessibilityLabel={label}
            accessibilityValue={{ min, max, now: shown, text: spoken }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={event => {
                if (event.nativeEvent.actionName === 'increment' && canRaise) step(1);
                if (event.nativeEvent.actionName === 'decrement' && canLower) step(-1);
            }}
        >
            {button('less')}
            {editable ? (
                <AppTextInput
                    style={s.input}
                    value={draft}
                    onChangeText={text => {
                        const digits = text.replace(/\D/g, '');
                        setDraft(digits);
                        const next = Number(digits);
                        if (digits !== '' && next >= min && next <= max) onChange(next);
                    }}
                    onFocus={() => setTyping(true)}
                    onBlur={() => {
                        setTyping(false);
                        setCaretAtEnd(false);
                        const next = clamp(draft === '' ? min : Number(draft));
                        setDraft(String(next));
                        if (next !== value) onChange(next);
                    }}
                    maxLength={String(max).length}
                    keyboardType="number-pad"
                    editable={!disabled}
                    selectTextOnFocus
                    {...(caretAtEnd
                        ? { selection: { start: draft.length, end: draft.length } }
                        : {})}
                    textAlign="center"
                    accessibilityLabel={label}
                    accessibilityValue={{ text: spoken }}
                    testID={testID ? `${testID}-input` : undefined}
                />
            ) : (
                <Text style={s.value}>
                    {shown}
                    {suffix ? <Text style={s.suffix}> {suffix}</Text> : null}
                </Text>
            )}
            {button('more')}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
        },
        button: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            borderRadius: layout.radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.accent.primary + alpha.tint,
        },
        buttonOff: {
            backgroundColor: colors.background.tertiary,
        },
        value: {
            ...textStyles(colors).h2,
            color: colors.text.primary,
        },
        input: {
            flex: 1,
            minHeight: componentSizes.touchTarget,
            ...textStyles(colors).h2,
            color: colors.text.primary,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
        },
        suffix: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
    })
);
