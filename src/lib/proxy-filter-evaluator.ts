/**
 * Whether the chain would let a call through, judged the way the runtime judges it — before
 * anything is signed. Pure: it reads only the call, the runtime's own filter table and a pinned
 * snapshot of relations.
 *
 * What it mirrors (subtensor release-478 to v482; live spec 482):
 * - `do_proxy` (pallets/proxy/src/lib.rs, 1124-1179): the real's origin carries every filter of
 *   the proxy chain that led to it, then its own hop's — three special arms first, the type's
 *   filter otherwise — and every dispatch under it is checked against all of them.
 * - the utility fork (pallets/utility/src/lib.rs): batch, batch_all and force_batch dispatch each
 *   item under the same origin, batch_all adding a filter against any further batch_all
 *   (337-346) that travels on with the origin; as_derivative keeps the filters under a derived
 *   caller; dispatch_as / with_weight / dispatch_as_fallible are Root-only.
 * - multisig (frame/multisig): the call runs on a fresh `Signed(multisig)` origin — the chain of
 *   filters stops there — after the pallet's own argument checks.
 * - `proxy_announced` runs under the executor's origin plus the announced relation's filter —
 *   none of the hops that announced it (§3.3 of the design).
 * - `BaseCallFilter = InsideBoth<SafeMode, NoNestingCallFilter>` (runtime/src/lib.rs 276-302,
 *   439-455) on every signed dispatch.
 * - the proxy pallet's own checks on the relations its calls name (announce, add/remove_proxy,
 *   set_real_pays_fee, kill_pure).
 * - `CheckColdkeySwap`, a dispatch extension: at every dispatch, an origin under an announced
 *   coldkey swap or the root lock may make only the swap's own calls and the shield's (the lock
 *   not clearing or releasing); under a disputed one, none.
 *
 * Within one transaction the state moves on: a batch item sees the relations and the coldkey
 * swap the items before it left, as the chain dispatches them in order.
 *
 * The rules written here — the safe-mode whitelist, the coldkey-swap allow-list, the nesting
 * and hidden-dispatch lists, the pallets' own checks, `is_superset` — were read from specs 478
 * to 482 and are applied on every runtime: should a later one change them, the chain's own
 * refusal says so after submission, as for any signature (2026-10-15). The filter table
 * itself always comes from the runtime.
 *
 * What it does not judge: whether a call outside these pallets succeeds once dispatched
 * (balances, a pallet's own `ensure_root`, the subtensor dispatch extensions that gate single
 * calls — weights, rate limits, delegate take, serving endpoints, EVM key association): that is
 * the call's outcome, reported by the chain, as for any signature. A call it cannot see into —
 * one carrying a call it does not unwrap, a
 * call that dispatches a stored or contract-made call later, or any Sudo call — is refused,
 * never passed.
 */
import { allowedDuringColdkeySwap, type ColdkeySwapState } from './chain-guards';
import type { CallStructure } from './subtensor-call-decoder';
import {
    accountOf,
    argOf,
    innerCall,
    derivativeAccount,
    intOf,
    isBatch,
    unwrapDispatch,
} from './call-dispatch';
import type { ProxyFilterTable, ProxyTypeFilter } from './proxy-filters';
import type { AccountProxies, ProxyRelation, PublicKeyHex } from './proxy-relations';
import { derivePureAddress } from './wallet-recovery';
import { publicKeyOf } from './proxy-relations';

