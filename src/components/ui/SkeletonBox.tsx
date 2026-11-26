import React, { useEffect } from 'react';
import { StyleSheet, ViewStyle } from 'react-native';
import Animated, {
    cancelAnimation,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withRepeat,
    withTiming,
    Easing,
} from 'react-native-reanimated';
import { useTheme, borderRadius as br } from '@/src/theme';

interface SkeletonBoxProps {
    width: number | `${number}%`;
    height: number;
    borderRadius?: number;
    style?: ViewStyle;
}

export function SkeletonBox({ width, height, borderRadius = br.base, style }: SkeletonBoxProps) {
    const { colors } = useTheme();
    const reducedMotion = useReducedMotion();
    // Visible either way. Without motion the block holds a settled opacity rather than
    // disappearing — an empty space where data is loading reads as "there is nothing
    // here", which is the opposite of what a skeleton is for.
    const opacity = useSharedValue(reducedMotion ? 0.7 : 0.4);

    useEffect(() => {
        if (reducedMotion) {
            opacity.value = 0.7;
            return;
        }
        // From the floor, not from wherever a reduce-motion flip left it — a yoyo
        // starting at 0.7 would shimmer in the barely-visible 0.7–1 band forever.
        opacity.value = 0.4;
        opacity.value = withRepeat(
            withTiming(1, { duration: 800, easing: Easing.inOut(Easing.ease) }),
            -1,
            true
        );
        // An endless repeat outlives its component unless it is cancelled, and there are
        // dozens of these on a loading screen.
        return () => cancelAnimation(opacity);
    }, [opacity, reducedMotion]);

    const animatedStyle = useAnimatedStyle(() => ({
        opacity: opacity.value,
    }));

    return (
        <Animated.View
            style={[
                styles.box,
                { width, height, borderRadius, backgroundColor: colors.background.tertiary },
                animatedStyle,
                style,
            ]}
        />
    );
}

/**
 * What a trailing amount shows while the chain is still answering — one footprint for
 * every list whose rows end in a figure. Sized to a typical balance ("0.0000 τ"), so
 * the column does not jump when the number lands; an empty slot reads as "no balance",
 * which is the opposite of "not read yet".
 */
export function BalanceSkeleton({ style }: { style?: ViewStyle }) {
    return <SkeletonBox width={64} height={14} borderRadius={br.sm} style={style} />;
}

const styles = StyleSheet.create({
    box: {
        overflow: 'hidden',
    },
});
