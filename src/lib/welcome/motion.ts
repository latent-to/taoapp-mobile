/**
 * The small maths the welcome motion is made of. Every function here runs on the UI
 * thread as well as in JavaScript, so each one is a worklet.
 */

/** Carry the deadline remainder separately from the time since the last publication. */
export function welcomeFrameStep(budget: number, elapsed: number, delta: number | null) {
    'worklet';
    const period = 1000 / 60;
    const tolerance = 4;
    const nextBudget = delta === null ? period : budget + delta;
    const sincePublish = delta === null ? period : elapsed + delta;
    if (nextBudget < period - tolerance) {
        return { budget: nextBudget, elapsed: sincePublish, dt: 0 };
    }
    return {
        budget: Math.max(-tolerance, Math.min(period, nextBudget - period)),
        elapsed: 0,
        dt: Math.min(0.05, sincePublish / 1000),
    };
}

export function clamp01(value: number): number {
    'worklet';
    return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function lerp(from: number, to: number, amount: number): number {
    'worklet';
    return from + (to - from) * amount;
}

/** Hermite smoothstep over [0, 1]: still at both ends. */
export function smooth(value: number): number {
    'worklet';
    const t = clamp01(value);
    return t * t * (3 - 2 * t);
}

export function easeInOutCubic(value: number): number {
    'worklet';
    const t = clamp01(value);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutCubic(value: number): number {
    'worklet';
    return 1 - Math.pow(1 - clamp01(value), 3);
}

export function easeInCubic(value: number): number {
    'worklet';
    const t = clamp01(value);
    return t * t * t;
}

/** A repeatable pseudo-random number in [0, 1) for an integer-ish seed. */
export function hash01(seed: number): number {
    'worklet';
    const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return s - Math.floor(s);
}

export function fract(value: number): number {
    'worklet';
    return value - Math.floor(value);
}
