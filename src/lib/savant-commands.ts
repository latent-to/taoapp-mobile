/**
 * What the Ask Savant bar can do on the device instead of asking: "open wallet", "show SN 14",
 * "buy SN 14", "set currency to EUR", "find validator TAOApp", "swap TAO to SN 14". A command is
 * an imperative and nothing else — a verb, a place the app already
 * has, and at most a trailing "please" or full stop. Anything more, any amount, any question
 * is Savant's to answer, and goes to it untouched.
 *
 * Each command is a fixed id bound to a route the app already has; the words that call it
 * are display text — the verbs below and the titles the More hub and Settings already show —
 * so a translation changes what is typed, never where it leads. English is always read.
 *
 * Pure: the bar builds the catalog from the trees and the loaded screener, and runs the
 * command it gets back.
 */
import type { SettingsPageId } from '@/src/settings/schema';
import type { ModeTabParamList } from '@/src/navigation/ModeTabNavigator';
import type { TradeDirection } from '@/src/lib/swap/sides';
import { parseSubnetReference } from '@/src/lib/subnet-reference';
import { ROOT_NETUID, type SwapSide } from '@/src/lib/swap/types';
import { FREE_TAO_SIDE, netuidSide, sidesEqual } from '@/src/lib/swap/sides';
import { SS58_ADDRESS_SOURCE } from '@/src/lib/address-format';
import { foldForMatch, normalizeForMatch } from '@/src/lib/text-search';

export type SavantTab = keyof ModeTabParamList;

export type SavantCommand<MoreTarget> =
    | { readonly kind: 'tab'; readonly tab: SavantTab }
    | { readonly kind: 'more'; readonly target: MoreTarget }
    | { readonly kind: 'settings'; readonly page: SettingsPageId }
    | { readonly kind: 'screen'; readonly route: 'Validators' | 'Halvings' }
    | { readonly kind: 'subnet'; readonly netuid: number; readonly validators: boolean }
    | { readonly kind: 'trade'; readonly netuid: number; readonly direction: TradeDirection }
    | { readonly kind: 'currency'; readonly code: string }
    /** A validator by its name (looked up at submit) or by its hotkey, as typed. */
    | { readonly kind: 'validator'; readonly name: string }
    | { readonly kind: 'validator'; readonly hotkey: string }
    | { readonly kind: 'swap'; readonly source: SwapSide; readonly dest: SwapSide };

/** What can be named right now: only what the app shows on this network. */
export interface SavantCommandCatalog<MoreTarget> {
    /** The More hub's visible doors, by the title each tile shows. */
    readonly moreRows: readonly { readonly title: string; readonly target: MoreTarget }[];
    /** The visible Settings pages, by the title each page shows. */
    readonly settingsPages: readonly { readonly id: SettingsPageId; readonly title: string }[];
    /** The subnets the app holds, by number and the name each shows. */
    readonly subnets: readonly { readonly netuid: number; readonly name: string }[];
    /** The currencies the app can show amounts in, by code and full name. */
    readonly currencies: readonly { readonly code: string; readonly name: string }[];
}

/** The verbs that go somewhere, and the two that trade. Display text, like any label. */
const GO_VERBS = ['take me to', 'go to', 'open', 'show'] as const;
const TRADE_VERBS: Record<string, TradeDirection> = { buy: 'buy', sell: 'sell' };

const TABS: Record<string, SavantTab> = {
    metrics: 'Metrics',
    subnets: 'Subnets',
    swap: 'Swap',
    wallet: 'Wallet',
    more: 'More',
};

/** The two Root pages Metrics leads to, each declared once. */
const SCREENS: Record<string, 'Validators' | 'Halvings'> = {
    validators: 'Validators',
    halvings: 'Halvings',
};

/** Words that name the network itself, never a subnet, whatever a subnet calls itself. */
const NOT_SUBNET_NAMES = new Set(['tao', 'root', 'alpha', 'τ', 'α']);

