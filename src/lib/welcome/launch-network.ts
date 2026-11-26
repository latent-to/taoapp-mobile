/**
 * The network the launch reveal waits as: points drifting in straight lines and bouncing off
 * the screen's edges, thin lines between the near ones, a few pulses running along the lines
 * — and, on unlock, the very points it gathers into the lettermark.
 *
 * Every point's place is a function of the wall clock, so the App Lock screen and the reveal
 * under it draw the same frame, and the gathering starts from the frame that was showing.
 * Only the first `visible` points show while it waits (as many as the screen's size calls
 * for); the rest of the lettermark's points join as it gathers.
 *
 * Worklets that call each other are declared callee first.
 */

export const NETWORK_LINK_DISTANCE = 100;
export const NETWORK_DOT_RADIUS = 1.5;
/** How far a dot's radius breathes either way. */
const BREATH = 0.7;
export const NETWORK_LINE_WIDTH = 0.5;
export const NETWORK_LINE_MAX_OPACITY = 0.21;
export const NETWORK_DOT_OPACITY = 0.54;
/** Lines are drawn in a few strengths by length, each its own path. */
export const NETWORK_LINE_BANDS = 3;
/** The pulses running along the first lines, and the tints glowing on the first points. */
export const NETWORK_PULSES = 3;
export const NETWORK_TINTS = 3;
const PULSE_PERIOD_MS = 6000;
const PULSE_SPAN_MS = 800;
const TINT_PERIOD_MS = 8000;
const TINT_SPAN_MS = 2200;

const REFERENCE_AREA = 380 * 600;
const BASE_POINTS = 29;
const AREA_EXPONENT = 0.6;
const MIN_POINTS = 20;
const MAX_POINTS = 80;

export interface LaunchNetwork {
    width: number;
    height: number;
    /** All points, the lettermark's count of them. */
    count: number;
    /** How many show while the network waits. */
    visible: number;
    x: number[];
    y: number[];
    vx: number[];
    vy: number[];
    breathPhase: number[];
    breathPeriod: number[];
    tintOffset: number[];
    /** Linked pairs among the visible points, flattened: from, to. */
    links: number[];
    pulseOffset: number[];
}

/** How many points show on a screen of this area. */
export function visiblePointCount(area: number): number {
    if (area <= 0) return MIN_POINTS;
    return Math.max(
        MIN_POINTS,
        Math.min(
            MAX_POINTS,
            Math.round(BASE_POINTS * Math.pow(area / REFERENCE_AREA, AREA_EXPONENT))
        )
    );
}

function seeded(seed: number): () => number {
    let value = seed >>> 0;
    return () => {
        value += 0x6d2b79f5;
        let result = value;
        result = Math.imul(result ^ (result >>> 15), result | 1);
        result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
        return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
    };
}

export function createLaunchNetwork(width: number, height: number, count: number): LaunchNetwork {
    const random = seeded(0x74616f);
    const visible = Math.min(count, visiblePointCount(width * height));
    const net: LaunchNetwork = {
        width,
        height,
        count,
        visible,
        x: [],
        y: [],
        vx: [],
        vy: [],
        breathPhase: [],
        breathPeriod: [],
        tintOffset: [],
        links: [],
        pulseOffset: [],
    };
    for (let i = 0; i < count; i++) {
        const speed = 0.006 + random() * 0.012;
        const angle = random() * Math.PI * 2;
        net.x.push(random() * width);
        net.y.push(random() * height);
        net.vx.push(Math.cos(angle) * speed);
        net.vy.push(Math.sin(angle) * speed);
        net.breathPhase.push(random() * Math.PI * 2);
        net.breathPeriod.push(3000 + random() * 2000);
        net.tintOffset.push(random() * TINT_PERIOD_MS);
    }
    // Links between visible points that start near each other, the nearest first, at most two
    // per point; each fades with the distance it has at the moment.
    const candidates: Array<[number, number, number]> = [];
    for (let a = 0; a < visible; a++) {
        for (let b = a + 1; b < visible; b++) {
            const d = Math.hypot(net.x[a] - net.x[b], net.y[a] - net.y[b]);
            if (d < NETWORK_LINK_DISTANCE) candidates.push([a, b, d]);
        }
    }
    candidates.sort((p, q) => p[2] - q[2]);
    for (const [a, b] of candidates.slice(0, visible * 2)) {
        net.links.push(a, b);
        net.pulseOffset.push(random() * PULSE_PERIOD_MS);
    }
    return net;
}

/** A coordinate moving at `velocity` from `initial`, bouncing between 0 and `extent`. */
export function bounce(
    initial: number,
    velocity: number,
    elapsedMs: number,
    extent: number
): number {
    'worklet';
    if (extent <= 0) return 0;
    const cycle = extent * 2;
    const raw = initial + velocity * elapsedMs;
    const wrapped = ((raw % cycle) + cycle) % cycle;
    return wrapped <= extent ? wrapped : cycle - wrapped;
}

/** Where point `i` is at wall-clock `nowMs`: [x, y]. */
export function networkPoint(net: LaunchNetwork, i: number, nowMs: number): number[] {
    'worklet';
    return [
        bounce(net.x[i], net.vx[i], nowMs, net.width),
        bounce(net.y[i], net.vy[i], nowMs, net.height),
    ];
}

/** Point `i`'s radius at `nowMs`, breathing about the network's dot size. */
export function networkRadius(net: LaunchNetwork, i: number, nowMs: number): number {
    'worklet';
    return (
        NETWORK_DOT_RADIUS +
        Math.sin((nowMs / net.breathPeriod[i]) * Math.PI * 2 + net.breathPhase[i]) * BREATH
    );
}

/** A line's strength band for its length: 0 strongest, -1 when too long to show. */
export function lineBand(distance: number): number {
    'worklet';
    if (distance >= NETWORK_LINK_DISTANCE) return -1;
    return Math.min(
        NETWORK_LINE_BANDS - 1,
        Math.floor((distance / NETWORK_LINK_DISTANCE) * NETWORK_LINE_BANDS)
    );
}

/** The opacity a band is drawn at: its middle length's fade. */
export function lineBandOpacity(band: number): number {
    'worklet';
    return NETWORK_LINE_MAX_OPACITY * (1 - (band + 0.5) / NETWORK_LINE_BANDS);
}

/** A rise and fall over [0, 1]: in over the first fifth, out over the last. */
export function envelope(progress: number): number {
    'worklet';
    if (progress <= 0 || progress >= 1) return 0;
    if (progress < 0.2) return progress / 0.2;
    if (progress > 0.8) return (1 - progress) / 0.2;
    return 1;
}

/** How far pulse `k` has run along its line at `nowMs`; above 1 when it is not running. */
export function pulseProgress(net: LaunchNetwork, k: number, nowMs: number): number {
    'worklet';
    return ((nowMs + net.pulseOffset[k]) % PULSE_PERIOD_MS) / PULSE_SPAN_MS;
}

/** How far tint `k` has run at `nowMs`; above 1 when it is not glowing. */
export function tintProgress(net: LaunchNetwork, k: number, nowMs: number): number {
    'worklet';
    return ((nowMs + net.tintOffset[k]) % TINT_PERIOD_MS) / TINT_SPAN_MS;
}
