/**
 * Every way this phone can sign for an account, judged before anything is signed (§7.1, §7.2).
 *
 * A route runs from the target account through live proxy relations and the multisig
 * definitions this phone holds, down to one of its own keys (in-app or Ledger) — up to four
 * hops, never through the same account twice. Each route is built into the exact calls it would
 * sign (`route-calls`), and those calls are judged as the runtime would judge them: filters,
 * the guards over every account that dispatches (§10.9), composition (§10.2), and who pays
 * each stage's fee (§10.1). Routes come back in one total order (§10.11); the default is the
 * remembered route when it still matches the chain and is allowed, else the first allowed.
 *
 * Pure: the chain is the snapshot it is handed, the calls are read by the encoder it is handed.
 * Whatever the snapshot did not read is refused, never assumed.
 */
import type { TransactionMethod } from '@/src/types/wallet';
import type { CallStructure, CallValue } from './subtensor-call-decoder';
import type { ProxyFilterTable, ProxyTypeFilter } from './proxy-filters';
import type { ProxyConstants } from './proxy-constants';
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import { judgeDispatch, type EvaluationContext, type Verdict } from './proxy-filter-evaluator';
import { resolveFeePayer, type FeePayer } from './fee-payer';
import { announcementsIn } from './call-dispatch';
import {
    envelopedStage,
    routeStages,
    verdictLayersOfCall,
    type ExistingStep,
    type RouteStage,
} from './route-calls';
import type { RouteHop, RouteMode, RoutePreference } from './route-preferences';
import {
    MAX_ROUTE_HOPS,
    verifiedSignatories,
    type MultisigDefinition,
    type RouteSnapshot,
} from './route-snapshot';

export type LeafKind = 'in-app' | 'ledger';

/** How one hop dispatches: at once, after a delay, or once enough signatories approve. */
export type HopMode = 'immediate' | 'announce' | 'collect';

export type RouteBlock =
    /** Two collecting multisigs in one route (§10.2). */
    | { readonly kind: 'collect-in-collect' }
    /**
     * A delayed proxy outside a collecting multisig: an announcement of a multisig call, whose
     * timepoint may shift before it matures (§10.2). The other way round — the multisig is the
     * announcing delegate — is signed.
     */
    | { readonly kind: 'announce-outside-collect' }
    /** Two delayed proxies in one route: an announcement of an announcement. */
    | { readonly kind: 'announce-twice' }
    /**
     * A veto or a run of an announcement through a delayed proxy: announced itself, it
     * would wait its own delay while the call it stops could run first.
     */
    | { readonly kind: 'veto-would-wait' }
    /** The shield wraps a whole signed transaction; it is never sent through a route. */
    | { readonly kind: 'shield-under-route' }
    /** The route's calls could not be built for this runtime. */
    | { readonly kind: 'unbuildable' }
    /** A stage the chain would refuse, or one whose dispatch was not fully read. */
    | { readonly kind: 'refused'; readonly stage: number; readonly verdict: Verdict }
    /** A stage whose fee payer could not be told from what was read. */
    | { readonly kind: 'payer-unknown'; readonly stage: number }
    /** The same call is already announced by that delegate against that real (§10.4). */
    | { readonly kind: 'already-announced'; readonly delegate: PublicKeyHex }
    /** The announcing delegate already holds `MaxPending` announcements. */
    | { readonly kind: 'too-many-announcements'; readonly delegate: PublicKeyHex };

export interface ResolvedStage extends RouteStage {
    readonly call: CallStructure;
    readonly fee: FeePayer;
}

export interface ResolvedRoute {
    /** The block of the snapshot it was judged on. */
    readonly blockHash: string;
    /** The target's own call, as the chain reads it. */
    readonly intent: CallStructure;
    /** `hops[0]` touches the target; empty when the target is itself a local key. */
    readonly hops: readonly RouteHop[];
    readonly leaf: PublicKeyHex;
    readonly leafKind: LeafKind;
    readonly modes: readonly HopMode[];
    /** Every account the route passes through, target first, leaf last. */
    readonly accounts: readonly PublicKeyHex[];
    /**
     * The announced call runs under the delayed relation's filter alone: the hops beyond it
     * limit only the announcement, not what it lets through (§3.3).
     */
    readonly announceBypass: boolean;
    /** Empty when the route could not be built. */
    readonly stages: readonly ResolvedStage[];
    /** Null when the route can be signed. */
    readonly block: RouteBlock | null;
}

