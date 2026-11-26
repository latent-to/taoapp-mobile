/**
 * The one switch, drawn from the theme's `toggle` tokens.
 *
 * Not the native Switch: iOS resets a UISwitch's thumb tint on an appearance change, and
 * React Native's recycled switch views never apply it again — one sheet showed dark and
 * white thumbs side by side. Without `onValueChange` it is only a picture of the state,
 * and the row around it owns the tap and the accessibility role.
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** The iOS 26 switch's own geometry, so the drawn one sits where the native one did. */
const TRACK_WIDTH = 63;
/** The switch's width, for a row that states its value where a switch would stand. */
export const SWITCH_WIDTH = TRACK_WIDTH;
const TRACK_HEIGHT = 28;
const THUMB_WIDTH = 37;
const INSET = 2;
const TRAVEL = TRACK_WIDTH - THUMB_WIDTH - INSET * 2;
const SLIDE_MS = 180;

interface AppSwitchProps {
    value: boolean;
    disabled?: boolean;
    /** Makes the switch its own control; left out, the enclosing row is. */
    onValueChange?: (value: boolean) => void;
    accessibilityLabel?: string;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}

export function AppSwitch({
    value,
    disabled = false,
    onValueChange,
    accessibilityLabel,
    style,
    testID,
}: AppSwitchProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const progress = useRef(new Animated.Value(value ? 1 : 0)).current;
    const reducedMotion = useReducedMotion();

    useEffect(() => {
        if (reducedMotion) {
            progress.setValue(value ? 1 : 0);
            return;
        }
        Animated.timing(progress, {
            toValue: value ? 1 : 0,
            duration: SLIDE_MS,
            useNativeDriver: false,
        }).start();
    }, [value, progress, reducedMotion]);

    const track = (
        <Animated.View
            style={[
                s.track,
                {
                    // Muted by surface, never by transparency; the thumb still tells the state.
                    backgroundColor: disabled
                        ? colors.toggle.trackDisabled
                        : progress.interpolate({
                              inputRange: [0, 1],
                              outputRange: [colors.toggle.trackOff, colors.toggle.trackOn],
                          }),
                },
            ]}
        >
            <Animated.View
                style={[
                    s.thumb,
                    {
                        transform: [
                            {
                                translateX: progress.interpolate({
                                    inputRange: [0, 1],
                                    outputRange: [0, TRAVEL],
                                }),
                            },
                        ],
                    },
                ]}
            />
        </Animated.View>
    );

    if (!onValueChange) {
        return (
            <Animated.View
                pointerEvents="none"
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                style={style}
                testID={testID}
            >
                {track}
            </Animated.View>
        );
    }
    return (
        <Pressable
            onPress={() => onValueChange(!value)}
            disabled={disabled}
            accessibilityRole="switch"
            accessibilityLabel={accessibilityLabel}
            accessibilityState={{ checked: value, disabled }}
            style={style}
            testID={testID}
        >
            {track}
        </Pressable>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        track: {
            width: TRACK_WIDTH,
            height: TRACK_HEIGHT,
            borderRadius: TRACK_HEIGHT / 2,
            padding: INSET,
        },
        thumb: {
            width: THUMB_WIDTH,
            height: TRACK_HEIGHT - INSET * 2,
            borderRadius: (TRACK_HEIGHT - INSET * 2) / 2,
            backgroundColor: colors.toggle.thumb,
        },
    })
);
