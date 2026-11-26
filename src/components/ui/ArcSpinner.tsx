/**
 * The extension's spinner, drawn natively: a quiet full ring with a bright quarter-arc
 * riding it, one turn every 0.8 s. One drawing for every transaction status the app
 * shows, so a swap looks the same in motion here and in the browser.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import { alpha, useTheme } from '@/src/theme';

export function ArcSpinner({
    size = 16,
    color,
    trackColor,
}: {
    size?: number;
    /** The arc's ink; the track takes a soft tint of it unless named. */
    color?: string;
    trackColor?: string;
}) {
    const { colors } = useTheme();
    const arc = color ?? colors.accent.primary;
    const track = trackColor ?? arc + alpha.soft;
    const spin = useRef(new Animated.Value(0)).current;
    const reducedMotion = useReducedMotion();

    useEffect(() => {
        if (reducedMotion) {
            spin.setValue(0);
            return;
        }
        // A platform-owned loop: nothing wakes the JS thread.
        const animation = Animated.loop(
            Animated.timing(spin, {
                toValue: 1,
                duration: 800,
                easing: Easing.linear,
                useNativeDriver: true,
            })
        );
        animation.start();
        return () => {
            animation.stop();
            spin.setValue(0);
        };
    }, [spin, reducedMotion]);

    const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

    return (
        <Animated.View style={{ width: size, height: size, transform: [{ rotate }] }}>
            <Svg width={size} height={size} viewBox="0 0 24 24">
                <Circle cx={12} cy={12} r={10} fill="none" stroke={track} strokeWidth={3} />
                <Path
                    d="M12 2a10 10 0 0 1 10 10"
                    fill="none"
                    stroke={arc}
                    strokeWidth={3}
                    strokeLinecap="round"
                />
            </Svg>
        </Animated.View>
    );
}