export type ResolveRefusal =
    /** No filter table for this runtime: routed signing fails closed (§10.8). */
    | 'filters-unavailable'
    /** The table and the snapshot belong to different chains or runtimes. */
    | 'table-spec-mismatch'
    /** The snapshot was collected around another account. */
    | 'snapshot-mismatch'
    /** The intent itself does not encode for this runtime. */
    | 'intent-unreadable'
    /** The search hit its budget and found nothing; a route may exist it did not see. */
    | 'search-truncated'
    | 'no-route';

export type Resolution =
    | {
          readonly ok: true;
          /** In the total order of §10.11; blocked routes included. */
          readonly routes: readonly ResolvedRoute[];
          /** Index into `routes` of the route to offer first, or null when none can sign. */
          readonly defaultIndex: number | null;
          /** A budget was hit: some route may exist that is not listed. */
          readonly truncated: boolean;
      }
    | { readonly ok: false; readonly refusal: ResolveRefusal };

export interface ResolveInput {
    readonly target: string;
    /** What the target account should do. */
    readonly intent: TransactionMethod;
    readonly snapshot: RouteSnapshot;
    readonly table: ProxyFilterTable | null;
    readonly constants: Pick<ProxyConstants, 'maxSignatories' | 'maxPending' | 'maxProxies'>;
    /** Multisig definitions this phone holds, by multisig public key. */
    readonly multisigs: ReadonlyMap<PublicKeyHex, MultisigDefinition>;
    /** This phone's own keys. */
    readonly leaves: ReadonlyMap<PublicKeyHex, LeafKind>;
    readonly preference: RoutePreference | null;
    /** The encoder and structural reader: a method as the chain would read it. */
    readonly read: (method: TransactionMethod) => CallStructure;
    readonly hashOf: (method: TransactionMethod) => string;
    /** A hotkey's owning coldkey (null: none); only asked for the coldkey-pays calls. */
    readonly hotkeyOwner?: (hotkey: PublicKeyHex) => PublicKeyHex | null | undefined;
    readonly maxHops?: number;
    /** How many signable routes are looked for at most. */
    readonly maxRoutes?: number;
    /** A step already on chain the route acts on, instead of starting one (`routeStages`). */
    readonly existing?: ExistingStep;
}

const DEFAULT_MAX_ROUTES = 64;
/** Routes built and judged at most, signable or not. */
const MAX_JUDGED = 256;
/** Paths walked at most, whether or not they end at a local key. */
const MAX_PATHS = 4096;

export interface RouteEdge {
    readonly hop: RouteHop;
    readonly next: PublicKeyHex;
    readonly mode: HopMode;
}

/** Each relation as a hop, one per (delegate, type) with its shortest delay — what `find_proxy` uses. */
function proxyEdges(account: PublicKeyHex, snapshot: RouteSnapshot): RouteEdge[] {
    const shortest = new Map<string, { delegate: PublicKeyHex; type: string; delay: number }>();
    for (const relation of snapshot.proxies.get(account)?.relations ?? []) {
        const id = `${relation.delegate}:${relation.proxyType}`;
        const known = shortest.get(id);
        if (!known || relation.delay < known.delay) {
            shortest.set(id, {
                delegate: relation.delegate,
                type: relation.proxyType,
                delay: relation.delay,
            });
        }
    }
    return [...shortest.values()].map(entry => ({
        hop: {
            kind: 'proxy',
            real: account,
            delegate: entry.delegate,
            proxyType: entry.type,
            delay: entry.delay,
        },
        next: entry.delegate,
        mode: entry.delay > 0 ? 'announce' : 'immediate',
    }));
}