export type DenyReason =
    /** The type's filter (or an inherited one) does not allow the call. */
    | 'filtered'
    /** A deprecated proxy type allows nothing. */
    | 'deprecated-type'
    /** The origin is not a delegate of that real (of that type). */
    | 'not-a-proxy'
    /** A delayed relation used directly, or an announcement not yet mature. */
    | 'unannounced'
    /** A proxy may grant or remove only types it holds itself. */
    | 'superset'
    /** `remove_proxies`, `kill_pure` and enabling fee consent need an `Any` proxy. */
    | 'any-only'
    /** A batch inside a batch, or a batch_all anywhere under a batch_all. */
    | 'nested-batch'
    /** Safe mode lets only its whitelist through. */
    | 'safe-mode'
    /** A call only Root or the sudo key may make. */
    | 'root-only'
    /** Arguments the pallet itself rejects (signatory order, a self-proxy, a duplicate). */
    | 'invalid-call'
    /** A relation or guard the check needs was not read at the pinned block. */
    | 'state-unknown'
    /** The dispatching account is under a coldkey swap that refuses this call. */
    | 'coldkey-swap'
    /** The table and the call disagree on what a call is, or a call this reader cannot open. */
    | 'unknown-call'
    | 'unknown-argument'
    /** A relation of a proxy type this runtime's table does not list. */
    | 'unknown-type'
    | 'too-deep';

export type Verdict =
    | { readonly allowed: true }
    | {
          readonly allowed: false;
          readonly reason: DenyReason;
          readonly at: string;
          /** An amount refused by a type's strict limit (SmallTransfer): the limit, in rao. */
          readonly limit?: bigint;
          /** The limit's unit, from the argument it bounds: alpha for stake, else TAO. */
          readonly limitUnit?: 'tao' | 'alpha';
          /** The account a runtime guard refused (a coldkey swap): the dispatch's own origin. */
          readonly origin?: PublicKeyHex;
      };

export interface EvaluationContext {
    readonly table: ProxyFilterTable;
    /**
     * Each real's proxy list from one pinned block, in storage order (sorted by delegate, type,
     * delay); an account read with no relations maps to an empty list, one not read is absent.
     */
    readonly proxies: ReadonlyMap<PublicKeyHex, AccountProxies>;
    /** Safe mode is on at that block (`SafeMode.EnteredUntil`). */
    readonly safeMode: boolean;
    /** `Multisig::MaxSignatories` of this runtime. */
    readonly maxSignatories: number;
    /** `Proxy::MaxProxies` of this runtime. */
    readonly maxProxies: number;
    /** Each account's coldkey swap at that block; undefined when it was not read. */
    readonly coldkeySwap: (account: PublicKeyHex) => ColdkeySwapState | undefined;
    /**
     * Whether `delegate` announced exactly `call` against `real` and the announcement has waited
     * `delay` blocks. A route being planned passes `() => true` — it is about to announce; a call
     * someone else built passes a check of the call's own hash against the chain. Absent: an
     * announced call is refused.
     */
    readonly announcedAndMature?: (
        real: PublicKeyHex,
        delegate: PublicKeyHex,
        call: CallStructure,
        delay: number
    ) => boolean;
    /**
     * Whether `delegate` has an announcement of `callHash` against `real` at the pinned block;
     * undefined when its announcements were not read. Asked by `remove_announcement` and
     * `reject_announcement`, which fail with `NotFound` on none (lib.rs 494-524).
     */
    readonly announcementExists?: (
        delegate: PublicKeyHex,
        real: PublicKeyHex,
        callHash: string
    ) => boolean | undefined;
}

/** One filter an origin carries: a proxy type's, or batch_all's ban on another batch_all. */
type Level =
    { readonly kind: 'type'; readonly type: ProxyTypeFilter } | { readonly kind: 'no-batch-all' };

const NO_BATCH_ALL: Level = { kind: 'no-batch-all' };

/** The state one transaction has moved so far: relations and swaps its earlier calls changed. */
interface Working {
    readonly proxies: Map<PublicKeyHex, AccountProxies>;
    readonly swaps: Map<PublicKeyHex, ColdkeySwapState>;
}

const copyOf = (working: Working): Working => ({
    proxies: new Map(working.proxies),
    swaps: new Map(working.swaps),
});

/** Whether two states are the same, relation for relation and swap for swap. */
function sameState(a: Working, b: Working): boolean {
    const relations = (state: Working) =>
        JSON.stringify(
            [...state.proxies].map(([account, list]) => [account, list.relations]).sort()
        );
    const swaps = (state: Working) => JSON.stringify([...state.swaps].sort());
    return relations(a) === relations(b) && swaps(a) === swaps(b);
}

/** How deep wrapped calls are followed; deeper is refused, as the decoder refuses it. */
const MAX_DEPTH = 32;

