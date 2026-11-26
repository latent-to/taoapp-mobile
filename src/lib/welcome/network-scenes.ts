/**
 * The welcome network: one set of nodes that takes a different shape on every slide —
 * a sphere, an orbit, a shield, a neural net, the lettermark, a watch, a price line —
 * and morphs between them as the pager moves.
 *
 * Everything is placed in a fixed design box (`WELCOME_DESIGN`, 390 × 400 points); the
 * canvas scales the box to the room it has. The model is built once in JavaScript; the
 * placement functions are worklets, run per node per frame on the UI thread.
 */
import { sampleLettermark } from './lettermark';
import { clamp01, fract, hash01, lerp, smooth } from './motion';

export const WELCOME_DESIGN = { width: 390, height: 400, cx: 195, cy: 200 } as const;

/** The nodes drawn when the subnet list is not known yet. A drawing, not a claim. */
export const DEFAULT_NODE_COUNT = 128;
const MIN_NODES = 48;
const MAX_NODES = 256;

export type WelcomeSceneId = 'network' | 'stake' | 'swap' | 'savant' | 'keys' | 'watch' | 'alerts';

/**
 * Scene numbers as the worklets know them. The intro gathers from the scatter; the exit
 * folds into the lettermark.
 */
export const SCENE = {
    network: 0,
    stake: 1,
    swap: 2,
    savant: 3,
    keys: 4,
    watch: 5,
    alerts: 6,
    lettermark: 7,
    scatter: 8,
} as const;

/** How far out the intro's points start, in design points from the centre. */
const SCATTER_RADIUS = 260;

/** Floats per node in a frame buffer: x, y, size, alpha, r, g, b, depth. */
export const NODE_STRIDE = 8;

export const STAKE = { cx: 195, cy: 194, heroSize: 10 } as const;
export const SHIELD = { cx: 195, cy: 200, radius: 118 } as const;
export const SAVANT = {
    cy: 148,
    columns: [-128, -43, 43, 128],
    layers: [5, 8, 8, 5],
    spacing: 25,
} as const;
export const KEYS = { cx: 195, cy: 192, width: 172, scanSpan: 184 } as const;
export const WATCH = { cx: 195, cy: 194, width: 150, height: 180, radius: 44 } as const;
export const ALERTS = { x0: 26, x1: 364, threshold: 215, speed: 0.07 } as const;
/** Bots circling the shield: a few, whatever the node count. */
const SWAP_BOTS = 16;
const BRAIN_SLOTS = SAVANT.layers.reduce((sum, n) => sum + n, 0);
const WATCH_OUTLINE_POINTS = 240;

export interface WelcomeNetworkModel {
    count: number;
    /** Unit sphere, 3 per node. */
    sphere: number[];
    /** Each node's share of the drawing, [0, 1] — a few large, most small. */
    weight: number[];
    /** Each node's stagger in [0, 1] for morphs. */
    delay: number[];
    /** The node's place in the lettermark, unit width, 2 per node. */
    glyph: number[];
    /** Where the node waits in the black before the launch gathers it, 2 per node. */
    scatter: number[];
    /** Up to three sphere neighbours with a larger index, 3 per node, -1 for none. */
    neighbours: number[];
    /** The node at the centre of the stake orbit. */
    hero: number;
    /** Position on the orbit, -1 for the hero. */
    orbit: number[];
    /** Bot number on the swap slide, or -1 for a node of the shield. */
    bot: number[];
    botCount: number;
    /** Place along the shield's outline, or -1 for a bot. */
    edge: number[];
    edgeCount: number;
    /** Neural-net slot, or -1 for a node of the dust ring. */
    brain: number[];
    /** The node in each neural-net slot. */
    brainNodes: number[];
    dust: number[];
    /** The watch case's outline, evenly spaced, 2 per point. */
    watchOutline: number[];
    watchCaseCount: number;
}

