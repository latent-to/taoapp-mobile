/**
 * The TAO.app lettermark as geometry: the two outlines of the beveled "T", and the same
 * glyph filled with evenly spread points — the shape the welcome network and the launch
 * reveal gather into.
 *
 * The contour matches assets/brand/taoapp-lettermark-adaptive.svg (vendored source of
 * truth); `TaoLettermark` draws the same path.
 */

export type LettermarkPoint = readonly [number, number];

/** The top bar: a parallelogram leaning right. */
export const LETTERMARK_BAR: readonly LettermarkPoint[] = [
    [145.5, 137.25],
    [399, 137.25],
    [368.75, 180.75],
    [112, 180.75],
];

/** The stem: square at the top, cut on a slant at the foot. */
export const LETTERMARK_STEM: readonly LettermarkPoint[] = [
    [230.5, 197.75],
    [280.75, 197.75],
    [280.75, 349.25],
    [230.5, 385.75],
];

export const LETTERMARK_OUTLINES = [LETTERMARK_BAR, LETTERMARK_STEM] as const;

/** The glyph's ink bounds, in the SVG's own units. */
export const LETTERMARK_INK = { x: 112, y: 137.25, width: 287, height: 248.5 } as const;

/** The middle of the ink bounds; it falls inside the stem, so a T scaled about it covers it. */
export const LETTERMARK_CENTER = {
    x: LETTERMARK_INK.x + LETTERMARK_INK.width / 2,
    y: LETTERMARK_INK.y + LETTERMARK_INK.height / 2,
} as const;

export const LETTERMARK_PATH =
    'M145.5 137.25H399L368.75 180.75H112Z M230.5 197.75H280.75V349.25L230.5 385.75Z';

function insidePolygon(x: number, y: number, polygon: readonly LettermarkPoint[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i];
        const [xj, yj] = polygon[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

function insideLettermark(x: number, y: number): boolean {
    return LETTERMARK_OUTLINES.some(outline => insidePolygon(x, y, outline));
}

/** Every point of a hexagonal grid with this spacing that falls inside the glyph. */
function hexGrid(spacing: number): LettermarkPoint[] {
    const points: LettermarkPoint[] = [];
    const rowHeight = spacing * 0.866;
    const bottom = LETTERMARK_INK.y + LETTERMARK_INK.height;
    const right = LETTERMARK_INK.x + LETTERMARK_INK.width;
    for (let row = 0, y = LETTERMARK_INK.y + rowHeight / 2; y < bottom; y += rowHeight, row++) {
        const offset = row % 2 ? spacing / 2 : 0;
        for (let x = LETTERMARK_INK.x + offset + spacing / 4; x < right; x += spacing) {
            if (insideLettermark(x, y)) points.push([x, y]);
        }
    }
    return points;
}

/**
 * `count` points covering the glyph with no gaps, centred on it and scaled to unit width:
 * x runs over [-0.5, 0.5], y keeps the glyph's proportions. Deterministic — the same
 * count always gives the same points in the same order.
 *
 * The points fill a hexagonal grid. A grid's size jumps by whole rows as its spacing
 * changes, so it rarely holds exactly `count` cells: the grid chosen is the fullest one
 * with no more cells than points, every cell gets a point, and the points left over sit on
 * cells already taken. A grid with more cells than points would leave some cells empty —
 * holes in the letter.
 */
export function sampleLettermark(count: number): LettermarkPoint[] {
    if (count <= 0) return [];
    let grid: LettermarkPoint[] = [];
    // Spacings from coarse to fine; the fullest grid that still fits wins.
    for (let spacing = LETTERMARK_INK.width / 4; spacing >= 2; spacing -= 0.05) {
        const candidate = hexGrid(spacing);
        if (candidate.length > count) continue;
        if (candidate.length > grid.length) grid = candidate;
        if (grid.length === count) break;
    }
    if (grid.length === 0) grid = [[LETTERMARK_CENTER.x, LETTERMARK_CENTER.y]];
    const surplus = count - grid.length;
    const placed: LettermarkPoint[] = [...grid];
    // The surplus doubles up on cells spread across the glyph, so no part grows denser.
    for (let k = 0; k < surplus; k++) placed.push(grid[Math.floor((k * grid.length) / surplus)]);
    return placed.map(
        ([x, y]) =>
            [
                (x - LETTERMARK_CENTER.x) / LETTERMARK_INK.width,
                (y - LETTERMARK_CENTER.y) / LETTERMARK_INK.width,
            ] as const
    );
}
