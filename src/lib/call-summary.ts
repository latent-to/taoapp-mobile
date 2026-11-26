/**
 * What a call does, in the terms a person checks before it runs: each call it ends in
 * — its verb, the amount it moves, the account it sends to or stakes with, the account it runs
 * as — how they are put together (all or nothing, one by one, or a fallback), and, when it runs
 * down one chain of proxies and multisigs, that chain. Walked by the dispatch step itself
 * (`unwrapDispatch`), so it follows exactly the wrappers the rules follow. Pure: the faces of
 * Pending and of a site's request draw it.
 */
import {
    accountOf,
    argOf,
    DESCRIBING,
    intOf,
    unwrapDispatch,
    type BatchMode,
} from './call-dispatch';
import { groupThousands } from './group-thousands';
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import type { RouteHop } from './route-preferences';
import type { CallStructure, DecodedCall } from './subtensor-call-decoder';
import { raoToTaoString } from './swap/amount';

/** Arguments that are TAO in rao, by pallet. */
const TAO_ARGS: Record<string, readonly string[]> = {
    Balances: ['value', 'amount'],
    SubtensorModule: ['amount_staked', 'tao_amount'],
};

/** Arguments that are a subnet's alpha in rao. */
const ALPHA_ARGS: Record<string, readonly string[]> = {
    SubtensorModule: ['amount_unstaked', 'alpha_amount'],
};

/** Amounts whose unit is the call's, not the name's: `amount` is τ in one call, α in others. */
const CALL_ARGS: Record<string, Readonly<Record<string, 'τ' | 'α'>>> = {
    'SubtensorModule.lock_stake': { amount: 'α' },
    'SubtensorModule.recycle_alpha': { amount: 'α' },
    'SubtensorModule.burn_alpha': { amount: 'α' },
    'SubtensorModule.swap_basket': { amount: 'α' },
    'SubtensorModule.add_stake_burn': { amount: 'τ' },
};

/** The unit an argument counts in, when it is an amount: τ, or a subnet's α. */
export function amountUnitOf(
    call: Pick<CallStructure, 'pallet' | 'call'>,
    arg: string
): 'τ' | 'α' | null {
    const { pallet } = call;
    const byCall = CALL_ARGS[`${pallet}.${call.call}`]?.[arg];
    if (byCall) return byCall;
    if (TAO_ARGS[pallet]?.includes(arg)) return 'τ';
    if (ALPHA_ARGS[pallet]?.includes(arg)) return 'α';
    return null;
}

/** An amount in rao as read: "1,234.5 τ". Presentation only. */
export function amountWords(rao: bigint, unit: 'τ' | 'α'): string {
    return `${groupThousands(raoToTaoString(rao))} ${unit}`;
}

