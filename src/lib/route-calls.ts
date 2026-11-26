/**
 * The calls a route signs, built from the intent outward — the one place a route becomes calls,
 * so what the resolver judges is exactly what is later encoded and signed. Pure.
 *
 * A route runs from its target out to the local key that signs (`hops[0]` touches the target):
 * - an immediate proxy hop wraps the call so far in `proxy(real, Some(type), call)`;
 * - a multisig hop opens it with `as_multi(threshold, others, None, call, 0)` — or dispatches it
 *   at once with `as_multi_threshold_1` — its other signatories sorted as the pallet requires;
 * - a delayed proxy hop splits the route: the call so far is announced (`announce(real, hash)`,
 *   itself wrapped by the hops beyond) and later executed (`proxy_announced`), which anyone may
 *   submit, so the route's own key does, directly.
 *
 * A route may instead act on an operation its multisig already opened (`existing`): approved
 * by hash, executed with its call, or cancelled by its depositor. The route is then built up
 * to that step only.
 */
import type { TransactionMethod } from '@/src/types/wallet';
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import type { RouteHop } from './route-preferences';
import type { MultisigDefinition } from './route-snapshot';
import type { CallStructure, CallValue } from './subtensor-call-decoder';

export type StageKind =
    | 'submit'
    | 'open-multisig'
    /**
     * Opens a second operation on the signatory-multisig whose approvals cast its step on an
     * operation already open: `as_multi(M2, approve_as_multi(M1, …))`.
     */
    | 'open-step'
    /** An approval of an operation already open that does not yet run it. */
    | 'approve-multisig'
    | 'announce'
    | 'execute-announced';

/**
 * One wrapper a stage puts around the call it carries, as the chain reports it after dispatch:
 * `proxy` and `proxy_announced` each leave a `ProxyExecuted`, an executing multisig a
 * `MultisigExecuted`, an opening one a `NewMultisig` (and runs nothing below it), `announce`
 * an `Announced`, and the leaf-paid envelope its batch's own events. A stage's layers, outermost
 * first, are how its verdict is read: the call it carried, never the intent's own wrappers.
 */
export type RouteLayer =
    | 'envelope'
    | 'proxy'
    | 'multisig'
    | 'multisig-open'
    /** `approve_as_multi` on an open operation: a `MultisigApproval`, nothing run below it. */
    | 'multisig-approve'
    /** `cancel_as_multi`: a `MultisigCancelled`, the operation and its deposit let go. */
    | 'multisig-cancel'
    | 'announce';

export interface RouteStage {
    readonly kind: StageKind;
    /** The local key that signs this stage. */
    readonly signer: PublicKeyHex;
    readonly method: TransactionMethod;
    /** The wrappers this stage built, outermost first (`RouteLayer`). */
    readonly layers: readonly RouteLayer[];
    /** On the announcing stage: what it puts on chain. */
    readonly announcement?: {
        readonly real: PublicKeyHex;
        readonly delegate: PublicKeyHex;
        readonly callHash: string;
    };
}

/** Block and extrinsic index of an operation's first approval: the pallet's `Timepoint`. */
export interface Timepoint {
    readonly height: number;
    readonly index: number;
}

/** A call's weight, both dimensions, as decimal strings (u64). */
export interface CallWeight {
    readonly ref_time: string;
    readonly proof_size: string;
}

/**
 * A step already on chain that a route acts on, instead of starting one. The multisig steps
 * name the operation by its multisig, call hash and timepoint; `execute` carries the weight the
 * call is allowed (`max_weight`), `approve` none — it runs nothing. `announced` names the
 * announcement whose call the route executes.
 */
