import { spacing } from '@/src/theme';
import { offsetToShowAbove } from '../useKeepAboveKeyboard';

describe('offsetToShowAbove', () => {
    it('stands what ends at the bottom at the end of the viewport, with room under it', () => {
        expect(offsetToShowAbove(700, 300)).toBe(400 + spacing.md);
    });

    it('never scrolls above the top of the content', () => {
        expect(offsetToShowAbove(100, 300)).toBe(0);
    });
});
