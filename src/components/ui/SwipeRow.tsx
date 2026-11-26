/**
 * A list row with swipe actions, as Telegram's chat list draws them: a swipe from the leading
 * edge reveals the leading action, one from the trailing edge the trailing action. A revealed
 * action is a button; a swipe carried `EXPAND_BEYOND` past the open pane arms it with a click
 * under the finger, and letting go there runs it — drawn back before the line, it is only
 * revealed.
 *
 * The row draws nothing of its own at rest: the action's colour paints only the strip the
 * swipe uncovers, so a transparent row over a coloured wash never shows a colour behind it.
 *
 * Every action is also an accessibility action of the row's own pressable — the child
 * spreads the props the render function hands it — so VoiceOver and TalkBack reach it
 * without the gesture. The panes themselves are hidden from accessibility.
 *
 * One pan drives the motion: where the row stands, the arming, and where it settles when let
 * go (`swipeReleaseSide`) — so nothing depends on two recognizers agreeing to run together.
 * While the row is open a lid covers its content, so it takes no touches of its own; a tap
 * on the lid closes the row and nothing else.
 *
 * A row at rest carries none of this: the panes and their animated hooks exist only while
 * the row is engaged (a swipe active, the row open, the peek showing), so a tab of rows
 * hides and returns without replaying a pane mapper or a second gesture attachment.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    I18nManager,
    Pressable,
    StyleSheet,
    Text,
    View,
    type AccessibilityActionEvent,
    type AccessibilityActionInfo,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import Animated, {
    cancelAnimation,
    useAnimatedReaction,
    useAnimatedStyle,
    useSharedValue,
    ReduceMotion,
    withSpring,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { variantColors } from '@/src/components/ui/AppButton';
import { useLiveAccessibility } from '@/src/hooks/useLiveAccessibility';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { swipeCommitArmed, swipeReleaseSide, type SwipeSide } from '@/src/lib/swipe-commit';
import {
    chromeMaxFontMultiplier,
    componentSizes,
    spacing,
    typography,
    useTheme,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import type { ColorPalette, ModeLayout } from '@/src/theme';
import { useFontScale } from '@/src/hooks/useFontScale';

export interface SwipeAction {
    label: string;
    /** `danger` for an action that removes something, painted as the app's danger button. */
    variant: 'buy' | 'sell' | 'danger';
    onPress: () => void;
    testID?: string;
}

/** Spread onto the row's own pressable: its actions, for assistive technologies. */
export interface SwipeRowAccessibility {
    accessibilityActions: AccessibilityActionInfo[] | undefined;
    onAccessibilityAction: ((event: AccessibilityActionEvent) => void) | undefined;
}

interface SwipeRowProps {
    leading?: SwipeAction;
    trailing?: SwipeAction;
    /** False takes the swipe and the accessibility actions away (an open row closes). */
    enabled?: boolean;
    /**
     * Shows the leading action once — opens, holds, closes — to teach the gesture. Turning
     * it off mid-way stops it; `onPeekDone` says whether it was seen to the end.
     */
    peek?: boolean;
    onPeekDone?: (completed: boolean) => void;
    /** The row was opened by a person (not by the peek); `close` shuts it again. */
    onOpen?: (close: () => void) => void;
    /**
     * The swipe runs edge to edge: the row cancels the page gutter and its content restores
     * it, so the fill reaches both screen edges while the row's content keeps its line.
     */
    bleed?: boolean;
    children: (accessibility: SwipeRowAccessibility) => React.ReactNode;
}

/** Horizontal travel before the row takes the drag from the list's vertical scroll. */
const DRAG_OFFSET = spacing.lg;
/** How long the peek holds open before it closes. */
const PEEK_HOLD_MS = 500;
/** How quickly the label answers the swipe arming. */
const ARM_MS = 120;
/** Telegram's reveal spring: critically damped, no overshoot, starting still whatever the flick. */
const SPRING = {
    mass: 2,
    stiffness: 200,
    damping: 100,
    velocity: 0,
    overshootClamping: true,
} as const;
const RTL = I18nManager.isRTL;