export type ExistingStep =
    | {
          readonly kind: 'multisig-approve' | 'multisig-cancel';
          readonly multisig: PublicKeyHex;
          readonly callHash: string;
          readonly timepoint: Timepoint;
          /** Whether the intent is the operation's call; an approval by hash alone has none. */
          readonly callKnown: boolean;
      }
    | {
          readonly kind: 'multisig-execute';
          readonly multisig: PublicKeyHex;
          readonly callHash: string;
          readonly timepoint: Timepoint;
          readonly maxWeight: CallWeight;
      }
    /**
     * A mature announcement the intent executes — `proxy_announced` of it, signed by the
     * account in view like any call of its own (anyone may submit it). It changes no stage:
     * it is the fact the resolver judges `proxy_announced` by, read on the snapshot.
     */
    | {
          readonly kind: 'announced';
          readonly real: PublicKeyHex;
          readonly delegate: PublicKeyHex;
          readonly callHash: string;
      };

const sameKey = (a: string, b: string) => publicKeyOf(a) === publicKeyOf(b);

/**
 * `max_weight` of the approval that executes an operation: the call's own weight, as the
 * runtime reports it (`TransactionPaymentCallApi_query_call_info`), doubled in both dimensions —
 * room for state that grew between the weighing and the execution, never below the weight the
 * pallet checks it against (`MaxWeightTooLow`, frame/multisig 673-676). Exact u64 arithmetic.
 */
export function executionMaxWeight(weight: {
    readonly refTime: bigint;
    readonly proofSize: bigint;
}): CallWeight {
    const U64_MAX = (1n << 64n) - 1n;
    const doubled = (value: bigint) => {
        if (value < 0n) throw new Error('A weight is never negative');
        const twice = value * 2n;
        return (twice > U64_MAX ? U64_MAX : twice).toString();
    };
    return { ref_time: doubled(weight.refTime), proof_size: doubled(weight.proofSize) };
}

/**
 * The wrappers an intent itself puts around what it runs, when its own success says nothing:
 * `proxy_announced` returns Ok whatever its call did and reports it in a `ProxyExecuted`, which
 * is its verdict (frame/proxy 537-559). Undefined for any other intent.
 */
export function verdictLayersOf(intent: TransactionMethod): RouteLayer[] | undefined {
    return intent.moduleName === 'Proxy' && intent.callName === 'proxy_announced'
        ? ['proxy']
        : undefined;
}

/**
 * The same, read from the call as the runtime types it: an operation whose call
 * announces — `announce`, or through immediate proxies `proxy(…announce)` — reports `Announced`
 * under them, so running it starts an announcement and is read as such, not as done. Innermost
 * first, as a route builds its layers. Existing multisig execution also follows the intent's
 * single-child proxy / threshold-1 multisig spine, through transparent derivatives. Batches,
 * branches and stateful inner multisigs stop that spine.
 */
export function verdictLayersOfCall(
    call: CallStructure,
    executingMultisig = false
): RouteLayer[] | undefined {
    if (call.pallet === 'Proxy' && call.call === 'proxy_announced') return ['proxy'];
    const layers: RouteLayer[] = [];
    let node: CallStructure | null = call;
    while (node) {
        if (node.pallet === 'Proxy' && node.call === 'proxy') {
            layers.push('proxy');
        } else if (
            executingMultisig &&
            node.pallet === 'Multisig' &&
            node.call === 'as_multi_threshold_1'
        ) {
            layers.push('multisig');
        } else if (
            !executingMultisig ||
            node.pallet !== 'Utility' ||
            node.call !== 'as_derivative'
        ) {
            break;
        }
        const inner: CallValue | undefined = node.args.find(arg => arg.name === 'call')?.value;
        node = inner?.kind === 'call' ? inner.call : null;
    }
    if (node?.pallet === 'Proxy' && node.call === 'announce') {
        layers.push('announce');
    } else if (!executingMultisig) {
        return undefined;
    }
    // routeStages appends its own wrappers inside-out and reverses the complete spine once.
    return layers.reverse();
}