const ALLOWED: Verdict = { allowed: true };
const deny = (reason: DenyReason, at: string): Verdict => ({ allowed: false, reason, at });

/** `SafeModeWhitelistedCalls` (runtime/src/lib.rs 439-455). */
function safeModeAllows(call: CallStructure): boolean {
    if (['Sudo', 'Multisig', 'System', 'SafeMode', 'Timestamp'].includes(call.pallet)) return true;
    if (call.pallet === 'SubtensorModule') return ['set_weights', 'serve_axon'].includes(call.call);
    return call.pallet === 'Commitments' && call.call === 'set_commitment';
}

/** `NoNestingCallFilter` (runtime/src/lib.rs 276-296): no batch item may itself be a batch. */
function nestsBatch(call: CallStructure): boolean {
    if (!isBatch(call)) return false;
    const calls = argOf(call, 'calls');
    return (
        calls?.kind === 'list' &&
        calls.items.some(item => item.kind === 'call' && isBatch(item.call))
    );
}

/**
 * `is_superset` (runtime/src/proxy_filters/mod.rs 170-200) as of spec 482; the runtime API does
 * not state it.
 */
const NON_TRANSFER_HOLDS = new Set([
    'Owner',
    'Senate',
    'NonFungible',
    'Triumvirate',
    'Governance',
    'Staking',
    'Registration',
    'RootWeights',
    'ChildKeys',
    'SwapHotkey',
    'SubnetLeaseBeneficiary',
    'RootClaim',
    'Validate',
    'Weights',
]);
export function isSuperset(holder: string, other: string): boolean {
    if (holder === other || holder === 'Any') return true;
    if (other === 'Any') return false;
    if (holder === 'NonTransfer') return NON_TRANSFER_HOLDS.has(other);
    return (
        (holder === 'Transfer' && other === 'SmallTransfer') ||
        (holder === 'Validate' && other === 'Weights')
    );
}

/**
 * Whether one proxy type's own filter allows a call (no special arms, no inheritance). A call
 * listed by several of the type's groups passes when any of them allows it, as the runtime ORs
 * the groups (support/macros call_filter_group.rs 137).
 */
export function typeAllows(type: ProxyTypeFilter, call: CallStructure): Verdict {
    const at = `${call.pallet}.${call.call}`;
    if (type.deprecated) return deny('deprecated-type', call.call);
    if (type.mode.kind === 'allow-all') return ALLOWED;
    const entries = type.mode.calls.filter(
        candidate =>
            candidate.palletIndex === call.palletIndex && candidate.callIndex === call.callIndex
    );
    if (entries.length === 0) return deny('filtered', at);
    let refusal: Verdict | null = null;
    for (const entry of entries) {
        const verdict = entryAllows(entry, call);
        if (verdict.allowed) return verdict;
        refusal ??= verdict;
    }
    return refusal!;
}

/**
 * The strictest amount limit these proxy types put on this very call — SmallTransfer's
 * "strictly below" — or null when none does. A type that also lets the call through a group
 * without a limit puts none on it (the runtime ORs the groups).
 */
export function strictAmountLimit(
    table: ProxyFilterTable,
    typeNames: readonly string[],
    call: CallStructure
): bigint | null {
    let strictest: bigint | null = null;
    for (const name of typeNames) {
        const type = table.types.find(candidate => candidate.name === name);
        if (!type || type.mode.kind !== 'allow') continue;
        const entries = type.mode.calls.filter(
            entry => entry.palletIndex === call.palletIndex && entry.callIndex === call.callIndex
        );
        if (entries.length === 0) continue;
        if (entries.some(entry => entry.constraint?.kind !== 'param-less-than')) continue;
        for (const entry of entries) {
            const limit = (entry.constraint as { readonly limit: bigint }).limit;
            if (strictest === null || limit < strictest) strictest = limit;
        }
    }
    return strictest;
}

