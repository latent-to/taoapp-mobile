/**
 * Savant's light: while the assistant listens (its field is open) or thinks (an answer is
 * on its way), the accent and the lavender run slowly round its field and glow softly
 * along the screen's edge — the sign that Savant is here. Savant's
 * alone: a field for anything else wears the plain accent ring.
 *
 * Drawn by Skia on the GPU and turned by Reanimated on the UI thread: no frame of it
 * touches JavaScript or React. One turn value drives every light, so the ring and the
 * edge run as one; the edge's host turns it only while the light shows, and Reduce Motion
 * keeps it still. The keyboard stays above the edge: on a device iOS draws the keyboard
 * in a process of its own, over every window an app can open.
 */
import { useEffect, useState } from 'react';
import {
    AccessibilityInfo,
    AppState,
    Platform,
    StyleSheet,
    View,
    useWindowDimensions,
} from 'react-native';
import {
    BlurMask,
    Canvas,
    Group,
    RoundedRect,
    SweepGradient,
    rrect,
    rect,
    vec,
} from '@shopify/react-native-skia';
import Animated, {
    Easing,
    cancelAnimation,
    makeMutable,
    useAnimatedStyle,
    useDerivedValue,
    useReducedMotion,
    useSharedValue,
    withRepeat,
    withTiming,
    type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { accentRingInks } from '@/src/components/ui/AccentRing';
import { useDisplayCornerRadius } from '@/src/hooks/useDisplayCornerRadius';
import { onAppSettled } from '@/src/lib/app-surface-readiness';
import { useSavantLightOn } from '@/src/lib/savant-light';
import { componentSizes, useTheme, type ColorPalette } from '@/src/theme';

/** The angle every Savant light is turned by, in radians. */
const savantLightTurn = makeMutable(0);

/** One turn of the colours — slow, so it breathes rather than spins. */
const TURN_MS = 3600;
/** The ring the field wears: the app's focus ring, turning. */
const RING_WIDTH = componentSizes.focusRing;
const GLOW_WIDTH = 8;
const GLOW_BLUR = 9;
/**
 * How far the glow reaches past the field's edge: the blur fades out over about three
 * of its own widths, and the canvas must hold all of it, or its edge is cut straight
 * along the canvas's box.
 */
const GLOW_SPREAD = GLOW_WIDTH / 2 + 3 * GLOW_BLUR;
const PREWARM_MS = 1500;

/**
 * The edge light: a stroke on the screen's own outline, blurred inward. Its depth
 * is decorative geometry; page content follows the shared screen gutter.
 */
const EDGE_WIDTH = 6;
const EDGE_BLUR = 4;
/** Each strip holds the stroke's inner half and its blur, and nothing more. */
const EDGE_DEPTH = EDGE_WIDTH / 2 + 3 * EDGE_BLUR;
/** Under Reduce Transparency: a line on the very edge, half of it off the screen. */
const CRISP_EDGE_WIDTH = 6;
/**
 * Where the display does not say its corner (iOS keeps the exact figure private): near
 * enough to today's rounded phone screens, and a light this soft does not show the
 * difference. A phone with a home button has square corners, and its edge is square.
 */
const ROUNDED_SCREEN_CORNER = Platform.OS === 'ios' ? 55 : 40;
const EDGE_FADE_MS = 300;

/**
 * One palette for the light in both themes: the accent and the lavender, closed into a
 * loop so the turn has no seam, and a short run of the brightest ink between them — the
 * point that travels. The glow and the edge are light, not a control's edge, so the 3:1 a
 * ring needs does not bind them; the ring itself keeps it (see `SavantGlow`).
 */
function lightColors(colors: ColorPalette, themeMode: 'light' | 'dark') {
    const accent = colors.accent.primary;
    const lavender = colors.accent.secondary;
    // The brightest ink on each page: the dark page's text, the light page's own ground.
    const point = themeMode === 'dark' ? colors.text.primary : colors.background.primary;
    return {
        loop: [lavender, accent, point, accent, lavender, accent, lavender],
        stops: [0, 0.18, 0.25, 0.32, 0.55, 0.8, 1],
    };
}

const useTurnTransform = () => useDerivedValue(() => [{ rotate: savantLightTurn.value }]);

export function SavantGlow({
    width,
    height,
    radius,
}: {
    /** The field's own size and corner; the glow is drawn round it. */
    width: number;
    height: number;
    radius: number;
}) {
    const { colors, themeMode } = useTheme();
    const transform = useTurnTransform();
    const { loop, stops } = lightColors(colors, themeMode);
    const ringInks = accentRingInks(colors, themeMode);

    const spread = GLOW_SPREAD;
    const center = vec(spread + width / 2, spread + height / 2);
    // Traced on the field's border: half the ring inside the edge, half out.
    const ring = rrect(
        rect(
            spread + RING_WIDTH / 2,
            spread + RING_WIDTH / 2,
            width - RING_WIDTH,
            height - RING_WIDTH
        ),
        radius - RING_WIDTH / 2,
        radius - RING_WIDTH / 2
    );
    const field = rrect(rect(spread, spread, width, height), radius, radius);
    const gradient = (
        <SweepGradient
            c={center}
            colors={loop}
            positions={stops}
            origin={center}
            transform={transform}
        />
    );

    return (
        <View
            pointerEvents="none"
            style={[
                styles.absolute,
                {
                    left: -spread,
                    top: -spread,
                    width: width + 2 * spread,
                    height: height + 2 * spread,
                },
            ]}
        >
            <Canvas style={StyleSheet.absoluteFill}>
                {/* The glow spills outward only: the words typed inside stay clear. On the
                    light page the same light is quieter, or it would read as a smudge. */}
                <Group clip={field} invertClip opacity={themeMode === 'dark' ? 1 : 0.5}>
                    <RoundedRect rect={ring} style="stroke" strokeWidth={GLOW_WIDTH}>
                        {gradient}
                        <BlurMask blur={GLOW_BLUR} style="normal" />
                    </RoundedRect>
                </Group>
                {/* The field's focus ring is a control's edge and keeps the accent ring's
                    inks: turning where they are two, the accent all round where they are
                    one (the light page, where the lavender falls under 3:1). */}
                {ringInks.start === ringInks.end ? (
                    <RoundedRect
                        rect={ring}
                        style="stroke"
                        strokeWidth={RING_WIDTH}
                        color={ringInks.start}
                    />
                ) : (
                    <RoundedRect rect={ring} style="stroke" strokeWidth={RING_WIDTH}>
                        {gradient}
                    </RoundedRect>
                )}
            </Canvas>
        </View>
    );
}

/**
 * The screen's edge, lit while Savant listens or thinks. Drawn through eight small windows
 * — a square at each corner, a thin strip along each side — each showing the same outline,
 * rather than one canvas the size of the screen: a fraction of the pixels to blend over
 * the app on every frame, and no seams.
 *
 * Mounted once, at the app's root. It turns the shared light for as long as the light
 * shows, fades included, and goes out while the app is not in front. Under Reduce
 * Transparency the edge is a crisp line with no haze over the content.
 */
export function SavantEdgeLight() {
    const on = useSavantLightOn();
    const reducedMotion = useReducedMotion();
    const [appActive, setAppActive] = useState(AppState.currentState === 'active');
    const [reduceTransparency, setReduceTransparency] = useState(false);
    const [mounted, setMounted] = useState(false);
    const opacity = useSharedValue(0);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', state =>
            setAppActive(state === 'active')
        );
        return () => subscription.remove();
    }, []);

    useEffect(() => {
        let alive = true;
        void AccessibilityInfo.isReduceTransparencyEnabled().then(value => {
            if (alive) setReduceTransparency(value);
        });
        const subscription = AccessibilityInfo.addEventListener(
            'reduceTransparencyChanged',
            setReduceTransparency
        );
        return () => {
            alive = false;
            subscription.remove();
        };
    }, []);

    // The shared turn runs while any light shows — through the fades too, so the colours
    // never stop before they are gone — and never under Reduce Motion.
    const turning = (on || mounted) && !reducedMotion;
    useEffect(() => {
        if (!turning) return;
        const from = savantLightTurn.value % (2 * Math.PI);
        savantLightTurn.value = from;
        savantLightTurn.value = withRepeat(
            withTiming(from + 2 * Math.PI, { duration: TURN_MS, easing: Easing.linear }),
            -1,
            false
        );
        return () => cancelAnimation(savantLightTurn);
    }, [turning]);

    const shown = on && appActive;
    useEffect(() => {
        if (shown) {
            setMounted(true);
            opacity.value = withTiming(1, { duration: EDGE_FADE_MS });
            return;
        }
        opacity.value = withTiming(0, { duration: EDGE_FADE_MS });
        const timer = setTimeout(() => setMounted(false), EDGE_FADE_MS);
        return () => clearTimeout(timer);
    }, [shown, opacity]);

    const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
    if (!mounted) return null;
    return (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, fadeStyle]}>
            <EdgeStrips soft={!reduceTransparency} />
        </Animated.View>
    );
}