/**
 * Where a pane's fill and label are pinned: the physical edge the swipe uncovers (1 the left,
 * -1 the right). The row moves in physical points, but React Native mirrors `left`/`right` in
 * a right-to-left layout unless told not to — so in a mirrored layout the opposite key lands
 * on the edge meant.
 */
export function paneEdgeAnchor(
    edge: 1 | -1,
    rtl: boolean = RTL,
    mirrors: boolean = I18nManager.doLeftAndRightSwapInRTL
): { left: 0 } | { right: 0 } {
    const physicalLeft = edge === 1;
    return physicalLeft !== (rtl && mirrors) ? { left: 0 } : { right: 0 };
}

function armFeedback() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}
function disarmFeedback() {
    void Haptics.selectionAsync();
}

/**
 * A pane fits a touch target and its label, and grows with the label — which, like the
 * app's other Buy/Sell buttons' furniture, follows the system font only as far as chrome does.
 */
export function actionPaneWidth(fontScale: number): number {
    const scale = Math.min(Math.max(fontScale, 1), chromeMaxFontMultiplier);
    return Math.round((componentSizes.touchTarget + spacing.xxl) * scale);
}

/** The accessibility actions of a row: one per action, named by the edge it sits on. */
export function swipeAccessibilityActions(
    enabled: boolean,
    leading: SwipeAction | undefined,
    trailing: SwipeAction | undefined
): AccessibilityActionInfo[] | undefined {
    if (!enabled) return undefined;
    const actions: AccessibilityActionInfo[] = [];
    if (leading) actions.push({ name: 'leading', label: leading.label });
    if (trailing) actions.push({ name: 'trailing', label: trailing.label });
    return actions.length > 0 ? actions : undefined;
}

