import React from 'react';
import { TouchableOpacity, Text, View, StyleSheet, ViewStyle, TextStyle } from 'react-native';
import {
    spacing,
    textStyles,
    typography,
    useTheme,
    ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';

interface SecondaryButtonProps {
    label: string;
    isActive?: boolean;
    onPress: () => void;
    style?: ViewStyle;
    textStyle?: TextStyle;
}

export function SecondaryButton({
    label,
    isActive = false,
    onPress,
    style,
    textStyle,
}: SecondaryButtonProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    return (
        <TouchableOpacity
            style={[
                styles(colors, layout).button,
                isActive && styles(colors, layout).buttonActive,
                style,
            ]}
            onPress={onPress}
            activeOpacity={0.7}
            accessibilityLabel={label}
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
            testID={`time-range-${label.toLowerCase()}`}
        >
            <Text
                style={[
                    styles(colors, layout).text,
                    isActive && styles(colors, layout).textActive,
                    textStyle,
                ]}
            >
                {label}
            </Text>
        </TouchableOpacity>
    );
}

interface SecondaryButtonGroupProps {
    buttons: Array<{ label: string; value: string }>;
    activeValue: string;
    onValueChange: (value: string) => void;
    containerStyle?: ViewStyle;
    buttonStyle?: ViewStyle;
}

export function SecondaryButtonGroup({
    buttons,
    activeValue,
    onValueChange,
    containerStyle,
    buttonStyle,
}: SecondaryButtonGroupProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();

    return (
        <View style={[styles(colors, layout).group, containerStyle]}>
            {buttons.map(button => (
                <SecondaryButton
                    key={button.value}
                    label={button.label}
                    isActive={activeValue === button.value}
                    onPress={() => onValueChange(button.value)}
                    style={buttonStyle}
                />
            ))}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        button: {
            flex: 1,
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.xs,
            borderRadius: layout.radius.control,
            alignItems: 'center',
            backgroundColor: 'transparent',
        },
        buttonActive: {
            backgroundColor: colors.accent.primary,
        },
        text: {
            ...textStyles(colors).label,
            color: colors.text.tertiary,
        },
        textActive: {
            color: colors.background.primary,
        },
        group: {
            flexDirection: 'row',
            gap: spacing.xs,
        },
    })
);