/** A small seeded generator, so the drawing is the same on every launch. */
function seeded(seed: number): () => number {
    let state = seed | 0;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function roundedRectOutline(count: number): number[] {
    const { cx, cy, width, height, radius } = WATCH;
    const dense: Array<[number, number]> = [];
    const corner = (x: number, y: number, from: number) => {
        for (let k = 0; k <= 40; k++) {
            const a = from + (k / 40) * (Math.PI / 2);
            dense.push([x + Math.cos(a) * radius, y + Math.sin(a) * radius]);
        }
    };
    const hw = width / 2;
    const hh = height / 2;
    corner(cx + hw - radius, cy - hh + radius, -Math.PI / 2);
    corner(cx + hw - radius, cy + hh - radius, 0);
    corner(cx - hw + radius, cy + hh - radius, Math.PI / 2);
    corner(cx - hw + radius, cy - hh + radius, Math.PI);
    dense.push(dense[0]);
    const lengths = [0];
    for (let i = 1; i < dense.length; i++) {
        lengths.push(
            lengths[i - 1] +
                Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1])
        );
    }
    const total = lengths[lengths.length - 1];
    const out: number[] = [];
    let seg = 1;
    for (let k = 0; k < count; k++) {
        const target = (k / count) * total;
        while (lengths[seg] < target) seg++;
        const t = (target - lengths[seg - 1]) / Math.max(1e-6, lengths[seg] - lengths[seg - 1]);
        out.push(
            dense[seg - 1][0] + (dense[seg][0] - dense[seg - 1][0]) * t,
            dense[seg - 1][1] + (dense[seg][1] - dense[seg - 1][1]) * t
        );
    }
    return out;
}

/** The node count for a subnet list of this length: the list's own size, kept drawable. */
export function welcomeNodeCount(subnetCount: number): number {
    if (!Number.isFinite(subnetCount) || subnetCount <= 0) return DEFAULT_NODE_COUNT;
    return Math.min(MAX_NODES, Math.max(MIN_NODES, Math.round(subnetCount)));
}

export function createWelcomeNetworkModel(count: number): WelcomeNetworkModel {
    const random = seeded(7);
    const sphere: number[] = [];
    const weight: number[] = [];
    const delay: number[] = [];
    const scatter: number[] = [];
    for (let i = 0; i < count; i++) {
        const y = 1 - ((i + 0.5) * 2) / count;
        const r = Math.sqrt(1 - y * y);
        const theta = i * 2.39996;
        sphere.push(Math.cos(theta) * r, y, Math.sin(theta) * r);
        weight.push(Math.pow(random(), 3.2));
        delay.push(random());
        const angle = random() * Math.PI * 2;
        const distance = 0.3 + random() * 0.7;
        scatter.push(Math.cos(angle) * distance, Math.sin(angle) * distance * 1.3);
    }
    const hero = Math.floor(count / 2);
    weight[hero] = 1;

    const neighbours: number[] = [];
    for (let i = 0; i < count; i++) {
        const near: Array<[number, number]> = [];
        for (let j = i + 1; j < count; j++) {
            const dx = sphere[i * 3] - sphere[j * 3];
            const dy = sphere[i * 3 + 1] - sphere[j * 3 + 1];
            const dz = sphere[i * 3 + 2] - sphere[j * 3 + 2];
            near.push([j, dx * dx + dy * dy + dz * dz]);
        }
        near.sort((a, b) => a[1] - b[1]);
        for (let k = 0; k < 3; k++) neighbours.push(near[k]?.[0] ?? -1);
    }

    // The lettermark's points, dealt to the nodes out of order so the gathering crosses itself.
    const glyphPoints = sampleLettermark(count);
    const order = glyphPoints.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
    }
    const glyph: number[] = [];
    for (let i = 0; i < count; i++) glyph.push(glyphPoints[order[i]][0], glyphPoints[order[i]][1]);

    const orbit: number[] = [];
    for (let i = 0, j = 0; i < count; i++) orbit.push(i === hero ? -1 : j++);

    const bot: number[] = [];
    const edge: number[] = [];
    let botCount = 0;
    let edgeCount = 0;
    for (let i = 0; i < count; i++) {
        if (i % 8 === 3 && botCount < SWAP_BOTS) {
            bot.push(botCount++);
            edge.push(-1);
        } else {
            bot.push(-1);
            edge.push(edgeCount++);
        }
    }

    const brainNodes = Array.from({ length: BRAIN_SLOTS }, (_, slot) =>
        Math.floor((slot * count) / BRAIN_SLOTS)
    );
    const brain: number[] = new Array(count).fill(-1);
    brainNodes.forEach((node, slot) => {
        brain[node] = slot;
    });
    const dust: number[] = [];
    for (let i = 0, k = 0; i < count; i++) dust.push(brain[i] >= 0 ? -1 : k++);

    return {
        count,
        sphere,
        weight,
        delay,
        glyph,
        scatter,
        neighbours,
        hero,
        orbit,
        bot,
        botCount,
        edge,
        edgeCount,
        brain,
        brainNodes,
        dust,
        watchOutline: roundedRectOutline(WATCH_OUTLINE_POINTS),
        watchCaseCount: Math.round((count * 76) / 128),
    };
}

