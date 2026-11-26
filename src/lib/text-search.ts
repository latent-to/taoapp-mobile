/**
 * The one rule a list's search field follows: a typed query finds an entry when it appears,
 * in any case, anywhere in one of the entry's names or addresses — a name for the ones
 * people know, a pasted address for the one they were given. A blank query finds all.
 */
export function matchesQuery(
    query: string,
    ...fields: readonly (string | null | undefined)[]
): boolean {
    const needle = query.trim().toLowerCase();
    if (needle === '') return true;
    return fields.some(field => field?.toLowerCase().includes(needle) === true);
}

/**
 * Lower case without marks, so an English keyboard finds what it cannot type: "zloty"
 * finds Złoty, "koruna" Koruna. ł has no decomposition and is folded by hand.
 */
export function foldForMatch(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/ł/g, 'l');
}

/**
 * The one spelling a name is matched by: whitespace trimmed and collapsed, then folded
 * (`foldForMatch`). Both sides of a comparison go through this, so a typed "zloty" finds
 * a Złoty shown. Greek stays Greek — NFD leaves τ and α whole — so a τ-spelled name is
 * matched as written, never as "t".
 */
export function normalizeForMatch(text: string): string {
    return foldForMatch(text.trim().replace(/\s+/g, ' '));
}
