/**
 * The welcome network: nodes recorded into one picture, with each slide's lines and lights
 * on top — the sphere's edges, the emission drops, the shield, the neural net's waves, the Face ID frame,
 * the watch's screen, the alert's target line.
 *
 * All of it is placed in the design box (`WELCOME_DESIGN`) and scaled to the canvas, and
 * all of it is computed on the UI thread from a handful of shared values: the pager's
 * position, the ambient clock, and the intro and exit.
 */
import { useMemo } from 'react';
import {
    BlendMode,
    Canvas,
    DashPathEffect,
    Group,
    Path,
    Picture,
    Skia,
    type SkPathBuilder,
} from '@shopify/react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { clamp01, lerp, smooth } from '@/src/lib/welcome/motion';
import {
    ALERTS,
    botPoint,
    emissionDrop,
    EMISSIONS,
    KEYS,
    keysScanY,
    alertHeadY,
    alertShiftAt,
    NODE_STRIDE,
    orbitPoint,
    placeNode,
    placeBlendedNode,
    SAVANT,
    SCENE,
    SHIELD,
    STAKE,
    stakePulseAt,
    WATCH,
    waveLight,
    WELCOME_DESIGN,
    type WelcomeInks,
    type WelcomeNetworkModel,
} from '@/src/lib/welcome/network-scenes';

/** Each node's halo: two rings wider than its dot, and this strong on each theme. */
const HALO_RINGS = [
    { radius: 3.4, share: 0.45 },
    { radius: 2.2, share: 0.55 },
] as const;
const HALO_ALPHA = { dark: 0.16, light: 0.1 } as const;

interface WelcomeNetworkProps {
    width: number;
    height: number;
    model: WelcomeNetworkModel;
    /** The scene of each slide on the pager, in order. */
    scenes: readonly number[];
    progress: SharedValue<number>;
    clock: SharedValue<number>;
    /** 0 while the points are still out in the scatter, 1 once they have gathered. */
    intro: SharedValue<number>;
    /** 0 while the screen stands, 1 once the network has folded back into the lettermark. */
    exit: SharedValue<number>;
    /** When the alert last fired, on `clock`. */
    alertFiredAt: SharedValue<number>;
    /** When the alert's slide came on screen, on `clock`: its line runs from there. */
    alertStartedAt: SharedValue<number>;
    /** 0, or how far the network has come morphing from the last slide back to the first. */
    wrap: SharedValue<number>;
    /** The wave through Savant's net, in sweeps, and how lit its output layer is held. */
    savantWave: SharedValue<number>;
    savantOutput: SharedValue<number>;
    reduced: boolean;
    dark: boolean;
    inks: WelcomeInks;
    colors: { accent: string; lavender: string; watchScreen: string };
}

/**
 * How much of slide `scene` is on screen at pager position `p` — or, while the pager wraps
 * from its last slide back to its first (`wrap` > 0), how far that wrap has come.
 */
function sceneWeight(scenes: readonly number[], scene: number, p: number, wrap: number): number {
    'worklet';
    if (wrap > 0) {
        const leaving = scene === scenes[scenes.length - 1] ? 1 - wrap : 0;
        return Math.max(leaving, scene === scenes[0] ? wrap : 0);
    }
    let weight = 0;
    for (let k = 0; k < scenes.length; k++) {
        if (scenes[k] === scene) weight = Math.max(weight, clamp01(1 - Math.abs(p - k)));
    }
    return weight;
}

