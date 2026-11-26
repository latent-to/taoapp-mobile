/**
 * A command in a row: the app's tint capsule (control species — commands are tint
 * capsules), the swap's MAX chip in its own words. Disabled, it is muted with surface, not
 * transparency, so the capsule keeps its shape and nothing moves when it comes back.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { commandDress, spacing, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import { variantColors } from '@/src/components/ui/AppButton';

export function CommandCapsule({
    label,
    enabled,
    accessibilityLabel,
    testID,
    onPress,
    tone = 'command',
}: {
    label: string;
    enabled: boolean;
    accessibilityLabel: string;
    testID: string;
    onPress: () => void;
    /** `danger` for a command that removes something: the app's danger fill and its ink. */
    tone?: 'command' | 'danger';
}) {
    const { colors } = useTheme();
    const s = styles(colors, useModeLayout());
    return (
        <TouchableOpacity
            style={[
                s.capsule,
                enabled
                    ? tone === 'danger'
                        ? s.dangerFill
                        : commandDress(colors).fill
                    : s.capsuleDisabled,
            ]}
            disabled={!enabled}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ disabled: !enabled }}
            // The capsule reads at about 26pt; the finger gets the 44pt the HIG asks for.
            hitSlop={{ top: spacing.md, bottom: spacing.md, left: spacing.sm, right: spacing.sm }}
            testID={testID}
        >
            <Text
                style={[
                    commandDress(colors).label,
                    enabled && tone === 'danger' && s.dangerLabel,
                    !enabled && s.capsuleTextDisabled,
                ]}
                numberOfLines={1}
            >
                {label}
            </Text>
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        capsule: {
            paddingHorizontal: spacing.md,
            paddingVertical: spacing.xs,
            borderRadius: layout.radius.pill,
        },
        capsuleDisabled: {
            backgroundColor: colors.background.tertiary,
        },
        capsuleTextDisabled: {
            color: colors.text.tertiary,
        },
        // The danger button's measured pair, decided once in `AppButton`.
        dangerFill: { backgroundColor: variantColors(colors, 'danger').background },
        dangerLabel: { color: variantColors(colors, 'danger').ink },
    })
);