/** Colours the worklets mix, as 0–1 channels. */
export interface WelcomeInks {
    accent: readonly [number, number, number];
    lavender: readonly [number, number, number];
    red: readonly [number, number, number];
    ink: readonly [number, number, number];
}

export function inkFromHex(hex: string): [number, number, number] {
    const value = hex.replace('#', '');
    return [
        parseInt(value.slice(0, 2), 16) / 255,
        parseInt(value.slice(2, 4), 16) / 255,
        parseInt(value.slice(4, 6), 16) / 255,
    ];
}

export interface WelcomeMotionInput {
    /** Seconds of ambient motion. */
    t: number;
    /** The stake's centre node swelling as emissions arrive, [0, 1]. */
    stakePulse: number;
    /** How far the alert's price line has run, from `alertShiftAt`. */
    alertShift: number;
    /** The wave running through Savant's net: one unit is one sweep from input to output. */
    savantWave: number;
    /** How lit the output layer is held while Savant is answering, [0, 1]. */
    savantOutput: number;
}

function writeNode(
    out: number[],
    o: number,
    x: number,
    y: number,
    size: number,
    alpha: number,
    from: readonly [number, number, number],
    to: readonly [number, number, number],
    mix: number,
    depth: number
): void {
    'worklet';
    out[o] = x;
    out[o + 1] = y;
    out[o + 2] = size;
    out[o + 3] = alpha;
    out[o + 4] = from[0] + (to[0] - from[0]) * mix;
    out[o + 5] = from[1] + (to[1] - from[1]) * mix;
    out[o + 6] = from[2] + (to[2] - from[2]) * mix;
    out[o + 7] = depth;
}

/**
 * Savant's net thinks in waves: a sweep lights the input layer, the links to the next layer,
 * that layer, and so on to the output, then rests for a beat. A sweep has one slot per layer
 * and one at rest; a layer sits at slot `l`, the links after it at `l + 0.5`.
 */
export const SAVANT_WAVE_SLOTS = SAVANT.layers.length + 1;

/** Savant's chat on its slide: how long it "thinks", and how long its answer takes to type. */
export const SAVANT_CHAT = { thinkMs: 700, typeMs: 1600 } as const;

/**
 * How the net runs at `elapsedMs` into Savant's chat: [sweeps a second, how lit the output
 * layer is held]. Quick and uneven while it thinks, steadier with the output lit while the
 * answer types, calm once it is done.
 */
export function savantPace(elapsedMs: number): number[] {
    'worklet';
    if (elapsedMs < SAVANT_CHAT.thinkMs) {
        return [1.8 * (1 + 0.35 * Math.sin(elapsedMs * 0.011)), 0];
    }
    const typed = elapsedMs - SAVANT_CHAT.thinkMs;
    if (typed < SAVANT_CHAT.typeMs) return [1, 0.8 * clamp01(typed / 150)];
    return [0.42, 0.8 * (1 - clamp01((typed - SAVANT_CHAT.typeMs) / 800))];
}

/** How lit whatever sits at `slot` is as the wave passes it: a rise and fall over one slot. */
export function waveLight(wave: number, slot: number): number {
    'worklet';
    const x = fract(wave) * SAVANT_WAVE_SLOTS - slot;
    return x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x);
}

/** A point on the stake orbit, and how far it faces the viewer. */
export function orbitPoint(j: number, m: WelcomeNetworkModel, f: WelcomeMotionInput): number[] {
    'worklet';
    const theta = (j / Math.max(1, m.count - 1)) * Math.PI * 2 + f.t * 0.12;
    const ring = 150 + (j % 3) * 12;
    return [
        STAKE.cx + Math.cos(theta) * ring,
        STAKE.cy + Math.sin(theta) * ring * 0.34,
        (Math.sin(theta) + 1) / 2,
    ];
}

