/**
 * The app's one slider: a value dragged along a track, with detents that click.
 *
 * Continuous input is the point — the quick answers live as detents on the same track,
 * labelled and tappable underneath, rather than as a second control saying the same
 * thing. The scale may be logarithmic so a wide domain keeps its low end touchable.
 *
 * While the finger is down only `onSlidingChange` fires — cheap, for readouts. The
 * binding write happens once, on release, through `onCommit`: a live drag must never
 * drive expensive recomputation.
 *
 * Haptics follow the charts' and keypad's canon: a selection tick clicking into a
 * detent, a light impact on the track's ends, each fired on the change and never per
 * frame.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AccessibilityActionEvent, StyleSheet, TouchableOpacity, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import {
    anchoredValueForPosition,
    positionForAnchoredValue,
    positionForSliderValue,
    sliderValueForPosition,
    type SliderScale,
} from '@/src/lib/slider-scale';
import {
    componentSizes,
    borderRadius,
    spacing,
    textStyles,
    useTheme,
    type ColorPalette,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

/** How close, in track fractions, a drag must come for a detent to take it. */
const DETENT_SNAP = 0.04;
/** A tap is a coarser aim than a drag, so detents reach further for it. */
const TAP_SNAP = 0.07;
/** Half the room a detent's label gets to centre itself in — also its tap reach. */
const DETENT_LABEL_REACH = spacing.xl + spacing.xs;

interface SliderControlProps {
    value: number;
    min: number;
    max: number;
    /**
     * 'anchored' spreads the detents at even intervals — the scale a hand would draw —
     * and runs geometrically between them; it needs detents covering min and max.
     */
    scale?: SliderScale | 'anchored';
    /** Values that click into place, each with a tappable label under the track. */
    detents?: readonly number[];
    /** Decimal places a drag position rounds to before it is reported. */
    precision?: number;
    formatDetent?: (value: number) => string;
    /** Fires while the finger moves, at most once per changed rounded value. */
    onSlidingChange?: (value: number) => void;
    /** The one binding write, on release or on a tap. */
    onCommit: (value: number) => void;
    accessibilityLabel: string;
    /** The current value as speech, e.g. "0.3 percent". */
    accessibilityValueText: string;
    testID?: string;
}