function entryAllows(
    entry: Extract<ProxyTypeFilter['mode'], { kind: 'allow' }>['calls'][number],
    call: CallStructure
): Verdict {
    if (entry.pallet !== call.pallet || entry.call !== call.call) {
        return deny('unknown-call', `${call.pallet}.${call.call}`);
    }
    const constraint = entry.constraint;
    if (!constraint) return ALLOWED;
    const value = argOf(call, constraint.param);
    if (constraint.kind === 'param-less-than') {
        // Strictly below, in the call's own unit (support/macros call_filter_group.rs 156-162).
        if (value?.kind !== 'int') return deny('unknown-argument', constraint.param);
        return value.value < constraint.limit
            ? ALLOWED
            : {
                  allowed: false,
                  reason: 'filtered',
                  at: constraint.param,
                  limit: constraint.limit,
                  limitUnit: /alpha/i.test(constraint.param) ? 'alpha' : 'tao',
              };
    }
    // NestedCallMustBe: only the immediate call, by pallet and call (call_filter_group.rs 164-172).
    const nested = innerCall(value);
    if (!nested) return deny('unknown-argument', constraint.param);
    return nested.pallet === constraint.pallet && nested.call === constraint.call
        ? ALLOWED
        : deny('filtered', `${nested.pallet}.${nested.call}`);
}

/** One level of a real's filter: `do_proxy`'s three special arms, then the type's filter. */
function levelAllows(level: Level, call: CallStructure): Verdict {
    if (level.kind === 'no-batch-all') {
        return call.pallet === 'Utility' && call.call === 'batch_all'
            ? deny('nested-batch', call.call)
            : ALLOWED;
    }
    const type = level.type;
    if (call.pallet === 'Proxy') {
        if (call.call === 'add_proxy' || call.call === 'remove_proxy') {
            const granted = argOf(call, 'proxy_type');
            if (granted?.kind !== 'variant') return deny('unknown-argument', 'proxy_type');
            if (!isSuperset(type.name, granted.name)) return deny('superset', granted.name);
        } else if (call.call === 'remove_proxies' || call.call === 'kill_pure') {
            if (type.name !== 'Any') return deny('any-only', call.call);
        } else if (call.call === 'set_real_pays_fee') {
            const paysFee = argOf(call, 'pays_fee');
            if (paysFee?.kind !== 'bool') return deny('unknown-argument', 'pays_fee');
            if (paysFee.value && type.name !== 'Any') return deny('any-only', call.call);
        }
    }
    return typeAllows(type, call);
}

export type FoundProxy =
    | { readonly type: ProxyTypeFilter; readonly delay: number }
    /** The relation the chain would use is of a type the table does not list. */
    | { readonly unknownType: string };

/**
 * `find_proxy` (pallets/proxy/src/lib.rs 1105-1121): the first of the real's relations, in
 * storage order, with this delegate (and the forced type, if any) — storage keeps them sorted
 * by (delegate, type index, delay), so with several the lowest type wins, then the shortest
 * delay. The chain takes that first match whatever its type, so does this.
 */
export function findProxy(
    ctx: Pick<EvaluationContext, 'proxies' | 'table'>,
    real: PublicKeyHex,
    delegate: PublicKeyHex,
    force: string | null
): FoundProxy | null {
    const relation = (ctx.proxies.get(real)?.relations ?? []).find(
        candidate =>
            candidate.delegate === delegate && (force === null || candidate.proxyType === force)
    );
    if (!relation) return null;
    const type = ctx.table.types.find(candidate => candidate.name === relation.proxyType);
    return type ? { type, delay: relation.delay } : { unknownType: relation.proxyType };
}

/** Kept where its tests and callers find it; the step itself lives in `call-dispatch`. */
export { derivativeAccount };

const sameRelation = (
    relation: ProxyRelation,
    delegate: PublicKeyHex,
    type: string,
    delay: bigint
) =>
    relation.delegate === delegate &&
    relation.proxyType === type &&
    BigInt(relation.delay) === delay;