export function SwipeRow({
    leading,
    trailing,
    enabled = true,
    peek = false,
    onPeekDone,
    onOpen,
    bleed = false,
    children,
}: SwipeRowProps) {
    const fontScale = useFontScale();
    const live = enabled && (leading !== undefined || trailing !== undefined);
    // A swipe to the right uncovers the left edge: the leading action in LTR.
    const leftAction = RTL ? trailing : leading;
    const rightAction = RTL ? leading : trailing;
    const hasLeading = leading !== undefined;
    const hasLeft = leftAction !== undefined;
    const hasRight = rightAction !== undefined;
    const leadingSide: SwipeSide = RTL ? -1 : 1;
    const paneWidth = actionPaneWidth(fontScale);

    // The latest actions and callbacks, so the handlers below never change identity.
    const latest = useRef({ leading, trailing, leftAction, rightAction, onOpen, onPeekDone });
    latest.current = { leading, trailing, leftAction, rightAction, onOpen, onPeekDone };

    /** Where the row stands, as drawn. */
    const translation = useSharedValue(0);
    /** The side the row rests on, or is settling to: 1 the left pane, -1 the right, 0 shut. */
    const side = useSharedValue<SwipeSide>(0);
    const pane = useSharedValue(paneWidth);
    const startOffset = useSharedValue(0);
    const startSide = useSharedValue<SwipeSide>(0);
    /** Which side is armed: 1 the left pane, -1 the right one, 0 none. */
    const armed = useSharedValue<SwipeSide>(0);
    const peeking = useSharedValue(false);
    /** Whether the close-tap lid is up; an open row's content takes no touches of its own. */
    const [open, setOpen] = useState(false);
    /**
     * A row at rest carries none of the swipe's machinery: the panes, with their animated
     * hooks, exist only from the moment a swipe activates (or the peek, or an open row)
     * until the row settles shut. A tab full of rows then hides and returns without
     * re-attaching a single pane mapper — a return that replays every mounted effect is
     * what once froze the wallet's focus.
     */
    const [engaged, setEngaged] = useState(false);
    const engage = useCallback(() => setEngaged(true), []);

    useEffect(() => {
        pane.value = paneWidth;
    }, [pane, paneWidth]);

    // Read live: Reanimated's own setting only knows the one the app launched with. Kept in
    // a shared value, so a change never renews the handlers (nor the `close` the host holds).
    const { reduceMotion } = useLiveAccessibility();
    const stillMotion = reduceMotion !== false;
    const still = useSharedValue(stillMotion);
    useEffect(() => {
        still.value = stillMotion;
    }, [still, stillMotion]);

    // --- Settling -------------------------------------------------------------------------
    const peekPhase = useRef<'idle' | 'opening' | 'holding' | 'closing'>('idle');
    const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const finishPeek = useCallback(
        (completed: boolean) => {
            if (peekPhase.current === 'idle') return;
            peekPhase.current = 'idle';
            peeking.value = false;
            if (peekTimer.current) clearTimeout(peekTimer.current);
            peekTimer.current = null;
            latest.current.onPeekDone?.(completed);
        },
        [peeking]
    );

    /** The row reached `to` and stayed there: the peek's next step, if one is running. */
    const handleSettled = useCallback(
        (to: SwipeSide) => {
            if (to !== 0) {
                if (peekPhase.current !== 'opening') return;
                peekPhase.current = 'holding';
                peekTimer.current = setTimeout(() => {
                    peekTimer.current = null;
                    peekPhase.current = 'closing';
                    // `close` is declared below; the timer only fires after it exists.
                    closeRef.current();
                }, PEEK_HOLD_MS);
                return;
            }
            // Settled shut, nothing holds it: the machinery dismounts until the next swipe.
            setEngaged(false);
            // Shut before it was seen open (taken away, interrupted) is not a peek.
            if (peekPhase.current !== 'idle') finishPeek(peekPhase.current === 'closing');
        },
        [finishPeek]
    );

    const animateTo = useCallback(
        (to: SwipeSide) => {
            'worklet';
            side.value = to;
            const config = {
                ...SPRING,
                reduceMotion: still.value ? ReduceMotion.Always : ReduceMotion.Never,
            };
            translation.value = withSpring(to * pane.value, config, finished => {
                if (finished) scheduleOnRN(handleSettled, to);
            });
        },
        [side, translation, pane, still, handleSettled]
    );

    const close = useCallback(() => {
        setOpen(false);
        animateTo(0);
    }, [animateTo]);
    const closeRef = useRef(close);
    closeRef.current = close;

    /** A drag let go on `to`: the content's touches follow, and an open by hand is the host's. */
    const handleSettledByHand = useCallback(
        (to: SwipeSide) => {
            setOpen(to !== 0);
            if (to !== 0) latest.current.onOpen?.(close);
        },
        [close]
    );

    const cancelPeek = useCallback(() => {
        if (peekPhase.current === 'idle') return;
        finishPeek(false);
        close();
    }, [finishPeek, close]);
    const pressLid = useCallback(() => {
        finishPeek(false);
        close();
    }, [finishPeek, close]);
    /** A touch cut the peek short; the UI thread already sent the row home. */
    const peekTouched = useCallback(() => {
        finishPeek(false);
        setOpen(false);
    }, [finishPeek]);

    useEffect(() => {
        if (!peek || !live || !hasLeading) return;
        peekPhase.current = 'opening';
        peeking.value = true;
        setEngaged(true);
        setOpen(true);
        animateTo(leadingSide);
        return cancelPeek;
    }, [peek, live, hasLeading, leadingSide, peeking, animateTo, cancelPeek]);

    useEffect(
        () => () => {
            if (peekTimer.current) clearTimeout(peekTimer.current);
        },
        []
    );

    // An open row closes when its actions are taken away.
    const wasLive = useRef(live);
    useEffect(() => {
        if (wasLive.current && !live) close();
        wasLive.current = live;
    }, [live, close]);

    /**
     * A movement cut short ends where it was going. A tab left is paused half a second after
     * the tabs come to rest (`TabActivity`), sooner than a row settles: the pause takes the
     * row's effects off, and Reanimated stops a shared value's movement with them, where it
     * stands. The row would come back a few points open, its machinery still mounted, and
     * nothing would shut it — its host let go of it as it sent it home. So a row engaged as its
     * effects go stands on its side at once and hears that it settled, as at a spring's end.
     *
     * Declared after the shared values and after every effect that may still send the row
     * somewhere, so it runs after them; on the UI thread, where `side` is what they sent.
     */
    const engagedNow = useRef(engaged);
    engagedNow.current = engaged;
    const standSettled = useCallback(() => {
        'worklet';
        const to = side.value;
        translation.value = to * pane.value;
        scheduleOnRN(handleSettled, to);
    }, [side, translation, pane, handleSettled]);
    useEffect(
        () => () => {
            if (engagedNow.current) scheduleOnUI(standSettled);
        },
        [standSettled]
    );

    /**
     * A touch on the row ends the peek, wherever it lands: on the UI thread, so a fast drag
     * that follows is never overtaken by a close still on its way back from JavaScript.
     */
    const stopPeekOnTouch = useCallback(() => {
        'worklet';
        if (!peeking.value) return;
        peeking.value = false;
        animateTo(0);
        scheduleOnRN(peekTouched);
    }, [peeking, animateTo, peekTouched]);

    // --- Running an action ----------------------------------------------------------------
    // A full swipe is the person's open too, if only for a moment: the host learns of it
    // (and of the gesture) before the action runs, as it would of a row opened and tapped.
    const run = useCallback(
        (from: SwipeSide) => {
            const action = from === 1 ? latest.current.leftAction : latest.current.rightAction;
            setOpen(false);
            latest.current.onOpen?.(close);
            action?.onPress();
        },
        [close]
    );
    /** A drag taken away (by the list, by the system) goes back to where it began, unreported. */
    const handleTakenAway = useCallback((to: SwipeSide) => {
        setOpen(to !== 0);
    }, []);

    // --- The gesture ----------------------------------------------------------------------
    const pan = useMemo(
        () =>
            Gesture.Pan()
                .enabled(live)
                .activeOffsetX([-DRAG_OFFSET, DRAG_OFFSET])
                .enableTrackpadTwoFingerGesture(true)
                // A touch anywhere on the row stops the peek; it was never the person's.
                .onBegin(stopPeekOnTouch)
                .onStart(() => {
                    'worklet';
                    scheduleOnRN(engage);
                    cancelAnimation(translation);
                    // A row grabbed again while it settles moves on from where it stands, but
                    // is judged by where it was going: one on its way shut (a peek a touch just
                    // ended, a row the list closed) starts from rest, never from an open side
                    // nobody chose.
                    startOffset.value = translation.value;
                    startSide.value = side.value;
                    armed.value = 0;
                })
                .onUpdate(event => {
                    'worklet';
                    let travelled = startOffset.value + event.translationX;
                    // No side without an action, and an open row only shuts, never flips.
                    if (!hasLeft || startSide.value === -1) travelled = Math.min(travelled, 0);
                    if (!hasRight || startSide.value === 1) travelled = Math.max(travelled, 0);
                    translation.value = travelled;
                    const towards: SwipeSide = travelled > 0 ? 1 : -1;
                    const now =
                        travelled !== 0 &&
                        swipeCommitArmed(travelled, pane.value, armed.value === towards);
                    if (now && armed.value !== towards) {
                        armed.value = towards;
                        scheduleOnRN(armFeedback);
                    } else if (!now && armed.value !== 0) {
                        armed.value = 0;
                        scheduleOnRN(disarmFeedback);
                    }
                })
                // `success` is false when the drag was taken away rather than let go of —
                // the list took it for a scroll, the system for its own gesture. Not a
                // release: it never runs the action, though the row still settles.
                .onEnd((event, success) => {
                    'worklet';
                    const wasArmed = armed.value;
                    armed.value = 0;
                    const target = swipeReleaseSide(
                        startSide.value,
                        translation.value,
                        event.velocityX,
                        pane.value,
                        { left: hasLeft, right: hasRight }
                    );
                    if (wasArmed !== 0 && success && target === wasArmed) {
                        animateTo(0);
                        scheduleOnRN(run, wasArmed);
                        return;
                    }
                    if (wasArmed !== 0) scheduleOnRN(disarmFeedback);
                    if (!success) {
                        animateTo(startSide.value);
                        scheduleOnRN(handleTakenAway, startSide.value);
                        return;
                    }
                    animateTo(target);
                    scheduleOnRN(handleSettledByHand, target);
                }),
        [
            live,
            hasLeft,
            hasRight,
            engage,
            stopPeekOnTouch,
            translation,
            side,
            startOffset,
            startSide,
            pane,
            armed,
            animateTo,
            run,
            handleSettledByHand,
            handleTakenAway,
        ]
    );

    // --- What the panes draw ----------------------------------------------------------------
    // A pane is an offer only while its row is open by hand: one already on its way shut
    // (closed by the list on an account or network change, say) takes no press as it slides
    // away, and neither does the peek's, which only shows the gesture.
    const pressLeft = useCallback(() => {
        if (side.value !== 1 || peekPhase.current !== 'idle') return;
        close();
        latest.current.leftAction?.onPress();
    }, [side, close]);
    const pressRight = useCallback(() => {
        if (side.value !== -1 || peekPhase.current !== 'idle') return;
        close();
        latest.current.rightAction?.onPress();
    }, [side, close]);

    const contentStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: translation.value }],
    }));

    // --- Accessibility ------------------------------------------------------------------------
    const accessibilityActions = useMemo(
        () => swipeAccessibilityActions(live, leading, trailing),
        [live, leading?.label, trailing?.label]
    );
    const onAccessibilityAction = useCallback((event: AccessibilityActionEvent) => {
        const { actionName } = event.nativeEvent;
        const action =
            actionName === 'leading'
                ? latest.current.leading
                : actionName === 'trailing'
                  ? latest.current.trailing
                  : undefined;
        action?.onPress();
    }, []);
    const accessibility = useMemo<SwipeRowAccessibility>(
        () => ({
            accessibilityActions,
            onAccessibilityAction: accessibilityActions ? onAccessibilityAction : undefined,
        }),
        [accessibilityActions, onAccessibilityAction]
    );

    const gutter = gutterStyles(useModeLayout());
    const { colors } = useTheme();
    const s = styles(colors);

    return (
        <GestureDetector gesture={pan} touchAction="pan-y">
            <View collapsable={false} style={[s.row, bleed ? gutter.bleed : undefined]}>
                {engaged && leftAction && (
                    <PaneLayer
                        shownWhen={1}
                        translation={translation}
                        style={[s.panes, s.leftPanes]}
                    >
                        <ActionPane
                            action={leftAction}
                            edge={1}
                            translation={translation}
                            armed={armed}
                            stillMotion={stillMotion}
                            width={paneWidth}
                            onPress={pressLeft}
                        />
                    </PaneLayer>
                )}
                {engaged && rightAction && (
                    <PaneLayer
                        shownWhen={-1}
                        translation={translation}
                        style={[s.panes, s.rightPanes]}
                    >
                        <ActionPane
                            action={rightAction}
                            edge={-1}
                            translation={translation}
                            armed={armed}
                            stillMotion={stillMotion}
                            width={paneWidth}
                            onPress={pressRight}
                        />
                    </PaneLayer>
                )}
                <Animated.View style={[contentStyle, bleed ? gutter.bleedContent : undefined]}>
                    {children(accessibility)}
                    {/* An open row's content is a lid: the overlay takes every touch the
                    content would, and a tap on it closes the row and nothing else. It
                    replaces both the old shut-tap gesture and the pointer-events switch,
                    costing nothing while the row is shut. */}
                    {open && (
                        <Pressable
                            style={StyleSheet.absoluteFill}
                            onPress={pressLid}
                            accessible={false}
                        />
                    )}
                </Animated.View>
            </View>
        </GestureDetector>
    );
}

