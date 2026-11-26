/** Center in the page viewport once some table rows are visible. Bounds are window coordinates. */
export function tableSwipeHintTop({
    bodyY,
    bodyHeight,
    viewportY,
    viewportHeight,
    headerBottom,
    hintHeight,
    gap,
}: {
    bodyY: number;
    bodyHeight: number;
    viewportY: number;
    viewportHeight: number;
    headerBottom: number;
    hintHeight: number;
    gap: number;
}): number | null {
    if (bodyHeight <= 0 || viewportHeight <= 0 || hintHeight <= 0) return null;
    const visibleTop = Math.max(bodyY, viewportY, headerBottom);
    const visibleBottom = Math.min(bodyY + bodyHeight, viewportY + viewportHeight);
    if (visibleBottom <= visibleTop || hintHeight + gap * 2 > viewportHeight) return null;
    return (viewportHeight - hintHeight) / 2;
}
