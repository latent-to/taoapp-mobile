/** The two d3-shape functions the oracle uses (the package ships no types here). */
interface D3Line<T> {
    (data: T[]): void;
    x(read: (datum: T) => number): D3Line<T>;
    y(read: (datum: T) => number): D3Line<T>;
    curve(curve: unknown): D3Line<T>;
    context(context: unknown): D3Line<T>;
}
const { curveMonotoneX, line } = require('d3-shape') as {
    curveMonotoneX: unknown;
    line: <T>() => D3Line<T>;
};
import {
    monotoneCurve,
    monotoneYAt,
    morphEnd,
    morphVertexCount,
    morphVertices,
    sameVertices,
} from '@/src/lib/chart-morph';

/**
 * d3 is the oracle: the charts drew their line with `curveMonotoneX`, so the morph line
 * must be that curve. A context that records d3's drawing commands gives each segment's
 * Bézier; the curve's y at any x is that Bézier at t = (x - x0) / (x1 - x0), because
 * monotoneX puts the control points on the segment's thirds (x linear in t).
 */
type Segment =
    | { kind: 'line'; x0: number; y0: number; x1: number; y1: number }
    | { kind: 'bezier'; x0: number; y0: number; c1: number; c2: number; x1: number; y1: number };

function d3Segments(points: { x: number; y: number }[]): Segment[] {
    const segments: Segment[] = [];
    let cx = 0;
    let cy = 0;
    const context = {
        moveTo: (x: number, y: number) => {
            cx = x;
            cy = y;
        },
        lineTo: (x: number, y: number) => {
            segments.push({ kind: 'line', x0: cx, y0: cy, x1: x, y1: y });
            cx = x;
            cy = y;
        },
        bezierCurveTo: (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => {
            // The control points' x must be the thirds, or the evaluation below is wrong.
            expect(x1).toBeCloseTo(cx + (x - cx) / 3, 9);
            expect(x2).toBeCloseTo(x - (x - cx) / 3, 9);
            segments.push({ kind: 'bezier', x0: cx, y0: cy, c1: y1, c2: y2, x1: x, y1: y });
            cx = x;
            cy = y;
        },
        closePath: () => undefined,
    };
    line<{ x: number; y: number }>()
        .x(p => p.x)
        .y(p => p.y)
        .curve(curveMonotoneX)
        .context(context)(points);
    return segments;
}

function d3YAt(segments: Segment[], x: number): number {
    const segment = segments.find(s => x >= s.x0 && x <= s.x1) ?? segments[segments.length - 1];
    const t = (x - segment.x0) / (segment.x1 - segment.x0);
    if (segment.kind === 'line') return segment.y0 + (segment.y1 - segment.y0) * t;
    const u = 1 - t;
    return (
        u * u * u * segment.y0 +
        3 * u * u * t * segment.c1 +
        3 * u * t * t * segment.c2 +
        t * t * t * segment.y1
    );
}

/** A deterministic, jagged series: a price-like walk with spikes. */
function series(count: number, width = 340, seed = 7): { x: number; y: number }[] {
    let state = seed;
    const next = () => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state / 2147483648;
    };
    let y = 100;
    return Array.from({ length: count }, (_, at) => {
        y += (next() - 0.5) * 12;
        return { x: (at / (count - 1)) * width, y };
    });
}

describe('the monotone curve', () => {
    it.each([3, 4, 24, 96, 365, 2160])('is d3’s curveMonotoneX, at every x (%i points)', count => {
        const points = series(count);
        const curve = monotoneCurve(points);
        const segments = d3Segments(points);
        for (let x = 0; x <= 340; x += 0.37) {
            expect(monotoneYAt(curve, x)).toBeCloseTo(d3YAt(segments, x), 9);
        }
    });

    it('is a straight line through two points, as d3 draws it', () => {
        const points = [
            { x: 0, y: 10 },
            { x: 100, y: 30 },
        ];
        const curve = monotoneCurve(points);
        expect(monotoneYAt(curve, 25)).toBeCloseTo(15, 12);
        expect(d3Segments(points)[0].kind).toBe('line');
    });

    it('passes through every data point', () => {
        const points = series(96);
        const curve = monotoneCurve(points);
        for (const point of points) expect(monotoneYAt(curve, point.x)).toBeCloseTo(point.y, 9);
    });

    it('never turns between two data points', () => {
        const points = series(180);
        const curve = monotoneCurve(points);
        for (let at = 0; at < points.length - 1; at++) {
            const low = Math.min(points[at].y, points[at + 1].y);
            const high = Math.max(points[at].y, points[at + 1].y);
            for (let step = 1; step < 10; step++) {
                const x = points[at].x + ((points[at + 1].x - points[at].x) * step) / 10;
                const y = monotoneYAt(curve, x);
                expect(y).toBeGreaterThanOrEqual(low - 1e-9);
                expect(y).toBeLessThanOrEqual(high + 1e-9);
            }
        }
    });

    it('skips points without a value or out of order, as the chart has none of them', () => {
        const curve = monotoneCurve([
            { x: 0, y: 1 },
            { x: 1, y: null },
            { x: 2, y: undefined },
            { x: 2, y: 3 },
            { x: 2, y: 9 },
            { x: 3, y: Number.NaN },
            { x: 4, y: 5 },
        ]);
        expect(curve.xs).toEqual([0, 2, 4]);
        expect(curve.ys).toEqual([1, 3, 5]);
    });
});