/** Savant's own page is not a place to go from Savant's own field: that text is a question. */
const NOT_SETTINGS_TARGETS: ReadonlySet<SettingsPageId> = new Set<SettingsPageId>(['Savant']);

/** The words for the free TAO side of a swap: its name in the app, and what people call it. */
const FREE_TAO_WORDS = new Set(['tao', 'available tao', 'free tao']);
/** The words between the two sides of a swap. */
const SWAP_JOINS = new Set(['to', 'for', 'into']);
const HOTKEY_SHAPE = new RegExp(`^${SS58_ADDRESS_SOURCE}$`);

/**
 * The phrase without what may close an imperative: a full stop, "!", a trailing "please".
 * Kept as typed — an address is read letter for letter — and compared in lower case.
 */
function imperativeBody(text: string): string | null {
    let body = text.trim().replace(/\s+/g, ' ');
    if (body.endsWith('?')) return null;
    body = body.replace(/[.!]+$/, '').trim();
    body = body.replace(/(?:,\s*|\s+)please$/i, '').trim();
    return body === '' ? null : body;
}

function subnetByNumber<T>(phrase: string, catalog: SavantCommandCatalog<T>): number | null {
    const netuid = parseSubnetReference(phrase);
    if (netuid === null || netuid === ROOT_NETUID) return null;
    return catalog.subnets.some(subnet => subnet.netuid === netuid) ? netuid : null;
}

/** A subnet named exactly — marks folded, as currencies match — by a name no other subnet shares. */
function subnetByName<T>(phrase: string, catalog: SavantCommandCatalog<T>): number | null {
    // The reserved words are checked folded too: "táo" is still the network, never a name.
    const wanted = normalizeForMatch(phrase);
    if (NOT_SUBNET_NAMES.has(wanted)) return null;
    const matches = catalog.subnets.filter(
        subnet => subnet.netuid !== ROOT_NETUID && normalizeForMatch(subnet.name) === wanted
    );
    return matches.length === 1 ? matches[0].netuid : null;
}

function subnetNamed<T>(phrase: string, catalog: SavantCommandCatalog<T>): number | null {
    return subnetByNumber(phrase, catalog) ?? subnetByName(phrase, catalog);
}

/** A validator named after "validator": its hotkey when the words are one, else its name. */
function validatorTarget<T>(typed: string): SavantCommand<T> {
    return HOTKEY_SHAPE.test(typed)
        ? { kind: 'validator', hotkey: typed }
        : { kind: 'validator', name: normalizeForMatch(typed) };
}

/** A currency by its code or its full name, as the Settings page lists it. */
function currencyNamed<T>(phrase: string, catalog: SavantCommandCatalog<T>): string | null {
    const folded = foldForMatch(phrase);
    const currency = catalog.currencies.find(
        entry => entry.code === folded || foldForMatch(entry.name) === folded
    );
    return currency?.code ?? null;
}

/** One side of a swap: free TAO, Root, or a subnet by number or name. */
function swapSide<T>(phrase: string, catalog: SavantCommandCatalog<T>): SwapSide | null {
    if (FREE_TAO_WORDS.has(phrase)) return FREE_TAO_SIDE;
    if (phrase === 'root' || parseSubnetReference(phrase) === ROOT_NETUID) {
        return netuidSide(ROOT_NETUID);
    }
    const netuid = subnetNamed(phrase, catalog);
    return netuid === null ? null : netuidSide(netuid);
}

/**
 * "A to B": every "to", "for" or "into" is tried as the join, since a subnet's name may hold
 * one; the phrase is a swap only when exactly one reading names two different sides.
 */
