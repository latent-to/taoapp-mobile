import {
    componentSizes,
    dataListRow,
    listRowHeight,
    listRowHeightFor,
    spacing,
    typography,
} from '@/src/theme';

describe('the height every list row is measured against', () => {
    it('is the Subnets table row: padding, a caption line, a hairline, a label line', () => {
        // The reference is `simpleTableRow` in SubnetsScreen — `spacing.md` above and below a
        // two-line block. Anything that changes this number changes every list in the app.
        expect(listRowHeight).toBe(
            Math.ceil(
                spacing.md * 2 +
                    typography.fontSize.sm * typography.lineHeight.normal +
                    1 +
                    typography.fontSize.xs * typography.lineHeight.normal
            )
        );
    });

    it('is 63 at the current type scale', () => {
        // Stated outright: the rows were measured on device at 63pt, and a silent drift here
        // is the whole thing this constant exists to prevent.
        expect(listRowHeight).toBe(63);
    });

    it('is the floor a data list row stands on, the same number', () => {
        // The wallet's assets, trades and transfers spread this row: one height with the rest.
        expect(dataListRow.minHeight).toBe(listRowHeight);
    });

    it('clears a tap target on its own', () => {
        // These rows are the touch affordance, so the floor can never fall below the minimum.
        expect(listRowHeight).toBeGreaterThanOrEqual(componentSizes.touchTarget);
    });

    it('is the theme’s own scale run through the one formula', () => {
        expect(listRowHeightFor({ spacing, typography })).toBe(listRowHeight);
    });

    it('follows the type scale rather than a fixed number', () => {
        // A larger body scale has to move the rows with it, not clip them. Each token is
        // moved on its own, so one the formula forgot cannot hide behind another that grew.
        const lineHeight = typography.lineHeight.normal;
        const exact = (md: number, sm: number, xs: number, line: number) =>
            Math.ceil(md * 2 + sm * line + 1 + xs * line);
        const withFont = (sm: number, xs: number, line = lineHeight) =>
            listRowHeightFor({
                spacing,
                typography: {
                    ...typography,
                    fontSize: { ...typography.fontSize, sm, xs },
                    lineHeight: { ...typography.lineHeight, normal: line },
                },
            });
        const { sm, xs } = typography.fontSize;
        // The caption line.
        expect(withFont(sm + 10, xs)).toBe(exact(spacing.md, sm + 10, xs, lineHeight));
        // The label line.
        expect(withFont(sm, xs + 10)).toBe(exact(spacing.md, sm, xs + 10, lineHeight));
        // The line height both lines are set in.
        expect(withFont(sm, xs, lineHeight + 0.5)).toBe(
            exact(spacing.md, sm, xs, lineHeight + 0.5)
        );
        // The padding above and below.
        expect(listRowHeightFor({ spacing: { md: spacing.md + 2 }, typography })).toBe(
            exact(spacing.md + 2, sm, xs, lineHeight)
        );
        expect(withFont(sm + 10, xs)).toBeGreaterThan(listRowHeight);
    });
});
