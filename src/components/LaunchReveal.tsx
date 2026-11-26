/**
 * The launch reveal: the network gathers into the lettermark, locks, and the
 * lettermark grows into a mask the app opens through (`launch-timeline.ts`).
 *
 * It plays at a cold start and after every real unlock — never on a launch that opens on
 * Welcome, which has an entrance of its own. It begins as the dark page ground with its
 * points drifting (the same ground and points the App Lock screen stands on, so lifting that
 * screen shows the same frame) and waits there until it has somewhere to open onto: the root
 * navigator has said whether Welcome is ahead, that screen is drawn, and App Lock is not
 * covering it.
 * Under Reduce Motion the points stand still and the ground dissolves instead.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { BlurMask, Canvas, FillType, Path, usePathValue } from '@shopify/react-native-skia';
import Animated, {
    Easing,
    interpolateColor,
    makeMutable,
    ReduceMotion,
    useAnimatedReaction,
    useAnimatedStyle,
    useDerivedValue,
    useReducedMotion,
    useSharedValue,
    withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { isAppLockCovered } from '@/src/lib/app-lock';
import { onAppSurfaceReady } from '@/src/lib/app-surface-readiness';
import {
    hasLaunchRevealEnded,
    markLaunchRevealDone,
    setLaunchRevealShowing,
    isLaunchRevealShowing,
    subscribeLaunchRevealShowing,
    onWelcomeCompleted,
    markLaunchRevealOpening,
    onFirstScreenDrawn,
    onLaunchKind,
} from '@/src/lib/launch-reveal';
import {
    LETTERMARK_CENTER,
    LETTERMARK_INK,
    LETTERMARK_OUTLINES,
} from '@/src/lib/welcome/lettermark';
import {
    appScale,
    dotsAlpha,
    gatherInk,
    gatherProgress,
    gatherRadius,
    LAUNCH_DISSOLVE_MS,
    LAUNCH_PACE,
    gatherDot,
    revealGeometry,
    revealPlays,
    LAUNCH_TIMELINE_MS,
    lockAmount,
    washAlpha,
    zoomScale,
    type LaunchKind,
} from '@/src/lib/welcome/launch-timeline';
import { createWelcomeNetworkModel } from '@/src/lib/welcome/network-scenes';
import { LaunchNetwork, useLaunchNetwork } from '@/src/components/welcome/LaunchNetwork';
import {
    lineBand,
    lineBandOpacity,
    NETWORK_DOT_RADIUS,
    NETWORK_LINE_WIDTH,
    networkPoint,
    networkRadius,
} from '@/src/lib/welcome/launch-network';
import { cinematicColors } from '@/src/theme';

/** If the first screen never reports, the reveal stops waiting after this long. */
const WAIT_LIMIT_MS = 4000;

const swallowTouch = () => true;

/** The gathering points' glow, about three times the point, and its strength against it. */
const GLOW_RADIUS = 4.5;
const GLOW_SHARE = 0.18;
/** How long the waiting network's lines take to let go as the gathering starts. */
const LINES_LET_GO_MS = 250;
/** How long the lettermark's extra points take to come in. */
const JOINING_SPAN_MS = 200;
/**
 * How far into the zoom the plain ground stays up under the canvas. The ground
 * is a native view and leaves in the very frame it is told to; the canvas
 * shows its new picture a frame later — handing over in one frame left a
 * frame with neither, the app bare between the locked glyph and the zoom.
 * Leaving a few frames late is invisible: outside the opening the mask paints
 * the same ground, and inside it the glyph's white wash is still near-opaque.
 */
const GROUND_HANDOFF_MS = 25;

/** The app's scale while the mask opens over it. 1 whenever no reveal is playing. */
const launchAppScale = makeMutable(1);

/** The style the app's root wears so it settles as the mask opens. */
export function useLaunchAppScaleStyle() {
    // Animated styles are patches: omitting transform leaves Reanimated's retained
    // scale intact. Publish identity too, so the reset reaches native and settled props.
    return useAnimatedStyle(() => ({ transform: [{ scale: launchAppScale.value }] }));
}

type Phase = 'waiting' | 'playing' | 'done';

