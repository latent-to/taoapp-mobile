/**
 * The chooser's steps: a pure view over the fold. One step is the
 * question "who signs for X?"; its options are the fold's edges grouped per account — a
 * delegate's types fold into one option with a sub-choice (§12.3.4) — ordered by execution speed,
 * then kind, then the resolver's own order (§12.3.2). The user's choice is a prefix; levels with
 * one live way are walked silently (questions are skipped, never information), and the
 * prefix always completes to the best live chain. Nothing here renders.
 */
import type { TransactionMethod } from '@/src/types/wallet';
import { collapsedPath, delayBlocks, pathLinkWords, type CollapsedPath } from './call-path';
import type { HelpTopicId } from './help-topics';
import type { PublicKeyHex } from './proxy-relations';
import { prefixAccountsOf } from './route-face';
import { mostSpecificBlock, type FoldEdge, type FoldEdgeKind, type FoldNode } from './route-fold';
import type { RouteHop, RouteMode, RoutePreference } from './route-preferences';
import {
    preferenceStanding,
    routeMatchesPreference,
    routeModeOf,
    type ResolvedRoute,
} from './route-resolver';
import type { RoutedPlanResult } from './routed-signing';
import { MAX_ROUTE_HOPS } from './route-snapshot';
import { signingRouteBlockReason } from './signing-route';

/** A dead branch's last rungs: what a step says of a branch no judged chain goes through. */
export const ROUTE_DEAD_END_SENTENCE = 'Its key isn’t on this phone.';
export const ROUTE_UNREAD_SENTENCE = 'Not fully checked. Read again.';
export const ROUTE_DEPTH_CAP_SENTENCE = `Deeper than ${MAX_ROUTE_HOPS} steps is not supported.`;

/** What kind of step an option is: a multisig's signatory, or a proxy delegate. */
export type ChooserOptionKind = 'signatory' | 'delegate';

export interface ChooserTypeChoice {
    /** The relation's type; its shortest delay is what the chain dispatches (§12.3.4). */
    readonly proxyType: string;
    readonly delay: number;
    readonly hop: RouteHop;
    readonly live: boolean;
    /** Why this type cannot be taken, when it cannot. */
    readonly reason: string | null;
    /** Index of the best signable chain through this type; null when none. */
    readonly bestLive: number | null;
    /** A chain ending right here with a local key: its index. */
    readonly leafChain: number | null;
    /** The face of the best signable chain; null when none. */
    readonly mode: RouteMode | null;
    readonly node: FoldNode | null;
}

export interface ChooserOption {
    /** The path to this question, including silently walked hops. */
    readonly path?: readonly RouteHop[];
    /** Stable within a step: the account it hands signing to (own key: the empty string). */
    readonly key: string;
    readonly account: PublicKeyHex;
    readonly kind: ChooserOptionKind | 'own-key';
    readonly state: FoldEdgeKind;
    readonly selectable: boolean;
    /** An unread branch invites reading again, never reads as dead. */
    readonly retry: boolean;
    readonly reason: string | null;
    readonly mode: RouteMode | null;
    /** A local key ends a chain at this account. */
    readonly keyHere: boolean;
    /** This step's "k of N" when the option is a signatory of the account in question. */
    readonly approvals: { readonly threshold: number; readonly of: number } | null;
    /** One per relation type; a single entry for a signatory step. */
    readonly types: readonly ChooserTypeChoice[];
    /** The pre-chosen type: the best live one in the resolver's order (§12.3.4 default). */
    readonly typeIndex: number;
}

export interface ChooserInput {
    readonly fold: FoldNode;
    readonly routes: readonly ResolvedRoute[];
    /**
     * The flow's own refusal of a chain the chain itself would sign (the late-run rule, a site's
     * cuts): a branch alive only through refused chains is visible, disabled, with the flow's
     * words.
     */
    readonly refuse?: (route: ResolvedRoute) => string | null;
    /**
     * A chain the host takes although the chain was refused (Account details judges routes on a
     * stand-in call, `admitsWithoutCall`): it counts as live wherever liveness is read.
     */
    readonly admit?: (route: ResolvedRoute) => boolean;
    /** What the call does, for a proxy's refusal: "send TAO", "swap", "sign this". */
    readonly verb?: string;
    readonly labelOf: (account: PublicKeyHex) => string;
    readonly thresholdOf: (
        multisig: string
    ) => { readonly threshold: number; readonly of: number } | null;
    /** What an account is on this phone, for §12.3.2's kind order and the bypass mark. */
    readonly accountKindOf?: (account: PublicKeyHex) => 'multisig' | 'pure' | 'account';
    /**
     * Signing: the person picks every step down to an account with a key here — no chain is
     * completed for them, and no level with one way passes by itself.
     */
    readonly exact?: boolean;
}

/** Prefix-step equality, delay ignored (§12.3.4): the chain dispatches a (delegate, type) pair. */
function samePrefixStep(a: RouteHop, b: RouteHop): boolean {
    if (a.kind === 'proxy' && b.kind === 'proxy') {
        return a.real === b.real && a.delegate === b.delegate && a.proxyType === b.proxyType;
    }
    if (a.kind === 'multisig' && b.kind === 'multisig') {
        return a.multisig === b.multisig && a.signatory === b.signatory;
    }
    return false;
}

const STATE_MERGE: readonly FoldEdgeKind[] = [
    'live',
    'blocked',
    'unread',
    'depth-capped',
    'dead-end',
];

function mergedState(edges: readonly FoldEdge[]): FoldEdgeKind {
    for (const state of STATE_MERGE) {
        if (edges.some(edge => edge.kind === state)) return state;
    }
    return 'dead-end';
}

