/**
 * Whether the wallet's positions all show at once (2026-10-28): scrolled to the end of the
 * list, the first of them still shows, at least in part, under the tabs pinned above it. Such a
 * list needs no numbers — a number helps find a place only in a list longer than the screen.
 *
 * Asked of the list's own measures, never of the scroll, so the numbers do not come and go as
 * the list moves. Until the rows are measured the answer is no: the numbers stay.
 */
export function everyPositionShows(
    positions: number,
    measures: {
        /** From the top of one position to the top of the next: a row and the line under it. */
        rowStep: number | null;
        /** The list's height under the pinned tabs, less the space after its last row. */
        room: number | null;
    }
): boolean {
    if (positions <= 1) return true;
    if (measures.rowStep === null || measures.room === null) return false;
    return (positions - 1) * measures.rowStep < measures.room;
}
