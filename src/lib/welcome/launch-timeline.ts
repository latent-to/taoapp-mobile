/**
 * The launch reveal, on one clock: the waiting network (`launch-network.ts`) gathers into the
 * lettermark, the lettermark locks, and grows into a mask the
 * app opens through.
 *
 * Worklets that call each other are declared callee first: a worklet captures what it
 * calls when it is created.
 *
 * It plays only for someone who has been through Welcome: a launch that opens on Welcome
 * goes straight to it, and Welcome's own entrance is the first thing they see
 * (`revealPlays`). The times below are the timeline's own; it plays at half that
 * speed (`LAUNCH_PACE`). Under Reduce Motion — or with the background effects off — the
 * ground simply dissolves (`LAUNCH_DISSOLVE_MS`).
 */
import { NETWORK_DOT_OPACITY, NETWORK_DOT_RADIUS } from './launch-network';
import { clamp01, easeInCubic, easeInOutCubic, easeOutCubic } from './motion';

/** `first`: this launch opens on Welcome. `returning`: Welcome is behind them. */
export type LaunchKind = 'first' | 'returning';

export const LAUNCH_TIMELINE_MS = {
    /** The dots surface out of the ground. */
    dotsIn: 120,
    /** The network starts gathering into the lettermark… */
    gatherStart: 90,
    /** …each dot over this long… */
    gatherSpan: 320,
    /** …a dot starting up to this much later than the first. */
    gatherStagger: 150,
    /**
     * The lettermark locks: the solid glyph fills in over the dots in the first half, and
     * the dots, by then inside it, go in the second.
     */
    lock: 560,
    lockSpan: 140,
    /** The glyph grows into the mask the app opens through. */
    zoom: 720,
    zoomSpan: 380,
    /** The glyph's own white fades as the app shows through it. */
    washSpan: 170,
    /** The screen underneath may start its own entrance from here. */
    opening: 820,
    end: 1100,
} as const;

/** How much slower than its own times the reveal plays. */
export const LAUNCH_PACE = 2;

/** The whole reveal when motion is reduced: the splash dissolves. */
export const LAUNCH_DISSOLVE_MS = 300;

/** How bright the waiting points are — the network's own dot opacity. */
export const IDLE_ALPHA = NETWORK_DOT_OPACITY;
/** How far the points twist about the centre midway through the gathering, in radians. */
const GATHER_SWIRL = 1.4;

/** The reveal's geometry on a screen of this size. */
export interface RevealGeometry {
    cx: number;
    cy: number;
    /** The lettermark's width, in points. */
    glyph: number;
}

/** The glyph's width on a 390-point-wide screen; it scales with the screen. */
const GLYPH_WIDTH_RATIO = 150 / 390;

export function revealGeometry(width: number, height: number): RevealGeometry {
    return { cx: width / 2, cy: height / 2, glyph: width * GLYPH_WIDTH_RATIO };
}

/**
 * Where a point is `e` of the way from where it stood (`px`, `py`) into its place in the
 * glyph (`gx`, `gy`, unit width). It twists about the centre on the way — not at all at the
 * start, most midway, not at all at the end — so it leaves exactly from where it stood.
 */
export function gatherDot(
    px: number,
    py: number,
    gx: number,
    gy: number,
    e: number,
    g: RevealGeometry
): number[] {
    'worklet';
    const angle = Math.sin(Math.PI * e) * GATHER_SWIRL;
    const dx = px - g.cx;
    const dy = py - g.cy;
    const rx = g.cx + dx * Math.cos(angle) - dy * Math.sin(angle);
    const ry = g.cy + dx * Math.sin(angle) + dy * Math.cos(angle);
    const tx = g.cx + gx * g.glyph;
    const ty = g.cy + gy * g.glyph;
    return [rx + (tx - rx) * e, ry + (ty - ry) * e];
}

/** How far the glyph grows past the screen's edges by the end. */
const ZOOM_GROWTH = 46;
/** The app settles from this scale as the mask opens. */
const APP_SETTLE_FROM = 1.07;

/** Whether a launch of this kind plays the reveal: only once Welcome is behind them. */
export function revealPlays(kind: LaunchKind): boolean {
    return kind === 'returning';
}

/** Real milliseconds the reveal takes. */
export function launchDurationMs(reduced: boolean): number {
    return reduced ? LAUNCH_DISSOLVE_MS : LAUNCH_TIMELINE_MS.end * LAUNCH_PACE;
}

/** How far one dot has gathered into the glyph, for its own stagger `delay` in [0, 1]. */
export function gatherProgress(t: number, delay: number): number {
    'worklet';
    const T = LAUNCH_TIMELINE_MS;
    return easeInOutCubic((t - T.gatherStart - delay * T.gatherStagger) / T.gatherSpan);
}

/**
 * A point's radius `e` of the way into the glyph, from the `r0` it was breathing at: every
 * point arrives at the network's own size, so the lettermark is even and nothing swells.
 */
export function gatherRadius(r0: number, e: number): number {
    'worklet';
    return r0 + (NETWORK_DOT_RADIUS - r0) * e;
}

/**
 * How far the points have turned from the accent to the lettermark's white: all of them
 * together, over the whole gathering, never one by one.
 */
export function gatherInk(t: number): number {
    'worklet';
    const T = LAUNCH_TIMELINE_MS;
    return easeInOutCubic((t - T.gatherStart) / (T.gatherStagger + T.gatherSpan));
}

/** How far the solid glyph has filled in over the dots. */
export function lockAmount(t: number): number {
    'worklet';
    const T = LAUNCH_TIMELINE_MS;
    return clamp01((t - T.lock) / (T.lockSpan / 2));
}

/**
 * The dots' common fade: up from their waiting glow, and out only once the solid glyph
 * stands — a dot sits a little past the glyph's edge, and would show there.
 */
export function dotsAlpha(t: number): number {
    'worklet';
    const T = LAUNCH_TIMELINE_MS;
    const rise = IDLE_ALPHA + (1 - IDLE_ALPHA) * clamp01(t / T.dotsIn);
    return rise * (1 - clamp01((t - T.lock - T.lockSpan / 2) / (T.lockSpan / 2)));
}

export function isZooming(t: number): boolean {
    'worklet';
    return t >= LAUNCH_TIMELINE_MS.zoom;
}

/** The mask's scale during the zoom: the glyph as it stands, growing far past the screen. */
export function zoomScale(t: number): number {
    'worklet';
    const T = LAUNCH_TIMELINE_MS;
    return 1 + ZOOM_GROWTH * easeInCubic((t - T.zoom) / T.zoomSpan);
}

/** The white still filling the mask; gone shortly after the zoom starts. */
export function washAlpha(t: number): number {
    'worklet';
    const T = LAUNCH_TIMELINE_MS;
    return 1 - clamp01((t - T.zoom) / T.washSpan);
}

/** The app's scale under the opening mask, settling to 1. */
export function appScale(t: number): number {
    'worklet';
    const T = LAUNCH_TIMELINE_MS;
    return APP_SETTLE_FROM - (APP_SETTLE_FROM - 1) * easeOutCubic((t - T.zoom) / T.zoomSpan);
}
