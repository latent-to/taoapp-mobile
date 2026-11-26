/**
 * The Ask Savant bar: one question box docked above the tabs on the main screens.
 *
 * Three concerns live here because they are all pure and all belong to the same feature:
 * the two preferences behind Settings (whether the bar shows, and how it rests), what
 * each screen offers (its placeholder and ready questions, about the subnet it is on when
 * it is on one), and the mailbox that carries a visit — the question, and where it was
 * asked from — to the Savant screen. The bar and the chat never exchange navigation params
 * — a param would outlive its purpose and re-fire on the next visit; the mailbox is
 * consumed exactly once.
 */
import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';
import { ROOT_NETUID } from '@/src/lib/swap/types';
import type { HoldingSubnet } from '@/src/lib/holdings-valuation';
import type { PositionLabelSource } from '@/src/lib/position-label';
import { sortWalletPositions } from '@/src/lib/wallet/position-sort';
import { parseSubnetReference } from '@/src/lib/subnet-reference';

export const ASK_SAVANT_BAR_KEY = 'ask_savant_bar_v1';

export interface AskSavantBarPreference {
    readonly enabled: boolean;
}

/** On by default: the bar is the feature's front door, and Settings is the way to close it. */
export const DEFAULT_ASK_SAVANT_BAR: AskSavantBarPreference = {
    enabled: true,
};

export function parseAskSavantBar(raw: unknown): AskSavantBarPreference | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const value = raw as { enabled?: unknown };
    return typeof value.enabled === 'boolean' ? { enabled: value.enabled } : null;
}

/**
 * The one truth about whether the bar shows: the Settings toggle and every
 * mounted bar render this same store in the same frame, the disk is read once,
 * and a refused write rolls the toggle back instead of lying about it.
 */
export const askSavantBarStore = createPreferenceStore<boolean>({
    read: async () =>
        parseAskSavantBar(await getData<unknown>(ASK_SAVANT_BAR_KEY))?.enabled ?? null,
    write: enabled => storeData(ASK_SAVANT_BAR_KEY, { enabled } satisfies AskSavantBarPreference),
    fallback: DEFAULT_ASK_SAVANT_BAR.enabled,
});

export const ASK_SAVANT_STYLE_KEY = 'ask_savant_style_v1';

/** How the bar rests: folded to the Savant glyph, or open as the question box. */
export type AskSavantStyle = 'icon' | 'field';

/** The glyph by default: Savant is one tap away without taking a row from every page. */
export const DEFAULT_ASK_SAVANT_STYLE: AskSavantStyle = 'icon';

export function parseAskSavantStyle(raw: unknown): AskSavantStyle | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const value = (raw as { style?: unknown }).style;
    return value === 'icon' || value === 'field' ? value : null;
}

/** How the bar rests, shared by Settings and every mounted bar like the switch above. */
export const askSavantStyleStore = createPreferenceStore<AskSavantStyle>({
    read: async () => parseAskSavantStyle(await getData<unknown>(ASK_SAVANT_STYLE_KEY)),
    write: style => storeData(ASK_SAVANT_STYLE_KEY, { style }),
    fallback: DEFAULT_ASK_SAVANT_STYLE,
});

/**
 * The asks the bar can lead with: one per hosting screen — Settings and the chat
 * itself deliberately absent — plus `bittensor`, the ask before any account exists,
 * when "your wallet" and "your portfolio" would promise answers about nothing.
 */
export type AskSavantScreen = 'metrics' | 'subnets' | 'wallet' | 'swap' | 'bittensor';

/**
 * Every placeholder leads with the agent's name: the bar is the one visible disclosure
 * that this field talks to an AI, and the name has to survive truncation at large text
 * sizes, so it goes first. The rest names what this screen is about.
 */
export const ASK_SAVANT_PLACEHOLDERS: Record<AskSavantScreen, string> = {
    metrics: 'Ask Savant about the market…',
    subnets: 'Ask Savant about a subnet…',
    wallet: 'Ask Savant about your wallet…',
    swap: 'Ask Savant about swapping…',
    bittensor: 'Ask Savant about Bittensor…',
};

