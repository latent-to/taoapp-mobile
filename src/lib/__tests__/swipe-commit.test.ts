import {
    DISARM_SLACK,
    EXPAND_BEYOND,
    FLICK_VELOCITY,
    swipeCommitArmed,
    swipeReleaseSide,
} from '@/src/lib/swipe-commit';

const PANE = 76;
const LINE = PANE + EXPAND_BEYOND;
const BOTH = { left: true, right: true };

describe('swipeCommitArmed', () => {
    it('arms past the line beyond the open pane, either way, and not on it', () => {
        expect(swipeCommitArmed(LINE, PANE, false)).toBe(false);
        expect(swipeCommitArmed(LINE + 1, PANE, false)).toBe(true);
        expect(swipeCommitArmed(-(LINE + 1), PANE, false)).toBe(true);
    });

    it('holds just under the line once armed and disarms below the slack', () => {
        expect(swipeCommitArmed(LINE - 1, PANE, true)).toBe(true);
        expect(swipeCommitArmed(LINE - 1, PANE, false)).toBe(false);
        expect(swipeCommitArmed(LINE - DISARM_SLACK, PANE, true)).toBe(false);
    });

    it('moves the line with the pane, so larger text keeps the same pull past it', () => {
        expect(swipeCommitArmed(LINE + 1, PANE + 20, false)).toBe(false);
        expect(swipeCommitArmed(LINE + 21, PANE + 20, false)).toBe(true);
    });
});

describe('swipeReleaseSide', () => {
    const slow = FLICK_VELOCITY - 1;

    it('opens a row dragged out from rest and let go slowly, however short the drag', () => {
        expect(swipeReleaseSide(0, 30, 0, PANE, BOTH)).toBe(1);
        expect(swipeReleaseSide(0, -30, slow, PANE, BOTH)).toBe(-1);
    });

    it('keeps an open row open only when it was pulled further out', () => {
        expect(swipeReleaseSide(1, PANE + 5, 0, PANE, BOTH)).toBe(1);
        expect(swipeReleaseSide(1, PANE - 5, 0, PANE, BOTH)).toBe(0);
        expect(swipeReleaseSide(-1, -(PANE - 5), 0, PANE, BOTH)).toBe(0);
    });

    it('follows a flick, whatever the distance', () => {
        expect(swipeReleaseSide(0, 30, -FLICK_VELOCITY, PANE, BOTH)).toBe(0);
        expect(swipeReleaseSide(1, 10, FLICK_VELOCITY, PANE, BOTH)).toBe(1);
        expect(swipeReleaseSide(-1, -10, -500, PANE, BOTH)).toBe(-1);
        expect(swipeReleaseSide(-1, -200, 500, PANE, BOTH)).toBe(0);
    });

    it('never flips an open row to its other side, nor opens a side without an action', () => {
        expect(swipeReleaseSide(1, -200, -500, PANE, BOTH)).toBe(0);
        expect(swipeReleaseSide(0, 40, 0, PANE, { left: false, right: true })).toBe(0);
        expect(swipeReleaseSide(0, 0, 0, PANE, BOTH)).toBe(0);
    });
});