/** The proxy pallet's own checks on the relations a call names, as `origin` dispatches it. */
function proxyPalletAllows(
    call: CallStructure,
    origin: PublicKeyHex,
    ctx: EvaluationContext,
    working: Working,
    at: string
): Verdict {
    const own = working.proxies.get(origin);
    switch (call.call) {
        case 'announce': {
            // Any relation of the origin with that real, whatever its type (lib.rs 452-457).
            const real = accountOf(argOf(call, 'real'));
            if (!real) return deny('unknown-argument', at);
            const list = working.proxies.get(real);
            if (!list) return deny('state-unknown', at);
            return list.relations.some(relation => relation.delegate === origin)
                ? ALLOWED
                : deny('not-a-proxy', at);
        }
        case 'remove_announcement':
        case 'reject_announcement': {
            // remove: the delegate withdraws its own; reject: the real vetoes its delegate's.
            const other = accountOf(
                argOf(call, call.call === 'remove_announcement' ? 'real' : 'delegate')
            );
            const hash = argOf(call, 'call_hash');
            if (!other || hash?.kind !== 'bytes') return deny('unknown-argument', at);
            const [delegate, real] =
                call.call === 'remove_announcement' ? [origin, other] : [other, origin];
            const exists = ctx.announcementExists?.(delegate, real, hash.hex.toLowerCase());
            if (exists === undefined) return deny('state-unknown', at);
            return exists ? ALLOWED : deny('invalid-call', at);
        }
        case 'set_real_pays_fee': {
            const delegate = accountOf(argOf(call, 'delegate'));
            if (!delegate) return deny('unknown-argument', at);
            if (!own) return deny('state-unknown', at);
            return own.relations.some(relation => relation.delegate === delegate)
                ? ALLOWED
                : deny('not-a-proxy', at);
        }
        case 'add_proxy':
        case 'remove_proxy': {
            const delegate = accountOf(argOf(call, 'delegate'));
            const type = argOf(call, 'proxy_type');
            const delay = intOf(argOf(call, 'delay'));
            if (!delegate || type?.kind !== 'variant' || delay === null) {
                return deny('unknown-argument', at);
            }
            if (call.call === 'add_proxy' && delegate === origin) return deny('invalid-call', at);
            if (!own) return deny('state-unknown', at);
            const exists = own.relations.some(relation =>
                sameRelation(relation, delegate, type.name, delay)
            );
            // add: `TooMany` past `MaxProxies` (lib.rs 982-984).
            if (call.call === 'add_proxy' && !exists && own.relations.length >= ctx.maxProxies) {
                return deny('invalid-call', at);
            }
            // add: `Duplicate`; remove: `NotFound` (lib.rs 980-983, 1016-1026).
            return exists === (call.call === 'remove_proxy') ? ALLOWED : deny('invalid-call', at);
        }
        case 'kill_pure': {
            // Only the pure itself, by the very parameters that created it (lib.rs 410-414).
            const spawner = accountOf(argOf(call, 'spawner'));
            const type = argOf(call, 'proxy_type');
            const index = intOf(argOf(call, 'index'));
            const height = intOf(argOf(call, 'height'));
            const extIndex = intOf(argOf(call, 'ext_index'));
            if (!spawner || type?.kind !== 'variant' || index === null || height === null) {
                return deny('unknown-argument', at);
            }
            if (extIndex === null) return deny('unknown-argument', at);
            const pure = publicKeyOf(
                derivePureAddress({
                    spawner,
                    proxyTypeIndex: type.index,
                    index: Number(index),
                    height: Number(height),
                    extIndex: Number(extIndex),
                })
            );
            return pure === origin ? ALLOWED : deny('invalid-call', at);
        }
        default:
            return ALLOWED;
    }
}