/** A point on the shield's hexagon, `s` in [0, 1) around it. */
export function shieldPoint(s: number): number[] {
    'worklet';
    const u = fract(s);
    const seg = Math.floor(u * 6);
    const t = u * 6 - seg;
    const a0 = -Math.PI / 2 + (seg * Math.PI) / 3;
    const a1 = a0 + Math.PI / 3;
    return [
        SHIELD.cx + lerp(Math.cos(a0), Math.cos(a1), t) * SHIELD.radius,
        SHIELD.cy + lerp(Math.sin(a0), Math.sin(a1), t) * SHIELD.radius,
    ];
}

/** A bot circling the shield: x, y, distance from the centre and angle. */
export function botPoint(b: number, botCount: number, t: number): number[] {
    'worklet';
    const angle = (b / Math.max(1, botCount)) * Math.PI * 2 + t * 0.32 * (b % 2 ? 1 : -0.7);
    const distance = 131 + 58 * Math.abs(Math.sin(t * 1.1 + b * 1.9));
    return [
        SHIELD.cx + Math.cos(angle) * distance,
        SHIELD.cy + Math.sin(angle) * distance,
        distance,
        angle,
    ];
}

/** The scan line across the lettermark on the keys slide. */
export function keysScanY(t: number): number {
    'worklet';
    return KEYS.cy - KEYS.scanSpan / 2 + fract(t * 0.55) * KEYS.scanSpan;
}

/** The price line on the alerts slide at `u` along it. */
export function alertLineY(u: number): number {
    'worklet';
    const tau = Math.PI * 2;
    return (
        WELCOME_DESIGN.cy +
        6 -
        (Math.sin(u * tau * 1.3) * 46 +
            Math.sin(u * tau * 3.1 + 1) * 15 +
            Math.sin(u * tau * 7.3) * 5)
    );
}

/** Where the price line's head is for a run of `shift`: the right end of the line. */
export function alertHeadY(shift: number): number {
    'worklet';
    return alertLineY(0.9 + shift);
}

/** The alert fires this long after its slide comes on screen. */
export const ALERT_FIRES_AFTER_S = 1.5;

/**
 * The run the price line starts from as its slide comes on screen: chosen so the head
 * crosses the target upwards `ALERT_FIRES_AFTER_S` later, whoever brought the slide in.
 */
export const ALERT_ENTRY_SHIFT = (() => {
    const step = 0.0005;
    for (let shift = step; shift < 20; shift += step) {
        const before = alertLineY(0.9 + shift - step) >= ALERTS.threshold;
        if (before && alertLineY(0.9 + shift) < ALERTS.threshold) {
            return shift - ALERT_FIRES_AFTER_S * ALERTS.speed;
        }
    }
    return 0;
})();

/** The price line's run at `t`, for a slide that came on screen at `startedAt`. */
export function alertShiftAt(t: number, startedAt: number): number {
    'worklet';
    return ALERT_ENTRY_SHIFT + (t - startedAt) * ALERTS.speed;
}

function watchOutlinePoint(m: WelcomeNetworkModel, s: number): number[] {
    'worklet';
    const n = m.watchOutline.length / 2;
    const at = fract(s) * n;
    const k = Math.floor(at);
    const next = (k + 1) % n;
    const t = at - k;
    return [
        lerp(m.watchOutline[k * 2], m.watchOutline[next * 2], t),
        lerp(m.watchOutline[k * 2 + 1], m.watchOutline[next * 2 + 1], t),
    ];
}

/**
 * Places node `i` for `scene` into `out` at `o`.
 */
