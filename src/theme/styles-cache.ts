/**
 * Style sheets, built once per palette instead of once per render.
 *
 * Every component in the app declares its styles as a factory — `styles(colors)` or
 * `styles(colors, layout)` — and calls it in the render body, often several times, and in
 * some screens once per row and per cell. `StyleSheet.create` is an identity function, so
 * each of those calls allocates the whole style object graph again: uncached, a table of
 * 130 rows rebuilds thousands of style sheets and throws away megabytes per render pass.
 *
 * There is nothing to compute, though. The arguments have fixed identities: two palettes
 * (`darkColors`, `lightColors`) and one layout (`appLayout`), all module
 * constants. So a factory has at most four possible results, and they can be built the
 * first time each is asked for and returned unchanged after that.
 *
 * Wrapping the factory rather than editing its 857 call sites is deliberate: the call
 * sites keep working untouched, and the source-text tests that quote them stay valid.
 *
 * Safe because nothing in `src/` mutates a style object, compares style identities, or
 * flattens one, and React Native freezes them in development anyway. One library does
 * flatten what it is given (`react-native-markdown-display`), which copies rather than
 * writes, so a shared sheet is fine there too.
 */

/** Anything a style factory is keyed by first: the palette, always an object. */
type StyleFactoryOwner = object;

/**
 * Caches a factory taking a palette, and optionally a layout.
 *
 * Both arguments are compared by identity, which is exactly right here: the theme hands
 * out one of two frozen palettes, and the mode hands out one of two frozen layouts.
 */
export function memoStyles<A extends StyleFactoryOwner, R>(factory: (a: A) => R): (a: A) => R;
export function memoStyles<A extends StyleFactoryOwner, B extends StyleFactoryOwner, R>(
    factory: (a: A, b: B) => R
): (a: A, b: B) => R;
export function memoStyles(factory: (...args: never[]) => unknown) {
    // Two maps, not one slot holding two kinds of thing. A factory declared with two
    // arguments but called with one would otherwise be handed the inner map as if it were
    // a style sheet, and every lookup on it would quietly be undefined.
    const single = new WeakMap<object, unknown>();
    const paired = new WeakMap<object, WeakMap<object, unknown>>();

    return (first: object, second?: object) => {
        if (second === undefined) {
            const hit = single.get(first);
            if (hit !== undefined) return hit;
            const built = (factory as (a: object) => unknown)(first);
            single.set(first, built);
            return built;
        }

        let bySecond = paired.get(first);
        if (bySecond === undefined) {
            bySecond = new WeakMap<object, unknown>();
            paired.set(first, bySecond);
        }
        const hit = bySecond.get(second);
        if (hit !== undefined) return hit;
        const built = (factory as (a: object, b: object) => unknown)(first, second);
        bySecond.set(second, built);
        return built;
    };
}

/**
 * The same, for the two factories whose second argument is not an object.
 *
 * One takes a card width in points (it changes only on rotation), the other a flag for
 * whose message is being drawn. Both are small value sets, so a plain map inside the
 * per-palette entry holds them all without growing.
 */
export function memoStylesByValue<
    A extends StyleFactoryOwner,
    V extends string | number | boolean,
    R,
>(factory: (a: A, value: V) => R): (a: A, value: V) => R {
    const byOwner = new WeakMap<object, Map<V, R>>();

    return (owner: A, value: V) => {
        // Widths are quantised. A phone gives two of them, but a tablet in Split View
        // hands over a continuous drag, and one sheet per pixel would accumulate for the
        // life of the process. Eight points is far below anything the eye reads as a
        // different layout.
        const key = (typeof value === 'number' ? Math.round(value / 8) * 8 : value) as V;
        let byValue = byOwner.get(owner);
        if (byValue === undefined) {
            byValue = new Map<V, R>();
            byOwner.set(owner, byValue);
        }
        const hit = byValue.get(key);
        if (hit !== undefined) return hit;
        const built = factory(owner, key);
        byValue.set(key, built);
        return built;
    };
}
