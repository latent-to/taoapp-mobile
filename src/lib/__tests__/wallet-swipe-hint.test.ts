import { swipeHintReady, type SwipeHintGates } from '@/src/lib/wallet/swipe-hint';

const open: SwipeHintGates = {
    unseen: true,
    focused: true,
    appActive: true,
    covered: false,
    assetsTab: true,
    pageBlocked: false,
    refreshing: false,
    sheetOpen: false,
    screenReader: false,
    actionsOffered: true,
    rowInView: true,
    spentThisVisit: false,
    listMoving: false,
};

describe('swipeHintReady', () => {
    it('plays only when every gate holds', () => {
        expect(swipeHintReady(open)).toBe(true);
    });

    it.each<[keyof SwipeHintGates, SwipeHintGates[keyof SwipeHintGates]]>([
        ['unseen', false],
        ['focused', false],
        ['appActive', false],
        ['covered', true],
        ['assetsTab', false],
        ['pageBlocked', true],
        ['refreshing', true],
        ['sheetOpen', true],
        ['screenReader', true],
        ['screenReader', null],
        ['actionsOffered', false],
        ['rowInView', false],
        ['spentThisVisit', true],
        ['listMoving', true],
    ])('waits while %s is %s', (gate, value) => {
        expect(swipeHintReady({ ...open, [gate]: value })).toBe(false);
    });
});
