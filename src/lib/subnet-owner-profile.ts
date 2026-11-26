/**
 * The profile a subnet's owner publishes on chain, read the way the web app reads it.
 *
 * It travels in the `additional` field of the subnet's identity (`SubnetIdentitiesV3`):
 *
 *   additional = "TAOAppv1:" + base64url_nopad( deflate_raw( json, dictionary = DICTIONARY_V1 ) )
 *
 * or, for owners who write it by hand, as plain `{"apiVersion":"TAOAppv1", ...}` JSON. The
 * wire format, the frozen dictionary and the field limits are the web's
 * (frontend/lib/subnet-identity/{codec,schema}.ts); this side only reads, and only what
 * the "What is <subnet>?" sheet shows: the tagline and the About block.
 *
 * On-chain data is anyone's to write, so it is read leniently: a value that breaks a rule
 * (too long, not https, wrong type) is dropped and the rest is kept — one bad link must not
 * blank a profile. Nothing here throws; anything undecodable reads as no profile.
 */
import { inflateRaw } from 'pako';
import { hexToU8a, stringToU8a, u8aToString } from '@polkadot/util';
import { DICTIONARY_V1 } from '@/src/lib/subnet-owner-profile-dictionary.v1';
import type {
    SubnetAboutBenchmark,
    SubnetAboutData,
    SubnetAboutReadMore,
    SubnetAboutTeamMember,
} from '@/src/types/api';

export const PAYLOAD_API_VERSION = 'TAOAppv1';
const PAYLOAD_PREFIX = `${PAYLOAD_API_VERSION}:`;
const SUPPORTED_VERSION = 1;
/** Far above any real profile (the field holds 1024 bytes); a guard against inflate bombs. */
const MAX_INFLATED_BYTES = 64 * 1024;

/** The web schema's limits (schema.ts `LIMITS`), for the fields read here. */
const LIMITS = {
    tagline: 140,
    linkUrl: 200,
    aboutTitle: 120,
    aboutSubtitle: 200,
    aboutParagraph: 3000,
    futureItem: 300,
    futureItems: 12,
    benchmarkDescription: 600,
    benchmarkUrl: 300,
    benchmarkButtonText: 60,
    benchmarkSubtext: 200,
    teamMembers: 10,
    teamName: 80,
    teamDescription: 200,
    readMoreItems: 10,
    readMoreTitle: 80,
    readMoreSubtitle: 200,
    readMoreUrl: 300,
} as const;

export interface OwnerAbout {
    title?: string;
    subtitle?: string;
    problem?: string;
    solution?: string;
    validators?: string;
    miners?: string;
    future?: string[];
    benchmark?: Partial<SubnetAboutBenchmark>;
    team?: SubnetAboutTeamMember[];
    read_more?: SubnetAboutReadMore[];
}

export interface OwnerProfile {
    tagline?: string;
    about?: OwnerAbout;
}

let dictionary: Uint8Array | null = null;
const dictionaryBytes = () => (dictionary ??= stringToU8a(DICTIONARY_V1));

// Base64url without padding; standard base64's + and / are accepted too, for hand-made values.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_LOOKUP[B64.charCodeAt(i)] = i;
B64_LOOKUP['+'.charCodeAt(0)] = 62;
B64_LOOKUP['/'.charCodeAt(0)] = 63;

export function base64UrlDecode(text: string): Uint8Array | null {
    const clean = text.replace(/=+$/, '');
    if (clean.length % 4 === 1) return null;
    const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
    let buffer = 0;
    let bits = 0;
    let index = 0;
    for (let i = 0; i < clean.length; i++) {
        const code = clean.charCodeAt(i);
        const value = code < 128 ? B64_LOOKUP[code] : -1;
        if (value < 0) return null;
        buffer = ((buffer << 6) | value) & 0xffffff;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[index++] = (buffer >> bits) & 0xff;
        }
    }
    return out;
}

/** The payload version an `additional` value declares, or null when it is not one. */
export function detectPayloadVersion(additional: string): number | null {
    const trimmed = additional.trim();
    const prefixed = /^TAOAppv(\d+):/.exec(trimmed);
    if (prefixed) return Number(prefixed[1]);
    if (trimmed.startsWith('{')) {
        const match = /"apiVersion"\s*:\s*"TAOAppv(\d+)"/.exec(trimmed);
        if (match) return Number(match[1]);
    }
    return null;
}

/** The `additional` bytes of a subnet identity as text; null when they are not UTF-8. */
export function additionalText(additionalHex: string): string | null {
    if (!/^0x([0-9a-f]{2})*$/i.test(additionalHex) || additionalHex.length <= 2) return null;
    try {
        return u8aToString(hexToU8a(additionalHex));
    } catch {
        return null;
    }
}

