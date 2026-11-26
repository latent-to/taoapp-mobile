/**
 * A chart line as a fixed number of vertices, so one shape can turn into the next.
 *
 * Two paths blend only when they have the same verbs. A chart's own path has one curve
 * per data point, and every range has its own count of points — so a 1D line cannot
 * blend into a 1W one, it can only jump. Here the line is re-drawn as `3 * columns + 1`
 * vertices, columns being the plot's whole pixels: the same count whatever the data, so
 * any two lines on one canvas blend.
 *
 * Nothing is lost on the way. The curve is d3's monotoneX — the one the charts drew
 * (`CHART_CURVE`) — evaluated exactly, not approximated: its Bézier control points sit
 * on the thirds of each segment, so x runs linearly with t and y at any x is the cubic
 * at t = (x - x0) / (x1 - x0). And a monotone curve never turns between two data
 * points, so inside a pixel column its lowest and highest points are the column's edges
 * or the data points inside it. Each column keeps its left edge and both extremes:
 * every spike survives, at stroke resolution the line is the curve.
 */

/** A point on the canvas, in pixels. Points without a value are skipped. */
export interface CanvasPoint {
    readonly x: number;
    readonly y: number | null | undefined;
}

/** d3-shape's monotone helpers (curve/monotone.js), kept to the letter. */
const sign = (value: number): number => (value < 0 ? -1 : 1);

/** Steffen's tangent at the middle of three points. */
function slope3(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
    const h0 = x1 - x0;
    const h1 = x2 - x1;
    const s0 = (y1 - y0) / (h0 || (h1 < 0 ? -0 : 0));
    const s1 = (y2 - y1) / (h1 || (h0 < 0 ? -0 : 0));
    const p = (s0 * h1 + s1 * h0) / (h0 + h1);
    return (sign(s0) + sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p)) || 0;
}

/** A one-sided tangent at an end, from the segment and its other end's tangent. */
function slope2(x0: number, y0: number, x1: number, y1: number, t: number) {
    const h = x1 - x0;
    return h ? ((3 * (y1 - y0)) / h - t) / 2 : t;
}

/** A monotoneX curve through the points, evaluable at any x on its span. */
export interface MonotoneCurve {
    readonly xs: readonly number[];
    readonly ys: readonly number[];
    /** Tangent at each point; empty for two points, which d3 joins with a straight line. */
    readonly tangents: readonly number[];
}

/**
 * The points of a time series, in order: valued, finite, and strictly to the right of
 * the last one kept. (d3 skips only a point that coincides with the last, and breaks the
 * line at a missing value; a chart's series has neither — time never repeats and every
 * point the chart hands over is valued — so on the charts this is d3's line exactly.)
 */
export function monotoneCurve(points: readonly CanvasPoint[]): MonotoneCurve {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const point of points) {
        const { x, y } = point;
        if (y === null || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (xs.length > 0 && x <= xs[xs.length - 1]) continue;
        xs.push(x);
        ys.push(y);
    }
    const count = xs.length;
    if (count < 3) return { xs, ys, tangents: [] };
    const tangents = new Array<number>(count).fill(0);
    for (let at = 1; at < count - 1; at++) {
        tangents[at] = slope3(xs[at - 1], ys[at - 1], xs[at], ys[at], xs[at + 1], ys[at + 1]);
    }
    tangents[0] = slope2(xs[0], ys[0], xs[1], ys[1], tangents[1]);
    tangents[count - 1] = slope2(
        xs[count - 2],
        ys[count - 2],
        xs[count - 1],
        ys[count - 1],
        tangents[count - 2]
    );
    return { xs, ys, tangents };
}

/** y on segment `at` (from point `at` to `at + 1`) at x — the segment's own Bézier. */
function segmentY(curve: MonotoneCurve, at: number, x: number): number {
    const { xs, ys, tangents } = curve;
    const x0 = xs[at];
    const x1 = xs[at + 1];
    const y0 = ys[at];
    const y1 = ys[at + 1];
    const t = (x - x0) / (x1 - x0);
    if (tangents.length === 0) return y0 + (y1 - y0) * t;
    const dx = (x1 - x0) / 3;
    const c1 = y0 + dx * tangents[at];
    const c2 = y1 - dx * tangents[at + 1];
    const u = 1 - t;
    return u * u * u * y0 + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * y1;
}

/** The curve's y at x, x inside its span. */
export function monotoneYAt(curve: MonotoneCurve, x: number): number {
    const { xs, ys } = curve;
    if (xs.length === 1) return ys[0];
    let low = 0;
    let high = xs.length - 1;
    while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (xs[middle] <= x) low = middle;
        else high = middle;
    }
    return segmentY(curve, low, x);
}

/** How many vertices a line of `columns` pixel columns is drawn with. */
export const morphVertexCount = (columns: number): number => 3 * columns + 1;

/**
 * The line as `[x0, y0, x1, y1, …]`, `morphVertexCount(columns)` vertices long, or null
 * when fewer than two points have a value (there is no line to draw). Per column: its
 * left edge, then its lowest and highest point in the order they occur; and the curve's
 * last point closes the line.
 */
export function morphVertices(points: readonly CanvasPoint[], columns: number): number[] | null {
    const curve = monotoneCurve(points);
    const { xs, ys } = curve;
    if (xs.length < 2) return null;
    const cols = Math.max(1, Math.round(columns));
    const start = xs[0];
    const end = xs[xs.length - 1];
    const width = (end - start) / cols;
    const out: number[] = [];
    // Segment holding the column's left edge; advances with the columns.
    let segment = 0;
    const yAt = (x: number) => {
        while (segment < xs.length - 2 && xs[segment + 1] <= x) segment++;
        return segmentY(curve, segment, x);
    };
    // Data points strictly inside the current column; advances with the columns.
    let inner = 1;
    for (let column = 0; column < cols; column++) {
        const left = start + column * width;
        const right = column === cols - 1 ? end : left + width;
        const leftY = yAt(left);
        out.push(left, leftY);
        let lowX = left;
        let lowY = leftY;
        let highX = left;
        let highY = leftY;
        while (inner < xs.length && xs[inner] < right) {
            if (xs[inner] > left) {
                if (ys[inner] < lowY) [lowX, lowY] = [xs[inner], ys[inner]];
                if (ys[inner] > highY) [highX, highY] = [xs[inner], ys[inner]];
            }
            inner++;
        }
        const rightY = column === cols - 1 ? ys[ys.length - 1] : monotoneYAt(curve, right);
        if (rightY < lowY) [lowX, lowY] = [right, rightY];
        if (rightY > highY) [highX, highY] = [right, rightY];
        if (lowX <= highX) out.push(lowX, lowY, highX, highY);
        else out.push(highX, highY, lowX, lowY);
    }
    out.push(end, ys[ys.length - 1]);
    return out;
}

/** The last vertex: where the line ends (the live end dot sits on it). */
export function morphEnd(vertices: readonly number[]): { x: number; y: number } {
    return { x: vertices[vertices.length - 2], y: vertices[vertices.length - 1] };
}

/** Two vertex lists that draw the same line. */
export function sameVertices(a: readonly number[] | null, b: readonly number[] | null): boolean {
    if (a === b) return true;
    if (a === null || b === null || a.length !== b.length) return false;
    for (let at = 0; at < a.length; at++) {
        if (a[at] !== b[at]) return false;
    }
    return true;
}