/** A held definition's signatories as hops — only when it derives to this very account. */
function multisigEdges(
    account: PublicKeyHex,
    multisigs: ReadonlyMap<PublicKeyHex, MultisigDefinition>,
    snapshot: RouteSnapshot
): RouteEdge[] {
    // Only a definition the snapshot walked: its signatories were read, nobody else's.
    if (!snapshot.multisigs.has(account)) return [];
    const definition = multisigs.get(account);
    const signatories = verifiedSignatories(account, definition);
    if (!definition || !signatories) return [];
    const mode: HopMode = definition.threshold === 1 ? 'immediate' : 'collect';
    return signatories.map(signatory => ({
        hop: { kind: 'multisig', multisig: account, signatory },
        next: signatory,
        mode,
    }));
}

/** Every relation and membership leaving an account, as the search walks them (the fold's input). */
export function routeEdgesOf(
    account: PublicKeyHex,
    snapshot: RouteSnapshot,
    multisigs: ReadonlyMap<PublicKeyHex, MultisigDefinition>
): RouteEdge[] {
    return [...multisigEdges(account, multisigs, snapshot), ...proxyEdges(account, snapshot)];
}

/** The announcement calls that must never wait a delay of their own. */
const WAIT_SENSITIVE = new Set(['proxy_announced', 'remove_announcement', 'reject_announcement']);

/**
 * §10.2: which mode combinations v1 signs. `modes[0]` is the hop at the target, so an
 * announce inner to the collect (a lower index) is a multisig announcing as a delegate — signed;
 * an announce outer to it would announce a multisig call — refused. Two collecting multisigs
 * share a route only to act on an operation already open: the first collect
 * is the step's own multisig and the second opens the operation that approves or cancels it —
 * never more than two, and never to initiate a new operation (no timepoint to bind yet).
 */
function compositionBlock(
    path: Pick<Path, 'hops' | 'modes'>,
    existing: ExistingStep | undefined
): RouteBlock | null {
    const { modes } = path;
    const collects = modes.filter(mode => mode === 'collect').length;
    const announces = modes.filter(mode => mode === 'announce').length;
    if (collects > 1) {
        const first = path.hops[modes.indexOf('collect')];
        const opensStep =
            collects === 2 &&
            (existing?.kind === 'multisig-approve' || existing?.kind === 'multisig-cancel') &&
            first?.kind === 'multisig' &&
            publicKeyOf(first.multisig) === publicKeyOf(existing.multisig);
        if (!opensStep) return { kind: 'collect-in-collect' };
    }
    if (announces > 1) return { kind: 'announce-twice' };
    if (collects > 0 && announces > 0 && modes.indexOf('announce') > modes.indexOf('collect')) {
        return { kind: 'announce-outside-collect' };
    }
    return null;
}

function touchesShield(call: CallStructure): boolean {
    if (call.pallet === 'MevShield') return true;
    const visit = (value: CallValue): boolean => {
        switch (value.kind) {
            case 'call':
                return touchesShield(value.call);
            case 'list':
                return value.items.some(visit);
            case 'some':
                return visit(value.value);
            case 'variant':
                return value.value !== null && visit(value.value);
            case 'struct':
                return Object.values(value.fields).some(visit);
            default:
                return false;
        }
    };
    return call.args.some(arg => visit(arg.value));
}

/** §10.11's ranking of how much a proxy type can do: narrowest first. */
const NARROW = new Set([
    'Staking',
    'Registration',
    'Transfer',
    'SmallTransfer',
    'ChildKeys',
    'SwapHotkey',
    'RootClaim',
    'BasketTrading',
    'SudoUncheckedSetCode',
]);
const CLASS_ORDER: readonly (readonly string[])[] = [
    ['Owner', 'SubnetLeaseBeneficiary'],
    ['NonFungible'],
    ['NonTransfer'],
    ['NonCritical'],
];
const UNKNOWN_CLASS = CLASS_ORDER.length + 1;
const ANY_CLASS = UNKNOWN_CLASS + 1;
const DEPRECATED_CLASS = ANY_CLASS + 1;