/** A chain the host may take: signable, or one it admits. */
const takes = (route: ResolvedRoute, admit?: ChooserInput['admit']) =>
    route.block === null || admit?.(route) === true;

function typeChoiceOf(
    edge: FoldEdge,
    routes: readonly ResolvedRoute[],
    path: readonly RouteHop[],
    refuse?: (route: ResolvedRoute) => string | null,
    admit?: ChooserInput['admit']
): ChooserTypeChoice {
    const hop = edge.hop;
    let live = edge.kind === 'live';
    let bestLive = edge.bestLive;
    let reason: string | null = null;
    if ((live && refuse) || (admit && edge.kind === 'blocked')) {
        // The flow's own cut (the late-run rule, `withSignedTransaction`): among the chains
        // through this step, the first the flow takes; none taken — the branch stands disabled
        // with the flow's words.
        const through = routes
            .map((route, index) => [route, index] as const)
            .filter(
                ([route]) =>
                    takes(route, admit) &&
                    route.hops.length > path.length &&
                    path.every((step, at) => samePrefixStep(route.hops[at], step)) &&
                    samePrefixStep(route.hops[path.length], hop)
            );
        const taken = through.find(([route]) => !refuse || refuse(route) === null);
        if (taken) {
            live = true;
            bestLive = taken[1];
        } else {
            live = false;
            bestLive = null;
            reason = refuse && through.length > 0 ? refuse(through[0][0]) : null;
        }
    }
    return {
        proxyType: hop.kind === 'proxy' ? hop.proxyType : '',
        delay: hop.kind === 'proxy' ? hop.delay : 0,
        hop,
        live,
        reason,
        bestLive,
        leafChain: edge.leafChain,
        mode: bestLive !== null ? routeModeOf(routes[bestLive]) : null,
        node: edge.node,
    };
}

/**
 * "Staking proxy can't send TAO.": a chain of one proxy hop its own type refused, said in the
 * call's verb. A limit (a small-transfer type) keeps its own sentence; anything else is null.
 */
function proxyVerbReason(route: ResolvedRoute, verb?: string): string | null {
    const hop = route.hops[0];
    const block = route.block;
    if (!verb || route.hops.length !== 1 || hop?.kind !== 'proxy') return null;
    if (block?.kind !== 'refused' || block.verdict.allowed) return null;
    if (block.verdict.reason !== 'filtered' || block.verdict.limit !== undefined) return null;
    return `${hop.proxyType} proxy can’t ${verb}.`;
}

function stateSentence(state: FoldEdgeKind): string | null {
    switch (state) {
        case 'dead-end':
            return ROUTE_DEAD_END_SENTENCE;
        case 'unread':
            return ROUTE_UNREAD_SENTENCE;
        case 'depth-capped':
            return ROUTE_DEPTH_CAP_SENTENCE;
        default:
            return null;
    }
}

const MODE_SPEED: Record<RouteMode, number> = {
    'own-key': 0,
    immediate: 0,
    collect: 1,
    announce: 2,
};

/** §12.3.2: execution speed first, then kind (key, multisig, proxy, pure), then resolver order. */
function optionRank(
    option: ChooserOption,
    accountKindOf: ChooserInput['accountKindOf']
): readonly number[] {
    const speed = option.mode !== null ? MODE_SPEED[option.mode] : 3;
    const kind =
        option.kind === 'own-key'
            ? 0
            : option.kind === 'signatory'
              ? 1
              : accountKindOf?.(option.account) === 'pure'
                ? 3
                : 2;
    const order = option.types[option.typeIndex]?.bestLive ?? Number.MAX_SAFE_INTEGER;
    return [speed, kind, order];
}

function compareRanks(a: readonly number[], b: readonly number[]): number {
    for (let at = 0; at < a.length; at++) {
        if (a[at] !== b[at]) return a[at] - b[at];
    }
    return 0;
}

/**
 * The step's options for one fold node, grouped, worded and ordered (§12.3.2–§12.3.4). `stopChain`
 * is the signable chain ending exactly at this node (its key is right here): shown as the
 * "Sign with key" option wherever it exists — at the root and mid-walk alike, so a live
 * one-hop route is never hidden by a deeper branch (questions are skipped, information
 * never). Left undefined, the root's own hop-less chain is looked up.
 */