describe('the morph vertices', () => {
    it('are the same count for any data on one canvas — so any two lines blend', () => {
        for (const count of [2, 3, 24, 96, 168, 365, 2160]) {
            expect(morphVertices(series(count), 343)!.length / 2).toBe(morphVertexCount(343));
        }
    });

    it('are null with fewer than two valued points: there is no line', () => {
        expect(morphVertices([], 300)).toBeNull();
        expect(morphVertices([{ x: 0, y: 1 }], 300)).toBeNull();
        expect(
            morphVertices(
                [
                    { x: 0, y: null },
                    { x: 1, y: 2 },
                ],
                300
            )
        ).toBeNull();
    });

    it('start and end on the data’s own first and last points', () => {
        const points = series(96);
        const vertices = morphVertices(points, 340)!;
        expect([vertices[0], vertices[1]]).toEqual([points[0].x, points[0].y]);
        expect(morphEnd(vertices)).toEqual(points[points.length - 1]);
    });

    it('run left to right, so the line never folds back', () => {
        const vertices = morphVertices(series(2160), 340)!;
        for (let at = 2; at < vertices.length; at += 2) {
            expect(vertices[at]).toBeGreaterThanOrEqual(vertices[at - 2]);
        }
    });

    it('lie on the curve', () => {
        const points = series(365);
        const curve = monotoneCurve(points);
        const vertices = morphVertices(points, 340)!;
        for (let at = 0; at < vertices.length; at += 2) {
            expect(vertices[at + 1]).toBeCloseTo(monotoneYAt(curve, vertices[at]), 9);
        }
    });

    it('keep every spike: a one-point outlier among thousands of points still shows', () => {
        const points = series(2160);
        points[1234] = { x: points[1234].x, y: points[1234].y + 400 };
        points[1500] = { x: points[1500].x, y: points[1500].y - 400 };
        const vertices = morphVertices(points, 340)!;
        const ys = vertices.filter((_, at) => at % 2 === 1);
        expect(Math.max(...ys)).toBe(Math.max(...points.map(p => p.y)));
        expect(Math.min(...ys)).toBe(Math.min(...points.map(p => p.y)));
    });

    it('keep each column’s extremes: every pixel column spans what the curve spans there', () => {
        const points = series(2160);
        const curve = monotoneCurve(points);
        const columns = 340;
        const vertices = morphVertices(points, columns)!;
        const width = 340 / columns;
        for (let column = 0; column < columns; column++) {
            const left = column * width;
            const right = left + width;
            const inside = vertices.filter(
                (_, at) => at % 2 === 1 && vertices[at - 1] >= left && vertices[at - 1] <= right
            );
            let low = Infinity;
            let high = -Infinity;
            for (let step = 0; step <= 40; step++) {
                const y = monotoneYAt(curve, left + (width * step) / 40);
                low = Math.min(low, y);
                high = Math.max(high, y);
            }
            expect(Math.min(...inside)).toBeLessThanOrEqual(low + 1e-9);
            expect(Math.max(...inside)).toBeGreaterThanOrEqual(high - 1e-9);
        }
    });

    it('tell a redraw of the same line from a new one', () => {
        const a = morphVertices(series(96), 340);
        expect(sameVertices(a, morphVertices(series(96), 340))).toBe(true);
        expect(sameVertices(a, morphVertices(series(96, 340, 8), 340))).toBe(false);
        expect(sameVertices(a, morphVertices(series(96), 300))).toBe(false);
        expect(sameVertices(null, null)).toBe(true);
        expect(sameVertices(a, null)).toBe(false);
    });
});