function typeClass(type: ProxyTypeFilter | undefined): number {
    if (!type) return UNKNOWN_CLASS;
    if (type.deprecated) return DEPRECATED_CLASS;
    if (type.name === 'Any') return ANY_CLASS;
    if (NARROW.has(type.name)) return 0;
    const at = CLASS_ORDER.findIndex(names => names.includes(type.name));
    return at >= 0 ? at + 1 : UNKNOWN_CLASS;
}

const typeOf = (hop: RouteHop, table: ProxyFilterTable) =>
    hop.kind === 'proxy'
        ? table.types.find(candidate => candidate.name === hop.proxyType)
        : undefined;

/** One hop's place in the order: a multisig before a proxy, then the narrower class. */
function hopRank(hop: RouteHop, table: ProxyFilterTable): readonly number[] {
    return hop.kind === 'multisig' ? [0, 0] : [1, typeClass(typeOf(hop, table))];
}

const MODE_ORDER: Record<HopMode, number> = { immediate: 0, announce: 1, collect: 2 };

/** A route's modes, worst first: a collect that also announces ranks after a plain collect. */
function modeRank(modes: readonly HopMode[]): readonly number[] {
    return modes.map(mode => MODE_ORDER[mode]).sort((a, b) => b - a);
}

function compareLists(a: readonly number[], b: readonly number[]): number {
    for (let at = 0; at < Math.min(a.length, b.length); at++) {
        if (a[at] !== b[at]) return a[at] - b[at];
    }
    return a.length - b.length;
}

const hopKey = (hop: RouteHop) => (hop.kind === 'proxy' ? hop.delegate : hop.signatory);

type Ranked = Pick<ResolvedRoute, 'hops' | 'modes'>;

/** §10.11: fewer hops, narrower first differing hop, gentler mode, then the keys themselves. */
function compareRoutes(a: Ranked, b: Ranked, table: ProxyFilterTable): number {
    if (a.hops.length !== b.hops.length) return a.hops.length - b.hops.length;
    for (let at = 0; at < a.hops.length; at++) {
        const order = compareLists(hopRank(a.hops[at], table), hopRank(b.hops[at], table));
        if (order !== 0) return order;
    }
    const modes = compareLists(modeRank(a.modes), modeRank(b.modes));
    if (modes !== 0) return modes;
    for (let at = 0; at < a.hops.length; at++) {
        const keyA = hopKey(a.hops[at]);
        const keyB = hopKey(b.hops[at]);
        if (keyA !== keyB) return keyA < keyB ? -1 : 1;
    }
    // One class, one mode, one account: the type's own index keeps the order total.
    const indexes = (route: Ranked) =>
        route.hops.map(hop => typeOf(hop, table)?.index ?? Number.MAX_SAFE_INTEGER);
    return compareLists(indexes(a), indexes(b));
}

/**
 * Prefix-hop equality ignores delay: the chain itself dispatches a (delegate, type) pair by
 * its shortest-delay relation (`find_proxy`), so a relation re-added with another delay is the
 * same step of a route, never a different one.
 */
function sameHop(a: RouteHop, b: RouteHop): boolean {
    if (a.kind === 'proxy' && b.kind === 'proxy') {
        return a.real === b.real && a.delegate === b.delegate && a.proxyType === b.proxyType;
    }
    if (a.kind === 'multisig' && b.kind === 'multisig') {
        return a.multisig === b.multisig && a.signatory === b.signatory;
    }
    return false;
}

/** The preference a live route is remembered as: its hops, with the face it signs now. */
export function routePreferenceOf(route: ResolvedRoute): RoutePreference {
    return {
        v: 2,
        prefix: route.hops,
        mode: routeModeOf(route),
        payer: route.stages[0]?.fee.payer ?? null,
        updatedAt: Date.now(),
    };
}

