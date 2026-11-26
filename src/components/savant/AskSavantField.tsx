import React, { useEffect, useRef, useState } from 'react';
import {
    Keyboard,
    Pressable,
    StyleSheet,
    TouchableOpacity,
    View,
    type TextInputInstance,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import Animated, {
    Easing,
    cancelAnimation,
    interpolate,
    interpolateColor,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withRepeat,
    withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
    alpha,
    borderRadius,
    chromeMaxFontMultiplier,
    componentSizes,
    iconSizes,
    inputCentered,
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { AccentRing } from '@/src/components/ui/AccentRing';
import { Icon } from '@/src/components/icons';
import { SavantGlow } from './SavantGlow';
import { holdSavantLight } from '@/src/lib/savant-light';
import { useFontScale } from '@/src/hooks/useFontScale';

/** Near enough to UIKit's undocumented keyboard curve for the field to move with it. */
export const KEYBOARD_EASING = Easing.bezier(0.38, 0.7, 0.125, 1);

/**
 * The send disc's diameter, and its inset from the field's right edge — the same 6pt
 * the 44pt row leaves above and below it, so the control sits centred in its corner.
 */
const SEND_DISC_SIZE = 32;
const SEND_DISC_INSET = (componentSizes.touchTarget - SEND_DISC_SIZE) / 2;

/**
 * The focus ring's fade in and out — the keyboard's own pace. Savant's light fades with it,
 * and its canvas goes once the fade is over.
 */
const HALO_FADE_MS = 250;

interface AskSavantFieldProps {
    placeholder: string;
    /** Called with the trimmed question; the field has already cleared itself. */
    onSend?: (question: string) => void;
    /** What the field is called aloud. */
    accessibilityLabel?: string;
    /** Off while an answer is in flight — the chat's rule; the bar never locks. */
    editable?: boolean;
    /**
     * The bar's mode: sending also drops the keyboard and snaps the accent ring off
     * before the screen is hidden behind a navigation. The chat keeps both — the next
     * question is typed right here.
     */
    blurOnSend?: boolean;
    onFocus?: () => void;
    onBlur?: () => void;
    /** The host's handle to the input — the bar blurs it from its tap-away scrim. */
    inputRef?: React.Ref<TextInputInstance>;
    /** For a field whose sending leaves the screen; a plain field needs no warning. */
    accessibilityHint?: string;
    /** Every change to the typed text, for a host that must know whether a draft exists. */
    onValueChange?: (value: string) => void;
    /**
     * Folded to its glyph: the same well, squared off around the Savant glyph and centred
     * in its row. Unfolding grows it out to both sides and only then puts the caret in —
     * the focus ring is drawn for the width the field ends at, never a width in passing.
     * Undefined for a field that never folds (the chat).
     */
    folded?: boolean;
    /** The folded field was tapped: the host decides to unfold it. */
    onUnfoldRequest?: () => void;
    /** The close button that holds the send slot while the field is open and empty. */
    closeTestID?: string;
    testID?: string;
    sendTestID?: string;
}

/**
 * The one Ask Savant field, everywhere a question can be typed: the bar docked over
 * the tabs and the chat itself draw THIS, so the well, the ring, the glyph and the
 * send disc can never drift apart. Only what happens to the question differs, and
 * that is the host's `onSend`.
 *
 * The look: a page-coloured well outlined by the chrome hairline, the Savant glyph
 * leading, and a send control that does not exist until there is something to send —
 * then it steps in filled with the accent. Focused, Savant's field lights up — a turning
 * ring and a glow outward, with the screen's edge (`SavantGlow`).
 */
export function AskSavantField({
    placeholder,
    onSend,
    accessibilityLabel = 'Ask Savant',
    editable = true,
    blurOnSend = false,
    onFocus,
    onBlur,
    inputRef,
    accessibilityHint,
    onValueChange,
    folded,
    onUnfoldRequest,
    closeTestID,
    testID,
    sendTestID,
}: AskSavantFieldProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const fontScale = useFontScale();
    const reducedMotion = useReducedMotion();
    // The field is chrome: its text is capped like the rest of the chrome, and the disc grows
    // with the same cap; the icons keep their roles' sizes, as every icon in the app does.
    const chromeScale = Math.min(fontScale, chromeMaxFontMultiplier);

    const [value, setValue] = useState('');
    const [fieldHeight, setFieldHeight] = useState<number>(componentSizes.touchTarget);
    /**
     * The width the field has open: its row's. Measured on the row, not on the field,
     * because the field's own width is animated on the UI thread and a layout event
     * read from it mid-fold would be a width it is merely passing through.
     */
    const [rowWidth, setRowWidth] = useState(0);
    const localInputRef = useRef<TextInputInstance>(null);
    const canSend = value.trim() !== '';

    /** The accent ring worn while focused, faded with the keyboard's own pace. */
    const halo = useSharedValue(0);
    const haloStyle = useAnimatedStyle(() => ({
        opacity: halo.value,
    }));
    /** The send disc exists only once there is something to send; it steps in. */
    const discIn = useSharedValue(0);
    const discStyle = useAnimatedStyle(() => ({
        opacity: discIn.value,
        transform: [{ scale: 0.6 + 0.4 * discIn.value }],
    }));
    useEffect(() => {
        discIn.value = withTiming(canSend ? 1 : 0, {
            duration: reducedMotion ? 0 : 150,
            easing: KEYBOARD_EASING,
        });
    }, [canSend, reducedMotion, discIn]);

    const [isFocused, setIsFocused] = useState(false);
    /**
     * Savant's light is on while the field is open, and stays drawn through the fade that
     * follows a blur — then its canvas goes, so a closed field costs nothing.
     */
    const [glowMounted, setGlowMounted] = useState(false);
    useEffect(() => {
        if (isFocused) {
            setGlowMounted(true);
            return;
        }
        const timer = setTimeout(() => setGlowMounted(false), HALO_FADE_MS);
        return () => clearTimeout(timer);
    }, [isFocused]);
    /**
     * Savant listens while its field is focused: the light comes on at the focus and goes
     * out at the blur itself — not a render later, which a screen frozen in between would
     * never reach — and with the field, should it go while focused.
     */
    const releaseLightRef = useRef<(() => void) | null>(null);
    const letGoOfLight = () => {
        releaseLightRef.current?.();
        releaseLightRef.current = null;
    };
    useEffect(() => letGoOfLight, []);
    /**
     * Leaving the screen ends the listening at once: the field's own blur arrives only
     * after the keyboard has gone, which can be after the screen has frozen — and a light
     * held past that would stay on over every screen. The field lets go of its focus, its
     * ring and the light here; a blur that still arrives later finds nothing left to do.
     */
    const navigation = useNavigation();
    useEffect(
        () =>
            navigation.addListener('blur', () => {
                localInputRef.current?.blur();
                setIsFocused(false);
                letGoOfLight();
                halo.value = 0;
            }),
        [navigation, halo]
    );

    /**
     * The folded glyph breathes between the muted ink and the accent — the extension's
     * savant-pulse, 3.4s round, eased both ways — so a lone glyph above the tabs reads
     * as something alive to tap. Only folded: an open field is being typed in and keeps
     * still. Reduce Motion keeps it still everywhere.
     */
    const pulse = useSharedValue(0);
    useEffect(() => {
        if (folded && !reducedMotion) {
            pulse.value = withRepeat(
                withTiming(1, { duration: 1700, easing: Easing.inOut(Easing.ease) }),
                -1,
                true
            );
        } else {
            cancelAnimation(pulse);
            pulse.value = withTiming(0, { duration: reducedMotion ? 0 : 200 });
        }
        return () => cancelAnimation(pulse);
    }, [folded, reducedMotion, pulse]);
    const pulseStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

    /** 0 folded to the glyph, 1 open to the row's width. */
    const unfold = useSharedValue(folded ? 0 : 1);
    const wasFolded = useRef(folded);
    const focusInput = () => localInputRef.current?.focus();
    useEffect(() => {
        if (folded === undefined || folded === wasFolded.current) return;
        wasFolded.current = folded;
        // Folding follows a blur: the ring goes with the width, not after it, or it
        // would trace a field wider than the one shrinking under it.
        if (folded) halo.value = 0;
        unfold.value = withTiming(
            folded ? 0 : 1,
            { duration: reducedMotion ? 0 : 240, easing: KEYBOARD_EASING },
            finished => {
                'worklet';
                if (finished && !folded) scheduleOnRN(focusInput);
            }
        );
    }, [folded, reducedMotion, unfold, halo]);

    const handleSend = () => {
        // Locked is locked: while an answer is in flight nothing here may fire —
        // clearing first and asking later once silently destroyed a typed draft.
        if (!editable) return;
        const question = value.trim();
        if (!question) return;
        setValue('');
        onValueChange?.('');
        if (blurOnSend) {
            // Snapped, not animated: a navigation may hide this screen before a
            // timing lands, and a hidden field must not come back still glowing.
            halo.value = 0;
            Keyboard.dismiss();
        }
        onSend?.(question);
    };

    const s = styles(colors, layout);
    const iconSize = iconSizes.control;
    // Folded, the glyph IS the control and stands over the tab bar at its own `fold` size. It is
    // drawn at that size and scaled down to the field's glyph as the field opens — vectors stay
    // crisp shrinking, not growing — while taking only the field glyph's room.
    const foldedIconSize = iconSizes.fold;
    const glyphOverhang = (foldedIconSize - iconSize) / 2;
    const discSize = Math.round(SEND_DISC_SIZE * chromeScale);
    // Lite's control radius already rounds a 32pt disc into a circle — keep it one at
    // any text scale; Pro keeps its own sharp corner on the square.
    const discRadius =
        layout.radius.control * 2 >= SEND_DISC_SIZE ? discSize / 2 : layout.radius.control;
    // Folded, the well is a square as tall as the field; the glyph's inset is what
    // centres it there (inside the 1pt hairline), easing back to the open inset.
    const foldedInset = Math.max(0, (fieldHeight - 2 - iconSize) / 2);
    const foldable = folded !== undefined;
    // Folded, the button is a disc in the tab bar's own surface — a button the bar grows, not a
    // field waiting on the page — drawn smaller than the well, which stays clear around it and
    // keeps the whole touch target; open, the well is the page-coloured field again.
    const foldedGround = colors.background.chrome + alpha.none;
    const openGround = colors.background.primary;
    const disc = componentSizes.savantDisc;
    // Centred in the well, measured from inside its 1pt hairline.
    const discOffset = (fieldHeight - disc) / 2 - 1;
    // Open, the well is a capsule: its corners are half its own height, at any text size.
    const openRadius = fieldHeight / 2;
    const openRim = colors.border.chrome;
    const wellStyle = useAnimatedStyle(() => {
        // A field that never folds keeps its static style untouched. One that stops
        // folding is not handled here: its host remounts it (see AskSavantBar).
        if (!foldable || rowWidth === 0) return {};
        return {
            width: interpolate(unfold.value, [0, 1], [fieldHeight, rowWidth]),
            paddingLeft: interpolate(unfold.value, [0, 1], [foldedInset, spacing.md]),
            borderRadius: interpolate(unfold.value, [0, 1], [fieldHeight / 2, openRadius]),
            backgroundColor: interpolateColor(unfold.value, [0, 1], [foldedGround, openGround]),
            // Folded, the plain rim takes the disc's own colour: the accent ring below is
            // the disc's edge, and the grey hairline returns only as the field opens.
            borderColor: interpolateColor(unfold.value, [0, 1], [foldedGround, openRim]),
        };
    });
    /**
     * The shape the well holds at rest, as a plain style. The animated style above only
     * carries the fold in between: a React commit can drop animated layout values, and a
     * well that fell back to its bare style stayed full width around a folded glyph. With
     * the resting shape here, a dropped value falls back to the right one.
     */
    const restStyle =
        foldable && rowWidth > 0
            ? {
                  width: folded ? fieldHeight : rowWidth,
                  paddingLeft: folded ? foldedInset : spacing.md,
                  borderRadius: folded ? fieldHeight / 2 : openRadius,
                  backgroundColor: folded ? foldedGround : openGround,
                  borderColor: folded ? foldedGround : openRim,
              }
            : undefined;
    const glyphStyle = useAnimatedStyle(() => ({
        transform: [
            {
                scale: foldable
                    ? interpolate(unfold.value, [0, 1], [1, iconSize / foldedIconSize])
                    : iconSize / foldedIconSize,
            },
        ],
    }));
    // Folded, the disc wears the ring the field wears once it is open and focused — the
    // same accent flow, closed into a circle (AccentRing carries the drawing and the
    // light-theme rule) — and hands it over as it grows.
    const ringStyle = useAnimatedStyle(() => ({ opacity: 1 - unfold.value }));

    return (
        <View
            onLayout={event => setRowWidth(event.nativeEvent.layout.width)}
            // Until the row is measured a folded field has no square to be; it waits
            // unseen rather than flash open for a frame.
            style={foldable && rowWidth === 0 ? s.unmeasured : undefined}
        >
            <Animated.View
                style={[s.field, foldable && rowWidth > 0 && s.centred, restStyle, wellStyle]}
                onLayout={event => setFieldHeight(event.nativeEvent.layout.height)}
            >
                {foldable && rowWidth > 0 && (
                    <Animated.View
                        pointerEvents="none"
                        style={[s.foldedDisc, { top: discOffset, left: discOffset }, ringStyle]}
                    />
                )}
                <Animated.View
                    style={[
                        {
                            width: foldedIconSize,
                            height: foldedIconSize,
                            marginHorizontal: -glyphOverhang,
                        },
                        glyphStyle,
                    ]}
                >
                    <Icon name="savant" role="fold" color={colors.text.tertiary} />
                    {foldable && (
                        <Animated.View
                            pointerEvents="none"
                            style={[StyleSheet.absoluteFill, pulseStyle]}
                        >
                            <Icon name="savant" role="fold" color={colors.accent.primary} />
                        </Animated.View>
                    )}
                </Animated.View>
                <AppTextInput
                    ref={node => {
                        localInputRef.current = node;
                        if (typeof inputRef === 'function') inputRef(node);
                        else if (inputRef)
                            (inputRef as React.MutableRefObject<TextInputInstance | null>).current =
                                node;
                    }}
                    accessible={!folded}
                    testID={testID}
                    style={s.input}
                    value={value}
                    onChangeText={text => {
                        setValue(text);
                        onValueChange?.(text);
                    }}
                    placeholder={placeholder}
                    placeholderTextColor={colors.text.tertiary}
                    maxLength={1000}
                    editable={editable}
                    // The system keyboard follows the system, not the app; told apart
                    // here so a dark theme never gets a white keyboard slammed under it.
                    maxFontSizeMultiplier={chromeMaxFontMultiplier}
                    // The return key sends too, and stays greyed while the field is empty.
                    // "go" because iOS draws it as the right arrow the send disc wears.
                    returnKeyType="go"
                    enablesReturnKeyAutomatically
                    submitBehavior="submit"
                    onSubmitEditing={handleSend}
                    onFocus={() => {
                        setIsFocused(true);
                        letGoOfLight();
                        releaseLightRef.current = holdSavantLight();
                        halo.value = withTiming(1, {
                            duration: reducedMotion ? 0 : HALO_FADE_MS,
                            easing: KEYBOARD_EASING,
                        });
                        onFocus?.();
                    }}
                    onBlur={() => {
                        setIsFocused(false);
                        letGoOfLight();
                        halo.value = withTiming(0, {
                            duration: reducedMotion ? 0 : HALO_FADE_MS,
                            easing: KEYBOARD_EASING,
                        });
                        onBlur?.();
                    }}
                    accessibilityLabel={accessibilityLabel}
                    accessibilityHint={accessibilityHint}
                />
                {/* No send disc until there is something to send: a muted always-there
                button reads as decoration, an accent one stepping in with the first
                character reads as the way out. Until then, while the field is open,
                the slot holds the way out that is not sending: a close button that
                puts the keyboard away — the same on every screen and in the chat. */}
                {isFocused && !canSend ? (
                    <TouchableOpacity
                        testID={closeTestID}
                        onPress={() => localInputRef.current?.blur()}
                        hitSlop={componentSizes.touchHitSlop}
                        accessibilityRole="button"
                        accessibilityLabel="Close"
                        accessibilityHint="Puts the keyboard and the question box away"
                    >
                        <View
                            style={[
                                s.sendDisc,
                                s.sendDiscWaiting,
                                { width: discSize, height: discSize, borderRadius: discRadius },
                            ]}
                        >
                            <Icon name="close" role="control" color={colors.text.secondary} />
                        </View>
                    </TouchableOpacity>
                ) : (
                    canSend && (
                        <TouchableOpacity
                            testID={sendTestID}
                            onPress={handleSend}
                            disabled={!canSend || !editable}
                            hitSlop={componentSizes.touchHitSlop}
                            accessibilityRole="button"
                            accessibilityLabel="Send"
                            accessibilityState={{ disabled: !canSend || !editable }}
                        >
                            <Animated.View
                                style={[
                                    s.sendDisc,
                                    (!canSend || !editable) && s.sendDiscWaiting,
                                    { width: discSize, height: discSize, borderRadius: discRadius },
                                    discStyle,
                                ]}
                            >
                                <Icon
                                    name="send"
                                    role="control"
                                    color={
                                        canSend && editable
                                            ? colors.accent.on
                                            : colors.text.tertiary
                                    }
                                />
                            </Animated.View>
                        </TouchableOpacity>
                    )
                )}
                {foldable && rowWidth > 0 && (
                    <Animated.View
                        pointerEvents="none"
                        style={[
                            { position: 'absolute', top: discOffset, left: discOffset },
                            { width: disc, height: disc },
                            ringStyle,
                        ]}
                    >
                        <AccentRing width={disc} />
                    </Animated.View>
                )}
                {/* Folded, the whole square is the button: the input underneath is too
                narrow to take a tap, and VoiceOver hears one control, not a field. */}
                {folded && (
                    <Pressable
                        testID="AskSavantOpen"
                        style={StyleSheet.absoluteFill}
                        onPress={onUnfoldRequest}
                        accessibilityRole="button"
                        accessibilityLabel="Ask Savant"
                        accessibilityHint="Opens the question box"
                    />
                )}
            </Animated.View>
            {/* Outside the well, which clips for its fold: the light reaches past its edge. */}
            {glowMounted && rowWidth > 0 && (
                <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, haloStyle]}>
                    <SavantGlow width={rowWidth} height={fieldHeight} radius={openRadius} />
                </Animated.View>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        // The field is a well sunk through the chrome's raised edge: page-coloured, so
        // it can never be mistaken for the chrome around it or for a content card, and
        // outlined by the same hairline the raised edge is drawn with — one stroke
        // that runs along the seam and around the field, never under it.
        field: {
            flexDirection: 'row',
            alignItems: 'center',
            // Folded, the row's content is wider than the square; it runs on under
            // the clip instead of widening the well.
            overflow: 'hidden',
            gap: spacing.sm,
            backgroundColor: colors.background.primary,
            borderWidth: 1,
            borderColor: colors.border.chrome,
            // A capsule: the pill radius rounds each end to half the well's height.
            borderRadius: layout.radius.pill,
            paddingLeft: spacing.md,
            // The disc's corner: the same gap on its right as above and below it.
            paddingRight: SEND_DISC_INSET,
        },
        // A foldable field sits centred in its row, so it unfolds out to both sides.
        centred: {
            alignSelf: 'center',
        },
        unmeasured: {
            opacity: 0,
        },
        // The folded button's own disc, in the tab bar's surface; placed at render time.
        foldedDisc: {
            position: 'absolute',
            width: componentSizes.savantDisc,
            height: componentSizes.savantDisc,
            // A circle, not a corner.
            borderRadius: borderRadius.full,
            backgroundColor: colors.background.chrome,
        },
        input: {
            flex: 1,
            ...textStyles(colors).body,
            // A single line, 44pt floor: the question is sent with the return key.
            ...inputCentered(typography.fontSize.base),
            color: colors.text.primary,
        },
        // Size and corner set at render time: both scale with the chrome text cap,
        // and the corner is a circle in Lite, the mode's own sharp corner in Pro.
        // hitSlop restores the full 44pt target.
        sendDisc: {
            backgroundColor: colors.accent.primary,
            alignItems: 'center',
            justifyContent: 'center',
        },
        // Off, not invisible: a muted fill with muted ink reads as waiting, not
        // broken — and on the page-coloured well the tertiary step still shows.
        sendDiscWaiting: {
            backgroundColor: colors.background.tertiary,
        },
    })
);
