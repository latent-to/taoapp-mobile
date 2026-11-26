/**
 * How switching tabs moves: the scenes and the marker under the active tab read their timing
 * from here, so the two travel as one movement.
 *
 * The navigator gives every tab a progress of its own: 0 for the focused one, -1 for a tab to
 * its left, 1 for one to its right. A jump over several tabs moves only the two that change.
 *
 * Of the two, the tab further right is drawn on top, so it is the one that fades. Chosen to the
 * right, it fades in over the tab left behind as it slides in from the right; leaving to the
 * right, it fades out as it slides away and uncovers the tab chosen to its left. The fade takes
 * only the first stretch of the movement (`fadeSpan`), so the two pages are seen together for
 * an instant, not for the whole switch; the rest is the slide settling. The tab underneath
 * never fades and drifts half as far, so the switch reads like a page laid on or lifted off —
 * and moving right, a tab that is not drawn yet (a first visit mounts it, a later one wakes it
 * from its pause, and either can hold the UI thread past the first frames) leaves the screen
 * it replaces in view, never an empty frame. Under Reduce Motion nothing slides and the marker
 * does not travel.
 *
 * Arriving and leaving fade at the same moment — the start — but from opposite ends of their
 * way, so each has a curve of its own: the navigator gives the tab in focus the arriving one.
 *
 * Which tab is on top is react-native-screens' doing: it stacks a navigator's screens in their
 * order and drops the `zIndex` the tab view sets on them (its `Screen` overrides it), so the
 * later tab lies over the earlier whatever is in focus. In a right-to-left layout the row runs
 * the other way, and every direction here mirrors.
 */
import { Easing as AnimatedEasing, I18nManager } from 'react-native';
import type { BottomTabNavigationOptions } from '@react-navigation/bottom-tabs';

type BottomTabSceneStyleInterpolator = NonNullable<
    BottomTabNavigationOptions['sceneStyleInterpolator']
>;
type TransitionSpec = NonNullable<BottomTabNavigationOptions['transitionSpec']>;

/** The one curve: a decisive start that settles softly (ease-out cubic). */
export const TAB_MOTION_CURVE = [0.33, 1, 0.68, 1] as const;

export const TAB_MOTION = {
    /** A switch, start to settle. */
    duration: 300,
    /** A switch under Reduce Motion: a fade only. */
    reducedDuration: 160,
    /** How far the tab on top travels, as a share of the screen's width. */
    shift: 0.2,
    /** How far the tab underneath drifts, as a share of the travel of the one on top. */
    drift: 0.5,
    /**
     * How much of its way (0 to 1) the tab on top takes to fade: in, as it arrives, or out, as it
     * leaves. Short, so the two pages overlap for an instant; the slide settles after it.
     */
    fadeSpan: 0.25,
    /**
     * Milliseconds the movement waits before it starts — a timer, not a pause anyone sees: the
     * tab chosen renders what it missed while frozen, and the movement starts once that is done.
     */
    startAfter: 1,
} as const;

const [x1, y1, x2, y2] = TAB_MOTION_CURVE;

const sceneSpec: TransitionSpec = {
    animation: 'timing',
    config: {
        duration: TAB_MOTION.duration,
        delay: TAB_MOTION.startAfter,
        easing: AnimatedEasing.bezier(x1, y1, x2, y2),
    },
};

const reducedSceneSpec: TransitionSpec = {
    animation: 'timing',
    config: {
        duration: TAB_MOTION.reducedDuration,
        delay: TAB_MOTION.startAfter,
        easing: AnimatedEasing.linear,
    },
};

/**
 * The tab on top (progress above 0) fades over the first stretch of the movement — arriving, as
 * it leaves the far end; leaving, as it leaves focus. The one underneath (below 0) is whole
 * all the way, to its very end. A heavy tab (a first visit's mount) can hold the UI thread for
 * the whole movement, which then lands at its end in one frame: the tab underneath must still be
 * there, or that frame is empty. A tab a jump passes over is snapped from one side to the other
 * (to opaque, on the left) only after the navigator has detached it (`activityState` 0, in the
 * same render), so it is never drawn there.
 */
const ARRIVING = {
    inputRange: [-1, 0, 1 - TAB_MOTION.fadeSpan, 1],
    outputRange: [1, 1, 1, 0],
};
const LEAVING = { inputRange: [-1, 0, TAB_MOTION.fadeSpan, 1], outputRange: [1, 1, 0, 0] };
type Opacity = typeof ARRIVING;

/** A tab later in the row lies to the right, or to the left in a right-to-left layout. */
function shiftingScenes(
    width: number,
    rtl: boolean,
    opacity: Opacity
): BottomTabSceneStyleInterpolator {
    const distance = width * TAB_MOTION.shift * (rtl ? -1 : 1);
    return ({ current }) => ({
        sceneStyle: {
            opacity: current.progress.interpolate(opacity),
            transform: [
                {
                    translateX: current.progress.interpolate({
                        inputRange: [-1, 0, 1],
                        outputRange: [-distance * TAB_MOTION.drift, 0, distance],
                    }),
                },
            ],
        },
    });
}

function fadingScenes(opacity: Opacity): BottomTabSceneStyleInterpolator {
    return ({ current }) => ({ sceneStyle: { opacity: current.progress.interpolate(opacity) } });
}

/**
 * The navigator's motion for a switch, by the screen's width and the Reduce Motion setting: one
 * timing, and a scene curve for the tab in focus (`arriving`) and for the others (`leaving`).
 */
export function tabSceneMotion(
    width: number,
    reduceMotion: boolean,
    rtl: boolean = I18nManager.isRTL
) {
    return reduceMotion
        ? {
              transitionSpec: reducedSceneSpec,
              arriving: fadingScenes(ARRIVING),
              leaving: fadingScenes(LEAVING),
          }
        : {
              transitionSpec: sceneSpec,
              arriving: shiftingScenes(width, rtl, ARRIVING),
              leaving: shiftingScenes(width, rtl, LEAVING),
          };
}
