/**
 * How a swipe row behaves when it is dragged and let go — Telegram's chat list, measured in
 * points rather than in shares of the row, so the gesture feels the same on every phone.
 *
 * - The full swipe arms `EXPAND_BEYOND` past the open pane and disarms `DISARM_SLACK` under
 *   that line, so a finger resting on it does not flicker the click.
 * - Let go slower than `FLICK_VELOCITY`, the row settles by where it stands: a row opened from
 *   rest stays open, an open row stays open only if it was pulled further out. Faster, it
 *   follows the flick's direction.
 *
 * Sides: 1 is the pane on the left edge (uncovered by a swipe to the right), -1 the right
 * edge's, 0 the row at rest.
 */
export type SwipeSide = -1 | 0 | 1;

export const EXPAND_BEYOND = 100;
export const DISARM_SLACK = 4;
export const FLICK_VELOCITY = 100;

/** Whether the full swipe is armed, from how far the row stands from rest (either way). */
export function swipeCommitArmed(travelled: number, paneWidth: number, armed: boolean): boolean {
    'worklet';
    const beyond = Math.abs(travelled) - paneWidth;
    return armed ? beyond > EXPAND_BEYOND - DISARM_SLACK : beyond > EXPAND_BEYOND;
}

/**
 * Where the row settles when let go: the side it was opened on when the drag began, where
 * it stands now, the release velocity (points per second, positive to the right), the open
 * pane's width, and which sides have an action.
 */
export function swipeReleaseSide(
    startSide: SwipeSide,
    travelled: number,
    velocity: number,
    paneWidth: number,
    sides: { left: boolean; right: boolean }
): SwipeSide {
    'worklet';
    const side: SwipeSide = travelled > 0 ? 1 : travelled < 0 ? -1 : 0;
    if (side === 0) return 0;
    if (side === 1 ? !sides.left : !sides.right) return 0;
    // An open row is closed, not flipped to its other side, by one drag.
    if (startSide !== 0 && startSide !== side) return 0;
    const reveal =
        Math.abs(velocity) < FLICK_VELOCITY
            ? startSide === 0 || Math.abs(travelled) > paneWidth
            : Math.sign(velocity) === side;
    return reveal ? side : 0;
}
