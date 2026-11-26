/**
 * Less than a point from the top is the top: iOS can rest a list a fraction of a point off
 * zero, and a line that blinks for that would blink for nothing.
 */
export const SCROLLED_FROM_TOP_MIN = 1;

/**
 * Whether a list has been scrolled away from its top. iOS overscroll above the top reads as a
 * negative offset: still the top.
 */
export function isScrolledFromTop(offsetY: number): boolean {
    return offsetY >= SCROLLED_FROM_TOP_MIN;
}

/**
 * Where a scroll asked for lands: never past the end, so a list that fits stays at its top.
 * Until both heights are measured the asked offset stands; the answer is taken again once
 * they are.
 */
export function reachableScrollOffset(
    offsetY: number,
    contentHeight: number,
    viewportHeight: number
): number {
    if (contentHeight <= 0 || viewportHeight <= 0) return offsetY;
    return Math.min(offsetY, Math.max(0, contentHeight - viewportHeight));
}