/** Reads an owner profile out of an `additional` value; null for anything else. */
export function decodeOwnerProfile(additional: string | null | undefined): OwnerProfile | null {
    if (!additional) return null;
    const trimmed = additional.trim();
    if (detectPayloadVersion(trimmed) !== SUPPORTED_VERSION) return null;
    try {
        if (trimmed.startsWith('{')) {
            const { apiVersion, ...rest } = JSON.parse(trimmed) as Record<string, unknown>;
            return apiVersion === PAYLOAD_API_VERSION ? sanitizeOwnerProfile(rest) : null;
        }
        const bytes = base64UrlDecode(trimmed.slice(PAYLOAD_PREFIX.length));
        if (!bytes || bytes.length === 0) return null;
        const inflated = inflateRaw(bytes, { dictionary: dictionaryBytes() });
        if (!(inflated instanceof Uint8Array) || inflated.length > MAX_INFLATED_BYTES) {
            return null;
        }
        return sanitizeOwnerProfile(JSON.parse(u8aToString(inflated)));
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------
// Lenient reading — the web's `sanitizeOwnerPayload`, for the fields read here.
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;
const isRecord = (value: unknown): value is Raw =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** A trimmed, non-empty string within `max` characters; undefined otherwise. */
function text(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 && trimmed.length <= max ? trimmed : undefined;
}

/** An https:// URL within `max` characters; undefined otherwise. */
function httpsUrl(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    // The web checks `new URL(value).protocol`; Hermes' URL has no `protocol`, so the
    // same rule is spelled out: https, then a host.
    return trimmed.length <= max && /^https:\/\/[^\s/?#]+(?:[/?#]\S*)?$/i.test(trimmed)
        ? trimmed
        : undefined;
}

/**
 * An item's optional field: absent is fine, present must read. `INVALID` marks a present
 * value that breaks its rule, which drops the whole item — the web parses an item as one
 * object, so one bad field there rejects it too.
 */
const INVALID = Symbol('invalid');
function optional(
    value: unknown,
    read: (value: unknown) => string | undefined
): string | undefined | typeof INVALID {
    if (value === undefined) return undefined;
    return read(value) ?? INVALID;
}

function keepArray<T>(value: unknown, max: number, read: (item: unknown) => T | undefined): T[] {
    if (!Array.isArray(value)) return [];
    const kept: T[] = [];
    for (const item of value) {
        const parsed = read(item);
        if (parsed !== undefined) kept.push(parsed);
        if (kept.length === max) break;
    }
    return kept;
}

function readTeamMember(value: unknown): SubnetAboutTeamMember | undefined {
    if (!isRecord(value)) return undefined;
    const name = text(value.name, LIMITS.teamName);
    const description = optional(value.description, v => text(v, LIMITS.teamDescription));
    const twitter = optional(value.twitter, v => httpsUrl(v, LIMITS.linkUrl));
    const linkedin = optional(value.linkedin, v => httpsUrl(v, LIMITS.linkUrl));
    if (!name || description === INVALID || twitter === INVALID || linkedin === INVALID) {
        return undefined;
    }
    const member: SubnetAboutTeamMember = { name, description: description ?? '' };
    if (twitter) member.twitter = twitter;
    if (linkedin) member.linkedin = linkedin;
    return member;
}

function readLink(value: unknown): SubnetAboutReadMore | undefined {
    if (!isRecord(value)) return undefined;
    const title = text(value.title, LIMITS.readMoreTitle);
    const url = httpsUrl(value.url, LIMITS.readMoreUrl);
    const subtitle = optional(value.subtitle, v => text(v, LIMITS.readMoreSubtitle));
    if (!title || !url || subtitle === INVALID) return undefined;
    return { title, subtitle: subtitle ?? '', url };
}

export function sanitizeOwnerProfile(raw: unknown): OwnerProfile | null {
    if (!isRecord(raw)) return null;
    const profile: OwnerProfile = {};
    const tagline = text(raw.tagline, LIMITS.tagline);
    if (tagline) profile.tagline = tagline;

    if (isRecord(raw.about)) {
        const source = raw.about;
        const about: OwnerAbout = {};
        const title = text(source.title, LIMITS.aboutTitle);
        if (title) about.title = title;
        const subtitle = text(source.subtitle, LIMITS.aboutSubtitle);
        if (subtitle) about.subtitle = subtitle;
        for (const key of ['problem', 'solution', 'validators', 'miners'] as const) {
            const paragraph = text(source[key], LIMITS.aboutParagraph);
            if (paragraph) about[key] = paragraph;
        }
        const future = keepArray(source.future, LIMITS.futureItems, item =>
            text(item, LIMITS.futureItem)
        );
        if (future.length > 0) about.future = future;
        if (isRecord(source.benchmark)) {
            const b = source.benchmark;
            const benchmark: Partial<SubnetAboutBenchmark> = {};
            const description = text(b.benchmark_description, LIMITS.benchmarkDescription);
            if (description) benchmark.benchmark_description = description;
            const url = httpsUrl(b.benchmark_url, LIMITS.benchmarkUrl);
            if (url) benchmark.benchmark_url = url;
            const button = text(b.benchmark_button_text, LIMITS.benchmarkButtonText);
            if (button) benchmark.benchmark_button_text = button;
            const subtext = text(b.benchmark_subtext, LIMITS.benchmarkSubtext);
            if (subtext) benchmark.benchmark_subtext = subtext;
            if (Object.keys(benchmark).length > 0) about.benchmark = benchmark;
        }
        const team = keepArray(source.team, LIMITS.teamMembers, readTeamMember);
        if (team.length > 0) about.team = team;
        const readMore = keepArray(source.read_more, LIMITS.readMoreItems, readLink);
        if (readMore.length > 0) about.read_more = readMore;
        if (Object.keys(about).length > 0) profile.about = about;
    }
    return Object.keys(profile).length > 0 ? profile : null;
}

/** Whether an owner's About block has anything to show — the web's `hasOwnerAboutContent`. */
export function hasOwnerAbout(about: OwnerAbout | undefined | null): about is OwnerAbout {
    if (!about) return false;
    return Boolean(
        about.title ||
        about.subtitle ||
        about.problem ||
        about.solution ||
        about.validators ||
        about.miners ||
        (about.future && about.future.length > 0) ||
        about.benchmark ||
        (about.team && about.team.length > 0) ||
        (about.read_more && about.read_more.length > 0)
    );
}

/**
 * An owner's profile in the shape the sheet reads. The title falls back to the subnet's
 * name and the subtitle to the tagline, as on the web.
 */
export function ownerProfileAsAbout(
    profile: OwnerProfile,
    netuid: number,
    subnetName: string
): SubnetAboutData | null {
    const about = profile.about;
    if (!hasOwnerAbout(about)) return null;
    const benchmark = about.benchmark?.benchmark_description
        ? {
              ...about.benchmark,
              benchmark_description: about.benchmark.benchmark_description,
          }
        : undefined;
    return {
        netuid,
        title: about.title ?? (subnetName || `Subnet ${netuid}`),
        subtitle: about.subtitle ?? profile.tagline ?? '',
        problem: about.problem ?? '',
        solution: about.solution ?? '',
        validators: about.validators ?? '',
        miners: about.miners ?? '',
        future: about.future ?? [],
        benchmark,
        team: about.team ?? [],
        read_more: about.read_more ?? [],
    };
}

/** How long the sheet waits on the chain before it settles for the curated profile. */
export const OWNER_PROFILE_READ_LIMIT_MS = 6000;
const TIMED_OUT = Symbol('timed out');

/**
 * What a read of the owner profile learned: the profile, or that there is none (`about`
 * null) — or nothing at all (`read` false), when the identity could not be read or the
 * chain did not answer in time. Only a read that answered may replace a profile on
 * screen; one that learned nothing leaves it standing.
 */
export type OwnerAboutRead = { read: true; about: SubnetAboutData | null } | { read: false };

/**
 * Reads a subnet's owner profile through `readIdentity` (the on-chain identity), as the
 * sheet shows it. Never throws.
 */
export async function readOwnerAbout(
    readIdentity: () => Promise<{ additionalHex: string } | null>,
    netuid: number,
    subnetName: string,
    limitMs = OWNER_PROFILE_READ_LIMIT_MS
): Promise<OwnerAboutRead> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const identity = await Promise.race([
            readIdentity(),
            new Promise<typeof TIMED_OUT>(resolve => {
                timer = setTimeout(() => resolve(TIMED_OUT), limitMs);
            }),
        ]);
        if (identity === TIMED_OUT) return { read: false };
        const profile = identity
            ? decodeOwnerProfile(additionalText(identity.additionalHex))
            : null;
        return {
            read: true,
            about: profile ? ownerProfileAsAbout(profile, netuid, subnetName) : null,
        };
    } catch (error) {
        console.warn('[SubnetOwnerProfile] Could not read the owner profile:', error);
        return { read: false };
    } finally {
        clearTimeout(timer);
    }
}