/** A multisig's other signatories, each once, ascending by public key: what the pallet checks. */
export function otherSignatories(
    definition: MultisigDefinition,
    signatory: PublicKeyHex
): PublicKeyHex[] {
    const self = publicKeyOf(signatory);
    return [...new Set(definition.signatories.map(publicKeyOf))].filter(key => key !== self).sort();
}

/**
 * `max_weight` of an opening `as_multi`. With no timepoint the call is only stored — a threshold
 * of two or more is never met by its first approval — so the pallet never weighs it against
 * this (frame/multisig 656-676): zero is the exact value, not a placeholder. The approval that
 * executes is built elsewhere, with the call weighed.
 */
const openingMaxWeight = () => ({ ref_time: '0', proof_size: '0' });

/**
 * The stages a route signs, in order. `hashOf` is the call hash of a method — the one the chain
 * stores (`blake2_256` of its encoding) — needed only to announce.
 */
export function routeStages(input: {
    readonly intent: TransactionMethod;
    readonly hops: readonly RouteHop[];
    readonly leaf: PublicKeyHex;
    readonly multisigs: ReadonlyMap<PublicKeyHex, MultisigDefinition>;
    readonly hashOf: (method: TransactionMethod) => string;
    readonly existing?: ExistingStep;
    /** The intent's own verdict layers, read from its typed call (`verdictLayersOfCall`). */
    readonly intentLayers?: readonly RouteLayer[];
}): RouteStage[] {
    // The operation acted on sits at the first hop that holds a call — a multisig or a delayed
    // proxy — reached through immediate proxies only: it stores exactly the call built so far.
    const step = input.existing?.kind === 'announced' ? undefined : input.existing;
    const stepAt = step
        ? input.hops.findIndex(hop => hop.kind === 'multisig' || hop.delay > 0)
        : -1;
    if (step) {
        const hop = input.hops[stepAt];
        if (hop?.kind !== 'multisig' || !sameKey(hop.multisig, step.multisig)) {
            throw new Error('The route does not reach the step it acts on');
        }
    }
    let call = input.intent;
    /** Innermost first, as they are built. */
    let layers: RouteLayer[] = [...(input.intentLayers ?? verdictLayersOf(input.intent) ?? [])];
    let kind: StageKind = 'submit';
    let executed: RouteStage | null = null;
    let announcement: RouteStage['announcement'];

    for (const [at, hop] of input.hops.entries()) {
        if (step && at === stepAt && hop.kind === 'multisig') {
            const checked = step.kind === 'multisig-execute' || step.callKnown;
            if (checked && input.hashOf(call).toLowerCase() !== step.callHash.toLowerCase()) {
                throw new Error('The call is not the one the step holds');
            }
            const definition = input.multisigs.get(hop.multisig);
            if (!definition || definition.threshold < 2) {
                throw new Error('An open operation needs its multisig of two or more');
            }
            const shared = {
                threshold: definition.threshold,
                other_signatories: otherSignatories(definition, hop.signatory),
            };
            const timepoint = { height: step.timepoint.height, index: step.timepoint.index };
            if (step.kind === 'multisig-execute') {
                call = {
                    moduleName: 'Multisig',
                    callName: 'as_multi',
                    args: {
                        ...shared,
                        maybe_timepoint: timepoint,
                        call,
                        max_weight: {
                            ref_time: step.maxWeight.ref_time,
                            proof_size: step.maxWeight.proof_size,
                        },
                    },
                };
                layers.push('multisig');
            } else if (step.kind === 'multisig-approve') {
                call = {
                    moduleName: 'Multisig',
                    callName: 'approve_as_multi',
                    args: {
                        ...shared,
                        maybe_timepoint: timepoint,
                        call_hash: step.callHash,
                        max_weight: openingMaxWeight(),
                    },
                };
                layers = ['multisig-approve'];
                kind = 'approve-multisig';
            } else {
                call = {
                    moduleName: 'Multisig',
                    callName: 'cancel_as_multi',
                    args: { ...shared, timepoint, call_hash: step.callHash },
                };
                layers = ['multisig-cancel'];
            }
            continue;
        }
        if (hop.kind === 'proxy' && hop.delay === 0) {
            call = {
                moduleName: 'Proxy',
                callName: 'proxy',
                args: { real: hop.real, force_proxy_type: hop.proxyType, call },
            };
            layers.push('proxy');
        } else if (hop.kind === 'proxy') {
            executed = {
                kind: 'execute-announced',
                signer: input.leaf,
                layers: ['proxy', ...[...layers].reverse()],
                method: {
                    moduleName: 'Proxy',
                    callName: 'proxy_announced',
                    args: {
                        delegate: hop.delegate,
                        real: hop.real,
                        force_proxy_type: hop.proxyType,
                        call,
                    },
                },
            };
            const callHash = input.hashOf(call);
            announcement = { real: hop.real, delegate: hop.delegate, callHash };
            call = {
                moduleName: 'Proxy',
                callName: 'announce',
                args: { real: hop.real, call_hash: callHash },
            };
            layers = ['announce'];
            kind = 'announce';
        } else {
            const definition = input.multisigs.get(hop.multisig);
            if (!definition) throw new Error('A multisig hop without its definition');
            const others = otherSignatories(definition, hop.signatory);
            if (definition.threshold === 1) {
                call = {
                    moduleName: 'Multisig',
                    callName: 'as_multi_threshold_1',
                    args: { other_signatories: others, call },
                };
                layers.push('multisig');
            } else {
                call = {
                    moduleName: 'Multisig',
                    callName: 'as_multi',
                    args: {
                        threshold: definition.threshold,
                        other_signatories: others,
                        maybe_timepoint: null,
                        call,
                        max_weight: openingMaxWeight(),
                    },
                };
                layers.push('multisig-open');
                // Past a step already folded in, the operation opened collects that step.
                kind = step ? 'open-step' : 'open-multisig';
            }
        }
    }

    const first: RouteStage = {
        kind,
        signer: input.leaf,
        method: call,
        layers: [...layers].reverse(),
        ...(announcement ? { announcement } : {}),
    };
    return executed ? [first, executed] : [first];
}

