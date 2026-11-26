/**
 * Reading a subnet's published profile for the "What is <subnet>?" sheet: the small
 * judgements about third-party text that the sheet should not make inline.
 */

/** The host a link leads to, as a reader recognises it: "chutes.ai", not the full URL. */
export function domainOf(url: string): string {
    const match = /^(?:https?:\/\/)?(?:www\.)?([^/?#]+)/i.exec(url.trim());
    return match ? match[1] : url;
}

/**
 * A roadmap item written "Title: what it means" reads as a row with a title; a colon far
 * into the sentence is punctuation, not a title, and the item stays whole.
 */
export function splitRoadmapItem(item: string): { title: string; detail: string | null } {
    const index = item.indexOf(': ');
    if (index > 0 && index <= 40) {
        return { title: item.slice(0, index).trim(), detail: item.slice(index + 2).trim() };
    }
    return { title: item.trim(), detail: null };
}

/** Initials for a person's disc: first letters of the first two words. */
export function initialsOf(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return words
        .slice(0, 2)
        .map(word => word[0]!.toUpperCase())
        .join('');
}
