/**
 * Password input with a reveal toggle. Backup passwords are long and typed on a phone keyboard,
 * so hiding them unconditionally turns every typo into a failed decryption with no way to see
 * why. The field starts masked and reveals only while the user asks for it.
 */
import React, { useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    componentSizes,
    spacing,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
    inputCentered,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface PasswordFieldProps {
    value: string;
    onChangeText: (value: string) => void;
    placeholder: string;
    testID?: string;
    autoFocus?: boolean;
    onSubmitEditing?: () => void;
    editable?: boolean;
}

export function PasswordField({
    value,
    onChangeText,
    placeholder,
    testID,
    autoFocus,
    onSubmitEditing,
    editable,
}: PasswordFieldProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    const [revealed, setRevealed] = useState(false);

    return (
        <View style={s.container}>
            <AppTextInput
                style={s.input}
                testID={testID}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={colors.text.tertiary}
                // Revealed text must not be autocorrected or capitalised: the password is what
                // the user typed, not what the keyboard thinks it should be.
                secureTextEntry={!revealed}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                spellCheck={false}
                // iOS may still offer saved passwords with "none" on secure fields.
                // This suppresses that toolbar while preserving native password masking.
                // iOS may offer one-time codes instead; autoComplete="off" covers Android.
                textContentType="oneTimeCode"
                autoFocus={autoFocus}
                editable={editable}
                onSubmitEditing={onSubmitEditing}
                returnKeyType="done"
                accessibilityLabel={placeholder}
            />
            <TouchableOpacity
                onPress={() => setRevealed(current => !current)}
                accessibilityRole="button"
                accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
                accessibilityState={{ selected: revealed }}
                testID={testID ? `${testID}-reveal` : undefined}
                hitSlop={{
                    top: spacing.sm,
                    bottom: spacing.sm,
                    left: spacing.sm,
                    right: spacing.sm,
                }}
            >
                <Icon
                    name={revealed ? 'hide' : 'show'}
                    role="control"
                    color={revealed ? colors.accent.primary : colors.text.tertiary}
                />
            </TouchableOpacity>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        container: {
            minHeight: componentSizes.touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            paddingHorizontal: spacing.base,
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.tertiary,
        },
        input: {
            flex: 1,
            ...inputCentered(typography.fontSize.base),
            fontFamily: typography.fontFamily.body,
            color: colors.text.primary,
        },
    })
);
