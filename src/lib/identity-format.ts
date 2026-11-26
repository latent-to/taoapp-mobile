/**
 * What an identity field must look like before it is signed into the chain.
 *
 * Only shape is judged here; whether an image actually draws is the screen's
 * live check. An empty field is always fine — clearing a value is an edit too.
 */

export type IdentityFieldFormat = 'url' | 'github' | 'contact' | 'discordLink' | 'image';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** A bare host with a path, the way people paste a site: `lium.io`, `x.com/handle`. */
const BARE_DOMAIN = /^[^\s/@:]+\.[a-z]{2,}(?:[/?#]\S*)?$/i;

const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);
/** Every GitHub link begins the same way; the field draws it and the owner types the rest. */
export const GITHUB_PREFIX = 'https://github.com/';
/** GitHub's own rules: an owner is letters, digits and hyphens; a repo may add `.` and `_`. */
const GITHUB_OWNER = /^[a-z0-9-]+$/i;
const GITHUB_REPO = /^[a-z0-9._-]+$/i;
const GITHUB_LEAD = /^(?:https?:\/\/)?(?:www\.)?github\.com(?:\/+|$)/i;
const DISCORD_INVITE_HOSTS = new Set(['discord.gg']);
const DISCORD_APP_HOSTS = new Set([
    'discord.com',
    'www.discord.com',
    'discordapp.com',
    'www.discordapp.com',
]);

function parseWebUrl(value: string): URL | null {
    if (/\s/.test(value)) return null;
    try {
        const parsed = new URL(value);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
        // A host without a dot is a typo, not a site (`https://lium`).
        if (!parsed.hostname.includes('.')) return null;
        return parsed;
    } catch {
        return null;
    }
}

const pathSegments = (url: URL) => url.pathname.split('/').filter(Boolean);

function isDiscordLink(url: URL): boolean {
    const host = url.hostname.toLowerCase();
    const segments = pathSegments(url);
    if (DISCORD_INVITE_HOSTS.has(host)) return segments.length >= 1;
    if (!DISCORD_APP_HOSTS.has(host)) return false;
    // An invite, or a channel — most subnets live as a channel on the Bittensor server.
    return (segments[0] === 'invite' || segments[0] === 'channels') && segments.length >= 2;
}

/** Null when the value may be signed; otherwise the reason, short enough for the slider. */
export function identityFormatIssue(format: IdentityFieldFormat, raw: string): string | null {
    const value = raw.trim();
    if (value === '') return null;
    switch (format) {
        case 'url':
        case 'image':
            return parseWebUrl(value) ? null : 'enter a link starting with https://';
        case 'github': {
            const url = parseWebUrl(value);
            const segments = url ? pathSegments(url) : [];
            // `owner` or `owner/repo`, nothing deeper.
            return url &&
                GITHUB_HOSTS.has(url.hostname.toLowerCase()) &&
                segments.length >= 1 &&
                segments.length <= 2 &&
                GITHUB_OWNER.test(segments[0]) &&
                (segments[1] === undefined || GITHUB_REPO.test(segments[1]))
                ? null
                : 'enter owner or owner/repo';
        }
        case 'contact':
            return EMAIL.test(value) || parseWebUrl(value) ? null : 'enter an email or a link';
        case 'discordLink': {
            const url = parseWebUrl(value);
            return url && isDiscordLink(url) ? null : 'enter a discord.gg or discord.com link';
        }
    }
}

/**
 * The value as it should stand once the field is left: trimmed, and a bare domain
 * given its `https://`. Anything else is returned as typed — never guessed further.
 */
export function normalizeIdentityValue(format: IdentityFieldFormat, raw: string): string {
    const value = raw.trim();
    if (value === '' || /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
    if (format === 'contact' && value.includes('@')) return value;
    return BARE_DOMAIN.test(value) ? `https://${value}` : value;
}

/**
 * The part of a GitHub link typed after the drawn prefix: `owner/repo` from any of
 * `https://github.com/owner/repo`, `github.com/owner/repo`, `www.github.com/…`.
 * Null when the value is not a GitHub link at all — it is then shown whole.
 */
export function githubTail(value: string): string | null {
    const trimmed = value.trim();
    if (trimmed === '') return '';
    return GITHUB_LEAD.test(trimmed) ? trimmed.replace(GITHUB_LEAD, '') : null;
}

/** The value a typed tail stands for; an empty tail clears the field, never a bare prefix. */
export function githubValueFromInput(text: string): string {
    const pasted = githubTail(text);
    const tail = (pasted ?? text).trim().replace(/^\/+/, '');
    if (tail === '') return '';
    // A different site typed whole stays as typed, and the check says why it is refused.
    if (pasted === null && /^[a-z][a-z0-9+.-]*:\/\//i.test(tail)) return tail;
    return GITHUB_PREFIX + tail;
}