function swapPair<T>(phrase: string, catalog: SavantCommandCatalog<T>): SavantCommand<T> | null {
    const words = phrase.split(' ');
    const readings: { source: SwapSide; dest: SwapSide }[] = [];
    words.forEach((word, index) => {
        if (!SWAP_JOINS.has(word) || index === 0 || index === words.length - 1) return;
        const source = swapSide(words.slice(0, index).join(' '), catalog);
        const dest = swapSide(words.slice(index + 1).join(' '), catalog);
        if (source === null || dest === null || sidesEqual(source, dest)) return;
        if (readings.some(seen => sidesEqual(seen.source, source) && sidesEqual(seen.dest, dest))) {
            return;
        }
        readings.push({ source, dest });
    });
    return readings.length === 1 ? { kind: 'swap', ...readings[0] } : null;
}

function goTarget<T>(phrase: string, catalog: SavantCommandCatalog<T>): SavantCommand<T> | null {
    const tab = TABS[phrase];
    if (tab) return { kind: 'tab', tab };
    // Folded like the titles it is compared with — one rule for both sides of a name.
    const folded = normalizeForMatch(phrase);
    const row = catalog.moreRows.find(entry => normalizeForMatch(entry.title) === folded);
    if (row) return { kind: 'more', target: row.target };
    const page = catalog.settingsPages.find(
        entry => !NOT_SETTINGS_TARGETS.has(entry.id) && normalizeForMatch(entry.title) === folded
    );
    if (page) return { kind: 'settings', page: page.id };
    const screen = SCREENS[phrase];
    if (screen) return { kind: 'screen', route: screen };

    const validatorsOf = /^validators of (.+)$/.exec(phrase) ?? /^(.+) validators$/.exec(phrase);
    const ofSubnet = validatorsOf ? subnetNamed(validatorsOf[1], catalog) : null;
    if (ofSubnet !== null) return { kind: 'subnet', netuid: ofSubnet, validators: true };
    // A subnet may call itself "… validators": by its whole name, it is that subnet.
    const netuid = subnetNamed(phrase, catalog);
    return netuid === null ? null : { kind: 'subnet', netuid, validators: false };
}

/** "/" or "/help": the way to the list of commands, typed where the commands are typed. */
export function isSavantCommandsHelp(text: string): boolean {
    const typed = text.trim().toLowerCase();
    return typed === '/' || typed === '/help';
}

/**
 * The command a typed text is, or null for a question. A currency, a validator and a swap
 * each have their own words; for "open", "show" and "go to", earlier places in the order
 * win — a tab, a More door, a Settings page, a Root page, a subnet by number, a subnet by
 * name — so a subnet's own name can never hide a place in the app.
 */
export function resolveSavantCommand<T>(
    text: string,
    catalog: SavantCommandCatalog<T>
): SavantCommand<T> | null {
    const typed = imperativeBody(text);
    if (typed === null) return null;
    const body = typed.toLowerCase();

    const currency =
        /^(?:set|change|switch) (?:the )?currency (?:to )?(.+)$/.exec(body) ??
        /^(?:switch|change) to (.+)$/.exec(body);
    if (currency) {
        const code = currencyNamed(currency[1], catalog);
        return code === null ? null : { kind: 'currency', code };
    }
    // A validator by name: before a subnet's own name, after nothing of the app's — no place
    // in the app is called "validator …" ("show validators" stays Root's list).
    const validatorVerb = ['find validator ', 'open validator ', 'show validator '].find(verb =>
        body.startsWith(verb)
    );
    if (validatorVerb) return validatorTarget(typed.slice(validatorVerb.length));
    if (body.startsWith('swap ')) return swapPair(body.slice('swap '.length), catalog);

    for (const verb of GO_VERBS) {
        if (body.startsWith(`${verb} `)) {
            return goTarget(body.slice(verb.length + 1), catalog);
        }
    }
    const [verb, ...rest] = body.split(' ');
    const direction = TRADE_VERBS[verb];
    if (direction && rest.length > 0) {
        const netuid = subnetNamed(rest.join(' '), catalog);
        return netuid === null ? null : { kind: 'trade', netuid, direction };
    }
    return null;
}
