/**
 * What people say about a subnet: the daily AI digests of its channel in the Bittensor
 * Discord, and its posts on X — as the v1 social API sends them.
 *
 * Pure: no React, no requests. The parsers check only what is needed to show a reply
 * safely — its shape, and that every link that will be opened goes where it says. A
 * reply that is a list but holds nothing usable is an error, not an empty list: what was
 * shown before stays shown.
 */
import { groupThousands } from '@/src/lib/group-thousands';

interface SocialSource {
    readonly message_id: string;
    /** A message in the Bittensor Discord: always https://discord.com/channels/… */
    readonly url: string;
}

export interface SocialDigestPoint {
    readonly text: string;
    readonly sources: readonly SocialSource[];
}

/** One UTC day of a subnet's Discord channel. A quiet day had no messages. */
export interface SocialDigest {
    readonly netuid: number;
    /** YYYY-MM-DD, UTC. */
    readonly day: string;
    readonly status: 'ok' | 'quiet';
    readonly headline: string;
    readonly points: readonly SocialDigestPoint[];
    readonly total_messages: number;
    readonly unique_authors: number;
}

/** A subnet's latest digest that had discussion, of any age. */
export interface SocialSummaryItem {
    readonly netuid: number;
    readonly day: string;
    readonly headline: string;
    readonly total_messages: number;
    readonly unique_authors: number;
}

/** A post on X, verbatim. */
export interface XPost {
    readonly post_id: string;
    readonly username: string;
    readonly display_name: string;
    readonly text: string;
    /** ISO time, UTC. */
    readonly created_at: string;
    /** '' or https://x.com/… */
    readonly url: string;
    /** '' or https://pbs.twimg.com/… */
    readonly profile_image_url: string;
}

/** Discussions in Trending: the busiest of the fresh ones. */
export const TRENDING_DISCUSSIONS_SHOWN = 6;
/** Days back a watchlist discussion is still shown. */
const WATCHLIST_DISCUSSION_DAYS = 14;
/** Days with discussion the Social tab shows. */
export const DIGEST_DAYS_SHOWN = 3;
/** Posts on X the Social tab shows. */
export const X_POSTS_SHOWN = 5;

const DISCORD_MESSAGE_PREFIX = 'https://discord.com/channels/';
const X_POST_PREFIX = 'https://x.com/';
const X_AVATAR_PREFIX = 'https://pbs.twimg.com/';
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isFilled = (value: unknown): value is string => isString(value) && value.trim() !== '';

/** The UTC calendar day of `date`, as YYYY-MM-DD. */
export const utcDay = (date: Date = new Date()): string => date.toISOString().slice(0, 10);

/** `day` moved by `days` whole days. */
export const addDays = (day: string, days: number): string =>
    utcDay(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS));

/** A real calendar day written YYYY-MM-DD — not 2026-02-30. */
const isDay = (value: unknown): value is string =>
    isString(value) &&
    DAY_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    addDays(value, 0) === value;

/**
 * Days later than tomorrow are not real yet: a day ahead is allowed for a phone whose
 * clock runs behind the server's.
 */
const isShownDay = (value: unknown, todayUtc: string): value is string =>
    isDay(value) && value <= addDays(todayUtc, 1);

/** "Sep 29": the day as it was in UTC, whatever the phone's zone. */
export function formatDigestDay(day: string): string {
    const month = MONTHS[Number(day.slice(5, 7)) - 1] ?? '';
    return `${month} ${Number(day.slice(8, 10))}`;
}

const plural = (count: number, one: string, many: string) =>
    `${groupThousands(String(count))} ${count === 1 ? one : many}`;

/** Discord's epoch: a message id carries its milliseconds since this moment. */
const DISCORD_EPOCH_MS = 1_420_070_400_000n;

/**
 * "Oct 5, 14:32 UTC": when a message of the digest of `day` was sent, read from its id (a
 * snowflake keeps the time in its top bits). Null unless the id is a 64-bit snowflake whose
 * time falls within a day of the digest's — the label carries no year, so a time from any
 * other day would pass for one of this week. Exact in BigInt: the id is wider than a
 * double holds.
 */
export function formatDiscordMessageTime(messageId: string, day: string): string | null {
    if (!/^\d{1,20}$/.test(messageId)) return null;
    const id = BigInt(messageId);
    if (id >= 1n << 64n) return null;
    const sent = new Date(Number((id >> 22n) + DISCORD_EPOCH_MS));
    const sentDay = utcDay(sent);
    if (sentDay < addDays(day, -1) || sentDay > addDays(day, 1)) return null;
    return `${formatDigestDay(sentDay)}, ${sent.toISOString().slice(11, 16)} UTC`;
}

/** "AI summary · 270 messages · 75 people": what a digest is, and how much it was drawn from. */
export const formatDigestActivity = (digest: {
    readonly total_messages: number;
    readonly unique_authors: number;
}): string =>
    [
        'AI summary',
        plural(digest.total_messages, 'message', 'messages'),
        plural(digest.unique_authors, 'person', 'people'),
    ].join(' · ');