export function WelcomeNetwork({
    width,
    height,
    model,
    scenes,
    progress,
    clock,
    intro,
    exit,
    alertFiredAt,
    alertStartedAt,
    wrap,
    savantWave,
    savantOutput,
    reduced,
    dark,
    inks,
    colors,
}: WelcomeNetworkProps) {
    const emptyPath = useMemo(() => Skia.PathBuilder.Make().build(), []);
    const count = model.count;
    const scale = Math.min(width / WELCOME_DESIGN.width, height / WELCOME_DESIGN.height);
    const offsetX = (width - WELCOME_DESIGN.width * scale) / 2;
    const offsetY = (height - WELCOME_DESIGN.height * scale) / 2;
    const last = Math.max(0, scenes.length - 1);

    const nodes = useDerivedValue(() => {
        const p = Math.min(last, Math.max(0, progress.value));
        const wrapping = wrap.value > 0 && last > 0;
        const i0 = wrapping ? last : Math.min(Math.max(0, last - 1), Math.floor(p));
        const i1 = wrapping ? 0 : Math.min(last, i0 + 1);
        const f = wrapping ? wrap.value : last === 0 ? 0 : p - i0;
        const first = scenes[i0];
        const second = scenes[i1];
        const uses = (scene: number) =>
            (first === scene && (reduced ? f < 0.5 : f < 1)) ||
            (second === scene && (reduced ? f >= 0.5 : f > 0));
        const motion = {
            t: clock.value,
            stakePulse: uses(SCENE.stake) ? stakePulseAt(clock.value, count) : 0,
            alertShift: uses(SCENE.alerts) ? alertShiftAt(clock.value, alertStartedAt.value) : 0,
            savantWave: uses(SCENE.savant) ? savantWave.value : 0,
            savantOutput: uses(SCENE.savant) ? savantOutput.value : 0,
        };
        const out: number[] = new Array(count * NODE_STRIDE);
        // One node's worth of scratch, fresh per frame: a shared value's modify() does not
        // run in place on the JS thread, where the first render computes this.
        const glyph: number[] = new Array(NODE_STRIDE);
        const entrance = intro.value;
        const departure = exit.value;
        for (let i = 0; i < count; i++) {
            const o = i * NODE_STRIDE;
            placeBlendedNode(first, second, f, reduced, i, model, motion, inks, out, glyph);
            // The intro gathers the points in from the scatter; the exit folds them into the
            // lettermark.
            const gathered = entrance >= 1 ? 1 : smooth((entrance - model.delay[i] * 0.4) / 0.6);
            if (gathered < 1) {
                placeNode(SCENE.scatter, i, model, motion, inks, glyph, 0);
                for (let c = 0; c < NODE_STRIDE; c++)
                    out[o + c] = lerp(glyph[c], out[o + c], gathered);
            }
            const folded = departure <= 0 ? 0 : smooth((departure - model.delay[i] * 0.3) / 0.55);
            if (folded > 0) {
                placeNode(SCENE.lettermark, i, model, motion, inks, glyph, 0);
                for (let c = 0; c < NODE_STRIDE; c++)
                    out[o + c] = lerp(out[o + c], glyph[c], folded);
            }
        }
        return out;
    });

    // Lines and lights fade with their slide, and wait for the intro and leave with the exit.
    const presence = useDerivedValue(() => Math.min(intro.value, 1 - exit.value));
    // A derived value only follows the shared values it reads itself, not those read by a
    // worklet it calls: every reader below passes `progress` and `presence` in by hand.
    const weight = (scene: number, p: number, wrapped: number, shown: number) => {
        'worklet';
        return sceneWeight(scenes, scene, p, wrapped) * shown;
    };

    // Every node, recorded into one picture per frame: a soft halo, then the dot. (An atlas
    // of one sprite drew the same on iOS and nothing at all on Android.)
    const halo = dark ? HALO_ALPHA.dark : HALO_ALPHA.light;
    const nodePaint = useMemo(() => {
        const paint = Skia.Paint();
        paint.setAntiAlias(true);
        return paint;
    }, []);
    const nodePicture = useDerivedValue(() => {
        const d = nodes.value;
        const recorder = Skia.PictureRecorder();
        // No bounds: nothing is culled, and no index is built every frame.
        const canvas = recorder.beginRecording();
        const paint = nodePaint;
        const rgba = new Float32Array(4);
        paint.setBlendMode(dark ? BlendMode.Screen : BlendMode.SrcOver);
        // The halo falls off in rings — wide and faint, then nearer and stronger — so dense
        // scenes glow instead of stacking hard discs.
        for (let ring = 0; ring < HALO_RINGS.length; ring++) {
            const { radius, share } = HALO_RINGS[ring];
            for (let i = 0; i < count; i++) {
                const o = i * NODE_STRIDE;
                const a = Math.max(0, Math.min(1, d[o + 3]));
                if (a < 0.01) continue;
                rgba[0] = d[o + 4];
                rgba[1] = d[o + 5];
                rgba[2] = d[o + 6];
                rgba[3] = a * halo * share;
                paint.setColor(rgba);
                canvas.drawCircle(d[o], d[o + 1], d[o + 2] * radius, paint);
            }
        }
        paint.setBlendMode(BlendMode.SrcOver);
        for (let i = 0; i < count; i++) {
            const o = i * NODE_STRIDE;
            const a = Math.max(0, Math.min(1, d[o + 3]));
            if (a < 0.01) continue;
            rgba[0] = d[o + 4];
            rgba[1] = d[o + 5];
            rgba[2] = d[o + 6];
            rgba[3] = a;
            paint.setColor(rgba);
            canvas.drawCircle(d[o], d[o + 1], d[o + 2], paint);
        }
        return recorder.finishRecordingAsPicture();
    });

    // The sphere's edges, between nodes that both face the viewer.
    const sphereEdges = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.network, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        const builder = Skia.PathBuilder.Make();
        const d = nodes.value;
        for (let i = 0; i < count; i++) {
            for (let k = 0; k < 3; k++) {
                const j = model.neighbours[i * 3 + k];
                if (j < 0) continue;
                if (d[i * NODE_STRIDE + 7] < 0.45 || d[j * NODE_STRIDE + 7] < 0.45) continue;
                builder.moveTo(d[i * NODE_STRIDE], d[i * NODE_STRIDE + 1]);
                builder.lineTo(d[j * NODE_STRIDE], d[j * NODE_STRIDE + 1]);
            }
        }
        return builder.build();
    });

    const edgesOpacity = useDerivedValue(
        () => weight(SCENE.network, progress.value, wrap.value, presence.value) * 0.16
    );

    // Emission drops arcing from the orbit into the stake's centre.
    const drops = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.stake, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        const builder = Skia.PathBuilder.Make();
        const t = clock.value;
        const motion = {
            t,
            stakePulse: 0,
            alertShift: 0,
            savantWave: 0,
            savantOutput: 0,
        };
        for (let k = 0; k < EMISSIONS.drops; k++) {
            const drop = emissionDrop(k, t, count);
            if (drop[2] !== 1 || drop[0] >= 1) continue;
            const source = orbitPoint(drop[1], model, motion);
            const cx1 = (source[0] + STAKE.cx) / 2;
            const cy1 = Math.min(source[1], STAKE.cy) - 70;
            for (let trail = 0; trail < 4; trail++) {
                const u = clamp01(drop[0] - trail * 0.035);
                const m = 1 - u;
                const x = m * m * source[0] + 2 * m * u * cx1 + u * u * STAKE.cx;
                const y = m * m * source[1] + 2 * m * u * cy1 + u * u * STAKE.cy;
                builder.addCircle(x, y, 2.2 - trail * 0.4);
            }
        }
        return builder.build();
    });
    const stakeRing = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.stake, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        const builder = Skia.PathBuilder.Make();
        builder.addCircle(STAKE.cx, STAKE.cy, 22 + stakePulseAt(clock.value, count) * 14);
        return builder.build();
    });
    const dropsOpacity = useDerivedValue(() =>
        weight(SCENE.stake, progress.value, wrap.value, presence.value)
    );
    const ringOpacity = useDerivedValue(() => {
        const w = weight(SCENE.stake, progress.value, wrap.value, presence.value);
        if (w < 0.01) return 0;
        return w * (0.25 + stakePulseAt(clock.value, count) * 0.5);
    });

    // The shield, and a flash where a bot touches it.
    const shield = useMemo(() => {
        const path = Skia.PathBuilder.Make();
        for (let v = 0; v < 6; v++) {
            const a = -Math.PI / 2 + (v * Math.PI) / 3;
            const x = SHIELD.cx + Math.cos(a) * SHIELD.radius;
            const y = SHIELD.cy + Math.sin(a) * SHIELD.radius;
            if (v === 0) path.moveTo(x, y);
            else path.lineTo(x, y);
        }
        path.close();
        return path.build();
    }, []);
    const sparkOval = useMemo(() => {
        const r = SHIELD.radius * 0.93;
        return { x: SHIELD.cx - r, y: SHIELD.cy - r, width: r * 2, height: r * 2 };
    }, []);
    const sparks = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.swap, progress.value, wrap.value, presence.value) < 0.01) return emptyPath;
        const builder = Skia.PathBuilder.Make();
        for (let b = 0; b < model.botCount; b++) {
            const bot = botPoint(b, model.botCount, clock.value);
            if (bot[2] > 137) continue;
            const degrees = (bot[3] * 180) / Math.PI;
            builder.addArc(sparkOval, degrees - 12.6, 25.2);
        }
        return builder.build();
    });
    const shieldFill = useDerivedValue(
        () => weight(SCENE.swap, progress.value, wrap.value, presence.value) * 0.07
    );
    const shieldStroke = useDerivedValue(
        () => weight(SCENE.swap, progress.value, wrap.value, presence.value) * 0.22
    );
    const sparksOpacity = useDerivedValue(
        () => weight(SCENE.swap, progress.value, wrap.value, presence.value) * 0.9
    );

    // The neural net's connections: all of them faint, and each layer's links to the next
    // lit as the wave passes between the two layers.
    const brainLinks = (builder: SkPathBuilder, d: number[], from: number, to: number) => {
        'worklet';
        let start = 0;
        for (let layer = 0; layer < SAVANT.layers.length - 1; layer++) {
            const n = SAVANT.layers[layer];
            const next = SAVANT.layers[layer + 1];
            if (layer >= from && layer < to) {
                for (let a = 0; a < n; a++) {
                    for (let b = 0; b < next; b++) {
                        const i = model.brainNodes[start + a] * NODE_STRIDE;
                        const j = model.brainNodes[start + n + b] * NODE_STRIDE;
                        builder.moveTo(d[i], d[i + 1]);
                        builder.lineTo(d[j], d[j + 1]);
                    }
                }
            }
            start += n;
        }
    };
    const brainEdges = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.savant, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        const builder = Skia.PathBuilder.Make();
        brainLinks(builder, nodes.value, 0, SAVANT.layers.length - 1);
        return builder.build();
    });
    // A pair's links light while the wave is between its layers; the last pair also while
    // the output is held lit, a little less.
    const brainLitOpacity0 = useDerivedValue(() => {
        const w = weight(SCENE.savant, progress.value, wrap.value, presence.value);
        if (w === 0) return 0;
        return w * 0.42 * waveLight(savantWave.value, 0.5);
    });
    const brainLitOpacity1 = useDerivedValue(() => {
        const w = weight(SCENE.savant, progress.value, wrap.value, presence.value);
        if (w === 0) return 0;
        return w * 0.42 * waveLight(savantWave.value, 1.5);
    });
    const brainLitOpacity2 = useDerivedValue(() => {
        const w = weight(SCENE.savant, progress.value, wrap.value, presence.value);
        if (w === 0) return 0;
        return w * 0.42 * Math.max(waveLight(savantWave.value, 2.5), savantOutput.value * 0.5);
    });

    const brainLit0 = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.savant, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        if (brainLitOpacity0.value === 0) return emptyPath;
        const builder = Skia.PathBuilder.Make();
        brainLinks(builder, nodes.value, 0, 1);
        return builder.build();
    });
    const brainLit1 = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.savant, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        if (brainLitOpacity1.value === 0) return emptyPath;
        const builder = Skia.PathBuilder.Make();
        brainLinks(builder, nodes.value, 1, 2);
        return builder.build();
    });
    const brainLit2 = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.savant, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        if (brainLitOpacity2.value === 0) return emptyPath;
        const builder = Skia.PathBuilder.Make();
        brainLinks(builder, nodes.value, 2, 3);
        return builder.build();
    });
    const brainEdgesOpacity = useDerivedValue(
        () => weight(SCENE.savant, progress.value, wrap.value, presence.value) * 0.08
    );
    // The Face ID frame around the lettermark, and its scan line.
    const brackets = useMemo(() => {
        const x0 = KEYS.cx - 116;
        const x1 = KEYS.cx + 116;
        const y0 = KEYS.cy - 108;
        const y1 = KEYS.cy + 108;
        const L = 26;
        const r = 14;
        const p = Skia.PathBuilder.Make();
        p.moveTo(x0, y0 + L)
            .arcToTangent(x0, y0, x0 + L, y0, r)
            .lineTo(x0 + L, y0);
        p.moveTo(x1 - L, y0)
            .arcToTangent(x1, y0, x1, y0 + L, r)
            .lineTo(x1, y0 + L);
        p.moveTo(x1, y1 - L)
            .arcToTangent(x1, y1, x1 - L, y1, r)
            .lineTo(x1 - L, y1);
        p.moveTo(x0 + L, y1)
            .arcToTangent(x0, y1, x0, y1 - L, r)
            .lineTo(x0, y1 - L);
        return p.build();
    }, []);
    const scanLine = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.keys, progress.value, wrap.value, presence.value) < 0.01) return emptyPath;
        const builder = Skia.PathBuilder.Make();
        const y = keysScanY(clock.value);
        builder.moveTo(KEYS.cx - 108, y);
        builder.lineTo(KEYS.cx + 108, y);
        return builder.build();
    });
    const bracketsOpacity = useDerivedValue(
        () => weight(SCENE.keys, progress.value, wrap.value, presence.value) * 0.9
    );
    const scanOpacity = useDerivedValue(
        () => weight(SCENE.keys, progress.value, wrap.value, presence.value) * 0.55
    );

    // The watch's screen, black inside the case of nodes.
    const watchScreen = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.watch, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        const builder = Skia.PathBuilder.Make();
        const inset = 9;
        builder.addRRect({
            rect: {
                x: WATCH.cx - WATCH.width / 2 + inset,
                y: WATCH.cy - WATCH.height / 2 + inset,
                width: WATCH.width - inset * 2,
                height: WATCH.height - inset * 2,
            },
            rx: WATCH.radius - inset,
            ry: WATCH.radius - inset,
        });
        return builder.build();
    });
    const watchOpacity = useDerivedValue(
        () => weight(SCENE.watch, progress.value, wrap.value, presence.value) * 0.92
    );

    // The alert's target line, and the price line's head flaring as it crosses.
    const target = useMemo(() => {
        const p = Skia.PathBuilder.Make();
        p.moveTo(ALERTS.x0, ALERTS.threshold).lineTo(ALERTS.x1, ALERTS.threshold);
        return p.build();
    }, []);
    const flare = useDerivedValue(() => {
        if (weight(SCENE.alerts, progress.value, wrap.value, presence.value) < 0.01) return 0;
        return clamp01(1 - (clock.value - alertFiredAt.value) / 0.6);
    });
    const alertHead = useDerivedValue(() => {
        'worklet';
        if (weight(SCENE.alerts, progress.value, wrap.value, presence.value) < 0.01)
            return emptyPath;
        const builder = Skia.PathBuilder.Make();
        builder.addCircle(
            ALERTS.x1,
            alertHeadY(alertShiftAt(clock.value, alertStartedAt.value)),
            14 + flare.value * 16
        );
        return builder.build();
    });
    const targetOpacity = useDerivedValue(
        () => weight(SCENE.alerts, progress.value, wrap.value, presence.value) * 0.55
    );
    const headOpacity = useDerivedValue(() => {
        const w = weight(SCENE.alerts, progress.value, wrap.value, presence.value);
        if (w < 0.01) return 0;
        return w * (0.18 + flare.value * 0.3);
    });

    const glowBlend = dark ? 'screen' : 'srcOver';
    const transform = [{ translateX: offsetX }, { translateY: offsetY }, { scale }];

    return (
        <Canvas style={{ width, height }}>
            <Group transform={transform}>
                <Path
                    path={sphereEdges}
                    style="stroke"
                    strokeWidth={1}
                    color={colors.accent}
                    opacity={edgesOpacity}
                />
                <Path path={shield} color={colors.accent} opacity={shieldFill} />
                <Path
                    path={shield}
                    style="stroke"
                    strokeWidth={1}
                    color={colors.accent}
                    opacity={shieldStroke}
                />
                <Path
                    path={brainEdges}
                    style="stroke"
                    strokeWidth={1}
                    color={colors.lavender}
                    opacity={brainEdgesOpacity}
                />
                <Path
                    path={brainLit0}
                    style="stroke"
                    strokeWidth={1}
                    color={colors.accent}
                    opacity={brainLitOpacity0}
                />
                <Path
                    path={brainLit1}
                    style="stroke"
                    strokeWidth={1}
                    color={colors.accent}
                    opacity={brainLitOpacity1}
                />
                <Path
                    path={brainLit2}
                    style="stroke"
                    strokeWidth={1}
                    color={colors.accent}
                    opacity={brainLitOpacity2}
                />
                <Path
                    path={brackets}
                    style="stroke"
                    strokeWidth={2.5}
                    strokeCap="round"
                    color={colors.accent}
                    opacity={bracketsOpacity}
                />
                <Path
                    path={scanLine}
                    style="stroke"
                    strokeWidth={1.5}
                    color={colors.accent}
                    opacity={scanOpacity}
                />
                <Path path={watchScreen} color={colors.watchScreen} opacity={watchOpacity} />
                <Path
                    path={target}
                    style="stroke"
                    strokeWidth={1.2}
                    color={colors.accent}
                    opacity={targetOpacity}
                >
                    <DashPathEffect intervals={[5, 6]} />
                </Path>
                <Path path={alertHead} color={colors.accent} opacity={headOpacity} />
                <Picture picture={nodePicture} />
                <Path
                    path={drops}
                    color={colors.lavender}
                    opacity={dropsOpacity}
                    blendMode={glowBlend}
                />
                <Path
                    path={stakeRing}
                    style="stroke"
                    strokeWidth={1.5}
                    color={colors.accent}
                    opacity={ringOpacity}
                />
                <Path
                    path={sparks}
                    style="stroke"
                    strokeWidth={2}
                    color={colors.accent}
                    opacity={sparksOpacity}
                />
            </Group>
        </Canvas>
    );
}