/** The lettermark's outlines, scaled about its centre to `width` and set at (cx, cy). */
function addGlyph(
    builder: {
        moveTo(x: number, y: number): unknown;
        lineTo(x: number, y: number): unknown;
        close(): unknown;
    },
    cx: number,
    cy: number,
    width: number
): void {
    'worklet';
    const k = width / LETTERMARK_INK.width;
    for (let o = 0; o < LETTERMARK_OUTLINES.length; o++) {
        const outline = LETTERMARK_OUTLINES[o];
        for (let p = 0; p < outline.length; p++) {
            const x = cx + (outline[p][0] - LETTERMARK_CENTER.x) * k;
            const y = cy + (outline[p][1] - LETTERMARK_CENTER.y) * k;
            if (p === 0) builder.moveTo(x, y);
            else builder.lineTo(x, y);
        }
        builder.close();
    }
}

export function LaunchReveal() {
    const { width, height } = useWindowDimensions();
    const { state: lockState } = useAppLock();
    const reducedNow = useReducedMotion();
    // Decided as the reveal starts and kept: a setting read late never switches it midway.
    const [reduced, setReduced] = useState<boolean | null>(null);
    const [phase, setPhase] = useState<Phase>(() => (hasLaunchRevealEnded() ? 'done' : 'waiting'));
    const [kind, setKind] = useState<LaunchKind | null>(null);
    // The wall-clock moment the gathering leaves the waiting network, fixed as it starts to
    // play: its first frame already draws the points where the waiting network had them.
    const [startedAt, setStartedAt] = useState(0);
    const [screenDrawn, setScreenDrawn] = useState(false);
    const [surfaceReady, setSurfaceReady] = useState(false);
    // The play whose wait for the first screen ran out, by its `startedAt`.
    const [waitedOutFor, setWaitedOutFor] = useState(0);
    const covered = isAppLockCovered(lockState);
    // A session locked by App Lock opens through the reveal again once it is unlocked.
    const lockedSession = lockState.status === 'enabled' && lockState.session !== 'unlocked';

    useEffect(() => onLaunchKind(setKind), []);
    useEffect(() => onWelcomeCompleted(() => setKind('returning')), []);
    // Locked again after the reveal has played: wait behind the lock screen to play once more.
    useEffect(() => {
        if (phase === 'done' && lockedSession) {
            setReduced(null);
            setPhase('waiting');
        }
    }, [phase, lockedSession]);
    useEffect(() => onFirstScreenDrawn(() => setScreenDrawn(true)), []);
    useEffect(() => onAppSurfaceReady(() => setSurfaceReady(true)), []);
    // Counted from the play, not from the surface: behind App Lock nothing is opening yet, and
    // a wait spent there must not let the mask open onto a screen not drawn after unlock.
    useEffect(() => {
        if (phase !== 'playing') return;
        const timer = setTimeout(() => setWaitedOutFor(startedAt), WAIT_LIMIT_MS);
        return () => clearTimeout(timer);
    }, [phase, startedAt]);
    const waitedOut = phase === 'playing' && waitedOutFor === startedAt;

    // The gathering starts as soon as the surface is up, so the animation HIDES the
    // remaining hydration instead of waiting behind it; only the app's entrance (the
    // opening of the mask) waits for the first screen to actually be drawn.
    const ready = surfaceReady && !covered && kind !== null;

    const finish = useCallback(() => {
        launchAppScale.value = 1;
        setPhase('done');
        markLaunchRevealDone();
    }, []);
    useEffect(() => {
        if (phase !== 'waiting' || !ready) return;
        // Welcome is ahead of them: no lettermark, straight to Welcome's entrance.
        if (kind !== null && !revealPlays(kind)) {
            finish();
            return;
        }
        setReduced(reducedNow);
        setStartedAt(Date.now());
        setPhase('playing');
    }, [phase, ready, reducedNow, kind, finish]);

    useEffect(() => setLaunchRevealShowing(phase !== 'done'), [phase]);

    // Once played, the reveal is gone from the tree until App Lock locks the session again.
    if (phase === 'done') return null;
    return (
        <RevealPlayer
            playing={phase === 'playing'}
            startedAt={startedAt}
            showWaiting={kind === 'returning'}
            reduced={reduced ?? reducedNow}
            pace={LAUNCH_PACE}
            width={width}
            height={height}
            appDrawn={screenDrawn || waitedOut}
            onFinish={finish}
        />
    );
}

