import { splitGlyphRuns } from '@/src/lib/format-utils';

describe('splitGlyphRuns', () => {
    it('keeps a figure without Greek in one UI-face run', () => {
        expect(splitGlyphRuns('$1,234.56 · −2.4% → 1.175834 TAO…')).toEqual([
            { text: '$1,234.56 · −2.4% → 1.175834 TAO…', symbol: false },
        ]);
    });

    it('hands τ and α to the symbol face and leaves the digits', () => {
        expect(splitGlyphRuns('0.0944 τ')).toEqual([
            { text: '0.0944 ', symbol: false },
            { text: 'τ', symbol: true },
        ]);
        expect(splitGlyphRuns('fee 0.1 τ / 12 α')).toEqual([
            { text: 'fee 0.1 ', symbol: false },
            { text: 'τ', symbol: true },
            { text: ' / 12 ', symbol: false },
            { text: 'α', symbol: true },
        ]);
    });

    it('gives a subnet sign from any script to the symbol face, bidi isolates stay put', () => {
        expect(splitGlyphRuns('5.2 ⁨א⁩')).toEqual([
            { text: '5.2 ⁨', symbol: false },
            { text: 'א', symbol: true },
            { text: '⁩', symbol: false },
        ]);
    });

    it('returns nothing for empty text', () => {
        expect(splitGlyphRuns('')).toEqual([]);
    });
});