/**
 * One side's layer: visible only while the row is uncovered towards it. Mounted only while
 * the row is engaged, it carries its own shown-style, so a resting row holds no mapper for it.
 */
function PaneLayer({
    shownWhen,
    translation,
    style,
    children,
}: {
    shownWhen: 1 | -1;
    translation: SharedValue<number>;
    style: StyleProp<ViewStyle>;
    children: React.ReactNode;
}) {
    const shown = useAnimatedStyle(() => ({
        opacity: (shownWhen === 1 ? translation.value > 0 : translation.value < 0) ? 1 : 0,
    }));
    return (
        <Animated.View pointerEvents="box-none" style={[style, shown]}>
            {children}
        </Animated.View>
    );
}

interface ActionPaneProps {
    action: SwipeAction;
    /** 1: the pane on the left edge (uncovered by a swipe to the right); -1: the right edge. */
    edge: 1 | -1;
    translation: SharedValue<number>;
    armed: SharedValue<SwipeSide>;
    stillMotion: boolean;
    width: number;
    onPress: () => void;
}

/**
 * One revealed action, `width` wide (the row opens to it); the fill under it is a childless
 * strip as wide as the swipe has uncovered. The label rides the row's edge while it slides
 * in, waits at its pane through the overshoot, and follows the row again once the swipe is
 * armed — where letting go would run it.
 */
