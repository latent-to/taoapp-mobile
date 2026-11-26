import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';
import Animated, {
    useSharedValue,
    useAnimatedStyle,
    useDerivedValue,
    useReducedMotion,
    withSpring,
    withTiming,
    interpolate,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { scheduleOnRN } from 'react-native-worklets';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { ArcSpinner } from '@/src/components/ui/ArcSpinner';
import {
    alpha,
    borderRadius,
    chromeLabelProps,
    ColorPalette,
    componentSizes,
    spacing,
    swipeTrackHeight,
    typography,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { SIGN_WORDS } from '@/src/lib/route-words';
import { Icon } from '@/src/components/icons';
import { useFontScale } from '@/src/hooks/useFontScale';

/**
 * Where the thumb arms: past this share of its travel, letting go confirms. It disarms
 * only below the lower mark, so a finger resting on the line does not flicker the check
 * — and letting go confirms exactly when it is armed, so what is shown is what happens.
 */
const ARM_AT = 0.85;
const DISARM_BELOW = 0.8;
/** How quickly the thumb's glyph and the track answer the thumb arming. */
const ARM_MS = 120;

function armFeedback() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}
function disarmFeedback() {
    void Haptics.selectionAsync();
}
const THUMB_SIZE = componentSizes.touchTarget;
const TRACK_PADDING = 2;

interface SwipeToConfirmProps {
    onConfirm: () => void;
    disabled?: boolean;
    /**
     * The trade cannot be signed for a moment, but the control keeps its live dress — for
     * a pause too short to be worth announcing, such as figures being redone under a ready
     * trade. `disabled` is for a block the reader should see.
     *
     * The gesture stays live through it: a control taken away under a finger already on it
     * is worse than one that answers at the end. It is read again when the finger lifts.
     */
    held?: boolean;
    /**
     * True while a finger is on the thumb. What is being confirmed must not be redone
     * underneath it, so the host holds its refreshes for as long as this is true.
     */
    onHoldChange?: (holding: boolean) => void;
    status: 'idle' | 'signing' | 'submitting';
    statusLabel?: string;
    /**
     * What the screen reader hears while the status is active, when the visible label
     * alone would not say whose flight this is — the held page hides the trade's cards
     * from VoiceOver, so the slider speaks for them: the trade, then the step.
     */
    statusAccessibilityLabel?: string;
    /**
     * What the gesture does, or why it cannot: one short line, never a sentence. A host takes
     * it — with the tone, the disabling and the press — from `useSigningSlider`, never decides
     * it itself, and that hook says its changes aloud. Defaults to signing.
     */
    slideLabel?: string;
    /** What letting go now will do, shown once the thumb is armed. Defaults to signing. */
    releaseLabel?: string;
    /** The label blocks the slide or names a failed attempt: it wears the error ink. */
    labelTone?: 'error';
    /**
     * Re-arms the control when it changes: the thumb springs home and a gesture already
     * in flight is voided, so what was reviewed before the change cannot be confirmed
     * after it. Pass something that changes with every new reviewed state.
     */
    resetToken?: string;
    /**
     * What a tap does while the control is blocked — for the one state whose remedy is
     * not on this form, such as switching off a watch-only account. The label names the
     * reason; the tap takes the reader to the fix, with no second control for it.
     */
    onBlockedPress?: () => void;
    /** Read to a screen reader after the label; say where `onBlockedPress` leads. */
    accessibilityHint?: string;
    /**
     * The change-route pen in the track's right 44 pt: its own
     * target beside the gesture. It fades out the moment a finger holds the thumb and fades
     * back when it lets go; while the status is active it is gone with the label.
     */
    trailingAction?: {
        onPress: () => void;
        accessibilityLabel: string;
        disabled?: boolean;
        testID?: string;
    };
    colors: ColorPalette;
    testID?: string;
}

export function SwipeToConfirm({
    onConfirm,
    disabled = false,
    held = false,
    onHoldChange,
    status,
    statusLabel,
    statusAccessibilityLabel,
    slideLabel = SIGN_WORDS.slide,
    releaseLabel = SIGN_WORDS.release,
    labelTone,
    resetToken,
    onBlockedPress,
    accessibilityHint,
    trailingAction,
    colors,
    testID,
}: SwipeToConfirmProps) {
    const [heldByFinger, setHeldByFinger] = useState(false);
    // The pen fades with the finger and comes back with it.
    const trailingSV = useSharedValue(1);
    const fontScale = useFontScale();
    const trackWidthSV = useSharedValue(1);
    const translateX = useSharedValue(0);
    const confirmed = useRef(false);
    const fillProgress = useSharedValue(0);
    // Bumped on every reset. A gesture remembers the generation it started under and a
    // mismatch voids it, so a finger already on the thumb cannot confirm across a reset.
    const armGenSV = useSharedValue(0);
    const gestureGenSV = useSharedValue(0);
    // 1 while letting go would confirm; everything that says so reads the eased copy.
    const armedSV = useSharedValue(0);
    const reducedMotion = useReducedMotion();
    const armProgress = useDerivedValue(() =>
        withTiming(armedSV.value, { duration: reducedMotion ? 0 : ARM_MS })
    );

    const isActive = status !== 'idle';

    // Without a word of the host's own, the status says the step it is on.

    const statusWord = status === 'submitting' ? 'Submitting…' : 'Signing…';

    // The worklets' own copy: a release decides on what is true at that moment, and a
    // gesture in flight cannot read React state. It follows after the commit, so the last
    // word is the render's own value, read again on this side before anything is signed.
    const blockedSV = useSharedValue(held);
    useEffect(() => {
        blockedSV.value = held;
    }, [held, blockedSV]);
    const heldNow = useRef(held);
    heldNow.current = held;

    const holdFeedback = useCallback(
        (holding: boolean) => {
            setHeldByFinger(holding);
            trailingSV.value = withTiming(holding ? 0 : 1, { duration: ARM_MS });
            onHoldChange?.(holding);
        },
        [onHoldChange, trailingSV]
    );
    const trailingStyle = useAnimatedStyle(() => ({ opacity: trailingSV.value }));

    const lastResetToken = useRef(resetToken);
    useEffect(() => {
        if (resetToken === lastResetToken.current) return;
        lastResetToken.current = resetToken;
        // Mid-submission the track is already filled and the gesture disabled; the
        // status effect below resets everything once the submission resolves.
        if (isActive) return;
        armGenSV.value = armGenSV.value + 1;
        confirmed.current = false;
        armedSV.value = 0;
        translateX.value = withSpring(0, { damping: 18, stiffness: 200 });
    }, [resetToken, isActive, armGenSV, armedSV, translateX]);

    useEffect(() => {
        if (isActive) {
            fillProgress.value = withTiming(1, { duration: 350 });
        } else {
            fillProgress.value = withTiming(0, { duration: 250 });
            confirmed.current = false;
            armedSV.value = 0;
            translateX.value = withTiming(0, { duration: 250 });
        }
    }, [isActive, fillProgress, armedSV, translateX]);

    const fireConfirm = useCallback(() => {
        if (confirmed.current) return;
        // Released in the frame the figures started being redone: not signed, and felt.
        if (heldNow.current) {
            armedSV.value = 0;
            translateX.value = withSpring(0, { damping: 18, stiffness: 200 });
            disarmFeedback();
            return;
        }
        confirmed.current = true;
        onConfirm();
    }, [onConfirm, armedSV, translateX]);

    const handleBlockedPress = useCallback(() => {
        onBlockedPress?.();
    }, [onBlockedPress]);

    // The same way out for assistive tech, dispatched by the framework itself: a screen
    // reader's double-tap arrives as the standard `activate` action, not as a touch, so
    // it must not depend on the gesture below ever seeing one.
    const blockedTapLive = disabled && !isActive && onBlockedPress !== undefined;
    // Ready, the same double-tap confirms: a screen reader cannot slide the thumb. It goes
    // through `fireConfirm`, so a hold or a second activation is refused exactly as a
    // second slide is.
    const confirmLive = !disabled && !isActive;
    const accessibilityActions = useMemo(
        () => (blockedTapLive || confirmLive ? [{ name: 'activate' as const }] : undefined),
        [blockedTapLive, confirmLive]
    );
    const handleAccessibilityAction = useCallback(
        (event: { nativeEvent: { actionName: string } }) => {
            if (event.nativeEvent.actionName !== 'activate') return;
            if (blockedTapLive) handleBlockedPress();
            else if (confirmLive) fireConfirm();
        },
        [blockedTapLive, confirmLive, handleBlockedPress, fireConfirm]
    );

    // Live only while the control is blocked and a way out was given: the pan owns every
    // other state, and a dead tap must not swallow the beginning of a slide.
    const blockedTap = Gesture.Tap()
        .enabled(blockedTapLive)
        .maxDistance(10)
        .onEnd(() => {
            'worklet';
            scheduleOnRN(handleBlockedPress);
        });

    const pan = Gesture.Pan()
        // `held` is deliberately not here: see the prop. Only a block the reader can see,
        // and a submission already on its way, take the gesture away.
        .enabled(!disabled && !isActive)
        .onBegin(() => {
            'worklet';
            gestureGenSV.value = armGenSV.value;
            armedSV.value = 0;
            scheduleOnRN(holdFeedback, true);
        })
        .onUpdate(e => {
            'worklet';
            if (gestureGenSV.value !== armGenSV.value) {
                translateX.value = 0;
                armedSV.value = 0;
                return;
            }
            const max = Math.max(1, trackWidthSV.value - THUMB_SIZE - TRACK_PADDING * 2);
            translateX.value = Math.max(0, Math.min(e.translationX, max));
            const travelled = translateX.value / max;
            if (armedSV.value === 0 && travelled >= ARM_AT) {
                armedSV.value = 1;
                scheduleOnRN(armFeedback);
            } else if (armedSV.value === 1 && travelled < DISARM_BELOW) {
                armedSV.value = 0;
                scheduleOnRN(disarmFeedback);
            }
        })
        // `success` is false when the gesture was cancelled rather than let go of — the
        // system took it for a back-swipe, a call arrived, the control went away under the
        // finger. None of those is a release, and none of them may sign.
        .onEnd((_event, success) => {
            'worklet';
            const armed = armedSV.value === 1;
            const voided = gestureGenSV.value !== armGenSV.value;
            const max = Math.max(1, trackWidthSV.value - THUMB_SIZE - TRACK_PADDING * 2);
            if (success && armed && !voided && !blockedSV.value) {
                translateX.value = withTiming(max, { duration: 100 });
                scheduleOnRN(fireConfirm);
            } else {
                // Felt, never silent: a thumb that was armed and did not sign has to say
                // so, or a trade that did not happen reads as a control that ignored it.
                if (armed) scheduleOnRN(disarmFeedback);
                armedSV.value = 0;
                translateX.value = withSpring(0, { damping: 18, stiffness: 200 });
            }
        })
        .onFinalize(() => {
            'worklet';
            scheduleOnRN(holdFeedback, false);
        });

    // A disabled track holds a sideways swipe, or the screen behind takes it for Back: the stack's
    // gesture wakes at 5 points, so this one has to wake first.
    const backGuard = Gesture.Pan()
        .enabled(disabled && !isActive)
        .activeOffsetX([-1, 1]);

    const thumbStyle = useAnimatedStyle(() => {
        'worklet';
        return {
            transform: [{ translateX: translateX.value }],
            opacity: interpolate(fillProgress.value, [0, 0.5], [1, 0], 'clamp'),
        };
    });

    const fillStyle = useAnimatedStyle(() => {
        'worklet';
        const trackW = trackWidthSV.value;
        const max = Math.max(1, trackW - THUMB_SIZE - TRACK_PADDING * 2);
        const swipeWidth = translateX.value + THUMB_SIZE + TRACK_PADDING * 2;
        const fullWidth = trackW;
        const width = interpolate(fillProgress.value, [0, 1], [swipeWidth, fullWidth], 'clamp');
        // Brightens with the pull, and goes solid the moment letting go would confirm.
        const pulled = interpolate(translateX.value, [0, max], [0.15, 0.5], 'clamp');
        const opacity =
            fillProgress.value > 0
                ? interpolate(fillProgress.value, [0, 1], [0.5, 1], 'clamp')
                : pulled + (1 - pulled) * armProgress.value;
        return { width, opacity };
    });

    const slideLabelStyle = useAnimatedStyle(() => {
        'worklet';
        const max = Math.max(1, trackWidthSV.value - THUMB_SIZE - TRACK_PADDING * 2);
        const swipeOpacity = interpolate(translateX.value, [0, max * 0.5], [1, 0], 'clamp');
        const hideOnFill = interpolate(fillProgress.value, [0, 0.3], [1, 0], 'clamp');
        return { opacity: swipeOpacity * hideOnFill };
    });

    const releaseLabelStyle = useAnimatedStyle(() => {
        'worklet';
        const hideOnFill = interpolate(fillProgress.value, [0, 0.3], [1, 0], 'clamp');
        return { opacity: armProgress.value * hideOnFill };
    });

    // The arrow gives way to a check as the thumb arms: letting go now confirms.
    const arrowStyle = useAnimatedStyle(() => {
        'worklet';
        const scale = reducedMotion ? 1 : 1 - 0.4 * armProgress.value;
        return { opacity: 1 - armProgress.value, transform: [{ scale }] };
    });
    const checkStyle = useAnimatedStyle(() => {
        'worklet';
        const scale = reducedMotion ? 1 : 0.6 + 0.4 * armProgress.value;
        return { opacity: armProgress.value, transform: [{ scale }] };
    });

    const statusLabelStyle = useAnimatedStyle(() => {
        'worklet';
        return {
            opacity: interpolate(fillProgress.value, [0.5, 1], [0, 1], 'clamp'),
        };
    });

    return (
        <GestureDetector gesture={Gesture.Simultaneous(Gesture.Race(pan, blockedTap), backGuard)}>
            <Animated.View
                testID={testID}
                accessible
                // A button, dimmed where a tap does nothing: 'adjustable' would promise increment
                // actions this control does not answer, and iOS reports a view with no role as
                // enabled whatever its state says.
                accessibilityRole="button"
                accessibilityLabel={
                    isActive ? (statusAccessibilityLabel ?? statusLabel ?? statusWord) : slideLabel
                }
                accessibilityHint={accessibilityHint}
                accessibilityActions={accessibilityActions}
                onAccessibilityAction={handleAccessibilityAction}
                accessibilityState={{ disabled: !blockedTapLive && !confirmLive }}
                style={[
                    styles(colors).track,
                    { height: swipeTrackHeight(fontScale) },
                    disabled && !isActive && styles(colors).trackDisabled,
                ]}
                onLayout={e => {
                    trackWidthSV.value = e.nativeEvent.layout.width;
                }}
            >
                <Animated.View style={[styles(colors).fill, fillStyle]} />

                <Animated.Text
                    {...chromeLabelProps}
                    style={[
                        styles(colors).label,
                        disabled && !isActive && styles(colors).labelDisabled,
                        labelTone === 'error' && styles(colors).labelError,
                        slideLabelStyle,
                    ]}
                >
                    {slideLabel}
                </Animated.Text>

                <Animated.Text
                    {...chromeLabelProps}
                    style={[styles(colors).label, styles(colors).releaseLabel, releaseLabelStyle]}
                    importantForAccessibility="no"
                    accessibilityElementsHidden
                >
                    {releaseLabel}
                </Animated.Text>

                {trailingAction && !isActive && (
                    <Animated.View
                        style={[styles(colors).trailing, trailingStyle]}
                        pointerEvents={heldByFinger ? 'none' : 'auto'}
                    >
                        <Pressable
                            onPress={trailingAction.disabled ? undefined : trailingAction.onPress}
                            disabled={trailingAction.disabled === true}
                            accessibilityRole="button"
                            accessibilityLabel={trailingAction.accessibilityLabel}
                            style={({ pressed }) => [
                                styles(colors).trailingDisc,
                                pressed && styles(colors).trailingDiscPressed,
                                trailingAction.disabled === true &&
                                    styles(colors).trailingDiscDisabled,
                            ]}
                            testID={trailingAction.testID}
                        >
                            <Icon
                                name="signer"
                                role="control"
                                color={
                                    trailingAction.disabled === true
                                        ? colors.text.tertiary
                                        : colors.accent.primary
                                }
                            />
                        </Pressable>
                    </Animated.View>
                )}
                {/* Drawn over the pen across the track's whole width, and only faded out while
                    idle. iOS lets no touch reach a view that transparent; Android does, and the
                    pen's middle went dead. It never takes a touch. */}
                <Animated.View
                    style={[styles(colors).statusLabel, statusLabelStyle]}
                    pointerEvents="none"
                >
                    {/* The extension's ring-and-arc, so a swap in motion looks the same
                        on the phone and in the browser. */}
                    <ArcSpinner size={14} color={colors.background.primary} />
                    <Text style={styles(colors).statusText} {...chromeLabelProps}>
                        {statusLabel || statusWord}
                    </Text>
                </Animated.View>

                {/* The whole control mutes together: an accent thumb on a muted track
                    still reads as draggable, and this thumb is the loudest part. */}
                <Animated.View
                    style={[
                        styles(colors).thumb,
                        disabled && !isActive && styles(colors).thumbDisabled,
                        thumbStyle,
                    ]}
                >
                    <Animated.View style={arrowStyle}>
                        <Icon
                            name="slide"
                            role="control"
                            color={
                                disabled && !isActive
                                    ? colors.text.tertiary
                                    : colors.background.primary
                            }
                        />
                    </Animated.View>
                    <Animated.View style={[styles(colors).thumbGlyphOver, checkStyle]}>
                        <Icon name="done" role="control" color={colors.background.primary} />
                    </Animated.View>
                </Animated.View>
            </Animated.View>
        </GestureDetector>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // Height comes from `swipeTrackHeight` at the call site, following the system
        // font size.
        trailing: {
            position: 'absolute',
            right: TRACK_PADDING,
            top: 0,
            bottom: 0,
            width: THUMB_SIZE,
            alignItems: 'center',
            justifyContent: 'center',
        },
        // The thumb's twin at the other end, a tint of the accent instead of its fill: a
        // button of its own, never a second thing to slide.
        trailingDisc: {
            width: THUMB_SIZE,
            height: THUMB_SIZE,
            borderRadius: borderRadius.full,
            backgroundColor: colors.accent.primary + alpha.soft,
            alignItems: 'center',
            justifyContent: 'center',
        },
        trailingDiscPressed: {
            backgroundColor: colors.accent.primary + alpha.strong,
        },
        trailingDiscDisabled: {
            backgroundColor: colors.background.secondary,
        },
        track: {
            backgroundColor: colors.accent.primary + alpha.tint,
            borderRadius: borderRadius.full,
            justifyContent: 'center',
            overflow: 'hidden',
            position: 'relative',
        },
        trackDisabled: {
            backgroundColor: colors.background.tertiary,
        },
        labelDisabled: {
            color: colors.text.tertiary,
        },
        labelError: {
            color: colors.status.error,
        },
        thumbDisabled: {
            backgroundColor: colors.background.secondary,
        },
        fill: {
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            backgroundColor: colors.accent.primary,
            borderRadius: borderRadius.full,
        },
        // One line, centred in the band the thumb and the pen leave free on either side.
        label: {
            position: 'absolute',
            width: '100%',
            paddingHorizontal: THUMB_SIZE + TRACK_PADDING + spacing.sm,
            textAlign: 'center',
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.sm,
            color: colors.accent.primary,
        },
        // Over the solid fill, in the ink the fill's own status line wears.
        releaseLabel: {
            color: colors.background.primary,
        },
        // Laid over the arrow in the thumb's centre, so the two trade places in one spot.
        thumbGlyphOver: {
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            alignItems: 'center',
            justifyContent: 'center',
        },
        statusLabel: {
            position: 'absolute',
            width: '100%',
            paddingHorizontal: THUMB_SIZE + TRACK_PADDING + spacing.sm,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
        },
        statusText: {
            flexShrink: 1,
            fontFamily: typography.fontFamily.display,
            fontSize: typography.fontSize.sm,
            color: colors.background.primary,
        },
        thumb: {
            position: 'absolute',
            left: TRACK_PADDING,
            width: THUMB_SIZE,
            height: THUMB_SIZE,
            borderRadius: borderRadius.full,
            backgroundColor: colors.accent.primary,
            alignItems: 'center',
            justifyContent: 'center',
        },
    })
);