/**
 * The way a delegate pays for itself when its real consented to pay but cannot — the same
 * proxy call inside a one-item `batch`. The fee wrapper redirects only a top-level `proxy`
 * (transaction_payment_wrapper.rs 92-106, 120-125), so any other top call is paid by its signer;
 * `batch` rather than `batch_all`, which would add its filter against any further `batch_all`
 * below it (pallets/utility 337-346). `proxy` reports the inner call's failure as an event and
 * never fails itself, so the batch's atomicity changes nothing. Judged again before it is signed.
 */
export function leafPaysEnvelope(method: TransactionMethod): TransactionMethod {
    if (method.moduleName !== 'Proxy' || method.callName !== 'proxy') {
        throw new Error('Only a proxy call needs the envelope');
    }
    return { moduleName: 'Utility', callName: 'batch', args: { calls: [method] } };
}

/** A stage sent inside the leaf-paid envelope: the same stage, its call one batch item deeper. */
export function envelopedStage<S extends RouteStage>(stage: S): S {
    return {
        ...stage,
        method: leafPaysEnvelope(stage.method),
        layers: ['envelope', ...stage.layers],
    };
}

/**
 * The call a stage wraps one level down: a wrapper's `call`, or the leaf-paid envelope's one item.
 * Null at the call the wrappers carry.
 */
export function wrappedMethodOf(method: TransactionMethod): TransactionMethod | null {
    const isMethod = (value: unknown): value is TransactionMethod =>
        typeof value === 'object' && value !== null && 'moduleName' in value;
    if (method.moduleName === 'Utility' && method.callName === 'batch') {
        const calls = method.args.calls;
        return Array.isArray(calls) && calls.length === 1 && isMethod(calls[0]) ? calls[0] : null;
    }
    return isMethod(method.args.call) ? method.args.call : null;
}
