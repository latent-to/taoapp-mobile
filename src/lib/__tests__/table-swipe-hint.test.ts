import { tableSwipeHintTop } from '../table-swipe-hint';

const bounds = {
    bodyY: 300,
    bodyHeight: 6000,
    viewportY: 100,
    viewportHeight: 600,
    headerBottom: 300,
    hintHeight: 100,
    gap: 20,
};

describe('centered table swipe hint', () => {
    it('centers in the viewport, not in the entire long table', () => {
        expect(tableSwipeHintTop(bounds)).toBe(250);
    });
    it('keeps the same center for a restored scroll position and a pulled-down table', () => {
        expect(tableSwipeHintTop({ ...bounds, bodyY: -800, headerBottom: 144 })).toBe(250);
        expect(tableSwipeHintTop({ ...bounds, bodyY: 400, headerBottom: 400 })).toBe(250);
    });
    it.each([
        { bodyY: 720 },
        { bodyY: -6100, headerBottom: 144 },
        { viewportHeight: 0 },
        { bodyHeight: 0 },
        { hintHeight: 0 },
        { hintHeight: 561 },
    ])('waits when the table or hint cannot be shown: %p', overrides => {
        expect(tableSwipeHintTop({ ...bounds, ...overrides })).toBeNull();
    });
    it('can show after scrolling previously invisible rows into view', () => {
        expect(tableSwipeHintTop({ ...bounds, bodyY: 720, headerBottom: 720 })).toBeNull();
        expect(tableSwipeHintTop({ ...bounds, bodyY: 400, headerBottom: 400 })).toBe(250);
    });
    it('fits exactly inside the viewport gutters, with no fixed font-height assumption', () => {
        expect(tableSwipeHintTop({ ...bounds, hintHeight: 560 })).toBe(20);
        expect(tableSwipeHintTop({ ...bounds, hintHeight: 561 })).toBeNull();
    });
});