export function chooserOptionsOf(
    node: FoldNode,
    input: ChooserInput,
    stopChain?: number | null,
    path: readonly RouteHop[] = []
): ChooserOption[] {
    const { routes, labelOf, thresholdOf, accountKindOf, refuse, admit, verb } = input;
    const options: ChooserOption[] = [];
    const grouped = new Map<string, FoldEdge[]>();
    for (const edge of node.edges) {
        const id = `${edge.hop.kind}:${edge.account}`;
        grouped.set(id, [...(grouped.get(id) ?? []), edge]);
    }
    for (const edges of grouped.values()) {
        const first = edges[0];
        const kind: ChooserOptionKind = first.hop.kind === 'multisig' ? 'signatory' : 'delegate';
        const types = edges.map(edge => typeChoiceOf(edge, routes, path, refuse, admit));
        const live = types
            .map((type, at) => [type, at] as const)
            .filter(([type]) => type.live && type.bestLive !== null)
            .sort((a, b) => (a[0].bestLive ?? 0) - (b[0].bestLive ?? 0));
        const typeIndex = live[0]?.[1] ?? 0;
        const flowReason = types.find(type => type.reason !== null)?.reason ?? null;
        // A branch the flow refused reads as blocked: judged, refused, with the flow's words.
        const state: FoldEdgeKind =
            live.length > 0 ? 'live' : flowReason !== null ? 'blocked' : mergedState(edges);
        const block = mostSpecificBlock(
            edges.map(edge => edge.reason).filter(reason => reason !== null)
        );
        // A delegate that signs alone, refused by its own type: said in the call's own verb.
        const alone = edges
            .map(edge => edge.leafChain)
            .filter((index): index is number => index !== null)
            .map(index => routes[index])
            .find(route => route.hops.length === path.length + 1);
        const verbReason =
            state === 'blocked' && path.length === 0 && alone ? proxyVerbReason(alone, verb) : null;
        const reason =
            state === 'live'
                ? null
                : (flowReason ??
                  verbReason ??
                  (state === 'blocked' && block
                      ? signingRouteBlockReason(block, labelOf)
                      : stateSentence(state)));
        const chosen = types[typeIndex];
        options.push({
            path: [...path],
            key: first.account,
            account: first.account,
            kind,
            state,
            selectable: state === 'live',
            retry: state === 'unread',
            reason,
            mode: chosen?.mode ?? null,
            keyHere: chosen?.leafChain !== null && chosen?.leafChain !== undefined,
            approvals: kind === 'signatory' ? thresholdOf(node.account) : null,
            types,
            typeIndex,
        });
    }
    // "Sign with key": the signable chain that ends right here, not an edge.
    const stop =
        stopChain !== undefined
            ? stopChain
            : node.account === input.fold.account
              ? (index => (index === -1 ? null : index))(
                    routes.findIndex(route => route.hops.length === 0)
                )
              : null;
    if (stop !== null) {
        // A key that cannot sign this call stands too, with its reason (a coldkey swap, safe
        // mode): it is never hidden.
        const stopRoute = routes[stop];
        const stopRefused = refuse ? refuse(stopRoute) : null;
        const stopBlocked = takes(stopRoute, admit)
            ? null
            : signingRouteBlockReason(stopRoute.block!, labelOf);
        const stopReason = stopRefused ?? stopBlocked;
        options.push({
            path: [...path],
            key: '',
            account: node.account,
            kind: 'own-key',
            state: stopReason === null ? 'live' : 'blocked',
            selectable: stopReason === null,
            retry: false,
            reason: stopReason,
            mode: routeModeOf(routes[stop]),
            keyHere: true,
            approvals: null,
            types: [],
            typeIndex: 0,
        });
    }
    return options.sort((a, b) =>
        compareRanks(optionRank(a, accountKindOf), optionRank(b, accountKindOf))
    );
}

/**
 * The best signable chain starting with the prefix, in the resolver's order — or, `exact`, the
 * chain the prefix is whole: picked down to an account with a key here, nothing completed for
 * the person.
 */
export function completedChain(
    routes: readonly ResolvedRoute[],
    prefix: readonly RouteHop[],
    refuse?: (route: ResolvedRoute) => string | null,
    admit?: ChooserInput['admit'],
    exact = false
): number | null {
    for (let at = 0; at < routes.length; at++) {
        const route = routes[at];
        if (!takes(route, admit)) continue;
        if (refuse && refuse(route) !== null) continue;
        if (prefix.length > route.hops.length) continue;
        if (exact && prefix.length !== route.hops.length) continue;
        if (prefix.every((hop, index) => samePrefixStep(route.hops[index], hop))) return at;
    }
    return null;
}

/** One route of the flat list, as the resolver judged it. */
export interface FlatRouteRow {
    /** The route's index in the resolver's list: what the pick applies. */
    readonly at: number;
    readonly hops: readonly RouteHop[];
    readonly accounts: readonly PublicKeyHex[];
    readonly mode: RouteMode;
    /** Why it cannot be taken — the chain's block or the flow's own word; null = live. */
    readonly reason: string | null;
    readonly selected: boolean;
}

export interface FlatRouteView {
    readonly available: readonly FlatRouteRow[];
    readonly unavailable: readonly FlatRouteRow[];
    /** Nothing available: the unavailable section opens expanded. */
    readonly openUnavailable: boolean;
}

/**
 * Every chain as the resolver judged it, flat — what the List face is drawn from. The
 * available first, ordered simple → complex — the steps' own speed order, then the resolver's
 * rank — the unavailable in a section of their own, each with its reason, opened only when
 * nothing is available. One selection with the steps: the row the prefix completes to — under
 * `exact`, only a path picked whole, so a ticked row is one the host can sign by.
 */
export function flatRouteView(
    input: Pick<ChooserInput, 'routes' | 'labelOf' | 'refuse' | 'admit' | 'verb' | 'exact'>,
    prefix: readonly RouteHop[],
    floor = 0
): FlatRouteView {
    const selected = completedChain(input.routes, prefix, input.refuse, input.admit, input.exact);
    const rows = input.routes.map((route, at) => ({
        at,
        hops: route.hops,
        accounts: route.accounts,
        mode: routeModeOf(route),
        reason:
            route.block && !takes(route, input.admit)
                ? (proxyVerbReason(route, input.verb) ??
                  signingRouteBlockReason(route.block, input.labelOf))
                : (input.refuse?.(route) ?? null),
        selected: at === selected,
    }));
    const allowed = rows.filter(
        row =>
            row.hops.length >= floor &&
            prefix.slice(0, floor).every((hop, index) => samePrefixStep(row.hops[index], hop))
    );
    const available = [...allowed.filter(row => row.reason === null)].sort(
        (a, b) => MODE_SPEED[a.mode] - MODE_SPEED[b.mode] || a.at - b.at
    );
    const unavailable = allowed.filter(row => row.reason !== null);
    return { available, unavailable, openUnavailable: available.length === 0 };
}