/** What an allowed call leaves behind for the calls after it in the same transaction. */
function applyEffects(
    call: CallStructure,
    origin: PublicKeyHex,
    ctx: EvaluationContext,
    working: Working
): void {
    if (call.pallet === 'SubtensorModule') {
        // dispatches.rs (spec 482): announce 2410, announce v2 2461, swap 2517, dispute 2599,
        // clear 2771. Each needs what the chain checks; one that would fail leaves the state.
        const state = working.swaps.get(origin) ?? ctx.coldkeySwap(origin);
        const locked = state === 'locked' || state === 'locked-announced';
        const announced = state === 'announced' || state === 'locked-announced';
        switch (call.call) {
            case 'announce_coldkey_swap':
            case 'announce_coldkey_swap_v2':
                // An announcement under the lock keeps the lock.
                working.swaps.set(origin, locked ? 'locked-announced' : 'announced');
                break;
            case 'dispute_coldkey_swap':
                if (announced) working.swaps.set(origin, 'disputed');
                break;
            case 'clear_coldkey_swap_announcement':
                if (state === 'announced') working.swaps.set(origin, 'none');
                break;
            case 'swap_coldkey_announced':
                // A self-swap keeps the root lock (dispatches.rs 2574-2575).
                if (state === 'announced') working.swaps.set(origin, 'none');
                else if (state === 'locked-announced') {
                    const to = accountOf(argOf(call, 'new_coldkey'));
                    working.swaps.set(origin, to === origin ? 'locked' : 'none');
                }
                break;
        }
        return;
    }
    if (call.pallet !== 'Proxy') return;
    const own = working.proxies.get(origin);
    const set = (relations: readonly ProxyRelation[]) =>
        working.proxies.set(origin, { relations, depositRao: own?.depositRao ?? 0n });
    if (call.call === 'remove_proxies' || call.call === 'kill_pure') {
        set([]);
        return;
    }
    if ((call.call !== 'add_proxy' && call.call !== 'remove_proxy') || !own) return;
    const delegate = accountOf(argOf(call, 'delegate'));
    const type = argOf(call, 'proxy_type');
    const delay = intOf(argOf(call, 'delay'));
    if (!delegate || type?.kind !== 'variant' || delay === null) return;
    if (call.call === 'remove_proxy') {
        set(own.relations.filter(relation => !sameRelation(relation, delegate, type.name, delay)));
        return;
    }
    // Kept in storage order (delegate, type index, delay), as `find_proxy` reads it.
    const indexOf = (name: string) =>
        ctx.table.types.find(candidate => candidate.name === name)?.index ??
        Number.MAX_SAFE_INTEGER;
    const added: ProxyRelation = { delegate, proxyType: type.name, delay: Number(delay) };
    set(
        [...own.relations, added].sort(
            (a, b) =>
                (a.delegate < b.delegate ? -1 : a.delegate > b.delegate ? 1 : 0) ||
                indexOf(a.proxyType) - indexOf(b.proxyType) ||
                a.delay - b.delay
        )
    );
}

