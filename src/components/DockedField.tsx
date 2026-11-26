/**
 * What docking a field over the tabs takes — the Ask Savant dock the tab bar carries —
 * kept apart from the field, so any field that docks there later rides the keyboard,
 * raises the tab bar and dismisses the same way.
 *
 * - `useDockedKeyboardLift`: the row rides up on its own transform to sit on the keyboard;
 *   the content behind never moves, and the keyboard covers the vacated slot.
 * - `DockedFieldScrim`, `DockedFieldSeam`, `DockedFieldGap`: the invisible tap-away, the
 *   raised tab-bar surface at the field's waist, and the ground kept above the keyboard.
 *
 * The tab bar gives its top hairline to the seam while the dock shows (`useModeTabBarStyle`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, View, type KeyboardEvent } from 'react-native';
import {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { spacing, useTheme, type ColorPalette, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { KEYBOARD_EASING } from '@/src/components/savant/AskSavantField';
import { DOCK_ROW_STEP } from '@/src/components/docked-row';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';

/**
 * The docked row's ride up to the keyboard, and the focus state it follows.
 *
 * Refs, not state, for what the keyboard listeners read: they live for the component's
 * lifetime, and a state value read from their closure would be frozen at subscription
 * time. The overlap is remembered even while the field is not focused, because the focus
 * callback and the keyboard event race across the bridge in either order — whichever
 * arrives second finds what it needs and lifts the row.
 *
 * @param keyboardGap Lifted, the field keeps this gap above the keyboard instead of
 *   sitting on it.
 * @param tabBarHeight The bar the row stands on, measured by the bar that carries it.
 */
export function useDockedKeyboardLift(keyboardGap: number, tabBarHeight: number) {
    const reducedMotion = useReducedMotion();
    // The window's height, live, for the keyboard listener below: the keyboard is reported
    // against the screen, and the row stands at the bottom of the window.
    const windowHeightRef = useRef(0);
    windowHeightRef.current = useWindowLayout().height;
    /** State twin of the focus ref, for what renders only around an open keyboard. */
    const [isFieldFocused, setIsFieldFocused] = useState(false);
    const isFieldFocusedRef = useRef(false);
    const keyboardOverlapRef = useRef(0);
    const lift = useSharedValue(0);
    const liftStyle = useAnimatedStyle(() => ({
        transform: [{ translateY: lift.value }],
    }));

    useEffect(() => {
        // The row's bottom sits exactly tabBarHeight above the window bottom, so the
        // keyboard's overlap with this row is its intrusion past the tab bar. Computed
        // from the frame's top edge rather than its height, so a frame that is on its
        // way out (or an iPad floating keyboard) resolves to no lift instead of a wrong
        // one. `keyboardWillChangeFrame` covers height changes with the keyboard already
        // up — the emoji keyboard — which plain show/hide never report.
        //
        // One mechanism for both platforms (did-events on Android, which has no
        // will-events). This build force-enables edge-to-edge on EVERY Android via
        // gradle.properties' edgeToEdgeEnabled, so the window never resizes under the
        // keyboard on any OS version and the row must ride up exactly as on iOS.
        // If edge-to-edge is ever turned off, resize-era Androids would lift twice —
        // in-flow AND by this transform — so that flag and this math stand together.
        const track = (event: KeyboardEvent) => {
            const overlap = Math.max(
                0,
                windowHeightRef.current - event.endCoordinates.screenY - tabBarHeight
            );
            keyboardOverlapRef.current = overlap;
            if (!isFieldFocusedRef.current) return;
            // No overlap (a keyboard on its way out, or floating) means no lift, gap
            // included — the gap is only ever kept above a keyboard.
            lift.value = withTiming(overlap > 0 ? -(overlap + keyboardGap) : 0, {
                duration: reducedMotion ? 0 : event.duration || 250,
                easing: KEYBOARD_EASING,
            });
        };
        const drop = (event: KeyboardEvent) => {
            keyboardOverlapRef.current = 0;
            lift.value = withTiming(0, {
                duration: reducedMotion ? 0 : event.duration || 250,
                easing: KEYBOARD_EASING,
            });
        };
        const show = Keyboard.addListener(
            Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
            track
        );
        const frame =
            Platform.OS === 'ios' ? Keyboard.addListener('keyboardWillChangeFrame', track) : null;
        const hide = Keyboard.addListener(
            Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
            drop
        );
        return () => {
            show.remove();
            frame?.remove();
            hide.remove();
        };
    }, [tabBarHeight, reducedMotion, lift, keyboardGap]);

    const onFocus = () => {
        isFieldFocusedRef.current = true;
        setIsFieldFocused(true);
        // The keyboard event may have crossed the bridge first; catch up.
        if (keyboardOverlapRef.current > 0) {
            lift.value = withTiming(-(keyboardOverlapRef.current + keyboardGap), {
                duration: reducedMotion ? 0 : 250,
                easing: KEYBOARD_EASING,
            });
        }
    };

    const onBlur = () => {
        isFieldFocusedRef.current = false;
        setIsFieldFocused(false);
        lift.value = withTiming(0, {
            duration: reducedMotion ? 0 : 250,
            easing: KEYBOARD_EASING,
        });
    };

    /**
     * Settles the row at once, before the screen leaves: keyboardWillHide can land after
     * this screen is hidden, and a hidden screen must not come back hanging mid-air — or
     * still wearing the scrim of a focus whose blur never arrives. Stable,
     * so a screen can hand it to a navigation listener once.
     */
    const settle = useCallback(() => {
        lift.value = 0;
        isFieldFocusedRef.current = false;
        setIsFieldFocused(false);
    }, [lift]);

    return { isFieldFocused, liftStyle, onFocus, onBlur, settle };
}

