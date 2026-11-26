import {
    componentSizes,
    inputCentered,
    spacing,
    textStyles,
    typography,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';

/**
 * The form chrome the account forms share — Create account, Import account, Backup export:
 * the field with its centered input, the primary button with its busy and disabled looks,
 * and the error line. One source; a screen spreads these into its own `StyleSheet.create`
 * and adds only what is its own.
 */
export function accountFormStyles(colors: ColorPalette, layout: ModeLayout) {
    return {
        flex: { flex: 1 },
        field: { gap: spacing.sm },
        input: {
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            paddingHorizontal: spacing.base,
            ...textStyles(colors).body,
            ...inputCentered(typography.fontSize.base),
            color: colors.text.primary,
        },
        primaryButton: {
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            backgroundColor: colors.accent.primary,
            alignItems: 'center',
            justifyContent: 'center',
        },
        primaryButtonText: {
            ...textStyles(colors).body,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.background.primary,
        },
        busyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        disabled: { backgroundColor: colors.background.tertiary },
        disabledText: { color: colors.text.tertiary },
        error: {
            ...textStyles(colors).caption,
            color: colors.status.error,
        },
    } as const;
}
