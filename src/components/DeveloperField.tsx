import React from 'react';
import {
    StyleSheet,
    Text,
    View,
    type KeyboardTypeOptions,
    type TextInputInstance,
} from 'react-native';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { HelpHint } from '@/src/components/ui/HelpHint';
import { useKeyboardDone } from '@/src/components/ui/KeyboardDoneBar';
import type { HelpTopicId } from '@/src/lib/help-topics';
import { spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/**
 * A one-line address field on the Developers screen, drawn the way the identity editor
 * draws its fields: the overline label (with its `(?)`), the text on its own underline, one
 * line of state under it, and the field's actions.
 */
export function DeveloperField({
    label,
    help,
    value,
    onChangeText,
    placeholder,
    note,
    error,
    keyboardType,
    maxLength,
    inputRef,
    testID,
    children,
    withDoneBar = true,
}: {
    label: string;
    /** The field's own (?), where the row that opened it does not carry one. */
    help?: HelpTopicId;
    value: string;
    onChangeText: (value: string) => void;
    placeholder: string;
    /** One line of state under the field. */
    note?: string;
    /** Replaces the note while the value cannot be used. */
    error?: string | null;
    keyboardType?: KeyboardTypeOptions;
    maxLength?: number;
    inputRef?: React.Ref<TextInputInstance>;
    testID?: string;
    children?: React.ReactNode;
    /** The ✕ over the keyboard; without it, Return closes the keyboard. */
    withDoneBar?: boolean;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const { inputAccessoryViewID, doneBar } = useKeyboardDone();
    return (
        <View style={s.field}>
            <View style={s.labelRow}>
                <Text style={s.label}>{label}</Text>
                {help ? <HelpHint topic={help} /> : null}
            </View>
            <AppTextInput
                ref={inputRef}
                style={[s.input, error ? s.inputError : null]}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={colors.text.tertiary}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType={keyboardType}
                maxLength={maxLength}
                accessibilityLabel={label}
                inputAccessoryViewID={withDoneBar ? inputAccessoryViewID : undefined}
                testID={testID}
            />
            {withDoneBar ? doneBar : null}
            {error ? (
                <Text style={s.error} accessibilityRole="alert">
                    {error}
                </Text>
            ) : note ? (
                <Text style={s.note}>{note}</Text>
            ) : null}
            {children ? <View style={s.actions}>{children}</View> : null}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        field: { gap: spacing.xs },
        labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
        label: { ...textStyles(colors).overline, color: colors.text.tertiary },
        input: {
            ...textStyles(colors).body,
            color: colors.text.primary,
            paddingVertical: spacing.sm,
            borderBottomWidth: 1,
            borderBottomColor: colors.border.medium,
        },
        inputError: { borderBottomColor: colors.status.error },
        note: { ...textStyles(colors).caption, color: colors.text.secondary },
        error: { ...textStyles(colors).caption, color: colors.status.error },
        actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
    })
);