export function prefixWith(
    prefix: readonly RouteHop[],
    option: ChooserOption,
    typeIndex?: number
): readonly RouteHop[] {
    const walked = option.path ?? prefix;
    if (option.kind === 'own-key') return walked;
    const type = option.types[typeIndex ?? option.typeIndex];
    return type ? [...walked, type.hop] : walked;
}

// ---- the chooser's screen: one level per page, the list, the footer ----

/** One level of the walk along the chain the prefix completes to. */
export interface RouteStep {
    readonly level: number;
    /** The account the level asks about: "who signs for it?". */
    readonly account: PublicKeyHex;
    readonly options: readonly ChooserOption[];
    /** The option the completed chain takes here (own key: ''); null when nothing completes. */
    readonly takenKey: string | null;
    /** The type the completed chain takes in that option. */
    readonly takenType: number;
    /** One live way only: no question asked here, the level still opens from a crumb. */
    readonly single: boolean;
    /** Below the host's floor: fixed by the host, never picked here. */
    readonly locked: boolean;
}

/**
 * The walk along the chain the prefix completes to — every level with its options and the one
 * the chain takes, so a page shows each level chosen. Nothing completes: the walk follows the
 * prefix as far as it goes and stops on the open level.
 */
export function routeSteps(
    input: ChooserInput,
    prefix: readonly RouteHop[],
    floor = 0
): RouteStep[] {
    const completed = completedChain(input.routes, prefix, input.refuse, input.admit, input.exact);
    const chain = completed !== null ? input.routes[completed].hops : null;
    const steps: RouteStep[] = [];
    const walked: RouteHop[] = [];
    let node: FoldNode | null = input.fold;
    while (node) {
        const level: number = walked.length;
        // The chain ending exactly here — the key at this account — signable or not.
        const stop = input.routes.findIndex(
            route =>
                route.hops.length === level &&
                walked.every((hop, at) => samePrefixStep(route.hops[at], hop))
        );
        const options = chooserOptionsOf(node, input, stop === -1 ? null : stop, walked);
        const single = options.filter(option => option.selectable).length === 1;
        const base = { level, account: node.account, options, single, locked: level < floor };
        const hop: RouteHop | undefined = chain ? chain[level] : prefix[level];
        if (!hop) {
            // The chain ends at this account's own key, when it ends here at all.
            const ends = chain !== null && chain.length === level;
            const own = ends ? options.find(option => option.kind === 'own-key') : undefined;
            steps.push({ ...base, takenKey: own ? '' : null, takenType: 0 });
            break;
        }
        const option = options.find(entry =>
            entry.types.some(type => samePrefixStep(type.hop, hop))
        );
        if (!option) {
            steps.push({ ...base, takenKey: null, takenType: 0 });
            break;
        }
        const typeAt = option.types.findIndex(type => samePrefixStep(type.hop, hop));
        steps.push({ ...base, takenKey: option.key, takenType: typeAt });
        walked.push(option.types[typeAt].hop);
        node = option.types[typeAt].node;
    }
    return steps;
}

/** The level a page opens on: the first at or past the floor with a choice, else the last. */
export function firstShownLevel(steps: readonly RouteStep[], floor = 0): number {
    const open = steps.findIndex(step => step.level >= floor && !step.single);
    return open !== -1 ? open : steps.length - 1;
}

/** One page of the stepped face: one level's question, its options, the way on. */
export interface StepPage {
    readonly level: number;
    readonly account: PublicKeyHex;
    readonly question: string;
    /** "2 of 3 must approve": the level's signatories, when they sign themselves. */
    readonly subtitle: string | null;
    /** From the floor to this level, this one last; shown from the second level on. */
    readonly crumbs: readonly { readonly level: number; readonly account: PublicKeyHex }[];
    readonly live: readonly ChooserOption[];
    readonly unavailable: readonly ChooserOption[];
    /** The option the chain takes here and its type. */
    readonly taken: { readonly key: string; readonly type: number } | null;
    /** The option the stored default takes here, for its pill. */
    readonly defaultKey: string | null;
    /** The next level: who signs for whom there; null at the last. */
    readonly next: {
        readonly level: number;
        readonly signer: PublicKeyHex | null;
        readonly for: PublicKeyHex;
    } | null;
    /** The account the host fixed above the floor ("As Council"); null without a floor. */
    readonly fixed: PublicKeyHex | null;
}

/** The account an option hands signing to: a delegate or signatory, or the account's own key. */
const signerOf = (option: ChooserOption) => option.account;