export function SliderControl({
    value,
    min,
    max,
    scale = 'linear',
    detents = [],
    precision = 2,
    formatDetent,
    onSlidingChange,
    onCommit,
    accessibilityLabel,
    accessibilityValueText,
    testID,
}: SliderControlProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const reducedMotion = useReducedMotion();
    // The width lives twice on purpose: React state lays the detent labels out, and the
    // shared value feeds every worklet — thumb, fill, gesture math — so the first frame
    // after layout draws the thumb in place without waiting on a JS round trip.
    const [trackWidth, setTrackWidth] = useState(0);
    const trackW = useSharedValue(0);

    const anchored = scale === 'anchored';
    const t = useSharedValue(
        anchored
            ? positionForAnchoredValue(value, detents)
            : positionForSliderValue(value, min, max, scale)
    );
    const startT = useSharedValue(0);
    const dragging = useSharedValue(false);
    const lastDetent = useSharedValue(-1);
    const lastEdge = useSharedValue(0);
    const lastReported = useSharedValue(value);

    const detentPositions = useMemo(
        () =>
            detents.map((detent, index) =>
                anchored
                    ? index / Math.max(1, detents.length - 1)
                    : positionForSliderValue(detent, min, max, scale as SliderScale)
            ),
        [detents, min, max, scale, anchored]
    );

    // The settled value moves the thumb only while no finger holds it: a re-render
    // mid-drag must not yank the grip out from under the hand.
    useEffect(() => {
        if (dragging.value) return;
        const position = anchored
            ? positionForAnchoredValue(value, detents)
            : positionForSliderValue(value, min, max, scale as SliderScale);
        t.value = reducedMotion ? position : withTiming(position, { duration: 150 });
    }, [value, min, max, scale, anchored, detents, reducedMotion, t, dragging]);

    const reportLive = useCallback((next: number) => onSlidingChange?.(next), [onSlidingChange]);
    const commit = useCallback((next: number) => onCommit(next), [onCommit]);
    const tickDetent = useCallback(() => {
        void Haptics.selectionAsync();
    }, []);
    const thudEdge = useCallback(() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }, []);

    const pan = Gesture.Pan()
        .enabled(trackWidth > 0)
        .onStart(() => {
            startT.value = t.value;
            dragging.value = true;
            lastEdge.value = t.value <= 0 ? -1 : t.value >= 1 ? 1 : 0;
        })
        .onUpdate(event => {
            if (trackW.value <= 0) return;
            let next = Math.min(1, Math.max(0, startT.value + event.translationX / trackW.value));
            let detentIndex = -1;
            for (let i = 0; i < detentPositions.length; i++) {
                if (Math.abs(next - detentPositions[i]) < DETENT_SNAP) {
                    next = detentPositions[i];
                    detentIndex = i;
                    break;
                }
            }
            if (detentIndex !== lastDetent.value) {
                if (detentIndex >= 0) scheduleOnRN(tickDetent);
                lastDetent.value = detentIndex;
            }
            const edge = next <= 0 ? -1 : next >= 1 ? 1 : 0;
            if (edge !== lastEdge.value) {
                if (edge !== 0) scheduleOnRN(thudEdge);
                lastEdge.value = edge;
            }
            t.value = next;
            const rounded = anchored
                ? anchoredValueForPosition(next, detents, precision)
                : sliderValueForPosition(next, min, max, scale as SliderScale, precision);
            if (rounded !== lastReported.value) {
                lastReported.value = rounded;
                scheduleOnRN(reportLive, rounded);
            }
        })
        // Finalize rather than end: a drag the system cancels still leaves the thumb
        // where the finger left it, and what is shown must be what is set.
        .onFinalize(() => {
            dragging.value = false;
            lastDetent.value = -1;
            scheduleOnRN(
                commit,
                anchored
                    ? anchoredValueForPosition(t.value, detents, precision)
                    : sliderValueForPosition(t.value, min, max, scale as SliderScale, precision)
            );
        });

    const tap = Gesture.Tap()
        .enabled(trackWidth > 0)
        .onEnd(event => {
            if (trackW.value <= 0) return;
            let next = Math.min(
                1,
                Math.max(0, (event.x - componentSizes.sliderThumb / 2) / trackW.value)
            );
            for (const position of detentPositions) {
                if (Math.abs(next - position) < TAP_SNAP) {
                    next = position;
                    break;
                }
            }
            scheduleOnRN(tickDetent);
            scheduleOnRN(
                commit,
                anchored
                    ? anchoredValueForPosition(next, detents, precision)
                    : sliderValueForPosition(next, min, max, scale as SliderScale, precision)
            );
        });

    const gesture = Gesture.Exclusive(pan, tap);

    const thumbStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: t.value * trackW.value }],
    }));
    const fillStyle = useAnimatedStyle(() => ({
        width: t.value * trackW.value,
    }));

    // Voiceover steps through the detents; without any, through the track's ends.
    const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
        const up = event.nativeEvent.actionName === 'increment';
        const sorted = [...detents].sort((a, b) => a - b);
        const next = up
            ? (sorted.find(detent => detent > value) ?? max)
            : ([...sorted].reverse().find(detent => detent < value) ?? min);
        onCommit(next);
    };

    return (
        <View
            testID={testID}
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={accessibilityLabel}
            accessibilityValue={{ text: accessibilityValueText }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={handleAccessibilityAction}
        >
            <GestureDetector gesture={gesture}>
                <View style={s.touchArea}>
                    <View
                        style={s.track}
                        onLayout={event => {
                            trackW.value = event.nativeEvent.layout.width;
                            setTrackWidth(event.nativeEvent.layout.width);
                        }}
                    >
                        <Animated.View style={[s.fill, fillStyle]} />
                    </View>
                    <Animated.View style={[s.thumb, thumbStyle]} />
                </View>
            </GestureDetector>
            {detents.length > 0 && trackWidth > 0 && (
                <View style={s.detentRow}>
                    {detents.map((detent, index) => (
                        <TouchableOpacity
                            key={detent}
                            style={[
                                s.detentLabel,
                                {
                                    // Centred under its detent; the position is already
                                    // clamped to the track, so the label needs no clamp.
                                    left:
                                        componentSizes.sliderThumb / 2 +
                                        detentPositions[index] * trackWidth -
                                        DETENT_LABEL_REACH,
                                },
                            ]}
                            onPress={() => onCommit(detent)}
                            hitSlop={{
                                top: componentSizes.touchHitSlop,
                                bottom: componentSizes.touchHitSlop,
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={formatDetent?.(detent) ?? String(detent)}
                            testID={testID ? `${testID}-detent-${detent}` : undefined}
                        >
                            <Text style={s.detentText}>
                                {formatDetent?.(detent) ?? String(detent)}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        // The full touch height around a slim track; the horizontal inset keeps the
        // thumb's centre travel exactly on the track it fills.
        touchArea: {
            height: componentSizes.touchTarget,
            justifyContent: 'center',
            paddingHorizontal: componentSizes.sliderThumb / 2,
        },
        track: {
            height: componentSizes.sliderTrack,
            borderRadius: borderRadius.full,
            backgroundColor: colors.background.tertiary,
            overflow: 'hidden',
        },
        fill: {
            height: componentSizes.sliderTrack,
            backgroundColor: colors.accent.primary,
        },
        thumb: {
            position: 'absolute',
            left: 0,
            width: componentSizes.sliderThumb,
            height: componentSizes.sliderThumb,
            borderRadius: borderRadius.full,
            backgroundColor: colors.accent.primary,
        },
        // Room for one line of labels hung under their detents.
        detentRow: {
            height: spacing.lg,
        },
        detentLabel: {
            position: 'absolute',
            width: DETENT_LABEL_REACH * 2,
            alignItems: 'center',
        },
        /** Big enough to read and to hit: these are the quick answers, not a caption. */
        detentText: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
        },
    })
);