/** How a whole route runs — the one word the UI leads with. */
export function routeModeOf(route: Pick<ResolvedRoute, 'hops' | 'modes'>): RouteMode {
    if (route.hops.length === 0) return 'own-key';
    if (route.modes.includes('collect')) return 'collect';
    if (route.modes.includes('announce')) return 'announce';
    return 'immediate';
}

/** Who pays the signed transaction's fee on this route, or null when it is not known. */
function payerOf(route: ResolvedRoute): PublicKeyHex | null {
    return route.stages[0]?.fee.payer ?? null;
}

/** Whether a route begins with the preference's prefix (delay ignored, §12.3.4). */
function matchesPrefix(route: ResolvedRoute, preference: RoutePreference): boolean {
    return (
        preference.prefix.length <= route.hops.length &&
        preference.prefix.every((hop, at) => sameHop(route.hops[at], hop))
    );
}

/**
 * The prefix, completed, must keep the face the default was set with: its mode and its fee
 * payer. A v1-migrated preference recorded no face and matches by prefix alone.
 */
function matchesPreference(route: ResolvedRoute, preference: RoutePreference): boolean {
    if (!matchesPrefix(route, preference)) return false;
    if (preference.mode !== undefined && routeModeOf(route) !== preference.mode) return false;
    if (preference.payer !== undefined && payerOf(route) !== preference.payer) return false;
    return true;
}

/** Whether a judged chain completes the stored default with the face it was set with. */
export function routeMatchesPreference(route: ResolvedRoute, preference: RoutePreference): boolean {
    return matchesPreference(route, preference);
}

export type PreferenceStanding = 'kept' | 'changed' | 'gone';

/**
 * What a read says of a set default: 'kept' while a live chain completes it with the face it
 * was set with; 'changed' when live chains start with the prefix but none keeps the face;
 * 'gone' when no judged chain starts with the prefix at all. A prefix matched only by chains
 * blocked for THIS call stays 'kept': intent rules override the default, they never kill it
 * — a Staking default is not deleted because a transfer was planned through it.
 */
export function preferenceStanding(
    routes: readonly ResolvedRoute[],
    preference: RoutePreference
): PreferenceStanding {
    const judged = routes.filter(route => matchesPrefix(route, preference));
    if (judged.length === 0) return 'gone';
    const live = judged.filter(route => route.block === null);
    if (live.length === 0) return 'kept';
    return live.some(route => matchesPreference(route, preference)) ? 'kept' : 'changed';
}

interface Path {
    readonly hops: readonly RouteHop[];
    readonly modes: readonly HopMode[];
    readonly accounts: readonly PublicKeyHex[];
}

interface Judging {
    readonly input: ResolveInput;
    readonly multisigs: ReadonlyMap<PublicKeyHex, MultisigDefinition>;
    readonly intentCall: CallStructure;
    readonly ctx: EvaluationContext;
}

