/**
 * The app's text input: the system TextInput with the keyboard dressed in one place.
 * `keyboardAppearance` comes from the theme — the prop type forbids a caller from
 * setting it, so a light keyboard can never rise under the dark theme on one screen
 * while another got it right. The QuickType strip is silenced here too (the product's
 * call: no suggestion bar anywhere); `secret` is the one named exception — fields
 * opting in leave the content type unset so the iOS AutoFill strip may
 * still appear. A guardrail test keeps raw <TextInput> out of the rest of the tree.
 */
import React from 'react';
import { TextInput, type TextInputInstance, type TextInputProps } from 'react-native';
import { noSuggestions, secretKeyboard } from '@/src/components/ui/KeyboardDoneBar';
import { useTheme } from '@/src/theme';

export const AppTextInput = React.forwardRef<
    TextInputInstance,
    Omit<TextInputProps, 'keyboardAppearance'> & { secret?: boolean }
>(function AppTextInput({ secret = false, ...props }, ref) {
    const { themeMode } = useTheme();
    return (
        <TextInput
            ref={ref}
            {...(secret ? secretKeyboard : noSuggestions)}
            {...props}
            keyboardAppearance={themeMode}
        />
    );
});
