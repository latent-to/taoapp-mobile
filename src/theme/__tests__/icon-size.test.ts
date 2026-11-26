import { accountRowIconSize, componentSizes, iconSizeForTextLines, typography } from '@/src/theme';

describe('sizing a mark against the text beside it', () => {
    it('matches the height of the lines it stands next to', () => {
        const twoLines = iconSizeForTextLines(typography.fontSize.base, typography.fontSize.sm);
        const threeLines = iconSizeForTextLines(
            typography.fontSize.base,
            typography.fontSize.sm,
            typography.fontSize.sm
        );

        expect(threeLines).toBeGreaterThan(twoLines);
        expect(accountRowIconSize).toBe(twoLines);
    });

    it('never drops below a tap target, however small the text', () => {
        expect(iconSizeForTextLines(typography.fontSize.xs)).toBe(componentSizes.touchTarget);
    });

    it('follows the type scale rather than a fixed number', () => {
        expect(accountRowIconSize).toBe(
            Math.round(15 * typography.lineHeight.normal) +
                Math.round(14 * typography.lineHeight.normal) +
                4
        );
    });
});
