/**
 * The slider's track math. The worklet and the JS thread both run these exact
 * functions, so what they prove here holds on both sides of the bridge.
 */
import {
    anchoredValueForPosition,
    positionForAnchoredValue,
    positionForSliderValue,
    sliderValueForPosition,
} from '@/src/lib/slider-scale';

describe('slider scale', () => {
    it('pins the ends: min sits at 0, max at 1, on both scales', () => {
        for (const scale of ['linear', 'log'] as const) {
            expect(positionForSliderValue(0.1, 0.1, 5, scale)).toBe(0);
            expect(positionForSliderValue(5, 0.1, 5, scale)).toBe(1);
        }
    });

    it('clamps values beyond the domain to the ends', () => {
        expect(positionForSliderValue(0.01, 0.1, 5, 'log')).toBe(0);
        expect(positionForSliderValue(9, 0.1, 5, 'log')).toBe(1);
        expect(sliderValueForPosition(-0.2, 0.1, 5, 'log', 2)).toBe(0.1);
        expect(sliderValueForPosition(1.7, 0.1, 5, 'log', 2)).toBe(5);
    });

    it('puts the geometric middle at the track middle on the log scale', () => {
        // sqrt(0.1 * 5) ≈ 0.7071 — the log scale's whole point: 0.7% earns half the track.
        expect(sliderValueForPosition(0.5, 0.1, 5, 'log', 2)).toBeCloseTo(0.71, 2);
        expect(positionForSliderValue(Math.sqrt(0.1 * 5), 0.1, 5, 'log')).toBeCloseTo(0.5, 6);
    });

    it('round-trips every preset through the plain log track', () => {
        for (const percent of [0.1, 0.3, 0.5, 1, 5]) {
            const t = positionForSliderValue(percent, 0.1, 5, 'log');
            expect(sliderValueForPosition(t, 0.1, 5, 'log', 2)).toBe(percent);
        }
    });

    it('rounds a dragged position to the asked precision', () => {
        const value = sliderValueForPosition(0.37, 0.1, 5, 'log', 2);
        expect(value).toBe(Math.round(value * 100) / 100);
    });

    it('answers 0, never NaN, for a degenerate domain or value', () => {
        expect(positionForSliderValue(1, 5, 5, 'linear')).toBe(0);
        expect(positionForSliderValue(Number.NaN, 0.1, 5, 'log')).toBe(0);
    });
});

describe('anchored scale', () => {
    const ANCHORS = [0.1, 0.3, 0.5, 1, 5] as const;

    it('stands every anchor at an even interval, ends pinned', () => {
        ANCHORS.forEach((anchor, index) => {
            expect(positionForAnchoredValue(anchor, ANCHORS)).toBeCloseTo(index / 4, 10);
        });
    });

    it('round-trips every anchor and stays monotonic between them', () => {
        for (const anchor of ANCHORS) {
            const t = positionForAnchoredValue(anchor, ANCHORS);
            expect(anchoredValueForPosition(t, ANCHORS, 2)).toBe(anchor);
        }
        let previous = -1;
        for (let t = 0; t <= 1.0001; t += 0.05) {
            const value = anchoredValueForPosition(t, ANCHORS, 4);
            expect(value).toBeGreaterThan(previous);
            previous = value;
        }
    });

    it('runs geometrically inside a segment', () => {
        // Halfway between the 1% and 5% anchors is their geometric mean, not 3%.
        expect(anchoredValueForPosition(0.875, ANCHORS, 2)).toBeCloseTo(Math.sqrt(5), 2);
    });

    it('pins values beyond the anchors to the ends, and survives nonsense', () => {
        expect(positionForAnchoredValue(0.01, ANCHORS)).toBe(0);
        expect(positionForAnchoredValue(9, ANCHORS)).toBe(1);
        expect(positionForAnchoredValue(Number.NaN, ANCHORS)).toBe(0);
        expect(anchoredValueForPosition(-1, ANCHORS, 2)).toBe(0.1);
        expect(anchoredValueForPosition(2, ANCHORS, 2)).toBe(5);
    });
});
