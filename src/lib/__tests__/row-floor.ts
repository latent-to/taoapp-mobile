/**
 * How tall a drawn list row stands, read from its element tree: its own floor, and the floors
 * inside it. A `minHeight` (or a fixed `height`) on anything in the row, with the paddings and
 * margins around it, wins over the row's own once it is taller — so a row keeps the shared
 * height only while nothing inside asks for more.
 */
type Style = Record<string, unknown>;

/** A style as React Native flattens it: arrays and falsy entries folded into one object. */
export function flatStyle(style: unknown): Style {
    return Object.assign(
        {},
        ...[style].flat(Infinity).filter(part => part !== null && typeof part === 'object')
    );
}

const amount = (value: unknown) => (typeof value === 'number' ? value : 0);
/** The vertical room a style takes around what it holds: its paddings. */
const paddings = (style: Style) =>
    amount(style.paddingTop ?? style.paddingVertical ?? style.padding) +
    amount(style.paddingBottom ?? style.paddingVertical ?? style.padding);
/** The vertical room a style takes outside itself: its margins. */
const margins = (style: Style) =>
    amount(style.marginTop ?? style.marginVertical ?? style.margin) +
    amount(style.marginBottom ?? style.marginVertical ?? style.margin);

/**
 * The tallest floor anything inside `row` sets for it: each inner `minHeight` or `height`, with
 * every padding between it and the row (the row’s own included) and the margins on the way. The
 * row's own `minHeight` is not counted: it is the floor the rest is measured against.
 */
export function innerFloor(row: any): number {
    let tallest = 0;
    const visit = (node: any, around: number): void => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) return node.forEach(child => visit(child, around));
        const style = flatStyle(node.props?.style);
        const outside = around + margins(style);
        const floor = Math.max(amount(style.minHeight), amount(style.height));
        if (floor > 0) tallest = Math.max(tallest, floor + outside);
        visit(node.props?.children, outside + paddings(style));
    };
    const own = flatStyle(row.props?.style);
    visit(row.props?.children, paddings(own));
    return tallest;
}