function judgeRoute(path: Path, leafKind: LeafKind, judging: Judging): ResolvedRoute {
    const { input, intentCall, ctx } = judging;
    const snapshot = input.snapshot;
    const leaf = path.accounts[path.accounts.length - 1];
    const announceAt = path.modes.indexOf('announce');
    const base = {
        blockHash: snapshot.blockHash,
        intent: intentCall,
        hops: path.hops,
        leaf,
        leafKind,
        modes: path.modes,
        accounts: path.accounts,
        announceBypass: announceAt >= 0 && announceAt < path.hops.length - 1,
    };
    const blocked = (block: RouteBlock, stages: readonly ResolvedStage[] = []): ResolvedRoute => ({
        ...base,
        stages,
        block,
    });

    const composition = compositionBlock(path, input.existing);
    if (composition) return blocked(composition);
    if (
        path.modes.includes('announce') &&
        intentCall.pallet === 'Proxy' &&
        WAIT_SENSITIVE.has(intentCall.call)
    ) {
        return blocked({ kind: 'veto-would-wait' });
    }
    if (path.hops.length > 0 && touchesShield(intentCall)) {
        return blocked({ kind: 'shield-under-route' });
    }

    let stages: ResolvedStage[];
    try {
        const intentLayers = verdictLayersOfCall(
            intentCall,
            input.existing?.kind === 'multisig-execute'
        );
        stages = routeStages({
            intent: input.intent,
            ...(intentLayers ? { intentLayers } : {}),
            hops: path.hops,
            leaf,
            multisigs: judging.multisigs,
            hashOf: input.hashOf,
            ...(input.existing ? { existing: input.existing } : {}),
        }).map(stage => {
            const call = input.read(stage.method);
            const fee = resolveFeePayer(call, stage.signer, {
                consents: (real, delegate) => snapshot.consents.get(`${real}:${delegate}`),
                hotkeyOwner: input.hotkeyOwner,
            });
            return { ...stage, call, fee };
        });
    } catch {
        return blocked({ kind: 'unbuildable' });
    }

    // A future route-owned announcement is assumed mature only in its execute stage.
    // Existing operations use their own hash-verified, snapshot-backed facts instead.
    const announced = stages.find(stage => stage.announcement)?.announcement;
    // One fact for the whole route: the announcement runs once, wherever it is executed.
    const existingFact = announcedFactOf(input);
    const stageContext = (stage: ResolvedStage): EvaluationContext => {
        if (existingFact) return { ...ctx, announcedAndMature: existingFact };
        if (stage.kind !== 'execute-announced' || !announced) {
            return { ...ctx, announcedAndMature: undefined };
        }
        let spent = false;
        return {
            ...ctx,
            announcedAndMature: (real, delegate) => {
                if (spent || real !== announced.real || delegate !== announced.delegate) {
                    return false;
                }
                spent = true;
                return true;
            },
        };
    };
    for (let at = 0; at < stages.length; at++) {
        const verdict = judgeDispatch(stages[at].call, stages[at].signer, stageContext(stages[at]));
        if (!verdict.allowed) return blocked({ kind: 'refused', stage: at, verdict }, stages);
        if (stages[at].fee.payer === null)
            return blocked({ kind: 'payer-unknown', stage: at }, stages);
        // The route's own announcement and every one its call makes inside: each by
        // the delegate that dispatches it, a multisig or the proxy a multisig acts through.
        const own = stages[at].announcement;
        const made = [
            ...(own ? [own] : []),
            ...announcementsIn(stages[at].call, stages[at].signer, {
                maxSignatories: input.constants.maxSignatories,
            }),
        ].filter(
            (entry, index, all) =>
                all.findIndex(
                    other =>
                        other.delegate === entry.delegate &&
                        other.real === entry.real &&
                        other.callHash.toLowerCase() === entry.callHash.toLowerCase()
                ) === index
        );
        // Each delegate's list grows by every one made here, before the next is judged.
        const madeBy = new Map<PublicKeyHex, number>();
        for (const announcement of made) {
            const pending = snapshot.announcements.get(announcement.delegate);
            const before = madeBy.get(announcement.delegate) ?? 0;
            madeBy.set(announcement.delegate, before + 1);
            if (!pending) {
                const verdict: Verdict = {
                    allowed: false,
                    reason: 'state-unknown',
                    at: 'Proxy.announce',
                };
                return blocked({ kind: 'refused', stage: at, verdict }, stages);
            }
            const duplicate = pending.announcements.some(
                entry =>
                    entry.real === announcement.real &&
                    entry.callHash.toLowerCase() === announcement.callHash.toLowerCase()
            );
            if (duplicate) {
                return blocked(
                    { kind: 'already-announced', delegate: announcement.delegate },
                    stages
                );
            }
            if (pending.announcements.length + before >= input.constants.maxPending) {
                return blocked(
                    { kind: 'too-many-announcements', delegate: announcement.delegate },
                    stages
                );
            }
        }
    }
    return { ...base, stages, block: null };
}

/**
 * An announcement already on chain (`existing: announced`) counts as made and mature once it is
 * there and has waited its delay, counted on the pinned block — for the call of its own hash,
 * once, in whichever stage carries its `proxy_announced` (the intent itself, signed by the
 * account in view). Undefined when the request names none.
 */
