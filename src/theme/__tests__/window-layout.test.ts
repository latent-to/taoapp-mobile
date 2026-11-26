import {
    bandSides,
    clearOfSideInsets,
    listDetailWidths,
    twoPaneHeld,
    columnSides,
    pageSides,
    portraitLocked,
    windowLayoutFor,
} from '@/src/theme/window-layout';

// Real windows, in dp/pt: Xcode 27.2 simulator profiles and the Android emulators.
const SIZES = {
    iphonePortrait: { width: 402, height: 874 },
    iphoneLandscape: { width: 874, height: 402 },
    duoClosed: { width: 466, height: 678 },
    duoClosedLandscape: { width: 678, height: 466 },
    duoOpen: { width: 669, height: 951 },
    duoOpenLandscape: { width: 951, height: 669 },
    pixelFoldCover: { width: 443, height: 994 },
    pixelFoldOpen: { width: 852, height: 883 },
    pixelFoldOpenLandscape: { width: 883, height: 852 },
    galaxyFold7Open: { width: 984, height: 1092 },
    originalPixelFold: { width: 841, height: 701 },
    splitHalf: { width: 420, height: 883 },
    shortPopup: { width: 700, height: 420 },
    ipadMini: { width: 744, height: 1133 },
    ipadPro: { width: 1032, height: 1376 },
} as const;

const layout = (name: keyof typeof SIZES, insets?: { left: number; right: number }) =>
    windowLayoutFor(SIZES[name], insets);

