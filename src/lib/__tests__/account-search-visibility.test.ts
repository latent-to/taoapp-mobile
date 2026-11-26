import { shouldShowAccountSearch } from '@/src/lib/account-search-visibility';

const input = (over: Partial<Parameters<typeof shouldShowAccountSearch>[0]> = {}) => ({
    contentHeight: 200,
    viewportHeight: 600,
    searchHeight: 56,
    searchVisible: false,
    queryActive: false,
    ...over,
});

describe('showing the account search', () => {
    it('stays away while the whole list is on screen', () => {
        expect(shouldShowAccountSearch(input())).toBe(false);
    });

    it('appears once the list runs past the screen', () => {
        expect(shouldShowAccountSearch(input({ contentHeight: 900 }))).toBe(true);
    });

    it('does not flip when its own height changes the viewport', () => {
        // The same list, measured in both states: hidden (full viewport) and visible (viewport
        // short by the field). A rule that read the live viewport would answer differently.
        const hidden = { contentHeight: 560, viewportHeight: 600, searchVisible: false };
        const visible = { contentHeight: 560, viewportHeight: 544, searchVisible: true };

        expect(shouldShowAccountSearch(input(hidden))).toBe(
            shouldShowAccountSearch(input(visible))
        );
    });

    it('keeps the field while a query is being typed, however short the result', () => {
        expect(
            shouldShowAccountSearch(
                input({ contentHeight: 40, searchVisible: true, queryActive: true })
            )
        ).toBe(true);
    });

    it('holds its answer until something has been measured', () => {
        expect(shouldShowAccountSearch(input({ contentHeight: 0, searchVisible: true }))).toBe(
            true
        );
        expect(shouldShowAccountSearch(input({ viewportHeight: 0, searchVisible: false }))).toBe(
            false
        );
    });

    it('ignores a difference too small to matter', () => {
        expect(shouldShowAccountSearch(input({ contentHeight: 601, viewportHeight: 600 }))).toBe(
            false
        );
        expect(shouldShowAccountSearch(input({ contentHeight: 640, viewportHeight: 600 }))).toBe(
            true
        );
    });
});