/** Each item once, the first of its key kept. */
function distinctBy<T>(items: readonly T[], keyOf: (item: T) => string | number): T[] {
    const seen = new Set<string | number>();
    return items.filter(item => {
        const key = keyOf(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function toSource(value: unknown): SocialSource | null {
    if (!isRecord(value) || !isFilled(value.message_id) || !isString(value.url)) return null;
    if (!value.url.startsWith(DISCORD_MESSAGE_PREFIX)) return null;
    return { message_id: value.message_id, url: value.url };
}

function toPoint(value: unknown): SocialDigestPoint | null {
    if (!isRecord(value) || !isFilled(value.text) || !Array.isArray(value.sources)) return null;
    const sources = distinctBy(
        value.sources.map(toSource).filter(source => source !== null),
        source => source.message_id
    );
    return sources.length > 0 ? { text: value.text, sources } : null;
}

function toDigest(value: unknown, todayUtc: string): SocialDigest | null {
    if (
        !isRecord(value) ||
        !isCount(value.netuid) ||
        !isShownDay(value.day, todayUtc) ||
        (value.status !== 'ok' && value.status !== 'quiet') ||
        !isCount(value.total_messages) ||
        !isCount(value.unique_authors)
    ) {
        return null;
    }
    const base = {
        netuid: value.netuid,
        day: value.day,
        total_messages: value.total_messages,
        unique_authors: value.unique_authors,
    };
    if (value.status === 'quiet') return { ...base, status: 'quiet', headline: '', points: [] };
    if (!isFilled(value.headline) || !Array.isArray(value.points)) return null;
    const points = value.points.map(toPoint).filter(point => point !== null);
    return { ...base, status: 'ok', headline: value.headline, points };
}

function toSummaryItem(value: unknown, todayUtc: string): SocialSummaryItem | null {
    if (
        !isRecord(value) ||
        !isCount(value.netuid) ||
        !isShownDay(value.day, todayUtc) ||
        !isFilled(value.headline) ||
        !isCount(value.total_messages) ||
        !isCount(value.unique_authors)
    ) {
        return null;
    }
    return {
        netuid: value.netuid,
        day: value.day,
        headline: value.headline,
        total_messages: value.total_messages,
        unique_authors: value.unique_authors,
    };
}

function toXPost(value: unknown): XPost | null {
    if (
        !isRecord(value) ||
        !isFilled(value.post_id) ||
        !isFilled(value.username) ||
        !isString(value.display_name) ||
        !isString(value.text) ||
        !isString(value.created_at) ||
        !Number.isFinite(Date.parse(value.created_at)) ||
        !isString(value.url) ||
        !isString(value.profile_image_url)
    ) {
        return null;
    }
    return {
        post_id: value.post_id,
        username: value.username,
        display_name: value.display_name,
        text: value.text,
        // One spelling of the time (ISO, Z), whatever zone it was sent in.
        created_at: new Date(Date.parse(value.created_at)).toISOString(),
        url: value.url.startsWith(X_POST_PREFIX) ? value.url : '',
        profile_image_url: value.profile_image_url.startsWith(X_AVATAR_PREFIX)
            ? value.profile_image_url
            : '',
    };
}

const byNewestDay = (a: { day: string }, b: { day: string }) =>
    a.day < b.day ? 1 : a.day > b.day ? -1 : 0;

/**
 * The usable items of a reply. Not a list, or a list with items none of which is usable,
 * is an error; an empty list is an answer.
 */
function parseList<T>(value: unknown, toItem: (item: unknown) => T | null, what: string): T[] {
    if (!Array.isArray(value)) throw new Error(`Malformed ${what}`);
    const items = value.map(toItem).filter((item): item is T => item !== null);
    if (value.length > 0 && items.length === 0) throw new Error(`Malformed ${what}`);
    return items;
}

/** Newest day first, one digest per day. */
export function parseSocialDigests(value: unknown, todayUtc: string): SocialDigest[] {
    const digests = parseList(value, item => toDigest(item, todayUtc), 'social digests');
    return distinctBy(digests.sort(byNewestDay), digest => digest.day);
}

/** One item per subnet: its newest. */
export function parseSocialSummary(value: unknown, todayUtc: string): SocialSummaryItem[] {
    const items = parseList(value, item => toSummaryItem(item, todayUtc), 'social summary');
    return distinctBy(items.sort(byNewestDay), item => item.netuid);
}

/** Newest first, each post once. */
export function parseXPosts(value: unknown): XPost[] {
    const posts = parseList(value, toXPost, 'posts on X');
    posts.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return distinctBy(posts, post => post.post_id);
}

/** A summary item as kept on disk, checked by the same rules as a live one. */
export const isSocialSummaryItem = (value: unknown): value is SocialSummaryItem =>
    toSummaryItem(value, utcDay()) !== null;

export const isSocialDigest = (value: unknown): value is SocialDigest =>
    toDigest(value, utcDay()) !== null;

export const isXPost = (value: unknown): value is XPost => toXPost(value) !== null;

const byActivity = (a: SocialSummaryItem, b: SocialSummaryItem) =>
    b.total_messages - a.total_messages || b.unique_authors - a.unique_authors;

/**
 * Trending: the busiest discussions of the last days — yesterday's digests are written
 * shortly after midnight UTC, so the window reaches two days back. Older ones never fill in.
 */
export function selectTrendingDigests(
    summary: readonly SocialSummaryItem[],
    todayUtc: string
): SocialSummaryItem[] {
    const from = addDays(todayUtc, -2);
    const to = addDays(todayUtc, 1);
    return summary
        .filter(item => item.day >= from && item.day <= to)
        .sort(byActivity)
        .slice(0, TRENDING_DISCUSSIONS_SHOWN);
}

/** The watchlist's subnets that were discussed in the last two weeks, busiest first. */
export function selectWatchlistDigests(
    summary: readonly SocialSummaryItem[],
    netuids: readonly number[],
    todayUtc: string
): SocialSummaryItem[] {
    const watched = new Set(netuids);
    const from = addDays(todayUtc, -WATCHLIST_DISCUSSION_DAYS);
    return summary.filter(item => watched.has(item.netuid) && item.day >= from).sort(byActivity);
}
