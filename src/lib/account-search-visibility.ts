/**
 * Whether the account list needs its search field.
 *
 * Search earns its place only when the list runs past the screen; on a short list it is a
 * control that costs a row and gives nothing. The decision is made from measured heights rather
 * than a count of accounts, so it holds on any device, at any text size, in either app mode.
 */

export interface AccountSearchVisibilityInput {
    /** Total height of the rows. */
    contentHeight: number;
    /** Height the list is drawn in right now. */
    viewportHeight: number;
    /** Height the search field occupies when shown. */
    searchHeight: number;
    /** Whether the field is currently shown — the viewport is that much smaller when it is. */
    searchVisible: boolean;
    /** A query in progress keeps the field: filtering shortens the list, and losing the field
     *  mid-search would strand the user with a filtered list and no way back. */
    queryActive: boolean;
}

/** Ignore differences this small so a row's rounding cannot make the field flicker. */
const TOLERANCE = 8;

export function shouldShowAccountSearch(input: AccountSearchVisibilityInput): boolean {
    if (input.queryActive) return true;
    if (input.contentHeight <= 0 || input.viewportHeight <= 0) return input.searchVisible;

    // Decide against a height that does not depend on the current answer: the space the list
    // would have with the field hidden. Measuring the live viewport instead would flip the
    // result every time the field appeared or disappeared.
    const availableWithoutSearch =
        input.viewportHeight + (input.searchVisible ? input.searchHeight : 0);

    // The question is whether the list fits in the space it will have once the field is gone,
    // which is exactly what "all the accounts fit on screen" means.
    return input.contentHeight > availableWithoutSearch + TOLERANCE;
}