/** `add_stake_limit` → `Add stake limit`. */
export function callVerb(call: string): string {
    const words = call.replace(/_/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a person calls the calls they make most; any other by its own name. */
const VERBS: Record<string, string> = {
    'Balances.transfer': 'Send',
    'Balances.transfer_keep_alive': 'Send',
    'Balances.transfer_allow_death': 'Send',
    'Balances.transfer_all': 'Send all',
    'SubtensorModule.add_stake': 'Stake',
    'SubtensorModule.add_stake_limit': 'Stake',
    'SubtensorModule.remove_stake': 'Unstake',
    'SubtensorModule.remove_stake_limit': 'Unstake',
    'SubtensorModule.remove_stake_full_limit': 'Unstake',
    'SubtensorModule.unstake_all': 'Unstake all',
    'SubtensorModule.unstake_all_alpha': 'Unstake all',
    'SubtensorModule.move_stake': 'Move stake',
    'SubtensorModule.swap_stake': 'Swap stake',
    'SubtensorModule.swap_stake_limit': 'Swap stake',
    'SubtensorModule.transfer_stake': 'Transfer stake',
};

/** A call's verb as its face says it: "Send", "Stake", else its name ("Set weights"). */
export function leafVerb(leaf: Pick<CallLeaf, 'pallet' | 'call'>): string {
    return VERBS[`${leaf.pallet}.${leaf.call}`] ?? callVerb(leaf.call);
}

export interface CallLeaf {
    readonly pallet: string;
    readonly call: string;
    /** The account it is dispatched as. */
    readonly runsAs: PublicKeyHex;
    /** What it moves, in rao, in its unit. */
    readonly amount: { readonly rao: bigint; readonly unit: 'τ' | 'α' } | null;
    /**
     * The other account it names: where it sends, the validator it stakes with, or — for the
     * announcement calls — the real it acts for, the delegate it refuses.
     */
    readonly counterpart: {
        readonly role: CounterpartRole;
        readonly account: PublicKeyHex;
    } | null;
    readonly netuid: number | null;
    /**
     * It only starts or stops what runs later: a multisig approval or cancellation by hash, or an
     * announcement. Its subject is not on the face, so its call is read out whole below it.
     */
    readonly deferred:
        | 'approve'
        | 'cancel'
        | 'announce'
        /** Opened in a multisig of two or more: it runs once its signatories approve. */
        | 'awaits-approvals'
        /** Approved in an operation already open: it runs now if this is the last approval. */
        | 'may-run'
        | null;
    /** It runs only should the main call before it fail (`if_else`). */
    readonly fallback: boolean;
    /**
     * Every argument it carries is on the face (or says nothing that moves funds or control): a
     * call of the few the face knows whole. Otherwise only its name and pallet are said, and the
     * call is read out whole below.
     */
    readonly described: boolean;
}

/** What a call's other account is to it. */
export type CounterpartRole = 'to' | 'validator' | 'real' | 'delegate';

/**
 * The words of each role, in one place: `subject` beside the account in a line ("to ◆
 * Robin", "as ◆ Treasury" — an announced call runs as its real — "by ◆ Alice"), `title` over
 * its account row on a call's face. Every reader of a role reads it here: a new role cannot fall
 * through to another's words.
 */
export const COUNTERPART_WORDS: Record<
    CounterpartRole,
    { readonly subject: 'to' | 'with' | 'as' | 'by'; readonly title: string }
> = {
    to: { subject: 'to', title: 'To' },
    validator: { subject: 'with', title: 'Validator' },
    real: { subject: 'as', title: 'On behalf of' },
    delegate: { subject: 'by', title: 'Announced by' },
};

/** How the calls are put together: one, a batch of a kind, or a main call and its fallback. */
export type CallContainer = 'single' | BatchMode | 'if_else';

export interface CallSummary {
    /** The account the whole call runs as. */
    readonly root: PublicKeyHex;
    readonly container: CallContainer;
    /** A fork under the first one: how the calls run together is more than one line can say. */
    readonly layered: boolean;
    readonly leaves: readonly CallLeaf[];
    /**
     * The proxies and multisigs it runs through before it divides or ends, as `CallPath` takes
     * them (`hops[0]` touches the innermost account; `accounts` innermost first, the outermost
     * last). Null when it runs through none, or through what a line cannot draw.
     */
    readonly path: {
        readonly hops: readonly RouteHop[];
        readonly accounts: readonly PublicKeyHex[];
    } | null;
    /**
     * One call, every layer followed and every argument on the face: it says all of it, and the
     * call read out whole may wait behind "More details". A batch or a fallback is never complete
     * — its full addresses are read below it.
     */
    readonly complete: boolean;
    /**
     * Where the path ends in the call as decoded: the indices into `DecodedCall.inner` from the
     * root down to the call the path leads to — what runs, without the proxies and multisigs the
     * path already draws. Empty when it runs through none.
     */
    readonly bodyTrail: readonly number[];
    /** How many calls the container itself holds — not those of a batch inside one. */
    readonly containerCalls: number;
}

/** The call a `bodyTrail` leads to; the root when the trail does not fit the tree. */
export function callAt(call: DecodedCall, trail: readonly number[]): DecodedCall {
    let node = call;
    for (const at of trail) {
        const next = node.inner[at];
        if (!next) return call;
        node = next;
    }
    return node;
}

export interface SummaryInput {
    /**
     * The relation `real` is reached through by `delegate`, as the chain finds it: the first in
     * its list. Unknown: the line says "proxy".
     */
    readonly relationOf?: (
        real: PublicKeyHex,
        delegate: PublicKeyHex,
        /** The type the call names, when it names one: only a relation of that type serves. */
        force: string | null
    ) => { readonly proxyType: string; readonly delay: number } | null;
    /**
     * A link before the call itself: the announcement it is executed under — its delegate, and
     * its relation when there is one way to run it.
     */
    readonly announced?: {
        readonly delegate: PublicKeyHex;
        readonly way: { readonly proxyType: string; readonly delay: number } | null;
    };
}

/**
 * The calls the face knows whole, each with what its arguments are: an amount, the account it
 * sends to or the validator it stakes with, its subnet, or nothing that moves funds or control.
 * A call with any other argument — a price limit, a second subnet, another destination — is not
 * described, and is read out whole.
 */
type ArgRole = 'amount' | 'to' | 'validator' | 'netuid' | 'plain';
const KNOWN_WHOLE: Record<string, Readonly<Record<string, ArgRole>>> = {
    'Balances.transfer': { dest: 'to', value: 'amount' },
    'Balances.transfer_keep_alive': { dest: 'to', value: 'amount' },
    'Balances.transfer_allow_death': { dest: 'to', value: 'amount' },
    'Balances.transfer_all': { dest: 'to', keep_alive: 'plain' },
    'SubtensorModule.add_stake': { hotkey: 'validator', netuid: 'netuid', amount_staked: 'amount' },
    'SubtensorModule.remove_stake': {
        hotkey: 'validator',
        netuid: 'netuid',
        amount_unstaked: 'amount',
    },
    'SubtensorModule.unstake_all': { hotkey: 'validator' },
    'SubtensorModule.unstake_all_alpha': { hotkey: 'validator' },
    'SubtensorModule.lock_stake': { hotkey: 'validator', netuid: 'netuid', amount: 'amount' },
    'SubtensorModule.move_lock': { destination_hotkey: 'validator', netuid: 'netuid' },
};

/**
 * The announcement calls' other side, apart from `KNOWN_WHOLE`: naming it does not make
 * the call described — its hash is still not on the face.
 */
const COUNTERPART_ARG: Record<string, { readonly arg: string; readonly role: CounterpartRole }> = {
    'Proxy.announce': { arg: 'real', role: 'real' },
    'Proxy.remove_announcement': { arg: 'real', role: 'real' },
    'Proxy.reject_announcement': { arg: 'delegate', role: 'delegate' },
};

/**
 * A stake call not known whole still says where it goes: its validator and subnet, read as
 * an amount is — the call stays not described. Only the calls named here: a `hotkey` elsewhere can
 * be the caller's own (a registration), not where anything goes.
 */
const PARTIAL_ARGS: Record<string, Readonly<Record<string, 'validator' | 'netuid'>>> = {
    'SubtensorModule.add_stake_limit': { hotkey: 'validator', netuid: 'netuid' },
    'SubtensorModule.remove_stake_limit': { hotkey: 'validator', netuid: 'netuid' },
    'SubtensorModule.remove_stake_full_limit': { hotkey: 'validator', netuid: 'netuid' },
    'SubtensorModule.swap_stake': { hotkey: 'validator' },
    'SubtensorModule.swap_stake_limit': { hotkey: 'validator' },
};

const DEFERRED: Record<string, NonNullable<CallLeaf['deferred']>> = {
    'Proxy.announce': 'announce',
    'Multisig.approve_as_multi': 'approve',
    'Multisig.cancel_as_multi': 'cancel',
};

function describe(call: CallStructure, runsAs: PublicKeyHex, fallback: boolean): CallLeaf {
    const name = `${call.pallet}.${call.call}`;
    const known = KNOWN_WHOLE[name];
    let amount: CallLeaf['amount'] = null;
    let counterpart: CallLeaf['counterpart'] = null;
    let netuid: number | null = null;
    let whole = known !== undefined;
    for (const arg of call.args) {
        const role = known?.[arg.name];
        if (!role) {
            whole = false;
            // An amount still reads by its unit, though the call is not known whole.
            const unit = amountUnitOf(call, arg.name);
            const rao = intOf(arg.value);
            if (!amount && unit && rao !== null) amount = { rao, unit };
            // So do a stake call's validator and subnet (`PARTIAL_ARGS`).
            const partial = PARTIAL_ARGS[name]?.[arg.name];
            const partialAccount = partial === 'validator' ? accountOf(arg.value) : null;
            if (!counterpart && partialAccount) {
                counterpart = { role: 'validator', account: partialAccount };
            }
            if (partial === 'netuid' && netuid === null && rao !== null) netuid = Number(rao);
            continue;
        }
        const account = accountOf(arg.value);
        const int = intOf(arg.value);
        if (role === 'amount') {
            const unit = amountUnitOf(call, arg.name);
            if (unit && int !== null) amount = { rao: int, unit };
            else whole = false;
        } else if (role === 'to' || role === 'validator') {
            if (account) counterpart = { role, account };
            else whole = false;
        } else if (role === 'netuid') {
            if (int !== null) netuid = Number(int);
            else whole = false;
        }
    }
    const side = COUNTERPART_ARG[name];
    if (!counterpart && side) {
        const account = accountOf(call.args.find(arg => arg.name === side.arg)?.value);
        if (account) counterpart = { role: side.role, account };
    }
    return {
        pallet: call.pallet,
        call: call.call,
        runsAs,
        amount,
        counterpart,
        netuid,
        deferred: DEFERRED[name] ?? null,
        fallback,
        described: whole,
    };
}

/** What `call`, dispatched as `root`, does. */
export function summarizeCall(
    call: CallStructure,
    root: string,
    input: SummaryInput = {}
): CallSummary {
    const leaves: CallLeaf[] = [];
    let container: CallContainer = 'single';
    let forks = 0;
    let layered = false;
    let complete = true;
    let path: CallSummary['path'] | undefined;
    let bodyTrail: readonly number[] = [];
    let containerCalls = 1;
    // The chain so far, outermost first: each hop with the account it reaches.
    const start = publicKeyOf(root);
    const lead: { hop: RouteHop; from: PublicKeyHex }[] = input.announced
        ? [
              {
                  hop: {
                      kind: 'proxy',
                      real: start,
                      delegate: input.announced.delegate,
                      proxyType: input.announced.way?.proxyType ?? 'announced',
                      delay: input.announced.way?.delay ?? 0,
                  },
                  from: input.announced.delegate,
              },
          ]
        : [];
    const settle = (
        chain: readonly { hop: RouteHop; from: PublicKeyHex }[],
        at: PublicKeyHex,
        trail: readonly number[]
    ) => {
        if (path !== undefined) return;
        bodyTrail = trail;
        path =
            chain.length === 0
                ? null
                : {
                      hops: [...chain].reverse().map(link => link.hop),
                      accounts: [at, ...[...chain].reverse().map(link => link.from)],
                  };
    };
    const walk = (
        node: CallStructure,
        origin: PublicKeyHex,
        chain: readonly { hop: RouteHop; from: PublicKeyHex }[] | null,
        fallback: boolean,
        depth: number,
        /**
         * Under a multisig of two or more: opened (it runs once its signatories approve), or an
         * approval of an operation already open (it runs now if it is the last).
         */
        awaits: 'awaits-approvals' | 'may-run' | null = null,
        /** Where this node sits in the decoded tree: a wrapper's one call is its `inner[0]`. */
        trail: readonly number[] = []
    ): void => {
        if (depth > 32) {
            complete = false;
            return;
        }
        const step = unwrapDispatch(node, origin, DESCRIBING);
        const linked = (hop: RouteHop) => (chain ? [...chain, { hop, from: origin }] : null);
        switch (step.kind) {
            case 'proxy': {
                const relation = input.relationOf?.(step.real, step.delegate, step.force) ?? null;
                const hop: RouteHop = {
                    kind: 'proxy',
                    real: step.real,
                    delegate: step.delegate,
                    proxyType: step.force ?? relation?.proxyType ?? 'proxy',
                    // `proxy` runs only through a relation without a delay.
                    delay: step.announced ? (relation?.delay ?? 0) : 0,
                };
                if (step.announced && chain && chain.length > 0) {
                    // Someone else's announcement, executed down this chain: its delegate is no
                    // link of it. The line ends where it is executed; the call is read out whole.
                    settle(chain, origin, trail);
                    complete = false;
                    return walk(step.inner, step.real, null, fallback, depth + 1, awaits);
                }
                // An announced call starts from the delegate that announced it.
                const from = step.announced ? step.delegate : origin;
                return walk(
                    step.inner,
                    step.real,
                    chain ? [...chain, { hop, from }] : null,
                    fallback,
                    depth + 1,
                    awaits,
                    [...trail, 0]
                );
            }
            case 'multisig':
                return walk(
                    step.inner,
                    step.multisig,
                    linked({ kind: 'multisig', multisig: step.multisig, signatory: origin }),
                    fallback,
                    depth + 1,
                    // An opening anywhere on the way means it waits, whatever approves above it.
                    awaits === 'awaits-approvals'
                        ? awaits
                        : step.threshold < 2
                          ? awaits
                          : argOf(node, 'maybe_timepoint')?.kind === 'some'
                            ? 'may-run'
                            : 'awaits-approvals',
                    [...trail, 0]
                );
            case 'derivative':
                // A derived account is no link a line draws: the chain is not shown past it.
                if (chain) settle(chain, origin, trail);
                return walk(step.inner, step.account, null, fallback, depth + 1, awaits);
            case 'batch':
            case 'if-else': {
                if (chain) settle(chain, origin, trail);
                forks += 1;
                if (forks === 1) {
                    container = step.kind === 'batch' ? step.mode : 'if_else';
                    containerCalls = step.kind === 'batch' ? step.items.length : 2;
                } else layered = true;
                // More than one call: the face lists them, and their full addresses are read out
                // below it.
                complete = false;
                if (step.kind === 'if-else') {
                    walk(step.main, origin, null, fallback, depth + 1, awaits);
                    walk(step.fallback, origin, null, true, depth + 1, awaits);
                    return;
                }
                for (const item of step.items) {
                    if (item) walk(item, origin, null, fallback, depth + 1, awaits);
                    else complete = false;
                }
                return;
            }
            case 'leaf':
            case 'multisig-hash': {
                if (chain) settle(chain, origin, trail);
                const described = describe(node, origin, fallback);
                // Opened or approved in a multisig: it runs only once enough approve it.
                const leaf: CallLeaf =
                    awaits && !described.deferred ? { ...described, deferred: awaits } : described;
                if (!leaf.described || leaf.deferred) complete = false;
                leaves.push(leaf);
                return;
            }
            default:
                // Root-only, hidden, unreadable or opaque: named, not described.
                if (chain) settle(chain, origin, trail);
                complete = false;
                leaves.push({
                    ...describe(node, origin, fallback),
                    described: false,
                    // Its own word first (an approval, a cancellation, an announcement).
                    ...(awaits && !DEFERRED[`${node.pallet}.${node.call}`]
                        ? { deferred: awaits }
                        : {}),
                });
        }
    };
    walk(call, start, lead, false, 0);
    return {
        root: start,
        container,
        layered,
        leaves,
        path: path ?? null,
        complete,
        // A path of no hops reads the whole call: nothing is drawn above it.
        bodyTrail: path ? bodyTrail : [],
        containerCalls,
    };
}

/** A summary in a few words, for a row, a title, a journal entry: "Send 0.07 τ", "3 calls". */
export function summaryTitle(summary: CallSummary): string {
    const { title, amount } = summaryHeadline(summary);
    return amount ? `${title} ${amount}` : title;
}

/**
 * The title apart from its amount: the item's page sets the amount on the right of what is
 * done ("Stake ··· 0.7 τ"); `summaryTitle` joins them for a row, a journal entry, a site sheet.
 */
export function summaryHeadline(summary: CallSummary): {
    readonly title: string;
    readonly amount: string | null;
} {
    // A fallback is a call too: a title never names only the one that may not run.
    if (summary.leaves.length === 0) return { title: 'No call', amount: null };
    if (summary.leaves.length !== 1) {
        const calls = `${summary.leaves.length} calls`;
        const shared = summary.leaves.every(leaf => leaf.deferred === summary.leaves[0].deferred)
            ? summary.leaves[0].deferred
            : null;
        return {
            title:
                shared === 'awaits-approvals'
                    ? `Start approval: ${calls}`
                    : shared === 'may-run'
                      ? `Approve: ${calls}`
                      : calls,
            amount: null,
        };
    }
    const [leaf] = summary.leaves;
    // A call that only starts or stops what runs later says so: "Announce" alone reads as
    // the announcement it is not yet.
    const verb = leaf.deferred
        ? (DEFERRED_TITLES[leaf.deferred] ?? leafVerb(leaf))
        : leafVerb(leaf);
    // Not done yet when it waits on a multisig: the title says what is asked of it.
    const title =
        leaf.deferred === 'awaits-approvals'
            ? `Start approval: ${verb}`
            : leaf.deferred === 'may-run'
              ? `Approve: ${verb}`
              : verb;
    return { title, amount: leaf.amount ? amountWords(leaf.amount.rao, leaf.amount.unit) : null };
}

const DEFERRED_TITLES: Partial<Record<NonNullable<CallLeaf['deferred']>, string>> = {
    announce: 'Announce a call',
    approve: 'Approve by hash',
    cancel: 'Cancel by hash',
};

/** How a batch of calls runs, as its face says it above them. */
export function containerWords(container: CallContainer, count: number): string | null {
    const calls = `${count} ${count === 1 ? 'call' : 'calls'}`;
    switch (container) {
        case 'batch_all':
            return `${calls} · All or nothing`;
        case 'batch':
            return `${calls} · Stops at first failure`;
        case 'force_batch':
            return `${calls} · Continues on failure`;
        default:
            return null;
    }
}