export function askSavantPlaceholder(screen: AskSavantScreen): string {
    return ASK_SAVANT_PLACEHOLDERS[screen];
}

/**
 * A ready question offered above the open field. The label is what the chip says; the
 * question, when given, is what is sent — `{address}` becomes the active account, so
 * "my wallet" reaches Savant as an address it can look up rather than a pronoun.
 */
export interface AskSavantSuggestion {
    readonly label: string;
    readonly question?: string;
}

/**
 * General questions, written once and offered by name, so a question asked in more than
 * one place never drifts into two wordings.
 */
export const SAVANT_COMMON_QUESTIONS = {
    whatAreSubnets: 'What are subnets?',
    halvings: 'Explain TAO halvings',
    rootClaims: 'Explain Root Claims',
    liquidityInjection: 'How does liquidity injection work on chain?',
} as const;

/**
 * The subnet a screen is about, when it is about one. Never Root: Root is TAO itself, and
 * "how is Root doing" or "who is buying Root" are not questions about a subnet.
 */
export interface AskSavantSubnet {
    readonly netuid: number;
    /** The subnet's own name; null when it has none, and the questions call it SN N. */
    readonly name: string | null;
}

export function askSavantSubnet(
    netuid: number | null,
    name: string | null | undefined
): AskSavantSubnet | null {
    if (netuid === null || netuid === ROOT_NETUID) return null;
    const own = name?.trim() ?? '';
    // "Subnet 14" is the app's stand-in for a subnet that set no name, not a name.
    return { netuid, name: own === '' || parseSubnetReference(own) === netuid ? null : own };
}

/**
 * The wallet's subnet: its largest position by what it is worth in TAO. Dust is already
 * out of the valuation's holdings; Root and a position that cannot be valued are left out
 * here. A tie goes to the lower netuid, so the subnet never flickers between two.
 */
export function walletAskSavantSubnet(
    holdings: readonly HoldingSubnet[],
    presentation: ReadonlyMap<number, PositionLabelSource>
): AskSavantSubnet | null {
    const valued = holdings.filter(
        holding => holding.netuid !== ROOT_NETUID && holding.taoValueRao !== null
    );
    const largest = sortWalletPositions(valued, presentation, 'value')[0];
    if (!largest) return null;
    return askSavantSubnet(largest.netuid, presentation.get(largest.netuid)?.subnetName);
}

/** The swap's subnet: the one being bought into, else the one being sold — never Root. */
export function swapAskSavantNetuid(
    destNetuid: number | null,
    sourceNetuid: number | null
): number | null {
    return (
        [destNetuid, sourceNetuid].find(netuid => netuid !== null && netuid !== ROOT_NETUID) ?? null
    );
}

/**
 * The questions about one subnet. Each names it by number — the one form Savant resolves
 * every time — and each has one wording wherever it is offered.
 */
const subnetQuestions = {
    doing: ({ netuid, name }: AskSavantSubnet): AskSavantSuggestion => ({
        label: name ? `How is ${name} (SN ${netuid}) doing?` : `How is SN ${netuid} doing?`,
    }),
    buying: ({ netuid }: AskSavantSubnet): AskSavantSuggestion => ({
        label: `Who's buying SN ${netuid}?`,
    }),
    moving: ({ netuid }: AskSavantSubnet): AskSavantSuggestion => ({
        label: `What's moving SN ${netuid} today?`,
    }),
};

const SUMMARIZE_WALLET: AskSavantSuggestion = {
    label: 'Summarize my wallet',
    // Not "recent activity": Savant reads that as the last week's transfers
    // alone, and a quiet week comes back as "no activity" for a funded wallet.
    // Naming balance and positions makes it look at what the wallet holds.
    question: 'Summarize wallet {address}: its balance, stake positions and latest transactions',
};