function announcedFactOf(input: ResolveInput): EvaluationContext['announcedAndMature'] {
    if (input.existing?.kind === 'multisig-execute') {
        // The existing operation binds these bytes. Its nested announcements must each
        // prove their own real/delegate/inner hash and maturity on this same snapshot.
        if (input.hashOf(input.intent).toLowerCase() !== input.existing.callHash.toLowerCase())
            return undefined;
        const spent = new Set<string>();
        return (real, delegate, call, delay) => {
            if (!call.callHash) return false;
            const hash = call.callHash.toLowerCase();
            const identity = `${real}:${delegate}:${hash}`;
            if (spent.has(identity)) return false;
            const mature = input.snapshot.announcements
                .get(delegate)
                ?.announcements.some(
                    entry =>
                        entry.real === real &&
                        entry.callHash.toLowerCase() === hash &&
                        input.snapshot.blockNumber - entry.height >= delay
                );
            if (!mature) return false;
            spent.add(identity);
            return true;
        };
    }
    const existing = input.existing?.kind === 'announced' ? input.existing : null;
    if (!existing) return undefined;
    const { snapshot } = input;
    let spent = false;
    return (real, delegate, _call, delay) => {
        if (
            spent ||
            real !== publicKeyOf(existing.real) ||
            delegate !== publicKeyOf(existing.delegate)
        ) {
            return false;
        }
        const found = snapshot.announcements
            .get(delegate)
            ?.announcements.find(
                entry =>
                    entry.real === real &&
                    entry.callHash.toLowerCase() === existing.callHash.toLowerCase()
            );
        if (!found || snapshot.blockNumber - found.height < delay) return false;
        spent = true;
        return true;
    };
}

/** What every stage of a snapshot's routes is judged against. */
function evaluationContextOf(input: ResolveInput, table: ProxyFilterTable): EvaluationContext {
    const snapshot = input.snapshot;
    return {
        table,
        proxies: snapshot.proxies,
        safeMode: snapshot.guards.safeModeUntil !== null,
        maxSignatories: input.constants.maxSignatories,
        maxProxies: input.constants.maxProxies,
        coldkeySwap: account => snapshot.guards.coldkeySwap.get(account),
        announcementExists: (delegate, real, callHash) => {
            const pending = snapshot.announcements.get(delegate);
            if (!pending) return undefined;
            return pending.announcements.some(
                entry => entry.real === real && entry.callHash.toLowerCase() === callHash
            );
        },
    };
}

/**
 * The way out of a drained-real consent. A route whose first stage a consenting real pays
 * for (a top-level `proxy`), sent instead inside the one-item envelope its own leaf pays for —
 * built and judged again like any stage, on the same snapshot and inputs `route` was resolved
 * with. Null when the first stage is not such a redirected `proxy`; else the route enveloped,
 * blocked when the envelope does not pass.
 */
export function leafPaysRoute(route: ResolvedRoute, input: ResolveInput): ResolvedRoute | null {
    const first = route.stages[0];
    if (route.block !== null || !first || !input.table) return null;
    if (first.method.moduleName !== 'Proxy' || first.method.callName !== 'proxy') return null;
    // A top-level `proxy` paid by anyone but its signer is paid by a consenting real.
    if (first.fee.payer === null || first.fee.payer === publicKeyOf(first.signer)) return null;
    const stage = envelopedStage(first);
    const blocked = (block: RouteBlock, stages: readonly ResolvedStage[]): ResolvedRoute => ({
        ...route,
        stages,
        block,
    });
    let call: CallStructure;
    try {
        call = input.read(stage.method);
    } catch {
        return blocked({ kind: 'unbuildable' }, []);
    }
    const fee = resolveFeePayer(call, stage.signer, {
        consents: (real, delegate) => input.snapshot.consents.get(`${real}:${delegate}`),
        hotkeyOwner: input.hotkeyOwner,
    });
    const stages: ResolvedStage[] = [{ ...stage, call, fee }, ...route.stages.slice(1)];
    const verdict = judgeDispatch(call, stage.signer, {
        ...evaluationContextOf(input, input.table),
        // The envelope carries the same call: an announcement executed counts as it did.
        announcedAndMature: announcedFactOf(input),
    });
    if (!verdict.allowed) return blocked({ kind: 'refused', stage: 0, verdict }, stages);
    if (fee.payer === null) return blocked({ kind: 'payer-unknown', stage: 0 }, stages);
    return { ...route, stages, block: null };
}