export function stepPage(
    steps: readonly RouteStep[],
    level: number | null,
    labelOf: (account: PublicKeyHex) => string,
    options: { readonly floor?: number; readonly defaultRoute?: ResolvedRoute | null } = {}
): StepPage | null {
    if (steps.length === 0) return null;
    const floor = Math.min(options.floor ?? 0, steps.length - 1);
    const at = Math.max(floor, Math.min(level ?? firstShownLevel(steps, floor), steps.length - 1));
    const step = steps[at];
    const signatories = step.options.filter(option => option.kind === 'signatory');
    const leafSignatories =
        signatories.length > 0 &&
        signatories.every(option => option.types.every(type => type.node === null));
    const approvals = signatories[0]?.approvals ?? null;
    const taken = step.takenKey !== null ? { key: step.takenKey, type: step.takenType } : null;
    const next = steps[at + 1];
    const nextTaken = next?.options.find(option => option.key === next.takenKey) ?? null;
    const defaultRoute = options.defaultRoute ?? null;
    const walkedHere = steps.slice(0, at).map(entry => {
        const option = entry.options.find(candidate => candidate.key === entry.takenKey);
        return option?.types[entry.takenType]?.hop ?? null;
    });
    // The default's chain runs through every level walked to this one (it may end above it).
    const onDefault =
        defaultRoute !== null &&
        defaultRoute.hops.length >= at &&
        walkedHere.every(
            (hop, index) => hop !== null && samePrefixStep(defaultRoute.hops[index], hop)
        );
    const defaultKey = !onDefault
        ? null
        : defaultRoute.hops.length === at
          ? (step.options.find(option => option.kind === 'own-key')?.key ?? null)
          : (step.options.find(option =>
                option.types.some(type => samePrefixStep(type.hop, defaultRoute.hops[at]))
            )?.key ?? null);
    return {
        level: at,
        account: step.account,
        question: `Who signs for ${labelOf(step.account)}?`,
        subtitle:
            leafSignatories && approvals
                ? `${approvals.threshold} of ${approvals.of} must approve`
                : null,
        crumbs: steps.slice(floor, at + 1).map(entry => ({
            level: entry.level,
            account: entry.account,
        })),
        live: step.options.filter(option => option.selectable),
        unavailable: step.options.filter(option => !option.selectable),
        taken,
        defaultKey,
        next: next
            ? {
                  level: at + 1,
                  signer: nextTaken ? signerOf(nextTaken) : null,
                  for: next.account,
              }
            : null,
        fixed: floor > 0 ? (signerOfStep(steps[floor - 1]) ?? null) : null,
    };
}

function signerOfStep(step: RouteStep): PublicKeyHex | null {
    const option = step.options.find(candidate => candidate.key === step.takenKey);
    return option ? signerOf(option) : null;
}

/**
 * A pick at a level: the chain walked to it and the option's hop (its type when it has
 * several); the own key stops there. The option the chain already takes, in the same type, is
 * no pick at all: null.
 */
export function pickAt(
    steps: readonly RouteStep[],
    level: number,
    option: ChooserOption,
    typeIndex?: number
): readonly RouteHop[] | null {
    const step = steps[level];
    if (!step || step.locked || !option.selectable) return null;
    const type = typeIndex ?? option.typeIndex;
    if (step.takenKey === option.key && (option.kind === 'own-key' || step.takenType === type)) {
        return null;
    }
    return prefixWith([], option, type);
}

/**
 * What an option's row says beside its account: the relation alone, never how it signs (the
 * outcome line says that). A delegate's link in the path's own words; several types, their
 * names — and, once chosen, nothing (the type rows below say each).
 */
/**
 * How a delegate signs for the account asked about, in its card's right column: the link type
 * on the name's line, its delay under it. Several types are counted until one is picked.
 */
export function optionLink(
    option: ChooserOption,
    selected: boolean
): { readonly type: string | null; readonly delay: string | null } {
    if (option.kind !== 'delegate') return { type: null, delay: null };
    if (option.types.length > 1) {
        return { type: selected ? null : `${option.types.length} proxy types`, delay: null };
    }
    const hop = option.types[0]?.hop;
    if (!hop || hop.kind !== 'proxy') return { type: null, delay: null };
    const [type] = pathLinkWords(hop).split(' · ');
    return { type, delay: hop.delay > 0 ? `delay ${delayBlocks(hop.delay)}` : null };
}

export function optionNote(option: ChooserOption, selected: boolean): string | null {
    if (option.kind !== 'delegate') return null;
    if (option.types.length > 1) {
        return selected ? null : `${option.types.map(type => type.proxyType).join(', ')} proxy`;
    }
    const only = option.types[0];
    return only ? pathLinkWords(only.hop) : null;
}

/** How a chosen route ends up signing, in the footer's one line. */
export interface RouteOutcome {
    readonly words: string;
    /** It does not run at once: a clock beside it, and the topic on waiting. */
    readonly waits: boolean;
    /** The multisig a second operation opens on, when the route opens one. */
    readonly secondOperation: PublicKeyHex | null;
    readonly deposit: boolean;
}

/**
 * "Signs now", "Waits for 1 more approval · holds a deposit", "Waits 7,200 blk · holds a
 * deposit" — from the route's first stage. A route with no stages (it could not be built) has
 * no outcome.
 */
export function routeOutcome(
    route: ResolvedRoute,
    thresholdOf: ChooserInput['thresholdOf'],
    labelOf: (account: PublicKeyHex) => string
): RouteOutcome | null {
    const first = route.stages[0];
    if (!first) return null;
    const delay = Math.max(0, ...route.hops.map(hop => (hop.kind === 'proxy' ? hop.delay : 0)));
    switch (first.kind) {
        case 'announce':
            return {
                words: `Waits ${delayBlocks(delay)} · holds a deposit`,
                waits: true,
                secondOperation: null,
                deposit: true,
            };
        case 'approve-multisig':
            return {
                words: 'Adds an approval',
                waits: true,
                secondOperation: null,
                deposit: false,
            };
        case 'open-multisig':
        case 'open-step': {
            // The operation the signature opens is the last collecting multisig's, nearest the key.
            const collecting = route.hops[route.modes.lastIndexOf('collect')];
            const multisig = collecting?.kind === 'multisig' ? collecting.multisig : null;
            const known = multisig ? thresholdOf(multisig) : null;
            const more = known ? Math.max(0, known.threshold - 1) : null;
            const crossesTwo = route.modes.filter(mode => mode === 'collect').length > 1;
            const waits =
                more === null
                    ? 'Waits for approvals'
                    : `Waits for ${more} more ${more === 1 ? 'approval' : 'approvals'}`;
            const where = crossesTwo && multisig ? ` on ${labelOf(multisig)}` : '';
            const then = first.announcement ? `, then ${delayBlocks(delay)}` : '';
            return {
                words: `${waits}${where}${then} · holds a deposit`,
                waits: true,
                secondOperation: first.kind === 'open-step' ? multisig : null,
                deposit: true,
            };
        }
        default:
            return { words: 'Signs now', waits: false, secondOperation: null, deposit: false };
    }
}

