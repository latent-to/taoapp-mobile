/**
 * A labelled row of mutually exclusive options — the app's one way to ask a small closed question.
 *
 * The selected option reads as a fill rather than a border, and the label can carry a `(?)` so
 * the explanation lives in the help panel instead of as a paragraph under the control.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { HelpTopicId } from '@/src/lib/help-topics';
import {
    chromeLabelProps,
    componentSizes,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export interface ChoiceOption<T> {
    value: T;
    label: string;
}

interface ChoiceFieldProps<T> {
    label: string;
    options: readonly ChoiceOption<T>[];
    value: T;
    onChange: (value: T) => void;
    /** Shows a `(?)` beside the label, opening this topic. */
    help?: HelpTopicId;
    disabled?: boolean;
}

export function ChoiceField<T extends string | number>({
    label,
    options,
    value,
    onChange,
    help,
    disabled,
}: ChoiceFieldProps<T>) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    return (
        <View accessibilityRole="radiogroup" accessibilityLabel={label} style={s.field}>
            <FieldLabel title={label} {...(help ? { help } : {})} />
            <View style={s.options}>
                {options.map(option => {
                    const selected = option.value === value;
                    return (
                        <TouchableOpacity
                            key={String(option.value)}
                            style={[s.option, selected && s.optionSelected]}
                            onPress={() => onChange(option.value)}
                            disabled={disabled}
                            accessibilityRole="radio"
                            accessibilityLabel={option.label}
                            accessibilityState={{ disabled, selected }}
                            testID={`choice-${String(option.value)}`}
                        >
                            <Text
                                style={[s.optionText, selected && s.optionTextSelected]}
                                {...chromeLabelProps}
                            >
                                {option.label}
                            </Text>
                        </TouchableOpacity>
                    );
                })}
            </View>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        field: { gap: spacing.sm },
        options: { flexDirection: 'row', gap: spacing.sm },
        option: {
            flex: 1,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.xs,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        optionSelected: { backgroundColor: colors.accent.primary },
        // The button's full width, centred by alignment, not by the button: a label that
        // fits its own text is measured before it has one, and a font scaled to fit that
        // measure shrinks to a speck.
        optionText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
            alignSelf: 'stretch',
            textAlign: 'center',
        },
        optionTextSelected: {
            fontFamily: typography.fontFamily.semiBold,
            color: colors.background.primary,
        },
    })
);
