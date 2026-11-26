/** One settings button, with the current slippage shown when applicable. */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import Animated, {
    Easing,
    FadeIn,
    FadeOut,
    LinearTransition,
    ReduceMotion,
} from 'react-native-reanimated';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import {
    alpha,
    chromeLabelProps,
    componentSizes,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

const AnimatedTouchableOpacity = Animated.createAnimatedComponent(TouchableOpacity);

// The card, its icon and the neighbouring details resize together on the UI thread.
export const SWAP_DETAILS_TRANSITION = LinearTransition.duration(220)
    .easing(Easing.out(Easing.cubic))
    .reduceMotion(ReduceMotion.System);
const LABEL_ENTER = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const LABEL_EXIT = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

export function SwapGearButton({
    open,
    slippagePercent,
    onToggle,
    testID,
}: {
    /** The settings are showing; the card wears the accent. */
    open: boolean;
    /** Absent when the route has no slippage protection. Display only. */
    slippagePercent?: number;
    onToggle: () => void;
    testID: string;
}) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    return (
        <AnimatedTouchableOpacity
            layout={SWAP_DETAILS_TRANSITION}
            style={[s.card, open && s.cardOpen]}
            onPress={onToggle}
            accessible
            accessibilityRole="button"
            accessibilityLabel="Swap settings"
            accessibilityValue={
                slippagePercent !== undefined ? { text: `Slippage ${slippagePercent}%` } : undefined
            }
            accessibilityState={{ expanded: open }}
            testID={testID}
        >
            {slippagePercent !== undefined && (
                <Animated.View
                    entering={LABEL_ENTER}
                    exiting={LABEL_EXIT}
                    style={s.slippage}
                    pointerEvents="none"
                >
                    <Text style={s.label} {...chromeLabelProps} testID="swap-slippage-label">
                        {`Slippage ${slippagePercent}%`}
                    </Text>
                </Animated.View>
            )}
            <Animated.View layout={SWAP_DETAILS_TRANSITION} style={s.icon} pointerEvents="none">
                <Icon
                    name="swap-settings"
                    role="control"
                    color={open ? colors.accent.primary : colors.text.secondary}
                />
            </Animated.View>
        </AnimatedTouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        card: {
            flexDirection: 'row',
            minHeight: componentSizes.touchTarget,
            borderRadius: layout.radius.card,
            backgroundColor: colors.background.chosen,
            overflow: 'hidden',
        },
        cardOpen: {
            backgroundColor: colors.accent.primary + alpha.tint,
        },
        slippage: {
            justifyContent: 'center',
            paddingLeft: spacing.md,
        },
        label: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
        },
        icon: {
            width: componentSizes.touchTarget,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
    })
);
