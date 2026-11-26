import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
    cancelAnimation,
    Easing,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withRepeat,
    withTiming,
} from 'react-native-reanimated';
import { typography, useTheme } from '@/src/theme';

interface OrbitSpinnerProps {
    size?: number;
}

export function OrbitSpinner({ size = 80 }: OrbitSpinnerProps) {
    const { colors } = useTheme();
    const reducedMotion = useReducedMotion();
    const rotation = useSharedValue(0);
    const dotSize = Math.round(size * 0.1);
    const dotOffset = size / 2 - dotSize / 2;

    useEffect(() => {
        if (reducedMotion) {
            cancelAnimation(rotation);
            rotation.value = 0;
            return () => cancelAnimation(rotation);
        }

        rotation.value = 0;
        rotation.value = withRepeat(
            withTiming(360, { duration: 4000, easing: Easing.linear }),
            -1,
            false
        );
        return () => cancelAnimation(rotation);
    }, [reducedMotion, rotation]);

    const orbitStyle = useAnimatedStyle(() => ({
        transform: [{ rotate: `${rotation.value}deg` }],
    }));

    return (
        <View
            style={{ width: size, height: size }}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Loading"
        >
            <Animated.View
                style={[
                    styles.orbit,
                    {
                        width: size,
                        height: size,
                        borderRadius: size / 2,
                        borderColor: colors.border.medium,
                    },
                    orbitStyle,
                ]}
            >
                <View
                    style={[
                        styles.dot,
                        {
                            width: dotSize,
                            height: dotSize,
                            borderRadius: dotSize / 2,
                            backgroundColor: colors.accent.primary,
                            top: -dotSize / 2,
                            left: dotOffset,
                        },
                    ]}
                />
                <View
                    style={[
                        styles.dot,
                        {
                            width: dotSize,
                            height: dotSize,
                            borderRadius: dotSize / 2,
                            backgroundColor: colors.accent.primary,
                            bottom: -dotSize / 2,
                            left: dotOffset,
                        },
                    ]}
                />
                <View
                    style={[
                        styles.dot,
                        {
                            width: dotSize,
                            height: dotSize,
                            borderRadius: dotSize / 2,
                            backgroundColor: colors.accent.primary,
                            top: dotOffset,
                            right: -dotSize / 2,
                        },
                    ]}
                />
            </Animated.View>
            <View style={styles.tauContainer} pointerEvents="none">
                <Text
                    style={[
                        styles.tau,
                        {
                            fontSize: Math.round(size * 0.28),
                            color: colors.accent.primary,
                        },
                    ]}
                >
                    τ
                </Text>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    orbit: {
        position: 'absolute',
        top: 0,
        left: 0,
        borderWidth: 1,
        borderStyle: 'dashed',
    },
    dot: {
        position: 'absolute',
    },
    tauContainer: {
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
    tau: {
        fontFamily: typography.fontFamily.semiBold,
    },
});
