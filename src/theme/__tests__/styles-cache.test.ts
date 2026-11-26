import { memoStyles, memoStylesByValue } from '../styles-cache';

const paletteA = { name: 'dark' };
const paletteB = { name: 'light' };
const layoutA = { name: 'lite' };
const layoutB = { name: 'pro' };

describe('style sheets built once per palette', () => {
    it('builds a one-argument factory once and returns the same sheet after that', () => {
        const factory = jest.fn((palette: object) => ({ built: palette }));
        const styles = memoStyles(factory);

        const first = styles(paletteA);
        const second = styles(paletteA);

        expect(second).toBe(first);
        expect(factory).toHaveBeenCalledTimes(1);
    });

    it('keeps one sheet per palette, because the two palettes differ', () => {
        const factory = jest.fn((palette: object) => ({ built: palette }));
        const styles = memoStyles(factory);

        expect(styles(paletteA)).not.toBe(styles(paletteB));
        expect(factory).toHaveBeenCalledTimes(2);
        // And going back to the first one costs nothing.
        expect(styles(paletteA)).toBe(styles(paletteA));
        expect(factory).toHaveBeenCalledTimes(2);
    });

    it('keys a two-argument factory on both, so Lite and Pro keep their own corners', () => {
        const factory = jest.fn((palette: object, layout: object) => ({ palette, layout }));
        const styles = memoStyles(factory);

        const litedark = styles(paletteA, layoutA);
        expect(styles(paletteA, layoutA)).toBe(litedark);
        expect(styles(paletteA, layoutB)).not.toBe(litedark);
        expect(styles(paletteB, layoutA)).not.toBe(litedark);
        // Four combinations, four sheets, and nothing built twice.
        expect(factory).toHaveBeenCalledTimes(3);
        styles(paletteB, layoutB);
        expect(factory).toHaveBeenCalledTimes(4);
        styles(paletteA, layoutA);
        expect(factory).toHaveBeenCalledTimes(4);
    });

    it('keeps a two-argument factory apart from a one-argument one', () => {
        // Two maps inside, not one slot holding both kinds. Called the wrong way round, a
        // shared slot would hand back the inner map as if it were a style sheet, and every
        // lookup on it would be undefined with nothing to say so.
        const factory = jest.fn((palette: object, layout?: object) => ({ palette, layout }));
        const styles = memoStyles(factory as (a: object, b: object) => object);

        const paired = styles(paletteA, layoutA);
        expect(paired).toHaveProperty('layout', layoutA);
        const single = (styles as unknown as (a: object) => object)(paletteA);
        expect(single).toHaveProperty('palette', paletteA);
        expect(single).not.toBe(paired);
    });

    it('quantises a numeric key, so resizing a window cannot grow the cache forever', () => {
        const factory = jest.fn((palette: object, width: number) => ({ palette, width }));
        const styles = memoStylesByValue(factory);

        // A drag across eight points on a tablet must not build eight sheets.
        styles(paletteA, 321);
        styles(paletteA, 322);
        styles(paletteA, 323);
        expect(factory).toHaveBeenCalledTimes(1);
        styles(paletteA, 400);
        expect(factory).toHaveBeenCalledTimes(2);
    });

    it('caches by value for the factories whose second argument is a number or a flag', () => {
        const factory = jest.fn((palette: object, width: number) => ({ palette, width }));
        const styles = memoStylesByValue(factory);

        const narrow = styles(paletteA, 320);
        expect(styles(paletteA, 320)).toBe(narrow);
        expect(styles(paletteA, 430)).not.toBe(narrow);
        expect(styles(paletteB, 320)).not.toBe(narrow);
        expect(factory).toHaveBeenCalledTimes(3);
    });
});
