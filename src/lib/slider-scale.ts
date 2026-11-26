/**
 * The mapping between a slider's track and its value, kept pure so both sides of the
 * bridge run the same numbers: the gesture worklet on the UI thread and the component
 * on the JS thread.
 *
 * Two mappings:
 * - `linear`/`log` spread the whole domain by formula; log keeps a wide domain's low
 *   end touchable and needs the positive floor such domains have by nature.
 * - Anchors spread hand-picked values evenly along the track — the scale a hand would
 *   draw — and run geometrically between neighbours, so every position between two
 *   anchors still means a value between them.
 */
export type SliderScale = 'linear' | 'log';

/** Where on the track [0..1] a value sits; out-of-range values pin to the ends. */
export function positionForSliderValue(
    value: number,
    min: number,
    max: number,
    scale: SliderScale
): number {
    'worklet';
    if (!(max > min) || !Number.isFinite(value)) return 0;
    const clamped = Math.min(max, Math.max(min, value));
    if (scale === 'log') return Math.log(clamped / min) / Math.log(max / min);
    return (clamped - min) / (max - min);
}

/** The value a track position [0..1] stands for, rounded to `precision` decimals. */
export function sliderValueForPosition(
    position: number,
    min: number,
    max: number,
    scale: SliderScale,
    precision: number
): number {
    'worklet';
    const clamped = Math.min(1, Math.max(0, position));
    const raw = scale === 'log' ? min * Math.pow(max / min, clamped) : min + (max - min) * clamped;
    const factor = Math.pow(10, precision);
    return Math.round(raw * factor) / factor;
}

/**
 * Where a value sits on a track whose anchors stand at even intervals. Anchors must be
 * positive and ascending; values beyond them pin to the ends.
 */
export function positionForAnchoredValue(value: number, anchors: readonly number[]): number {
    'worklet';
    const last = anchors.length - 1;
    if (last < 1 || !Number.isFinite(value)) return 0;
    if (value <= anchors[0]) return 0;
    if (value >= anchors[last]) return 1;
    for (let i = 0; i < last; i++) {
        if (value <= anchors[i + 1]) {
            const fraction = Math.log(value / anchors[i]) / Math.log(anchors[i + 1] / anchors[i]);
            return (i + fraction) / last;
        }
    }
    return 1;
}

/** The value an anchored track position stands for, rounded to `precision` decimals. */
export function anchoredValueForPosition(
    position: number,
    anchors: readonly number[],
    precision: number
): number {
    'worklet';
    const last = anchors.length - 1;
    if (last < 1) return anchors[0] ?? 0;
    const clamped = Math.min(1, Math.max(0, position));
    const stretched = clamped * last;
    const segment = Math.min(last - 1, Math.floor(stretched));
    const fraction = stretched - segment;
    const raw = anchors[segment] * Math.pow(anchors[segment + 1] / anchors[segment], fraction);
    const factor = Math.pow(10, precision);
    return Math.round(raw * factor) / factor;
}