export function placeNode(
    scene: number,
    i: number,
    m: WelcomeNetworkModel,
    f: WelcomeMotionInput,
    inks: WelcomeInks,
    out: number[],
    o: number
): void {
    'worklet';
    const { accent, lavender, red, ink } = inks;
    if (scene === SCENE.network) {
        const yaw = f.t * 0.22;
        const pitch = -0.28;
        const cy = Math.cos(yaw);
        const sy = Math.sin(yaw);
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        const x = m.sphere[i * 3];
        const y = m.sphere[i * 3 + 1];
        const z = m.sphere[i * 3 + 2];
        const x1 = x * cy + z * sy;
        const z1 = -x * sy + z * cy;
        const y1 = y * cp - z1 * sp;
        const z2 = y * sp + z1 * cp;
        const depth = (z2 + 1) / 2;
        const k = 1 + z2 * 0.16;
        writeNode(
            out,
            o,
            WELCOME_DESIGN.cx + x1 * 128 * k,
            WELCOME_DESIGN.cy + y1 * 128 * k,
            (1.3 + m.weight[i] * 3.6) * (0.55 + 0.65 * depth),
            0.2 + 0.8 * depth,
            lavender,
            accent,
            depth,
            depth
        );
        return;
    }
    if (scene === SCENE.stake) {
        if (i === m.hero) {
            const size = STAKE.heroSize + f.stakePulse * 4 + Math.sin(f.t * 2) * 0.6;
            writeNode(out, o, STAKE.cx, STAKE.cy, size, 1, accent, accent, 0, 1);
            return;
        }
        const p = orbitPoint(m.orbit[i], m, f);
        const depth = p[2];
        writeNode(
            out,
            o,
            p[0],
            p[1],
            (1.1 + m.weight[i] * 2.2) * (0.6 + 0.6 * depth),
            0.25 + 0.7 * depth,
            lavender,
            accent,
            depth,
            depth
        );
        return;
    }
    if (scene === SCENE.swap) {
        const b = m.bot[i];
        if (b >= 0) {
            const p = botPoint(b, m.botCount, f.t);
            writeNode(out, o, p[0], p[1], 2.7, 0.9, red, red, 0, 1);
            return;
        }
        const e = m.edge[i];
        const p = shieldPoint(e / Math.max(1, m.edgeCount) + f.t * 0.02);
        writeNode(out, o, p[0], p[1], 1.9, 0.95, accent, lavender, (e % 7) / 14, 1);
        return;
    }
    if (scene === SCENE.savant) {
        const slot = m.brain[i];
        if (slot >= 0) {
            let layer = 0;
            let start = 0;
            while (slot >= start + SAVANT.layers[layer]) {
                start += SAVANT.layers[layer];
                layer++;
            }
            const n = SAVANT.layers[layer];
            const x = WELCOME_DESIGN.cx + SAVANT.columns[layer];
            const y =
                SAVANT.cy +
                (slot - start - (n - 1) / 2) * SAVANT.spacing +
                Math.sin(f.t * 1.2 + slot) * 1.5;
            const output = layer === SAVANT.layers.length - 1 ? f.savantOutput : 0;
            const lit = Math.max(waveLight(f.savantWave, layer), output);
            writeNode(
                out,
                o,
                x,
                y,
                3.2 * (1 + 0.45 * lit),
                0.5 + 0.5 * lit,
                accent,
                lavender,
                (layer / 3) * (1 - lit),
                1
            );
            return;
        }
        const k = m.dust[i];
        const angle = k * 2.39996 + f.t * 0.05;
        const radius = 156 + (k % 7) * 6;
        writeNode(
            out,
            o,
            WELCOME_DESIGN.cx + Math.cos(angle) * radius * 0.98,
            SAVANT.cy + Math.sin(angle) * radius * 0.7,
            1.1,
            0.3,
            lavender,
            lavender,
            0,
            0.5
        );
        return;
    }
    if (scene === SCENE.keys) {
        const x = KEYS.cx + m.glyph[i * 2] * KEYS.width;
        const y = KEYS.cy + m.glyph[i * 2 + 1] * KEYS.width;
        const near = Math.max(0, 1 - Math.abs(y - keysScanY(f.t)) / 16);
        writeNode(out, o, x, y, 2.4 + near * 1.6, 1, ink, accent, near * 0.9, 1);
        return;
    }
    if (scene === SCENE.watch) {
        const caseCount = m.watchCaseCount;
        if (i < caseCount) {
            const p = watchOutlinePoint(m, i / caseCount + f.t * 0.015);
            writeNode(out, o, p[0], p[1], 2, 1, accent, lavender, (i % 5) / 8, 1);
            return;
        }
        if (i < caseCount + 4) {
            // The crown: four studs rolling past the side of the case.
            const k = i - caseCount;
            const roll = (k * 7 + f.t * 14) % 28;
            const x = WATCH.cx + WATCH.width / 2 + 7;
            const y = WATCH.cy - 42 + roll;
            const alpha = 0.5 + 0.5 * Math.sin((roll / 28) * Math.PI);
            writeNode(out, o, x, y, 2.2, alpha, accent, accent, 0, 1);
            return;
        }
        // The straps: two short grids above and below the case, fading away from it.
        const k = i - caseCount - 4;
        const perStrap = Math.ceil((m.count - caseCount - 4) / 2);
        const top = k < perStrap;
        const kk = top ? k : k - perStrap;
        const column = kk % 6;
        const row = Math.floor(kk / 6);
        const x = WATCH.cx + (column - 2.5) * 18;
        const y = top
            ? WATCH.cy - WATCH.height / 2 - 14 - row * 16
            : WATCH.cy + WATCH.height / 2 + 14 + row * 16;
        writeNode(out, o, x, y, 1.6, Math.max(0, 0.65 - row * 0.16), lavender, lavender, 0, 1);
        return;
    }
    if (scene === SCENE.alerts) {
        const along = i / Math.max(1, m.count - 1);
        const x = lerp(ALERTS.x0, ALERTS.x1, along);
        const y = alertLineY(along * 0.9 + f.alertShift);
        const head = i === m.count - 1;
        const tone = y < ALERTS.threshold ? accent : lavender;
        writeNode(out, o, x, y, head ? 5.5 : 1.7, head ? 1 : 0.35 + 0.65 * along, tone, tone, 0, 1);
        return;
    }
    if (scene === SCENE.scatter) {
        // Where the intro's points come from: spread wide around the centre, unseen yet.
        writeNode(
            out,
            o,
            WELCOME_DESIGN.cx + m.scatter[i * 2] * SCATTER_RADIUS,
            WELCOME_DESIGN.cy + m.scatter[i * 2 + 1] * SCATTER_RADIUS,
            1.6,
            0,
            lavender,
            lavender,
            0,
            0
        );
        return;
    }
    // The lettermark, where the exit ends.
    writeNode(
        out,
        o,
        KEYS.cx + m.glyph[i * 2] * KEYS.width,
        KEYS.cy + m.glyph[i * 2 + 1] * KEYS.width,
        2.4,
        1,
        ink,
        ink,
        0,
        1
    );
}