function ActionPane({
    action,
    edge,
    translation,
    armed,
    stillMotion,
    width,
    onPress,
}: ActionPaneProps) {
    const { colors } = useTheme();
    const s = styles(colors);
    const paint = variantColors(colors, action.variant);
    const armedProgress = useSharedValue(0);

    useAnimatedReaction(
        () => armed.value === edge,
        (on, previous) => {
            if (on !== previous)
                armedProgress.value = withTiming(on ? 1 : 0, {
                    duration: stillMotion ? 0 : ARM_MS,
                });
        },
        [edge, stillMotion]
    );

    const fillStyle = useAnimatedStyle(() => ({
        width: Math.max(translation.value * edge, 0),
    }));
    const labelStyle = useAnimatedStyle(() => {
        const beyond = Math.max(translation.value * edge, 0) - width;
        const offset = Math.min(beyond, 0) + armedProgress.value * Math.max(beyond, 0);
        return { transform: [{ translateX: offset * edge }] };
    });
    const anchor = paneEdgeAnchor(edge);

    return (
        <View
            style={{ width }}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
        >
            <Animated.View
                style={[s.fill, anchor, { backgroundColor: paint.background }, fillStyle]}
            />
            <Animated.View style={[s.labelBox, anchor, { width }, labelStyle]}>
                <Pressable
                    style={s.press}
                    onPress={onPress}
                    testID={action.testID}
                    accessible={false}
                >
                    <Text
                        style={[s.label, { color: paint.ink }]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={chromeMaxFontMultiplier}
                    >
                        {action.label}
                    </Text>
                </Pressable>
            </Animated.View>
        </View>
    );
}

const gutterStyles = memoStyles((layout: ModeLayout) =>
    StyleSheet.create({
        bleed: { marginHorizontal: -layout.screenPadding },
        bleedContent: { paddingHorizontal: layout.screenPadding },
    })
);

const styles = memoStyles((_colors: ColorPalette) =>
    StyleSheet.create({
        row: { overflow: 'hidden' },
        panes: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, overflow: 'hidden' },
        leftPanes: { flexDirection: RTL ? 'row-reverse' : 'row' },
        rightPanes: { flexDirection: RTL ? 'row' : 'row-reverse' },
        fill: { position: 'absolute', top: 0, bottom: 0 },
        labelBox: { position: 'absolute', top: 0, bottom: 0 },
        press: {
            flex: 1,
            minHeight: componentSizes.touchTarget,
            alignItems: 'center',
            justifyContent: 'center',
        },
        // The app's Buy/Sell buttons' own label (AppButton).
        label: {
            fontFamily: typography.fontFamily.semiBold,
            fontSize: typography.fontSize.base,
        },
    })
);