/** The screen's corner radius: the display's own where it says (Android), else an estimate. */
function useScreenCorner(): number {
    const { bottom } = useSafeAreaInsets();
    const displayCorner = useDisplayCornerRadius();
    if (displayCorner !== null) return displayCorner;
    // No home indicator below the content means a home button, and square corners.
    return Platform.OS === 'ios' && bottom === 0 ? 0 : ROUNDED_SCREEN_CORNER;
}

function EdgeStrips({ soft }: { soft: boolean }) {
    const { width, height } = useWindowDimensions();
    const transform = useTurnTransform();
    const corner = useScreenCorner();
    const d = EDGE_DEPTH;
    // The corner squares hold the outline's curve; with square corners they are the
    // strips' own depth.
    const c = Math.max(corner, d);
    const strip = { soft, transform, corner };
    // A square for each corner, where the outline curves, and a thin strip for each
    // straight run between them: every pixel of the lit outline is drawn by exactly one.
    return (
        <>
            <EdgeStrip {...strip} x={0} y={0} w={c} h={c} />
            <EdgeStrip {...strip} x={width - c} y={0} w={c} h={c} />
            <EdgeStrip {...strip} x={0} y={height - c} w={c} h={c} />
            <EdgeStrip {...strip} x={width - c} y={height - c} w={c} h={c} />
            <EdgeStrip {...strip} x={c} y={0} w={width - 2 * c} h={d} />
            <EdgeStrip {...strip} x={c} y={height - d} w={width - 2 * c} h={d} />
            <EdgeStrip {...strip} x={0} y={c} w={d} h={height - 2 * c} />
            <EdgeStrip {...strip} x={width - d} y={c} w={d} h={height - 2 * c} />
        </>
    );
}