/** Place only contributing scenes; `scratch` holds one neighbouring node. */
export function placeBlendedNode(
    first: number,
    second: number,
    blend: number,
    reduced: boolean,
    i: number,
    model: WelcomeNetworkModel,
    motion: WelcomeMotionInput,
    inks: WelcomeInks,
    out: number[],
    scratch: number[]
): void {
    'worklet';
    const o = i * NODE_STRIDE;
    if (reduced) {
        placeNode(blend < 0.5 ? first : second, i, model, motion, inks, out, o);
        out[o + 3] *= Math.abs(blend * 2 - 1);
        return;
    }
    const e = smooth((blend - model.delay[i] * 0.35) / 0.65);
    if (e === 0 || e === 1) {
        placeNode(e === 0 ? first : second, i, model, motion, inks, out, o);
        return;
    }
    placeNode(first, i, model, motion, inks, out, o);
    placeNode(second, i, model, motion, inks, scratch, 0);
    for (let c = 0; c < NODE_STRIDE; c++) out[o + c] = lerp(out[o + c], scratch[c], e);
}

/** Emission drops flowing into the stake's centre. */
export const EMISSIONS = { drops: 12, period: 2.2, arrivalGlow: 0.25 } as const;

/**
 * Drop `k` at time `t`: how far along its path it is (above 1 once it has landed, for a
 * moment), which orbit node it left from, and whether it flows this cycle at all.
 */
export function emissionDrop(k: number, t: number, count: number): number[] {
    'worklet';
    const phase = t / EMISSIONS.period + k / EMISSIONS.drops;
    const cycle = Math.floor(phase);
    const u = fract(phase) * 1.25;
    const active = hash01(k * 31 + cycle * 7) < 0.6 ? 1 : 0;
    const source = Math.floor(hash01(k * 17 + cycle * 13) * Math.max(1, count - 1));
    return [u, source, active];
}

/** How much the stake's centre is swelling from drops that just landed. */
export function stakePulseAt(t: number, count: number): number {
    'worklet';
    let pulse = 0;
    for (let k = 0; k < EMISSIONS.drops; k++) {
        const d = emissionDrop(k, t, count);
        if (d[2] === 1 && d[0] >= 1)
            pulse = Math.max(pulse, 1 - (d[0] - 1) / EMISSIONS.arrivalGlow);
    }
    return clamp01(pulse);
}
