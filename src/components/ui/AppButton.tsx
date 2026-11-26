/**
 * The one button for text-labeled actions: fills, ink and the disabled look are decided
 * here, once.
 *
 * Two rules it enforces:
 *
 * - `disabled` means *the form is not ready* — never *the account lacks a capability*.
 *   A capability gap keeps its entry point live and is explained by the destination
 *   (the swap form offers "Switch account"; the send page states its reason).
 * - Muting is done with surface, not transparency: a disabled button keeps its shape
 *   and sits one rung down the ladder, with tertiary ink. Opacity-disabling is banned
 *   and pinned by `control-state-safety.test.ts`.
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, type ViewStyle } from 'react-native';
import { Icon, type IconName } from '@/src/components/icons';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    componentSizes,
    spacing,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

export type AppButtonVariant = 'accent' | 'neutral' | 'buy' | 'sell' | 'danger' | 'plain';

interface AppButtonProps {
    label: string;
    onPress: () => void;
    variant: AppButtonVariant;
    /**
     * Form-invalid semantics ONLY. Capability gating never sets this.
     *
     * The muted fill is `background.tertiary` — the same rung the `neutral` variant
     * stands on — so neither reads as a shape on a tertiary surface. Every host today
     * sits on primary or secondary; put one on tertiary and it needs its own ground.
     */
    disabled?: boolean;
    icon?: IconName;
    testID?: string;
    accessibilityLabel?: string;
    /** Layout only — flex and margins. Colors always come from the variant. */
    style?: ViewStyle;
}

/**
 * What each variant paints.
 *
 * Buy and sell are one treatment in both themes: the solid fill from `action`, white
 * ink on top. A tinted wash with the status colour as ink reads as switched off.
 *
 * Neutral sits on `tertiary`, not `secondary`: dark sheets are `elevated`, which IS
 * the secondary colour, and a secondary button would vanish there. Tertiary is
 * separable on every rung of the ladder (pinned in status-contrast).
 */
export function variantColors(colors: ColorPalette, variant: AppButtonVariant) {
    switch (variant) {
        case 'accent':
            return { background: colors.accent.primary, ink: colors.accent.on };
        case 'neutral':
            return { background: colors.background.tertiary, ink: colors.text.primary };
        case 'buy':
            return { background: colors.action.buy, ink: colors.action.label };
        case 'sell':
            return { background: colors.action.sell, ink: colors.action.label };
        case 'plain':
            // Words alone — a Cancel beside the one filled button, so the two never read alike.
            return { background: 'transparent', ink: colors.text.primary };
        case 'danger':
            // The action palette's red fill is contrast-pinned for white text in
            // both themes. Destructive controls share that measured pair without
            // pretending an error-status ink is a button surface.
            return { background: colors.action.sell, ink: colors.action.label };
    }
}

export function AppButton({
    label,
    onPress,
    variant,
    disabled = false,
    icon,
    testID,
    accessibilityLabel,
    style,
}: AppButtonProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    // Muted by surface, never opacity; a plain button has no surface, so only its ink goes quiet.
    const painted = disabled
        ? {
              background: variant === 'plain' ? 'transparent' : colors.background.tertiary,
              ink: colors.text.tertiary,
          }
        : variantColors(colors, variant);

    return (
        <TouchableOpacity
            style={[s.button, { backgroundColor: painted.background }, style]}
            onPress={onPress}
            disabled={disabled}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel ?? label}
            accessibilityState={{ disabled }}
            testID={testID}
        >
            {icon && <Icon name={icon} role="control" color={painted.ink} />}
            <Text style={[s.label, { color: painted.ink }]}>{label}</Text>
        </TouchableOpacity>
    );
}

const styles = memoStyles((_colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        button: {
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
            paddingHorizontal: spacing.lg,
        },
        label: {
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.base,
        },
    })
);