function judge(
    call: CallStructure,
    origin: PublicKeyHex,
    stack: readonly Level[],
    ctx: EvaluationContext,
    working: Working,
    depth: number,
    path: string
): Verdict {
    const at = path ? `${path} › ${call.pallet}.${call.call}` : `${call.pallet}.${call.call}`;
    if (depth > MAX_DEPTH) return deny('too-deep', at);

    const swap = working.swaps.get(origin) ?? ctx.coldkeySwap(origin);
    if (swap === undefined) return deny('state-unknown', at);
    if (swap === 'disputed') return { allowed: false, reason: 'coldkey-swap', at, origin };
    // Under a swap or the lock only the swap's own calls and the shield's pass. The shield's own
    // call is ciphertext, judged at this level only: the shield never goes through a route.
    if (
        swap !== 'none' &&
        !allowedDuringColdkeySwap(
            call.pallet,
            call.call,
            swap === 'locked' || swap === 'locked-announced'
        )
    ) {
        return { allowed: false, reason: 'coldkey-swap', at, origin };
    }

    // The base filter, on every signed dispatch.
    if (ctx.safeMode && !safeModeAllows(call)) return deny('safe-mode', at);
    if (nestsBatch(call)) return deny('nested-batch', at);
    // Every filter the origin carries: the proxy chain that led to it, and batch_all's.
    for (const level of stack) {
        const verdict = levelAllows(level, call);
        if (!verdict.allowed) return { ...verdict, at };
    }

    const next = (
        inner: CallStructure,
        innerOrigin: PublicKeyHex,
        innerStack: readonly Level[],
        state: Working = working
    ) => judge(inner, innerOrigin, innerStack, ctx, state, depth + 1, at);

    const step = unwrapDispatch(call, origin, { maxSignatories: ctx.maxSignatories });
    switch (step.kind) {
        case 'root-only':
            return deny('root-only', at);
        case 'hidden':
            return deny('unknown-call', at);
        case 'invalid':
            return deny(step.fault, at);
        case 'proxy': {
            const { real, delegate, force, inner, announced } = step;
            if (!working.proxies.has(real)) return deny('state-unknown', at);
            const relation = findProxy(
                { proxies: working.proxies, table: ctx.table },
                real,
                delegate,
                force
            );
            if (!relation) return deny('not-a-proxy', at);
            if ('unknownType' in relation) return deny('unknown-type', at);
            if (announced) {
                if (!ctx.announcedAndMature?.(real, delegate, inner, relation.delay)) {
                    return deny('unannounced', at);
                }
            } else if (relation.delay > 0) {
                return deny('unannounced', at);
            }
            // `do_proxy(def, real, call, origin)`: the executor's own filters, then the relation's.
            return next(inner, real, [...stack, { kind: 'type', type: relation.type }]);
        }
        case 'multisig':
            // Runs on a fresh `Signed(multisig)` origin: the filters before it stop here.
            return next(step.inner, step.multisig, []);
        case 'multisig-hash':
            // An approval or a cancellation dispatches nothing: only the pallet's own checks of
            // the signatories apply here (frame/multisig 469-489, 518-547). The operation's
            // state — its timepoint, who approved, who deposited — is read and checked by its
            // planner.
            return ALLOWED;
        case 'batch': {
            const itemStack = step.mode === 'batch_all' ? [...stack, NO_BATCH_ALL] : stack;
            for (const item of step.items) {
                if (!item) return deny('unknown-argument', at);
                const verdict = next(item, origin, itemStack);
                if (!verdict.allowed) return verdict;
            }
            return ALLOWED;
        }
        case 'derivative':
            return next(step.inner, step.account, stack);
        case 'if-else': {
            // The chain runs the fallback only when the main call fails; both are judged, so a
            // route is never offered whose fallback the chain would refuse. The fallback runs on
            // the state before the main call, whose changes it rolled back. Which of the two
            // states the calls after it see depends on how the main call fares on chain; when
            // the branches leave different states, that is not known here.
            const before = copyOf(working);
            const verdict = next(step.main, origin, stack);
            if (!verdict.allowed) return verdict;
            const fallbackVerdict = next(step.fallback, origin, stack, before);
            if (!fallbackVerdict.allowed) return fallbackVerdict;
            return sameState(working, before) ? ALLOWED : deny('state-unknown', at);
        }
        case 'opaque': {
            // The proxy pallet's own checks first, as for any of its calls.
            if (call.pallet === 'Proxy') {
                const verdict = proxyPalletAllows(call, origin, ctx, working, at);
                if (!verdict.allowed) return verdict;
            }
            // A call carrying a call this reader does not unwrap: its dispatch is not seen.
            return deny('unknown-call', at);
        }
        case 'leaf': {
            if (call.pallet === 'Proxy') {
                const verdict = proxyPalletAllows(call, origin, ctx, working, at);
                if (!verdict.allowed) return verdict;
            }
            // The swap's destination decides whether a self-swap keeps the lock: never guessed.
            if (
                call.pallet === 'SubtensorModule' &&
                call.call === 'swap_coldkey_announced' &&
                !accountOf(argOf(call, 'new_coldkey'))
            ) {
                return deny('invalid-call', at);
            }
            applyEffects(call, origin, ctx, working);
            return ALLOWED;
        }
    }
}

/**
 * Whether a call signed by `signer` would get through: every dispatch it makes, at every depth,
 * judged as the runtime would at the pinned block.
 */
export function judgeDispatch(
    call: CallStructure,
    signer: string,
    ctx: EvaluationContext
): Verdict {
    const working: Working = { proxies: new Map(ctx.proxies), swaps: new Map() };
    return judge(call, publicKeyOf(signer), [], ctx, working, 0, '');
}