/**
 * The way out that is not sending: while the keyboard is up, everything above the row is
 * one tap target that puts it away. Invisible on purpose — the behaviour is the
 * affordance — and iOS-only: Android's back button already does this, and Android clips
 * touches to parent bounds anyway. Hidden from VoiceOver, which has its own
 * keyboard-dismiss gesture.
 */
export function DockedFieldScrim({ visible, onPress }: { visible: boolean; onPress: () => void }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const windowHeight = useWindowLayout().height;
    if (!visible || Platform.OS !== 'ios') return null;
    return (
        <Pressable
            style={[
                dockedFieldStyles(colors, layout).scrim,
                { top: -windowHeight, height: windowHeight },
            ]}
            onPress={onPress}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
        />
    );
}

/**
 * The tab bar's surface, raised to the field's waist: the row reads as half-sunk into a
 * taller bar. It only exists docked; lifted over the keyboard the field travels alone. It
 * takes touches: over the content it hides, a tap must not reach something the eye cannot
 * see.
 */
export function DockedFieldSeam({ height }: { height: number }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    return <View style={[dockedFieldStyles(colors, layout).tabBarSeam, { height }]} />;
}

/**
 * The gap kept above the keyboard is the row's ground too: left clear, the content
 * scrolling behind would show through a strip under the field.
 */
export function DockedFieldGap({ height }: { height: number }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    return (
        <View
            pointerEvents="none"
            style={[dockedFieldStyles(colors, layout).keyboardGap, { height, bottom: -height }]}
        />
    );
}

export const dockedFieldStyles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        wrapper: {
            // The dock spans the screen from edge to edge (the tab bar carries it, not a
            // page), so the opaque backing reaches both edges; the field inside takes its
            // gutter and the column (`pageSides` in AskSavantBar).
            paddingTop: DOCK_ROW_STEP.above,
            paddingBottom: DOCK_ROW_STEP.below,
            backgroundColor: colors.background.primary,
        },
        // The row floats, open or folded: pinned to the pages' bottom edge over their content,
        // and clear everywhere but the field or the glyph, so the content runs on behind it.
        floating: {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'transparent',
        },
        // Folded, the disc sits right on the tab bar: its lowest pixel is the one above it.
        foldedOnBar: {
            paddingBottom: 0,
        },
        floatingOpen: {
            backgroundColor: colors.background.primary,
        },
        keyboardGap: {
            position: 'absolute',
            left: 0,
            right: 0,
            backgroundColor: colors.background.primary,
        },
        // Sized by the negative top offset at render time; here only what never changes.
        scrim: {
            position: 'absolute',
            left: 0,
            right: 0,
        },
        // The raised tab bar surface behind the field's lower half; height set at
        // render time from the measured row. Mirrors modeTabBarStyles' surface, and
        // carries the hairline the real tab bar gives up while the field is on screen
        // (seamedBar) — one line at the raised edge, none under the field.
        tabBarSeam: {
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: colors.background.chrome,
            borderTopColor: colors.separator.chrome,
            borderTopWidth: 1,
        },
    })
);
