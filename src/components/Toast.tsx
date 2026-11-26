import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, PanResponder } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { Icon, type IconName } from '@/src/components/icons';
import { LoadingSpinner } from '@/src/components/LoadingSpinner';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
    ColorPalette,
    componentSizes,
    iconSizes,
    pressedOpacity,
    spacing,
    textStyles,
    useTheme,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { memoStyles } from '@/src/theme/styles-cache';
import { useAppWindowLayout } from '@/src/hooks/useWindowLayout';
import { clearOfSideInsets } from '@/src/theme/window-layout';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastProps {
    visible: boolean;
    message: string;
    type?: ToastType;
    /** When true, shows a spinner and does not auto-dismiss until replaced or hidden. */
    loading?: boolean;
    duration?: number;
    /** Provider-owned deadline: a toast drawn again keeps the time it was given. */
    expiresAt?: number | null;
    position?: 'top' | 'bottom';
    onHide: () => void;
    /**
     * Where a tap takes the user — a transaction's Activity row. Given, the toast wears the
     * open chevron at its end, as every row that opens something does; a tap that was taken
     * up (true) hides it, a swipe still only hides it.
     */
    onOpen?: () => boolean;
}

const ICON_MAP: Record<ToastType, IconName> = {
    success: 'success',
    error: 'failure',
    info: 'info',
};

const SWIPE_THRESHOLD = 50;
/** A finger that moved no further than this between down and up tapped. */
const TAP_SLOP = 5;