/** One window onto the screen's lit outline, at its own place on the screen. */
function EdgeStrip({
    x,
    y,
    w,
    h,
    soft,
    transform,
    corner,
}: {
    x: number;
    y: number;
    w: number;
    h: number;
    /** Off under Reduce Transparency: the crisp line alone, no haze over the content. */
    soft: boolean;
    /** The shared turn, derived once for every strip. */
    transform: SharedValue<{ rotate: number }[]>;
    corner: number;
}) {
    const { colors, themeMode } = useTheme();
    const screen = useWindowDimensions();
    const { loop, stops } = lightColors(colors, themeMode);
    const center = vec(screen.width / 2, screen.height / 2);
    const outline = rrect(rect(0, 0, screen.width, screen.height), corner, corner);
    return (
        <View
            pointerEvents="none"
            style={[styles.absolute, { left: x, top: y, width: w, height: h }]}
        >
            <Canvas style={StyleSheet.absoluteFill}>
                {/* The whole screen's outline, moved so this strip's corner is the origin. */}
                <Group
                    transform={[{ translateX: -x }, { translateY: -y }]}
                    opacity={themeMode === 'dark' ? 0.9 : 0.55}
                >
                    <RoundedRect
                        rect={outline}
                        style="stroke"
                        strokeWidth={soft ? EDGE_WIDTH : CRISP_EDGE_WIDTH}
                    >
                        <SweepGradient
                            c={center}
                            colors={loop}
                            positions={stops}
                            origin={center}
                            transform={transform}
                        />
                        {soft ? <BlurMask blur={EDGE_BLUR} style="normal" /> : null}
                    </RoundedRect>
                </Group>
            </Canvas>
        </View>
    );
}

/**
 * Draws both lights once, unseen, early on: Skia builds each gradient and blur pipeline
 * the first time it meets it, and that first time must not be the frame the keyboard
 * starts to rise. Not at launch itself — on a fresh install the building holds the UI
 * thread for a moment, and that moment must not land on the first screen's entrance.
 * It waits until the app says it has settled.
 */
export function SavantGlowPrewarm() {
    const [phase, setPhase] = useState<'waiting' | 'drawing' | 'done'>('waiting');
    const transform = useTurnTransform();
    useEffect(() => onAppSettled(() => setPhase('drawing')), []);
    // A few frames are enough to build the pipelines; the surfaces then go away.
    useEffect(() => {
        if (phase !== 'drawing') return;
        const timer = setTimeout(() => setPhase('done'), PREWARM_MS);
        return () => clearTimeout(timer);
    }, [phase]);
    if (phase !== 'drawing') return null;
    return (
        <View pointerEvents="none" style={styles.prewarm}>
            <SavantGlow width={4} height={4} radius={2} />
            <EdgeStrip x={0} y={0} w={4} h={4} soft transform={transform} corner={0} />
        </View>
    );
}

const styles = StyleSheet.create({
    absolute: { position: 'absolute' },
    prewarm: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' },
});