/** One row of the list face: a judged chain, or a branch no chain goes through. */
export interface RouteListRow {
    readonly key: string;
    /** The chain's index in the resolver's list; null for a branch without one. */
    readonly at: number | null;
    readonly hops: readonly RouteHop[];
    /** The account the call runs as first, the one that signs last. */
    readonly accounts: readonly PublicKeyHex[];
    readonly collapsed: CollapsedPath | null;
    /** The proxy links in words, where another row runs through the same accounts. */
    readonly linkWords: string | null;
    readonly outcome: RouteOutcome | null;
    readonly selected: boolean;
    readonly isDefault: boolean;
    readonly reason: string | null;
    readonly help: HelpTopicId | null;
    /** A branch not fully read: a tap reads again. */
    readonly retry: boolean;
}

export interface RouteListView {
    readonly available: readonly RouteListRow[];
    readonly unavailable: readonly RouteListRow[];
    /** Nothing available: the unavailable section opens by itself. */
    readonly openUnavailable: boolean;
}

const STATE_HELP: Partial<Record<FoldEdgeKind, HelpTopicId>> = {
    'dead-end': 'route-dead-end',
    unread: 'route-not-checked',
    'depth-capped': 'route-depth-cap',
};

/** The fold's branches no judged chain goes through, each with the hops that reach it. */
function branchesWithoutChain(
    node: FoldNode,
    path: readonly RouteHop[] = []
): { readonly hops: readonly RouteHop[]; readonly edge: FoldEdge }[] {
    return node.edges.flatMap(edge => {
        const hops = [...path, edge.hop];
        if (edge.kind === 'dead-end' || edge.kind === 'unread' || edge.kind === 'depth-capped') {
            return [{ hops, edge }];
        }
        return edge.node ? branchesWithoutChain(edge.node, hops) : [];
    });
}

/**
 * The list face: every judged chain, and every branch no chain goes through, so it counts
 * what the steps count. The available first in the steps' speed order; the unavailable in a
 * section of their own, each with its reason.
 */
export function listRows(
    input: ChooserInput,
    prefix: readonly RouteHop[],
    options: { readonly floor?: number; readonly stored?: RoutePreference | null } = {}
): RouteListView {
    const floor = options.floor ?? 0;
    const stored = options.stored ?? null;
    const flat = flatRouteView(input, prefix, floor);
    const target = input.fold.account;
    const rowOf = (row: FlatRouteRow): RouteListRow => {
        const route = input.routes[row.at];
        return {
            key: `chain-${row.at}`,
            at: row.at,
            hops: row.hops,
            accounts: row.accounts,
            collapsed: collapsedPath(row.accounts),
            linkWords: null,
            outcome: routeOutcome(route, input.thresholdOf, input.labelOf),
            selected: row.selected,
            isDefault:
                // The default keeps its pill where it cannot sign now: it is still the default.
                stored !== null && routeMatchesPreference(route, stored),
            reason: row.reason,
            help: null,
            retry: false,
        };
    };
    const floorHops = prefix.slice(0, floor);
    // One row per account path, as the steps hold one option per account: a delegate dead
    // under two types is one branch.
    const seen = new Set<string>();
    const branches = branchesWithoutChain(input.fold)
        .filter(
            ({ hops }) =>
                hops.length >= floor &&
                floorHops.every((hop, index) => samePrefixStep(hops[index], hop))
        )
        .filter(({ hops }) => {
            const path = prefixAccountsOf(target, hops).join('-');
            if (seen.has(path)) return false;
            seen.add(path);
            return true;
        })
        .map(({ hops, edge }): RouteListRow => {
            const accounts = prefixAccountsOf(target, hops);
            return {
                key: `branch-${accounts.join('-')}`,
                at: null,
                hops,
                accounts,
                collapsed: collapsedPath(accounts),
                linkWords: null,
                outcome: null,
                selected: false,
                isDefault: false,
                reason: stateSentence(edge.kind),
                help: STATE_HELP[edge.kind] ?? null,
                retry: edge.kind === 'unread',
            };
        });
    // Two routes through the same accounts differ by their proxies' types: they say them.
    const named = (rows: readonly RouteListRow[]): RouteListRow[] => {
        const count = new Map<string, number>();
        for (const row of rows) {
            const path = row.accounts.join('-');
            count.set(path, (count.get(path) ?? 0) + 1);
        }
        // A route of one step says its link outright: the row has nothing else to open.
        return rows.map(row =>
            (count.get(row.accounts.join('-')) ?? 0) > 1 || row.hops.length === 1
                ? {
                      ...row,
                      linkWords:
                          row.hops
                              .filter(hop => hop.kind === 'proxy')
                              .map(hop => pathLinkWords(hop))
                              .join(', ') || null,
                  }
                : row
        );
    };
    const all = named([...flat.available.map(rowOf), ...flat.unavailable.map(rowOf), ...branches]);
    const available = all.slice(0, flat.available.length);
    return {
        available,
        unavailable: all.slice(flat.available.length),
        openUnavailable: available.length === 0,
    };
}

