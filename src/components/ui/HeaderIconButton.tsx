import React from 'react';
import { StyleSheet, Text, TouchableOpacity, type ViewProps } from 'react-native';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    chromeMaxFontMultiplier,
    componentSizes,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon, type IconName } from '@/src/components/icons';

export interface HeaderIconButtonProps {
    /** The icon; `glyph` takes over for a sign that is a letter (τ, $). */
    icon?: IconName;
    /** A text glyph (τ, $) drawn in the system face, sized to sit level with the icons. */
    glyph?: string;
    active?: boolean;
    disabled?: boolean;
    onPress: () => void;
    label: string;
    hint?: string;
    testID?: string;
    /** Lands on the icon element itself — for flows that assert which state is drawn. */
    iconTestID?: string;
    onLayout?: ViewProps['onLayout'];
}

/**
 * The header icon button, in the one style every screen top-right corner wears: a bare
 * 44pt square — no plate. ON is the accent, and an icon that has a selected state fills its
 * own part (the star, the bell, a filter's heads); nothing appears under it.
 */
export function HeaderIconButton({
    icon,
    glyph,
    active,
    disabled,
    onPress,
    label,
    hint,
    testID,
    iconTestID,
    onLayout,
}: HeaderIconButtonProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);

    return (
        <TouchableOpacity
            testID={testID}
            onLayout={onLayout}
            style={s.iconButton}
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={hint}
            accessibilityState={{
                selected: active === true,
                disabled: disabled === true,
            }}
        >
            {/* Kept its place but not answering: tertiary ink, never opacity — the
             * same dress the keypad's disabled keys wear. */}
            {glyph !== undefined ? (
                <Text
                    style={[
                        s.glyph,
                        glyph === 'τ' && s.glyphTau,
                        [...glyph].length > 2 && s.glyphLettered,
                        active && s.glyphActive,
                        disabled && s.glyphDisabled,
                    ]}
                    maxFontSizeMultiplier={chromeMaxFontMultiplier}
                    numberOfLines={1}
                >
                    {glyph}
                </Text>
            ) : icon !== undefined ? (
                <Icon
                    name={icon}
                    role="control"
                    selected={active === true}
                    color={
                        disabled
                            ? colors.text.tertiary
                            : active
                              ? colors.accent.primary
                              : colors.text.secondary
                    }
                    testID={iconTestID}
                />
            ) : null}
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        iconButton: {
            width: componentSizes.touchTarget,
            height: componentSizes.touchTarget,
            borderRadius: layout.radius.control,
            alignItems: 'center',
            justifyContent: 'center',
        },
        /** The currency glyph, sized and weighted to sit level with the 20px icons. */
        glyph: {
            fontSize: typography.fontSize.xl,
            /* The system face, deliberately — the one renderer guaranteed to carry a
             * proper Greek tau in a light cut. Onest draws U+03C4 as a bare T outside
             * the regular weight, and the mono face sets it heavier than the icons. */
            fontWeight: '300',
            color: colors.text.secondary,
        },
        /**
         * A three-letter sign (CA$, KWD) sits a step down, on one line: at the icon size it
         * would spill out of the square. Two letters (kr, A$) still fit and keep the glyph
         * size. A small label needs a regular cut — the light one goes thin at this size.
         */
        glyphLettered: {
            fontSize: typography.fontSize.sm,
            // The named face pins its own file; the system face's light weight above no
            // longer applies.
            fontFamily: typography.fontFamily.body,
        },
        /** τ is all x-height — no ascender — so it gets its own step up. */
        glyphTau: {
            fontSize: typography.fontSize.xxxl - 2,
            lineHeight: typography.fontSize.xxxl - 2,
        },
        /** The glyph is text on the active tint: the accent the theme keeps for that. */
        glyphActive: {
            color: colors.accent.subtle,
        },
        glyphDisabled: {
            color: colors.text.tertiary,
        },
    })
);