describe('windowLayoutFor', () => {
    it('keeps the phone layout on phones, folded phones and short windows', () => {
        for (const name of [
            'iphonePortrait',
            'iphoneLandscape',
            'duoClosed',
            'duoClosedLandscape',
            'pixelFoldCover',
            'splitHalf',
            'shortPopup',
        ] as const) {
            const l = layout(name);
            expect([name, l.phone]).toEqual([name, true]);
            expect(l.columnWidth).toBe(SIZES[name].width);
            expect(l.sheetWidth).toBe(SIZES[name].width);
            expect(l.twoPane).toBe(false);
        }
    });

    it('classes a window under 480 tall as compact height', () => {
        expect(layout('iphoneLandscape').heightClass).toBe('compact');
        expect(layout('duoClosedLandscape').heightClass).toBe('compact');
        expect(layout('duoOpenLandscape').heightClass).toBe('regular');
    });

    it('gives an unfolded screen a 600 column and a 600 sheet', () => {
        for (const name of ['duoOpen', 'pixelFoldOpen', 'galaxyFold7Open', 'ipadPro'] as const) {
            const l = layout(name);
            expect(l.phone).toBe(false);
            expect(l.columnWidth).toBe(624);
            expect(l.sheetWidth).toBe(600);
        }
    });

    it('puts two panes only where two small phones (360 each) fit beside a seam', () => {
        expect(layout('pixelFoldOpen').twoPane).toBe(true);
        expect(layout('pixelFoldOpenLandscape').twoPane).toBe(true);
        expect(layout('galaxyFold7Open').twoPane).toBe(true);
        expect(layout('duoOpenLandscape').twoPane).toBe(true);
        expect(layout('ipadMini').twoPane).toBe(true);
        expect(layout('originalPixelFold').twoPane).toBe(true);
        // 669 wide: a column, not two cramped panes.
        expect(layout('duoOpen').twoPane).toBe(false);
    });

    it('centres the column and the sheet in the room the side insets leave', () => {
        const open = layout('pixelFoldOpen');
        expect(open.columnInset).toEqual({ left: 114, right: 114 });
        expect(open.sheetLeft).toBe(126);
        const railed = layout('duoOpenLandscape', { left: 0, right: 84 });
        expect(railed.columnInset).toEqual({ left: 121.5, right: 205.5 });
        expect(railed.sheetLeft).toBe(133.5);
        expect(layout('iphonePortrait').columnInset).toEqual({ left: 0, right: 0 });
        expect(layout('iphonePortrait').sheetLeft).toBe(0);
        // A phone keeps its window, clear of a side inset: a notch on its side, a Duo's rail.
        const notched = layout('iphoneLandscape', { left: 59, right: 0 });
        expect(notched.phone).toBe(true);
        expect(notched.columnInset).toEqual({ left: 59, right: 0 });
        expect(notched.sheetLeft).toBe(59);
        expect(notched.sheetWidth).toBe(815);
        const duoClosed = layout('duoClosed', { left: 0, right: 84 });
        expect(duoClosed.columnInset).toEqual({ left: 0, right: 84 });
        expect(duoClosed.columnWidth).toBe(382);
    });

    it('takes the side insets out of the room it measures', () => {
        // A Duo rail of 84 on an inner display in landscape still leaves room for two panes.
        expect(layout('duoOpenLandscape', { left: 0, right: 84 }).twoPane).toBe(true);
        // On a window just wide enough, a rail takes the second pane away.
        expect(windowLayoutFor({ width: 730, height: 900 }).twoPane).toBe(true);
        expect(windowLayoutFor({ width: 730, height: 900 }, { left: 84, right: 0 }).twoPane).toBe(
            false
        );
        expect(layout('duoOpen', { left: 0, right: 84 }).columnWidth).toBe(585);
    });

    it('locks portrait on a phone-sized window unless a screen asks to turn', () => {
        expect(portraitLocked(SIZES.iphonePortrait)).toBe(true);
        expect(portraitLocked(SIZES.pixelFoldCover)).toBe(true);
        expect(portraitLocked(SIZES.duoClosed)).toBe(true);
        expect(portraitLocked(SIZES.iphoneLandscape, true)).toBe(false);
        expect(portraitLocked(SIZES.pixelFoldOpen)).toBe(false);
        expect(portraitLocked(SIZES.duoOpen)).toBe(false);
        expect(portraitLocked(SIZES.ipadMini)).toBe(false);
    });

    it('starts two panes at a usable width of exactly 722', () => {
        expect(windowLayoutFor({ width: 721, height: 900 }).twoPane).toBe(false);
        expect(windowLayoutFor({ width: 722, height: 900 }).twoPane).toBe(true);
    });

    it('splits two panes into a small phone and the rest, clear of the side insets', () => {
        expect(listDetailWidths(layout('pixelFoldOpen'))).toEqual({
            list: 360,
            seam: 2,
            detail: 490,
        });
        expect(listDetailWidths(layout('duoOpenLandscape', { left: 0, right: 84 }))).toEqual({
            list: 360,
            seam: 2,
            detail: 505,
        });
    });

    it('holds two panes 24 under the line once drawn, and enters them at the line', () => {
        const at = (width: number) => windowLayoutFor({ width, height: 900 });
        expect(twoPaneHeld(at(710), false)).toBe(false);
        expect(twoPaneHeld(at(710), true)).toBe(true);
        expect(twoPaneHeld(at(698), true)).toBe(true);
        expect(twoPaneHeld(at(697), true)).toBe(false);
        expect(twoPaneHeld(at(722), false)).toBe(true);
        // A phone-shaped window never holds them.
        expect(twoPaneHeld(windowLayoutFor({ width: 710, height: 420 }), true)).toBe(false);
    });

    it('lets a sheet rise to 85% of the live height', () => {
        expect(layout('pixelFoldOpen').sheetMaxHeight).toBeCloseTo(883 * 0.85);
        expect(layout('pixelFoldCover').sheetMaxHeight).toBeCloseTo(994 * 0.85);
    });
});

describe('the column sides', () => {
    it('are the gutter alone on a phone', () => {
        const { columnInset } = windowLayoutFor({ width: 402, height: 874 });
        expect(pageSides(12, columnInset)).toEqual({ paddingLeft: 12, paddingRight: 12 });
        expect(columnSides(columnInset)).toEqual({ paddingLeft: 0, paddingRight: 0 });
    });

    it('add the column inset on a window with room, and a band repays what it cancels', () => {
        const { columnInset } = windowLayoutFor({ width: 852, height: 883 });
        expect(pageSides(12, columnInset)).toEqual({ paddingLeft: 126, paddingRight: 126 });
        expect(bandSides(12, columnInset)).toEqual({
            paddingLeft: 126,
            paddingRight: 126,
            marginLeft: -126,
            marginRight: -126,
        });
        expect(columnSides(columnInset)).toEqual({ paddingLeft: 114, paddingRight: 114 });
    });

    it('keep a window-wide drawing clear of a side inset', () => {
        const { sideInsets } = windowLayoutFor({ width: 466, height: 678 }, { left: 0, right: 84 });
        expect(clearOfSideInsets(sideInsets)).toEqual({ marginLeft: 0, marginRight: 84 });
    });
});