// ---- the default and the primary button ----

/** Whether a chain is the stored default: its prefix, completed with the face it was set with. */
export function matchesDefault(
    route: ResolvedRoute | null,
    stored: RoutePreference | null
): boolean {
    return route !== null && stored !== null && routeMatchesPreference(route, stored);
}

/** The toggle as a chooser opens: on with no default yet, else whether the draft is it. */
export function toggleAtOpen(route: ResolvedRoute | null, stored: RoutePreference | null): boolean {
    return stored === null || matchesDefault(route, stored);
}

/**
 * The prefix a default keeps: the steps picked, or the whole chain when none was — an empty
 * prefix only for the account's own key.
 */
export function prefixToKeep(
    prefix: readonly RouteHop[],
    route: ResolvedRoute
): readonly RouteHop[] {
    return prefix.length > 0 ? prefix : route.hops;
}

/** "Up to Team vault; the rest is picked each time": a default shorter than its chain. */
export function partialCaption(
    prefix: readonly RouteHop[],
    route: ResolvedRoute | null,
    labelOf: (account: PublicKeyHex) => string
): string | null {
    if (!route || prefix.length === 0 || prefix.length >= route.hops.length) return null;
    const last = prefix[prefix.length - 1];
    const account = last.kind === 'proxy' ? last.delegate : last.signatory;
    return `Up to ${labelOf(account)}; the rest is picked each time`;
}

export type ChooserHost = 'signing' | 'account';

export interface PrimaryAction {
    readonly label: string;
    readonly disabled: boolean;
    /** Removing the default: the button wears the danger look. */
    readonly destructive: boolean;
    /** The press writes the store (a default saved or removed). */
    readonly writes: boolean;
}

/**
 * The primary button, named by what it does. Signing: "Use" / "Use and save" / "Use once" /
 * "Use, remove default". Account details: "Save default" — active once it would change what is
 * kept — or "Remove default". Without the toggle nothing is saved.
 */
export function primaryAction(input: {
    readonly host: ChooserHost;
    readonly signable: boolean;
    readonly toggleShown: boolean;
    readonly toggle: boolean;
    /** The drafted chain is the stored default. */
    readonly matches: boolean;
    readonly hasStored: boolean;
    /**
     * Account details: nothing on this read can be saved — no route signs, or the routes could
     * not be read. A kept default is then still removed here: removing needs no route.
     */
    readonly nothingToSave?: boolean;
}): PrimaryAction {
    const toggle = input.toggleShown && input.toggle;
    if (input.host === 'account') {
        if (input.hasStored && (input.nothingToSave || (input.toggleShown && !input.toggle))) {
            return { label: 'Remove default', disabled: false, destructive: true, writes: true };
        }
        const changes = toggle && !input.matches && input.signable;
        return { label: 'Save default', disabled: !changes, destructive: false, writes: changes };
    }
    const disabled = !input.signable;
    if (!input.toggleShown) {
        return { label: 'Use', disabled, destructive: false, writes: false };
    }
    if (toggle) {
        return input.matches
            ? { label: 'Use', disabled, destructive: false, writes: false }
            : { label: 'Use and save', disabled, destructive: false, writes: true };
    }
    return input.matches
        ? { label: 'Use, remove default', disabled, destructive: false, writes: true }
        : { label: 'Use once', disabled, destructive: false, writes: false };
}

/**
 * Where a chooser opens: the host's own pick; else the own key where the host signs with it
 * by default; else the stored default where it signs this call; else the repeat held on its
 * route; else nothing picked (the best completion, the own key first where it signs). A seed that no longer completes opens on nothing picked.
 */
export function seedPrefix(input: {
    readonly routes: readonly ResolvedRoute[];
    readonly chosen: readonly RouteHop[] | null;
    readonly stored: RoutePreference | null;
    readonly repeat?: readonly RouteHop[] | null;
    /** The host signs with the account's own key unless told otherwise (a site's key account). */
    readonly ownKey?: boolean;
    readonly refuse?: ChooserInput['refuse'];
    readonly admit?: ChooserInput['admit'];
}): readonly RouteHop[] {
    const storedLive =
        input.stored !== null &&
        input.routes.some(
            route => takes(route, input.admit) && matchesDefault(route, input.stored)
        );
    // A host that signs with the own key by default (a site's key account) opens on it, never
    // on a stored default its request does not take.
    const seed =
        input.chosen ??
        (input.ownKey ? [] : null) ??
        (storedLive ? input.stored!.prefix : null) ??
        input.repeat ??
        [];
    return completedChain(input.routes, seed, input.refuse, input.admit) !== null ? seed : [];
}

/** A route through a second operation never becomes a default: it signs no new call. */
export function toggleShownFor(route: ResolvedRoute | null): boolean {
    return route !== null && route.stages[0]?.kind !== 'open-step';
}

/** What the primary hands the host: the draft, whether it is a new pick, the write it asks. */
export interface DraftResult {
    /** The steps picked; [] with the own key or nothing picked. */
    readonly prefix: readonly RouteHop[];
    /** The chain the prefix completes to; null only for a removal that needs none. */
    readonly route: ResolvedRoute | null;
    /**
     * The host takes it as its pick: it differs from what the host signs with now (its pick, the
     * repeat it holds, the default), or the default that armed it is being forgotten.
     */
    readonly changed: boolean;
    /** Save this route with its prefix, or forget the one stored; null writes nothing. */
    readonly keep:
        | { readonly action: 'save'; readonly prefix: readonly RouteHop[] }
        | { readonly action: 'forget' }
        | null;
}

