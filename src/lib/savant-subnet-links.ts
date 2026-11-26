import type { ColorPalette } from '@/src/theme';
import { openLink } from './open-link';
import { SN_WORD, SUBNET_WORD } from './subnet-reference';

/**
 * Turn plain-text subnet references in Savant markdown into markdown links so
 * react-native-markdown-display can render tappable text.
 *
 * Patterns: "Subnet 88" / "Subnet88", "SN 88" / "SN88" (case-insensitive on Subnet/SN).
 * Optional space between the word and netuid (`\s*`).
 * Fenced code (```) and inline code (`...`) are left unchanged so literals stay literal.
 */

export const SAVANT_SUBNET_LINK_PREFIX = 'taoapp://subnet/';

/** Avoid rewriting fenced code blocks (``` ... ```). */
function mapOutsideTripleBacktickBlocks(text: string, fn: (chunk: string) => string): string {
    const chunks = text.split(/(```[\s\S]*?```)/g);
    return chunks.map((chunk, i) => (i % 2 === 1 ? chunk : fn(chunk))).join('');
}

/**
 * Avoid rewriting text inside inline code (`...`). Simple spans only (no inner backticks).
 */
function mapOutsideInlineCodeSpans(text: string, fn: (chunk: string) => string): string {
    const chunks = text.split(/(`[^`]+`)/g);
    return chunks.map((chunk, i) => (i % 2 === 1 ? chunk : fn(chunk))).join('');
}

/**
 * `(?<!\[)` avoids turning `Subnet` inside `[Subnet 88](...)` link labels into nested links.
 * `\s*` allows both `SN 88` and `SN88` (same for Subnet).
 */
const SUBNET_WORD_PATTERN = new RegExp(String.raw`(?<!\[)\b${SUBNET_WORD}\b`, 'gi');
const SN_PATTERN = new RegExp(String.raw`(?<!\[)\b${SN_WORD}\b`, 'gi');
function applySubnetLinkReplacements(chunk: string): string {
    let out = chunk.replace(SUBNET_WORD_PATTERN, (match, netuid: string) => {
        return `[${match}](${SAVANT_SUBNET_LINK_PREFIX}${netuid})`;
    });
    out = out.replace(SN_PATTERN, (match, netuid: string) => {
        return `[${match}](${SAVANT_SUBNET_LINK_PREFIX}${netuid})`;
    });
    return out;
}

/** Inject markdown links for Subnet {n} / SN {n} phrases (assistant messages only). */
export function injectSubnetMarkdownLinks(markdown: string): string {
    return mapOutsideTripleBacktickBlocks(markdown, chunk =>
        mapOutsideInlineCodeSpans(chunk, applySubnetLinkReplacements)
    );
}

export function createSavantMarkdownOnLinkPress(
    colors: ColorPalette,
    onNavigateToSubnet?: (netuid: number) => void | Promise<void>
): (url: string | undefined) => boolean {
    return (url: string | undefined) => {
        if (!url) {
            return false;
        }
        if (url.startsWith(SAVANT_SUBNET_LINK_PREFIX)) {
            const netuid = parseInt(url.slice(SAVANT_SUBNET_LINK_PREFIX.length), 10);
            if (Number.isFinite(netuid)) {
                void Promise.resolve(onNavigateToSubnet?.(netuid));
            }
            return false;
        }
        void openLink(url, colors).catch(error => console.error('Failed to open URL:', error));
        return false;
    };
}