/**
 * Three per screen, about what Savant can look up — chain data, X, GitHub, the
 * community — and never a buy-or-sell call, which would be advice, not an answer. Each is
 * one a Savant tool answers: market figures, subnet figures, holders, social, the docs.
 */
const SCREEN_SUGGESTIONS: Record<AskSavantScreen, readonly AskSavantSuggestion[]> = {
    metrics: [
        { label: "How's TAO doing today?" },
        { label: 'Which subnets moved most this week?' },
        { label: 'Which subnets are trending?' },
    ],
    subnets: [
        { label: 'Which subnets are growing fastest?' },
        { label: SAVANT_COMMON_QUESTIONS.whatAreSubnets },
        { label: 'Which subnets saw the most buying in the past 24h?' },
    ],
    wallet: [
        SUMMARIZE_WALLET,
        { label: SAVANT_COMMON_QUESTIONS.rootClaims },
        { label: 'How does staking work?' },
    ],
    swap: [
        { label: 'How does alpha pricing work?' },
        { label: 'What is slippage?' },
        { label: SAVANT_COMMON_QUESTIONS.liquidityInjection },
    ],
    bittensor: [
        { label: 'What is Bittensor?' },
        { label: SAVANT_COMMON_QUESTIONS.whatAreSubnets },
        { label: SAVANT_COMMON_QUESTIONS.halvings },
    ],
};

/**
 * What a screen offers to ask: about the subnet it is on when it is on one (the wallet's
 * largest position, the swap's pair), else its own general three. The bar and Savant's
 * opening screen both read this, so the two never offer different questions.
 */
export function askSavantSuggestions(
    screen: AskSavantScreen,
    subnet: AskSavantSubnet | null
): readonly AskSavantSuggestion[] {
    if (subnet && screen === 'wallet') {
        return [SUMMARIZE_WALLET, subnetQuestions.doing(subnet), subnetQuestions.buying(subnet)];
    }
    if (subnet && screen === 'swap') {
        return [
            subnetQuestions.moving(subnet),
            subnetQuestions.buying(subnet),
            { label: 'What is slippage?' },
        ];
    }
    return SCREEN_SUGGESTIONS[screen];
}

/**
 * What a chip sends, or null when it cannot be asked honestly — a question about "my
 * wallet" with no account to name.
 */
export function askSavantSuggestionQuestion(
    suggestion: AskSavantSuggestion,
    address: string | null | undefined
): string | null {
    const question = suggestion.question ?? suggestion.label;
    if (!question.includes('{address}')) return question;
    return address ? question.replace('{address}', address) : null;
}

/** Where Savant was opened from: the screen, and the subnet that screen was about. */
export interface AskSavantOrigin {
    readonly screen: AskSavantScreen;
    readonly subnet: AskSavantSubnet | null;
}

/** Savant opened by any way other than the bar asks about Bittensor itself. */
export const DEFAULT_ASK_SAVANT_ORIGIN: AskSavantOrigin = { screen: 'bittensor', subnet: null };

/** One trip from the bar to Savant: the question, if one was asked, and where from. */
export interface SavantVisit {
    readonly query: string | null;
    readonly origin: AskSavantOrigin;
}

interface PendingSavantVisit extends SavantVisit {
    /**
     * The network generation the visit started on. A network switch remounts the
     * navigator, and a question left behind by an interrupted submit must not fire on
     * the network the user switched to.
     */
    readonly generation: number;
}

let pendingSavantVisit: PendingSavantVisit | null = null;

export function setPendingSavantVisit(visit: SavantVisit, generation: number): void {
    pendingSavantVisit = { ...visit, generation };
}

/**
 * Hands the visit over exactly once. A stale entry from another network generation is
 * discarded rather than delivered — asked once, on the network it was asked on, or not at
 * all.
 */
export function consumePendingSavantVisit(generation: number): SavantVisit | null {
    const pending = pendingSavantVisit;
    pendingSavantVisit = null;
    if (pending === null || pending.generation !== generation) return null;
    return { query: pending.query, origin: pending.origin };
}