const sameHops = (a: readonly RouteHop[], b: readonly RouteHop[]) =>
    a.length === b.length && a.every((hop, at) => samePrefixStep(hop, b[at]));

export function draftResult(input: {
    readonly route: ResolvedRoute | null;
    readonly primary: PrimaryAction;
    readonly prefix: readonly RouteHop[];
    /** What the host signs with now; null when nothing arms it. */
    readonly current: readonly RouteHop[] | null;
    readonly toggle: boolean;
}): DraftResult | null {
    if (input.primary.disabled) return null;
    if (!input.route) {
        // Account details removing a default nothing on this read can stand in for.
        return input.primary.writes && input.primary.destructive
            ? { prefix: [], route: null, changed: false, keep: { action: 'forget' } }
            : null;
    }
    const keep: DraftResult['keep'] = !input.primary.writes
        ? null
        : input.toggle
          ? { action: 'save', prefix: prefixToKeep(input.prefix, input.route) }
          : { action: 'forget' };
    return {
        prefix: input.prefix,
        route: input.route,
        changed:
            input.current === null ||
            !sameHops(input.current, input.prefix) ||
            keep?.action === 'forget',
        keep,
    };
}

/**
 * Why the stored default cannot sign this call, when a chain it completes to stands but none
 * of them signs it (a type that refuses the call, the flow's own cut); null when it signs, or
 * when nothing it completes to was judged at all.
 */
export function defaultBlockedReason(input: {
    readonly routes: readonly ResolvedRoute[];
    readonly stored: RoutePreference | null;
    readonly refuse?: ChooserInput['refuse'];
    readonly verb?: string;
    readonly labelOf: (account: PublicKeyHex) => string;
}): string | null {
    const stored = input.stored;
    if (!stored) return null;
    const judged = input.routes.filter(route => routeMatchesPreference(route, stored));
    const first = judged[0];
    if (!first) return null;
    const signs = (route: ResolvedRoute) =>
        route.block === null && (!input.refuse || input.refuse(route) === null);
    if (judged.some(signs)) return null;
    if (first.block) {
        return (
            proxyVerbReason(first, input.verb) ??
            signingRouteBlockReason(first.block, input.labelOf)
        );
    }
    return input.refuse?.(first) ?? null;
}

/**
 * How a kept default stands on Account details' read, judged without a call: `signs`; `blocked`
 * — its chain is there but does not sign now (busy, short, a type or a rule that refuses it, or
 * signing with another face, which depends on the call); `gone` — no chain starts with it, said
 * only of a whole read: the chains do not depend on the call, only their verdicts do; `no-key` —
 * the own key as the default, and that key is not on this phone; `unread` — nothing to judge on.
 * Account details tells, never removes: removal on a read is the plan's (`useAccountSigning`).
 */
export type DefaultStanding = 'none' | 'signs' | 'blocked' | 'gone' | 'no-key' | 'unread';

export function defaultStanding(input: {
    readonly stored: RoutePreference | null;
    /** The account's chains judged without a call; null while they are not read. */
    readonly read: {
        readonly routes: readonly ResolvedRoute[];
        /** Every chain was searched: a budget cut none short. */
        readonly whole: boolean;
    } | null;
    readonly admit?: ChooserInput['admit'];
    /** The own key as the default: whether that key is on this phone. */
    readonly ownKeyHere: boolean;
}): DefaultStanding {
    const stored = input.stored;
    if (!stored) return 'none';
    if (stored.prefix.length === 0 && !input.ownKeyHere) return 'no-key';
    const read = input.read;
    if (!read) return 'unread';
    if (
        read.routes.some(
            route => takes(route, input.admit) && routeMatchesPreference(route, stored)
        )
    )
        return 'signs';
    if (preferenceStanding(read.routes, stored) === 'gone') return read.whole ? 'gone' : 'unread';
    return 'blocked';
}

// ---- Account details: routes judged without a call ----

/** The stand-in call Account details judges an account's routes on: a remark does nothing. */
export const ACCOUNT_ROUTES_INTENT: TransactionMethod = {
    moduleName: 'System',
    callName: 'remark',
    args: { remark: '0x' },
};

/**
 * A chain refused only because the stand-in call is not what its proxy type allows: no call
 * is signed in Account details, so it counts — a filter at a wrapper call (a proxy or a
 * multisig the chain passes through) still blocks.
 */
export function admitsWithoutCall(route: ResolvedRoute): boolean {
    const block = route.block;
    if (block?.kind !== 'refused' || block.verdict.allowed) return false;
    if (block.verdict.reason !== 'filtered') return false;
    const at = block.verdict.at.split(' › ');
    return at[at.length - 1] === 'System.remark';
}

/** The routes and their tree from a plan, whichever way it answered; null when it carries none. */
export function chooserRoutesOf(result: RoutedPlanResult): {
    readonly routes: readonly ResolvedRoute[];
    readonly fold: FoldNode;
    /**
     * Every chain was searched. Of the refusals only "no route" says so — the search ran to its
     * end and found none; any other is never taken as whole.
     */
    readonly whole: boolean;
} | null {
    if (result.ok) {
        return {
            routes: result.plan.routes,
            fold: result.plan.fold,
            whole: !result.plan.truncated,
        };
    }
    const searched = result.refusal.kind === 'resolve' && result.refusal.refusal === 'no-route';
    return result.routes && result.fold
        ? { routes: result.routes, fold: result.fold, whole: searched }
        : null;
}
