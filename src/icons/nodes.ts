/**
 * What an icon is made of, as plain data: no React Native here, so the extension draws the same
 * icons from the same data with its own renderer. Every drawing sits on a 24-unit grid.
 */

/**
 * How a shape is painted: a line (the default), a fill, a line with its inside filled (the same
 * outline, so a selected shape keeps its size), or a line cut into dashes.
 */
export type IconPaint = 'line' | 'solid' | 'filled' | 'dashed';

export type IconNode =
    | { readonly kind: 'path'; readonly d: string; readonly paint?: IconPaint }
    | {
          readonly kind: 'circle';
          readonly cx: number;
          readonly cy: number;
          readonly r: number;
          readonly paint?: IconPaint;
      }
    | {
          readonly kind: 'rect';
          readonly x: number;
          readonly y: number;
          readonly width: number;
          readonly height: number;
          readonly rx: number;
          readonly paint?: IconPaint;
      }
    /**
     * Its children moved and scaled. The line keeps the icon's one weight inside it: the renderer
     * divides the stroke by `scale`.
     */
    | {
          readonly kind: 'group';
          readonly x: number;
          readonly y: number;
          readonly scale: number;
          readonly children: readonly IconNode[];
      }
    /**
     * Its children with `hole` cut out of them, and `gap` units of air around it: a person
     * standing behind another, a corner mark that does not touch the base. A hole shape cuts its
     * line; one painted `solid` or `filled` cuts its whole area too. A `gap` of `'line'` is the
     * icon's own line weight, so a shape cut out reads as thick as one drawn.
     */
    | {
          readonly kind: 'cut';
          readonly hole: readonly IconNode[];
          readonly gap: number | 'line';
          readonly children: readonly IconNode[];
      };

/** An icon: its drawing, and the drawing it changes to when selected, if it has one. */
export interface IconGlyph {
    readonly nodes: readonly IconNode[];
    readonly selected?: readonly IconNode[];
}

export const path = (d: string, paint?: IconPaint): IconNode => ({ kind: 'path', d, paint });
export const circle = (cx: number, cy: number, r: number, paint?: IconPaint): IconNode => ({
    kind: 'circle',
    cx,
    cy,
    r,
    paint,
});
export const rect = (
    x: number,
    y: number,
    width: number,
    height: number,
    rx: number,
    paint?: IconPaint
): IconNode => ({ kind: 'rect', x, y, width, height, rx, paint });
export const group = (
    x: number,
    y: number,
    scale: number,
    children: readonly IconNode[]
): IconNode => ({ kind: 'group', x, y, scale, children });
export const cut = (
    children: readonly IconNode[],
    hole: readonly IconNode[],
    gap: number | 'line'
): IconNode => ({ kind: 'cut', hole, gap, children });

/** The same shapes, painted another way. */
export function painted(nodes: readonly IconNode[], paint: IconPaint): IconNode[] {
    return nodes.map(node =>
        node.kind === 'group'
            ? { ...node, children: painted(node.children, paint) }
            : node.kind === 'cut'
              ? { ...node, children: painted(node.children, paint) }
              : { ...node, paint }
    );
}

/** The line weight, in points, of every icon at every size. */
export const ICON_LINE_POINTS = 1.67;

/** The stroke, in grid units, that draws a `size`-point icon at the one line weight. */
export function iconStrokeUnits(size: number): number {
    return (ICON_LINE_POINTS * 24) / size;
}

/** A dashed line's dash and gap, in grid units, inside a group drawn at `scale`. */
export function iconDashUnits(size: number, scale: number): readonly [number, number] {
    const stroke = iconStrokeUnits(size) / scale;
    return [1.1 * stroke, 2.5 * stroke];
}