const keyed = <T>(entries: ReadonlyMap<string, T>) =>
    new Map([...entries].map(([account, value]) => [publicKeyOf(account), value]));

export function resolveRoutes(input: ResolveInput): Resolution {
    const { table, snapshot } = input;
    if (!table) return { ok: false, refusal: 'filters-unavailable' };
    if (
        table.specVersion !== snapshot.specVersion ||
        table.genesisHash.toLowerCase() !== snapshot.genesisHash.toLowerCase()
    ) {
        return { ok: false, refusal: 'table-spec-mismatch' };
    }
    const target = publicKeyOf(input.target);
    if (snapshot.target !== target) return { ok: false, refusal: 'snapshot-mismatch' };

    let intentCall: CallStructure;
    try {
        intentCall = input.read(input.intent);
    } catch {
        return { ok: false, refusal: 'intent-unreadable' };
    }

    const whole = (value: number | undefined, fallback: number) =>
        value !== undefined && Number.isInteger(value) && value >= 0 ? value : fallback;
    const maxHops = Math.min(
        whole(input.maxHops, MAX_ROUTE_HOPS),
        snapshot.maxHops,
        MAX_ROUTE_HOPS
    );
    const maxRoutes = whole(input.maxRoutes, DEFAULT_MAX_ROUTES);
    const leaves = keyed(input.leaves);
    const multisigs = keyed(input.multisigs);
    const judging: Judging = {
        input,
        multisigs,
        intentCall,
        ctx: evaluationContextOf(input, table),
    };

    // Breadth first, each level in the order routes are ranked: when a budget stops the search,
    // the routes kept are the shortest and, among those, the first in §10.11's order.
    const routes: ResolvedRoute[] = [];
    let truncated = snapshot.truncated;
    let walked = 0;
    let signable = 0;
    let level: Path[] = [{ hops: [], modes: [], accounts: [target] }];
    search: while (level.length > 0) {
        const next: Path[] = [];
        level.sort((a, b) => compareRoutes(a, b, table));
        for (const path of level) {
            if (walked++ >= MAX_PATHS || signable >= maxRoutes || routes.length >= MAX_JUDGED) {
                truncated = true;
                break search;
            }
            const here = path.accounts[path.accounts.length - 1];
            const leafKind = leaves.get(here);
            if (leafKind) {
                const route = judgeRoute(path, leafKind, judging);
                routes.push(route);
                if (route.block === null) signable += 1;
            }
            if (path.hops.length >= maxHops) continue;
            for (const edge of [
                ...multisigEdges(here, multisigs, snapshot),
                ...proxyEdges(here, snapshot),
            ]) {
                if (path.accounts.includes(edge.next)) continue;
                if (next.length >= MAX_PATHS) {
                    truncated = true;
                    break;
                }
                next.push({
                    hops: [...path.hops, edge.hop],
                    modes: [...path.modes, edge.mode],
                    accounts: [...path.accounts, edge.next],
                });
            }
        }
        level = next;
    }

    if (routes.length === 0) {
        return { ok: false, refusal: truncated ? 'search-truncated' : 'no-route' };
    }
    routes.sort((a, b) => compareRoutes(a, b, table));

    const preference = input.preference;
    const preferred = preference
        ? routes.findIndex(route => route.block === null && matchesPreference(route, preference))
        : -1;
    const first = routes.findIndex(route => route.block === null);
    return {
        ok: true,
        routes,
        defaultIndex: preferred >= 0 ? preferred : first >= 0 ? first : null,
        truncated,
    };
}