/** The reveal itself: mounted only until it has played. */
function RevealPlayer({
    playing,
    startedAt,
    showWaiting,
    reduced,
    pace,
    width,
    height,
    appDrawn,
    onFinish,
}: {
    playing: boolean;
    /** The wall-clock moment the gathering left the waiting network: it starts from there. */
    startedAt: number;
    /** Whether the waiting network shows: not on a launch that goes straight to Welcome. */
    showWaiting: boolean;
    reduced: boolean;
    pace: number;
    width: number;
    height: number;
    /** The first screen exists under the mask; until then the opening holds. */
    appDrawn: boolean;
    onFinish: () => void;
}) {
    const t = useSharedValue(0);
    useEffect(() => {
        if (!playing || reduced) return;
        // The gathering, up to the brink of the opening: it may play over a screen
        // that is still hydrating, so it never waits for one.
        t.value = withTiming(LAUNCH_TIMELINE_MS.opening, {
            duration: LAUNCH_TIMELINE_MS.opening * pace,
            easing: Easing.linear,
            reduceMotion: ReduceMotion.Never,
        });
    }, [playing, reduced, pace, t]);
    useEffect(() => {
        if (!playing) return;
        if (reduced) {
            markLaunchRevealOpening();
            // Its own clock, not the system's Reduce Motion: the dissolve is the reduced form.
            t.value = withTiming(
                LAUNCH_DISSOLVE_MS,
                {
                    duration: LAUNCH_DISSOLVE_MS,
                    easing: Easing.linear,
                    reduceMotion: ReduceMotion.Never,
                },
                finished => {
                    if (finished) scheduleOnRN(onFinish);
                }
            );
            return;
        }
        if (!appDrawn) return;
        // The opening and everything after it, allowed only once the screen under the
        // mask is real. Started early (the usual case) this is the same linear clock
        // the reveal always had; started late it resumes from the held frame.
        const remaining = Math.max(0, LAUNCH_TIMELINE_MS.end - t.value) * pace;
        t.value = withTiming(
            LAUNCH_TIMELINE_MS.end,
            { duration: remaining, easing: Easing.linear, reduceMotion: ReduceMotion.Never },
            finished => {
                if (finished) scheduleOnRN(onFinish);
            }
        );
    }, [playing, reduced, appDrawn, pace, t, onFinish]);

    // The opening as the mask starts to grow, and the app settling under it — only while the reveal plays, and never under the dissolve.
    useAnimatedReaction(
        () => t.value,
        (now, previous) => {
            if (!playing) return;
            if (reduced) {
                launchAppScale.value = 1;
                return;
            }
            const before = previous ?? 0;
            if (before < LAUNCH_TIMELINE_MS.opening && now >= LAUNCH_TIMELINE_MS.opening) {
                scheduleOnRN(markLaunchRevealOpening);
            }
            launchAppScale.value = appScale(now);
        },
        [reduced, playing]
    );

    const net = useLaunchNetwork();
    const model = useMemo(() => createWelcomeNetworkModel(net.count), [net.count]);
    const geometry = useMemo(() => revealGeometry(width, height), [width, height]);
    const { cx, cy, glyph: glyphWidth } = geometry;

    // A point of the gathering: it leaves from where it stood in the waiting network at the
    // start, with the size it had then, and settles into the glyph at the network's own size.
    const dotAt = (i: number, now: number, start: number) => {
        'worklet';
        const e = gatherProgress(now, model.delay[i]);
        const from = networkPoint(net, i, start);
        const p = gatherDot(
            from[0],
            from[1],
            model.glyph[i * 2],
            model.glyph[i * 2 + 1],
            e,
            geometry
        );
        const r0 = i < net.visible ? networkRadius(net, i, start) : NETWORK_DOT_RADIUS;
        return [p[0], p[1], e, gatherRadius(r0, e)];
    };

    // The points that were showing and the points that join them, each with its glow. They
    // stay the network's thin points all the way in; only the solid glyph is solid.
    const shownGlow = usePathValue(builder => {
        'worklet';
        for (let i = 0; i < net.visible; i++) {
            const d = dotAt(i, t.value, startedAt);
            builder.addCircle(d[0], d[1], GLOW_RADIUS);
        }
    });
    const joiningGlow = usePathValue(builder => {
        'worklet';
        for (let i = net.visible; i < model.count; i++) {
            const d = dotAt(i, t.value, startedAt);
            builder.addCircle(d[0], d[1], GLOW_RADIUS);
        }
    });
    const shownDots = usePathValue(builder => {
        'worklet';
        for (let i = 0; i < net.visible; i++) {
            const d = dotAt(i, t.value, startedAt);
            builder.addCircle(d[0], d[1], d[3]);
        }
    });
    const joiningDots = usePathValue(builder => {
        'worklet';
        for (let i = net.visible; i < model.count; i++) {
            const d = dotAt(i, t.value, startedAt);
            builder.addCircle(d[0], d[1], d[3]);
        }
    });
    // Every point turns from the accent to the lettermark's white at once, over the whole
    // gathering — one point flipping at a time read as flicker.
    const dotsInk = useDerivedValue(() =>
        interpolateColor(
            gatherInk(t.value),
            [0, 1],
            [cinematicColors.accent, cinematicColors.foreground]
        )
    );
    // The waiting network's lines, carried with their points and let go of quickly.
    const linesOf = (
        builder: { moveTo(x: number, y: number): unknown; lineTo(x: number, y: number): unknown },
        band: number,
        now: number,
        start: number
    ) => {
        'worklet';
        for (let k = 0; k < net.links.length; k += 2) {
            const a = dotAt(net.links[k], now, start);
            const b = dotAt(net.links[k + 1], now, start);
            if (lineBand(Math.hypot(a[0] - b[0], a[1] - b[1])) !== band) continue;
            builder.moveTo(a[0], a[1]);
            builder.lineTo(b[0], b[1]);
        }
    };
    const lines0 = usePathValue(builder => {
        'worklet';
        linesOf(builder, 0, t.value, startedAt);
    });
    const lines1 = usePathValue(builder => {
        'worklet';
        linesOf(builder, 1, t.value, startedAt);
    });
    const lines2 = usePathValue(builder => {
        'worklet';
        linesOf(builder, 2, t.value, startedAt);
    });
    const solidGlyph = usePathValue(builder => {
        'worklet';
        addGlyph(builder, cx, cy, glyphWidth);
    });
    const mask = usePathValue(builder => {
        'worklet';
        builder.addRect({ x: 0, y: 0, width, height });
        addGlyph(builder, cx, cy, glyphWidth * zoomScale(t.value));
        builder.setFillType(FillType.EvenOdd);
    });
    const washGlyph = usePathValue(builder => {
        'worklet';
        addGlyph(builder, cx, cy, glyphWidth * zoomScale(t.value));
    });

    const beforeZoom = useDerivedValue(() => (t.value < LAUNCH_TIMELINE_MS.zoom ? 1 : 0));
    const zooming = useDerivedValue(() => (t.value >= LAUNCH_TIMELINE_MS.zoom ? 1 : 0));
    // Until it plays, the waiting network is drawn by `LaunchNetwork` instead.
    const playingNow = playing ? 1 : 0;
    const dotsOpacity = useDerivedValue(() => dotsAlpha(t.value) * beforeZoom.value * playingNow);
    // The glow comes up and the lines let go over the gathering's first moments; the
    // points the lettermark still needs come in as the gathering gets under way.
    const lettingGo = useDerivedValue(() => Math.min(1, t.value / LINES_LET_GO_MS));
    const glowOpacity = useDerivedValue(() => dotsOpacity.value * GLOW_SHARE * lettingGo.value);
    const joiningOpacity = useDerivedValue(
        () =>
            dotsOpacity.value *
            Math.min(1, Math.max(0, (t.value - LAUNCH_TIMELINE_MS.gatherStart) / JOINING_SPAN_MS))
    );
    // The joining points' glow comes in with them, not before.
    const joiningGlowOpacity = useDerivedValue(
        () => joiningOpacity.value * GLOW_SHARE * lettingGo.value
    );
    // Each reads `lettingGo` itself: a derived value follows only what it reads directly.
    const lines0Opacity = useDerivedValue(
        () => lineBandOpacity(0) * (1 - lettingGo.value) * playingNow
    );
    const lines1Opacity = useDerivedValue(
        () => lineBandOpacity(1) * (1 - lettingGo.value) * playingNow
    );
    const lines2Opacity = useDerivedValue(
        () => lineBandOpacity(2) * (1 - lettingGo.value) * playingNow
    );
    const glyphOpacity = useDerivedValue(() => lockAmount(t.value) * beforeZoom.value);
    const glyphGlowOpacity = useDerivedValue(
        () => glyphOpacity.value * 0.8 * (1 - Math.min(1, Math.max(0, (t.value - 600) / 120)))
    );
    const washOpacity = useDerivedValue(() => washAlpha(t.value) * zooming.value);
    const dissolve = useDerivedValue(() => 1 - Math.min(1, t.value / LAUNCH_DISSOLVE_MS));

    const groundStyle = useAnimatedStyle(() => ({
        opacity: reduced
            ? dissolve.value
            : t.value < LAUNCH_TIMELINE_MS.zoom + GROUND_HANDOFF_MS
              ? 1
              : 0,
    }));
    const idleStyle = useAnimatedStyle(() => ({ opacity: reduced ? dissolve.value : 1 }));

    return (
        // While the reveal is up it takes every touch: the first screen is already laid out
        // under the ground, and a tap must not press a button nobody can see yet.
        <View
            testID="launch-reveal"
            style={StyleSheet.absoluteFill}
            accessible={false}
            onStartShouldSetResponder={swallowTouch}
            onMoveShouldSetResponder={swallowTouch}
        >
            <StatusBar style="light" />
            {/* The ground is a plain view, not a canvas fill: it is on screen from the very
                first frame, before the canvas has drawn anything, so the app never shows
                through between the splash and the reveal. */}
            <Animated.View style={[styles.ground, groundStyle]} />
            {/* The waiting network; under the dissolve it stands still and fades with it. */}
            {(!playing && showWaiting) || (playing && reduced) ? (
                <Animated.View style={[StyleSheet.absoluteFill, idleStyle]}>
                    <LaunchNetwork still={reduced} />
                </Animated.View>
            ) : null}
            <Canvas style={StyleSheet.absoluteFill}>
                {reduced ? null : (
                    <>
                        <Path
                            path={lines0}
                            style="stroke"
                            strokeWidth={NETWORK_LINE_WIDTH}
                            color={cinematicColors.accent}
                            opacity={lines0Opacity}
                        />
                        <Path
                            path={lines1}
                            style="stroke"
                            strokeWidth={NETWORK_LINE_WIDTH}
                            color={cinematicColors.accent}
                            opacity={lines1Opacity}
                        />
                        <Path
                            path={lines2}
                            style="stroke"
                            strokeWidth={NETWORK_LINE_WIDTH}
                            color={cinematicColors.accent}
                            opacity={lines2Opacity}
                        />
                        <Path
                            path={shownGlow}
                            color={cinematicColors.accent}
                            opacity={glowOpacity}
                            blendMode="plus"
                        />
                        <Path
                            path={joiningGlow}
                            color={cinematicColors.accent}
                            opacity={joiningGlowOpacity}
                            blendMode="plus"
                        />
                        <Path path={shownDots} color={dotsInk} opacity={dotsOpacity} />
                        <Path path={joiningDots} color={dotsInk} opacity={joiningOpacity} />
                        <Path
                            path={solidGlyph}
                            color={cinematicColors.accent}
                            opacity={glyphGlowOpacity}
                        >
                            <BlurMask blur={30} style="normal" />
                        </Path>
                        <Path
                            path={solidGlyph}
                            color={cinematicColors.foreground}
                            opacity={glyphOpacity}
                        />
                        <Path path={mask} color={cinematicColors.background} opacity={zooming} />
                        <Path
                            path={washGlyph}
                            color={cinematicColors.foreground}
                            opacity={washOpacity}
                        />
                    </>
                )}
            </Canvas>
        </View>
    );
}

/** The app's root, settling under the reveal's mask. */
export function LaunchScaledRoot({
    children,
    onLayout,
}: {
    children: React.ReactNode;
    onLayout: () => void;
}) {
    const style = useLaunchAppScaleStyle();
    // Under the reveal the app is out of reach for touch and for a screen reader alike: it
    // joins the accessibility tree only while the reveal is gone — and leaves it again each
    // time App Lock brings the reveal back.
    const revealUp = useSyncExternalStore(subscribeLaunchRevealShowing, isLaunchRevealShowing);
    return (
        <Animated.View
            style={[styles.root, style]}
            onLayout={onLayout}
            accessibilityElementsHidden={revealUp}
            importantForAccessibility={revealUp ? 'no-hide-descendants' : 'auto'}
        >
            {children}
        </Animated.View>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1 },
    ground: {
        ...StyleSheet.absoluteFill,
        backgroundColor: cinematicColors.background,
    },
});