export function Toast({
    visible,
    message,
    type = 'success',
    loading = false,
    duration = 2500,
    expiresAt,
    position = 'top',
    onHide,
    onOpen,
}: ToastProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const insets = useSafeAreaInsets();
    const translateY = useRef(new Animated.Value(position === 'top' ? -100 : 100)).current;
    const translateX = useRef(new Animated.Value(0)).current;
    const opacity = useRef(new Animated.Value(0)).current;
    // Read through a ref by the one-time pan responder: a fold changes how far a swipe
    // carries the toast off the window.
    const windowWidthRef = useRef(0);
    // The app's window, whatever pane raised the toast; clear of a side inset (a Duo's rail).
    const windowLayout = useAppWindowLayout();
    windowWidthRef.current = windowLayout.width;
    const timerRef = useRef<NodeJS.Timeout | null>(null);
    // Use a ref to track current position for panResponder callbacks
    const positionRef = useRef(position);
    positionRef.current = position;
    // Module-level constant under the hood: safe to capture in the one-time panResponder.
    const reducedMotion = useReducedMotion();
    // Read by the one-time panResponder; a toast keeps its props for its life (keyed by id).
    const onOpenRef = useRef(onOpen);
    onOpenRef.current = onOpen;
    const [pressed, setPressed] = useState(false);

    const hideToast = () => {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        const currentPosition = positionRef.current;
        if (reducedMotion) {
            // Straight to the end state: hidden, reset, reported.
            translateY.setValue(currentPosition === 'top' ? -100 : 100);
            opacity.setValue(0);
            translateX.setValue(0);
            onHide();
            return;
        }
        Animated.parallel([
            Animated.timing(translateY, {
                toValue: currentPosition === 'top' ? -100 : 100,
                duration: 200,
                useNativeDriver: true,
            }),
            Animated.timing(opacity, {
                toValue: 0,
                duration: 200,
                useNativeDriver: true,
            }),
        ]).start(() => {
            translateX.setValue(0);
            onHide();
        });
    };

    const open = () => {
        // Hidden only once the way there is asked for: a tap that went nowhere leaves it.
        if (onOpenRef.current?.()) hideToast();
    };

    const springBack = () => {
        if (reducedMotion) {
            translateX.setValue(0);
            translateY.setValue(0);
            return;
        }
        Animated.parallel([
            Animated.spring(translateX, {
                toValue: 0,
                useNativeDriver: true,
                tension: 100,
                friction: 10,
            }),
            Animated.spring(translateY, {
                toValue: 0,
                useNativeDriver: true,
                tension: 100,
                friction: 10,
            }),
        ]).start();
    };

    const panResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: (_, gestureState) => {
                return Math.abs(gestureState.dx) > TAP_SLOP || Math.abs(gestureState.dy) > TAP_SLOP;
            },
            onPanResponderGrant: () => {
                if (onOpenRef.current) setPressed(true);
            },
            // Taken away mid-gesture (a system gesture, a scroll): back where it stood, unpressed.
            onPanResponderTerminate: () => {
                setPressed(false);
                springBack();
            },
            onPanResponderMove: (_, gestureState) => {
                // A finger that wandered is dragging, not pressing.
                if (Math.abs(gestureState.dx) > TAP_SLOP || Math.abs(gestureState.dy) > TAP_SLOP)
                    setPressed(false);
                // Allow horizontal and vertical dragging
                translateX.setValue(gestureState.dx);
                const currentPosition = positionRef.current;
                if (currentPosition === 'top' && gestureState.dy < 0) {
                    translateY.setValue(gestureState.dy);
                } else if (currentPosition === 'bottom' && gestureState.dy > 0) {
                    translateY.setValue(gestureState.dy);
                }
            },
            onPanResponderRelease: (_, gestureState) => {
                setPressed(false);
                if (
                    Math.abs(gestureState.dx) <= TAP_SLOP &&
                    Math.abs(gestureState.dy) <= TAP_SLOP &&
                    onOpenRef.current
                ) {
                    open();
                    return;
                }
                const currentPosition = positionRef.current;
                const shouldDismissHorizontal = Math.abs(gestureState.dx) > SWIPE_THRESHOLD;
                const shouldDismissVertical =
                    (currentPosition === 'top' && gestureState.dy < -SWIPE_THRESHOLD) ||
                    (currentPosition === 'bottom' && gestureState.dy > SWIPE_THRESHOLD);

                if (shouldDismissHorizontal || shouldDismissVertical) {
                    if (reducedMotion) {
                        // The finger may drag (direct manipulation); the release jumps.
                        translateX.setValue(0);
                        translateY.setValue(currentPosition === 'top' ? -100 : 100);
                        opacity.setValue(0);
                        onHide();
                        return;
                    }
                    // Animate out in swipe direction
                    Animated.parallel([
                        Animated.timing(translateX, {
                            toValue:
                                gestureState.dx > 0
                                    ? windowWidthRef.current
                                    : -windowWidthRef.current,
                            duration: 150,
                            useNativeDriver: true,
                        }),
                        Animated.timing(opacity, {
                            toValue: 0,
                            duration: 150,
                            useNativeDriver: true,
                        }),
                    ]).start(() => {
                        translateX.setValue(0);
                        translateY.setValue(currentPosition === 'top' ? -100 : 100);
                        onHide();
                    });
                } else {
                    springBack();
                }
            },
        })
    ).current;

    useEffect(() => {
        if (visible) {
            // Clear any existing timer when a new toast is shown
            if (timerRef.current) {
                clearTimeout(timerRef.current);
                timerRef.current = null;
            }

            // Reset position
            translateX.setValue(0);
            translateY.setValue(position === 'top' ? -100 : 100);

            if (reducedMotion) {
                translateY.setValue(0);
                opacity.setValue(1);
            } else {
                // Animate in
                Animated.parallel([
                    Animated.spring(translateY, {
                        toValue: 0,
                        useNativeDriver: true,
                        tension: 80,
                        friction: 10,
                    }),
                    Animated.timing(opacity, {
                        toValue: 1,
                        duration: 200,
                        useNativeDriver: true,
                    }),
                ]).start();
            }

            // Loading toasts stay until the next toast or manual dismiss
            if (!loading && duration > 0) {
                const remaining =
                    expiresAt == null ? duration : Math.max(0, expiresAt - Date.now());
                timerRef.current = setTimeout(() => {
                    hideToast();
                }, remaining);
            }

            return () => {
                if (timerRef.current) {
                    clearTimeout(timerRef.current);
                    timerRef.current = null;
                }
            };
        }
    }, [visible, message, loading, duration, expiresAt]);

    if (!visible) return null;

    const iconColor = loading || type === 'info' ? colors.accent.subtle : colors.status[type];
    const iconName = ICON_MAP[type];
    const s = styles(colors, layout);
    const opens = onOpen !== undefined;

    return (
        <View
            style={[
                s.wrapper,
                clearOfSideInsets(windowLayout.sideInsets),
                position === 'top'
                    ? { top: insets.top + spacing.sm }
                    : { bottom: insets.bottom + spacing.xxxl },
                pressed && s.pressed,
            ]}
            pointerEvents="box-none"
            testID="toast-wrapper"
        >
            <Animated.View
                {...panResponder.panHandlers}
                style={[
                    s.container,
                    {
                        transform: [{ translateY }, { translateX }],
                        opacity,
                    },
                    opens && s.opens,
                    // No wider than the column on a window with room.
                    !windowLayout.phone && {
                        maxWidth: windowLayout.columnContentWidth,
                    },
                ]}
                testID={loading ? 'toast-loading' : `toast-${type}`}
                accessibilityLabel={
                    loading ? `Loading: ${message}` : `${type} notification: ${message}`
                }
                accessibilityLiveRegion="polite"
                // A toast that opens something is a button: VoiceOver's and TalkBack's
                // double tap reach it here, never through the finger's pan.
                {...(opens
                    ? {
                          accessible: true,
                          accessibilityRole: 'button' as const,
                          accessibilityHint: 'Opens Activity',
                          accessibilityActions: [{ name: 'activate' }],
                          onAccessibilityAction: (event: {
                              nativeEvent: { actionName: string };
                          }) => {
                              if (event.nativeEvent.actionName === 'activate') open();
                          },
                      }
                    : { accessibilityRole: 'alert' as const })}
            >
                {loading ? (
                    <LoadingSpinner size={iconSizes.control} color={iconColor} />
                ) : (
                    <Icon name={iconName} role="control" color={iconColor} />
                )}
                <Text style={s.message} testID="toast-message">
                    {message}
                </Text>
                {opens && <Icon name="open" role="control" color={colors.text.tertiary} />}
            </Animated.View>
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        wrapper: {
            position: 'absolute',
            left: 0,
            right: 0,
            alignItems: 'center',
            zIndex: 9999,
        },
        container: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            maxWidth: '90%',
            paddingVertical: spacing.sm + 2,
            paddingHorizontal: spacing.lg,
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.elevated,
            borderWidth: 1,
            borderColor: colors.separator.line,
            gap: spacing.sm,
        },
        // A toast that opens something is a control: never shorter than a finger.
        opens: { minHeight: componentSizes.touchTarget },
        pressed: { opacity: pressedOpacity },
        message: {
            ...textStyles(colors).label,
            color: colors.text.primary,
            flexShrink: 1,
        },
    })
);
