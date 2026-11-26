/**
 * One step of a call's dispatch, as the runtime takes it: what a call dispatches, and as whom.
 * The one place the wrappers are named — the filter evaluator judges each step, the call's summary
 * describes it, the accounts a call acts for and the pures it removes are found by it — so a
 * wrapper the chain adds is taught here once, for all of them. Pure.
 *
 * What it mirrors (subtensor release-478 to v482; live spec 482), argument checks only — the
 * relations, the filters and the state are the evaluator's (`judge`):
 * - `proxy` / `proxy_announced` (pallets/proxy): the inner call runs as `real`, through a relation
 *   of the delegate (the signer for `proxy`, named for `proxy_announced`), its type forced or not.
 * - `as_multi` / `as_multi_threshold_1` (frame/multisig): the inner call runs as the multisig the
 *   signer and its other signatories derive, after the pallet's own checks (318-321, 637-642,
 *   767-785); `approve_as_multi` / `cancel_as_multi` dispatch nothing.
 * - the utility fork (pallets/utility): batch, batch_all and force_batch dispatch each item as the
 *   same origin; `as_derivative` as a derived account; `if_else` its main call and, should that
 *   fail, its fallback; dispatch_as / with_weight / dispatch_as_fallible are Root-only.
 * - Sudo is Root-only; EVM, Ethereum, Contracts, a crowdloan's finalize and the shield's stored
 *   extrinsic dispatch what this reader never sees.
 */
import { u8aToHex } from '@polkadot/util';
import { createKeyDerived } from '@polkadot/util-crypto';
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import { callsIn, type CallStructure, type CallValue } from './subtensor-call-decoder';
import { deriveMultisigAddress } from './wallet-recovery';

/** Why a call's arguments do not make a dispatch the chain would take. */
export type DispatchFault = 'unknown-argument' | 'invalid-call';

export type BatchMode = 'batch' | 'batch_all' | 'force_batch';

export type DispatchStep =
    /** Runs `inner` as `real`, through a relation of `delegate` (`force`: the type named). */
    | {
          readonly kind: 'proxy';
          readonly announced: boolean;
          readonly real: PublicKeyHex;
          readonly delegate: PublicKeyHex;
          readonly force: string | null;
          readonly inner: CallStructure;
      }
    /** Runs `inner` as `multisig`, on a fresh origin, once `threshold` signatories approve. */
    | {
          readonly kind: 'multisig';
          readonly multisig: PublicKeyHex;
          readonly threshold: number;
          readonly inner: CallStructure;
      }
    /** An approval or a cancellation by hash: dispatches nothing. */
    | {
          readonly kind: 'multisig-hash';
          readonly multisig: PublicKeyHex;
          readonly threshold: number;
      }
    /** Each item as the same origin; an item that is not a call is null, in its place. */
    | {
          readonly kind: 'batch';
          readonly mode: BatchMode;
          readonly items: readonly (CallStructure | null)[];
      }
    | { readonly kind: 'derivative'; readonly account: PublicKeyHex; readonly inner: CallStructure }
    /** `main`, and `fallback` only should `main` fail — with what `main` did rolled back. */
    | { readonly kind: 'if-else'; readonly main: CallStructure; readonly fallback: CallStructure }
    | { readonly kind: 'root-only' }
    /** Dispatches a call this reader never sees. */
    | { readonly kind: 'hidden' }
    /** Carries a call this reader does not unwrap: its dispatch is not seen. */
    | { readonly kind: 'opaque' }
    | { readonly kind: 'invalid'; readonly fault: DispatchFault }
    /** Dispatches nothing further: the call itself. */
    | { readonly kind: 'leaf' };

const UTILITY_BATCHES = new Set<string>(['batch', 'batch_all', 'force_batch']);
/**
 * Calls that dispatch a call this reader never sees: a crowdloan's stored call on finalize
 * (pallets/crowdloan 641-664), the shield's stored extrinsic (pallets/shield 519-558), and
 * whatever an EVM or contract call reaches through the precompiles.
 */
const HIDDEN_DISPATCH_PALLETS = new Set(['EVM', 'Ethereum', 'Contracts']);
const HIDDEN_DISPATCH_CALLS = new Set(['Crowdloan.finalize', 'MevShield.store_encrypted']);
const ROOT_ONLY_UTILITY = new Set(['dispatch_as', 'with_weight', 'dispatch_as_fallible']);

export const isBatch = (call: CallStructure) =>
    call.pallet === 'Utility' && UTILITY_BATCHES.has(call.call);

export function argOf(call: CallStructure, name: string): CallValue | undefined {
    return call.args.find(arg => arg.name === name)?.value;
}

/** The account an argument names: an `Id` MultiAddress or a bare account; else null. */
export function accountOf(value: CallValue | undefined): PublicKeyHex | null {
    if (value?.kind === 'account') return value.publicKey;
    if (value?.kind === 'variant' && value.name === 'Id' && value.value?.kind === 'account') {
        return value.value.publicKey;
    }
    return null;
}

export function innerCall(value: CallValue | undefined): CallStructure | null {
    return value?.kind === 'call' ? value.call : null;
}

export function intOf(value: CallValue | undefined): bigint | null {
    return value?.kind === 'int' ? value.value : null;
}

/** Whether a value carries a call anywhere inside it. */
export function carriesCall(value: CallValue): boolean {
    return callsIn(value).length > 0;
}

/** `Option<ProxyType>`: the name, null for None, undefined when not that shape. */
function forcedType(value: CallValue | undefined): string | null | undefined {
    if (value?.kind === 'none') return null;
    if (value?.kind === 'some' && value.value.kind === 'variant' && value.value.value === null) {
        return value.value.name;
    }
    return undefined;
}

/** `Utility::derivative_account_id`: blake2_256("modlpy/utilisuba" ++ who ++ index u16). */
export function derivativeAccount(who: PublicKeyHex, index: number): PublicKeyHex {
    return u8aToHex(createKeyDerived(who, index));
}

/**
 * The multisig an `as_multi` from `who` acts for, after the pallet's own checks
 * (frame/multisig 318-321, 637-642, 767-785): at least one other signatory and fewer than
 * `MaxSignatories`, strictly ascending, never the sender.
 */
function multisigOf(
    who: PublicKeyHex,
    call: CallStructure,
    threshold: number,
    maxSignatories: number
): PublicKeyHex | DispatchFault {
    const others = argOf(call, 'other_signatories');
    if (others?.kind !== 'list') return 'unknown-argument';
    const keys: PublicKeyHex[] = [];
    for (const item of others.items) {
        if (item.kind !== 'account') return 'unknown-argument';
        keys.push(item.publicKey);
    }
    if (keys.length === 0 || keys.length >= maxSignatories) return 'invalid-call';
    for (let index = 0; index < keys.length; index++) {
        if (index > 0 && !(keys[index - 1] < keys[index])) return 'invalid-call';
        if (keys[index] === who) return 'invalid-call';
    }
    try {
        return publicKeyOf(deriveMultisigAddress([who, ...keys], threshold));
    } catch {
        return 'unknown-argument';
    }
}

/** The multisig's threshold: 1 for `as_multi_threshold_1`, else at least 2. */
function thresholdOf(call: CallStructure): number | DispatchFault {
    if (call.call === 'as_multi_threshold_1') return 1;
    const value = intOf(argOf(call, 'threshold'));
    if (value === null) return 'unknown-argument';
    if (value < 2n) return 'invalid-call';
    return Number(value);
}

/** What `call`, dispatched as `origin`, dispatches next. */
export function unwrapDispatch(
    call: CallStructure,
    origin: PublicKeyHex,
    options: { readonly maxSignatories: number }
): DispatchStep {
    const invalid = (fault: DispatchFault): DispatchStep => ({ kind: 'invalid', fault });
    if (call.pallet === 'Sudo') return { kind: 'root-only' };
    if (
        HIDDEN_DISPATCH_PALLETS.has(call.pallet) ||
        HIDDEN_DISPATCH_CALLS.has(`${call.pallet}.${call.call}`)
    ) {
        return { kind: 'hidden' };
    }
    if (call.pallet === 'Proxy' && (call.call === 'proxy' || call.call === 'proxy_announced')) {
        const announced = call.call === 'proxy_announced';
        const real = accountOf(argOf(call, 'real'));
        const delegate = announced ? accountOf(argOf(call, 'delegate')) : origin;
        const force = forcedType(argOf(call, 'force_proxy_type'));
        const inner = innerCall(argOf(call, 'call'));
        if (!real || !delegate || force === undefined || !inner) {
            return invalid('unknown-argument');
        }
        return { kind: 'proxy', announced, real, delegate, force, inner };
    }
    if (
        call.pallet === 'Multisig' &&
        (call.call === 'as_multi' || call.call === 'as_multi_threshold_1')
    ) {
        const threshold = thresholdOf(call);
        if (typeof threshold !== 'number') return invalid(threshold);
        const inner = innerCall(argOf(call, 'call'));
        if (!inner) return invalid('unknown-argument');
        const multisig = multisigOf(origin, call, threshold, options.maxSignatories);
        if (multisig === 'unknown-argument' || multisig === 'invalid-call')
            return invalid(multisig);
        return { kind: 'multisig', multisig, threshold, inner };
    }
    if (
        call.pallet === 'Multisig' &&
        (call.call === 'approve_as_multi' || call.call === 'cancel_as_multi')
    ) {
        const value = intOf(argOf(call, 'threshold'));
        if (value === null) return invalid('unknown-argument');
        if (value < 2n) return invalid('invalid-call');
        const multisig = multisigOf(origin, call, Number(value), options.maxSignatories);
        if (multisig === 'unknown-argument' || multisig === 'invalid-call')
            return invalid(multisig);
        return { kind: 'multisig-hash', multisig, threshold: Number(value) };
    }
    if (call.pallet === 'Utility') {
        if (ROOT_ONLY_UTILITY.has(call.call)) return { kind: 'root-only' };
        if (UTILITY_BATCHES.has(call.call)) {
            const calls = argOf(call, 'calls');
            if (calls?.kind !== 'list') return invalid('unknown-argument');
            return {
                kind: 'batch',
                mode: call.call as BatchMode,
                items: calls.items.map(item => (item.kind === 'call' ? item.call : null)),
            };
        }
        if (call.call === 'as_derivative') {
            const index = intOf(argOf(call, 'index'));
            const inner = innerCall(argOf(call, 'call'));
            if (index === null || !inner) return invalid('unknown-argument');
            return { kind: 'derivative', account: derivativeAccount(origin, Number(index)), inner };
        }
        if (call.call === 'if_else') {
            const main = innerCall(argOf(call, 'main'));
            const fallback = innerCall(argOf(call, 'fallback'));
            if (!main || !fallback) return invalid('unknown-argument');
            return { kind: 'if-else', main, fallback };
        }
    }
    if (call.args.some(arg => carriesCall(arg.value))) return { kind: 'opaque' };
    return { kind: 'leaf' };
}

/** The calls a step dispatches next, each with the origin it runs as. */
export function dispatchedBy(
    step: DispatchStep,
    origin: PublicKeyHex
): { readonly call: CallStructure; readonly origin: PublicKeyHex }[] {
    switch (step.kind) {
        case 'proxy':
            return [{ call: step.inner, origin: step.real }];
        case 'multisig':
            return [{ call: step.inner, origin: step.multisig }];
        case 'derivative':
            return [{ call: step.inner, origin: step.account }];
        case 'batch':
            return step.items.flatMap(item => (item ? [{ call: item, origin }] : []));
        case 'if-else':
            return [
                { call: step.main, origin },
                { call: step.fallback, origin },
            ];
        default:
            return [];
    }
}

/** Free-TAO upper bounds only: stake availability and incoming credits are not proved here. */
export type CallFunding =
    | {
          readonly supported: true;
          readonly debits: ReadonlyMap<PublicKeyHex, bigint>;
          readonly debitOnly: boolean;
      }
    | { readonly supported: false; readonly call: string };

export function callFunding(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number }
): CallFunding {
    const visit = (node: CallStructure, origin: PublicKeyHex, depth: number): CallFunding => {
        const unsupported = (): CallFunding => ({
            supported: false,
            call: `${node.pallet}.${node.call}`,
        });
        if (depth > MAX_DISPATCH_DEPTH) return unsupported();
        const step = unwrapDispatch(node, origin, options);
        const merge = (parts: readonly CallFunding[], maximum = false): CallFunding => {
            const debits = new Map<PublicKeyHex, bigint>();
            let debitOnly = true;
            for (const part of parts) {
                if (!part.supported) return part;
                debitOnly &&= part.debitOnly;
                for (const [payer, amount] of part.debits) {
                    const previous = debits.get(payer) ?? 0n;
                    debits.set(
                        payer,
                        maximum ? (previous > amount ? previous : amount) : previous + amount
                    );
                }
            }
            return { supported: true, debits, debitOnly };
        };
        if (step.kind === 'if-else') {
            const parts = dispatchedBy(step, origin).map(child =>
                visit(child.call, child.origin, depth + 1)
            );
            if (parts.some(part => !part.supported || !part.debitOnly)) return unsupported();
            // Standard Subtensor dispatchables use with_storage_layer: Err rolls the main
            // branch back before Utility.if_else dispatches fallback from the same state.
            return merge(parts, true);
        }
        if (step.kind === 'multisig' && step.threshold !== 1) return unsupported();
        if (step.kind === 'batch' && step.items.some(item => item === null)) return unsupported();
        if (['proxy', 'derivative', 'multisig', 'batch'].includes(step.kind)) {
            const combined = merge(
                dispatchedBy(step, origin).map(child => visit(child.call, child.origin, depth + 1))
            );
            // Announced execution adjusts a reserve before its inner call.
            return combined.supported && step.kind === 'proxy' && step.announced
                ? { ...combined, debitOnly: false }
                : combined;
        }
        if (step.kind !== 'leaf') return unsupported();
        const integer = (name: string) => {
            const value = intOf(argOf(node, name));
            return value !== null && value >= 0n;
        };
        const account = (name: string) => accountOf(argOf(node, name)) !== null;
        const bytes = (name: string) => {
            const value = argOf(node, name);
            return value?.kind === 'bytes' && /^0x(?:[0-9a-f]{2})*$/i.test(value.hex);
        };
        const optionalInteger = (name: string) => {
            const value = argOf(node, name);
            return (
                value?.kind === 'none' ||
                (value?.kind === 'some' && value.value.kind === 'int' && value.value.value >= 0n)
            );
        };
        const zero = (): CallFunding => ({ supported: true, debits: new Map(), debitOnly: false });
        if (
            node.pallet === 'Balances' &&
            ['transfer_keep_alive', 'transfer_allow_death', 'transfer'].includes(node.call)
        ) {
            if (!account('dest') || !integer('value')) return unsupported();
            return {
                supported: true,
                debits: new Map([[origin, intOf(argOf(node, 'value'))!]]),
                debitOnly: true,
            };
        }
        if (node.pallet === 'SubtensorModule') {
            if (['add_stake', 'add_stake_limit', 'stake_into_basket'].includes(node.call)) {
                if (
                    !account('hotkey') ||
                    !integer('amount_staked') ||
                    (node.call !== 'stake_into_basket' && !integer('netuid')) ||
                    (node.call === 'add_stake_limit' &&
                        (!integer('limit_price') || argOf(node, 'allow_partial')?.kind !== 'bool'))
                )
                    return unsupported();
                // AMM fees come out of this signed amount; never add them a second time.
                return {
                    supported: true,
                    debits: new Map([[origin, intOf(argOf(node, 'amount_staked'))!]]),
                    debitOnly: true,
                };
            }
            if (
                ['remove_stake', 'remove_stake_limit', 'remove_stake_full_limit'].includes(
                    node.call
                )
            ) {
                if (
                    !account('hotkey') ||
                    !integer('netuid') ||
                    (node.call !== 'remove_stake_full_limit' && !integer('amount_unstaked')) ||
                    (node.call === 'remove_stake_limit' &&
                        (!integer('limit_price') ||
                            argOf(node, 'allow_partial')?.kind !== 'bool')) ||
                    (node.call === 'remove_stake_full_limit' && !optionalInteger('limit_price'))
                )
                    return unsupported();
                return zero();
            }
            if (
                ['move_stake', 'move_stake_limit', 'swap_stake', 'swap_stake_limit'].includes(
                    node.call
                )
            ) {
                if (
                    !integer('origin_netuid') ||
                    !integer('destination_netuid') ||
                    !integer('alpha_amount') ||
                    (node.call.startsWith('move_')
                        ? !account('origin_hotkey') || !account('destination_hotkey')
                        : !account('hotkey')) ||
                    (node.call.endsWith('_limit') &&
                        (!integer('limit_price') || argOf(node, 'allow_partial')?.kind !== 'bool'))
                )
                    return unsupported();
                return zero();
            }
            const subnets = argOf(node, 'subnets');
            if (
                node.call === 'claim_root' &&
                subnets?.kind === 'list' &&
                subnets.items.every(item => item.kind === 'int' && item.value >= 0n)
            )
                return zero();
            if (node.call === 'claim_root_with_hotkey' && account('hotkey')) return zero();
            // Conviction locks only update storage; their amount is existing alpha, not TAO.
            if (
                node.call === 'lock_stake' &&
                account('hotkey') &&
                integer('netuid') &&
                integer('amount')
            )
                return zero();
            if (node.call === 'move_lock' && account('destination_hotkey') && integer('netuid'))
                return zero();
            if (
                node.call === 'set_perpetual_lock' &&
                integer('netuid') &&
                argOf(node, 'enabled')?.kind === 'bool'
            )
                return zero();
            const identity =
                node.call === 'set_identity'
                    ? [
                          'name',
                          'url',
                          'github_repo',
                          'image',
                          'discord',
                          'description',
                          'additional',
                      ]
                    : node.call === 'set_subnet_identity'
                      ? [
                            'subnet_name',
                            'github_repo',
                            'subnet_contact',
                            'subnet_url',
                            'discord',
                            'description',
                            'logo_url',
                            'additional',
                        ]
                      : null;
            if (
                identity &&
                identity.every(bytes) &&
                (node.call === 'set_identity' || integer('netuid'))
            )
                return zero();
        }
        if (node.pallet === 'Proxy') {
            if (
                node.call === 'set_real_pays_fee' &&
                account('delegate') &&
                argOf(node, 'pays_fee')?.kind === 'bool'
            )
                return zero();
            if (
                ['add_proxy', 'remove_proxy'].includes(node.call) &&
                account('delegate') &&
                argOf(node, 'proxy_type')?.kind === 'variant' &&
                integer('delay')
            )
                return zero();
            if (node.call === 'remove_proxies') return zero();
            if (
                node.call === 'create_pure' &&
                argOf(node, 'proxy_type')?.kind === 'variant' &&
                integer('delay') &&
                integer('index')
            )
                return zero();
            if (
                node.call === 'kill_pure' &&
                account('spawner') &&
                argOf(node, 'proxy_type')?.kind === 'variant' &&
                ['index', 'height', 'ext_index'].every(integer)
            )
                return zero();
            if (
                ['announce', 'remove_announcement', 'reject_announcement'].includes(node.call) &&
                account(node.call === 'reject_announcement' ? 'delegate' : 'real') &&
                bytes('call_hash') &&
                (argOf(node, 'call_hash') as { hex: string }).hex.length === 66
            )
                return zero();
        }
        if (node.pallet === 'System' && node.call === 'remark' && bytes('remark')) {
            return { supported: true, debits: new Map(), debitOnly: true };
        }
        return unsupported();
    };
    try {
        return visit(call, root, 0);
    } catch {
        return { supported: false, call: `${call.pallet}.${call.call}` };
    }
}

/** Lists whose deposits a removal/execution can change, including rejection by the real. */
export function announcementDepositorsIn(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number }
): PublicKeyHex[] {
    const delegates = new Set(announcementsIn(call, root, options).map(item => item.delegate));
    walkDispatch(call, root, options, (node, origin, step) => {
        if (step.kind === 'proxy' && step.announced) delegates.add(step.delegate);
        if (node.pallet !== 'Proxy') return;
        if (node.call === 'remove_announcement') delegates.add(origin);
        if (node.call === 'reject_announcement') {
            const delegate = accountOf(argOf(node, 'delegate'));
            if (delegate) delegates.add(delegate);
        }
    });
    return [...delegates];
}

/** Every dispatch origin whose balance or proxy deposit the operation can touch. */
export function fundingAccountsIn(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number }
): PublicKeyHex[] {
    const accounts = new Set<PublicKeyHex>([
        root,
        ...announcementDepositorsIn(call, root, options),
    ]);
    walkDispatch(call, root, options, (_node, origin) => {
        accounts.add(origin);
    });
    return [...accounts];
}

/** How deep wrapped calls are followed; deeper is refused, as the decoder refuses it. */
export const MAX_DISPATCH_DEPTH = 32;

/**
 * For describing a call rather than judging it: the chain's own limit on signatories refuses
 * more, and the multisig an `as_multi` acts for is derived the same either way.
 */
export const DESCRIBING = { maxSignatories: Number.MAX_SAFE_INTEGER } as const;

/**
 * Every call `call` dispatches, at any depth, the outer first, each with the account it runs as
 * and its step. A step that dispatches nothing more ends its branch; past
 * `MAX_DISPATCH_DEPTH` nothing is followed.
 */
export function walkDispatch(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number },
    visit: (call: CallStructure, origin: PublicKeyHex, step: DispatchStep, depth: number) => void
): void {
    const walk = (node: CallStructure, origin: PublicKeyHex, depth: number) => {
        if (depth > MAX_DISPATCH_DEPTH) return;
        const step = unwrapDispatch(node, origin, options);
        visit(node, origin, step, depth);
        for (const next of dispatchedBy(step, origin)) walk(next.call, next.origin, depth + 1);
    };
    walk(call, publicKeyOf(root), 0);
}

/**
 * Every account a call acts for through a proxy, at any depth: the `real` of each `proxy`,
 * `proxy_announced` and `announce` it dispatches. The rules judge each such layer by that
 * account's own proxy list, so a plan reads them all — not only the accounts on its route. A
 * layer that dispatches what this reader cannot see is refused by the rules, and read no further.
 */
export function proxyRealsIn(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number }
): PublicKeyHex[] {
    const out = new Set<PublicKeyHex>();
    walkDispatch(call, root, options, (node, _origin, step) => {
        if (step.kind === 'proxy') out.add(step.real);
        if (node.pallet === 'Proxy' && node.call === 'announce') {
            const real = accountOf(argOf(node, 'real'));
            if (real) out.add(real);
        }
    });
    return [...out];
}

/**
 * Every announcement a call makes, at any depth: each `Proxy.announce` with the account that
 * dispatches it — the announcing delegate, whose deposit grows and whose list may be full — its
 * real and the hash it announces. A multisig announcing through an immediate proxy
 * announces as that proxy's real, not as the multisig.
 */
export function announcementsIn(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number }
): { readonly delegate: PublicKeyHex; readonly real: PublicKeyHex; readonly callHash: string }[] {
    const out: { delegate: PublicKeyHex; real: PublicKeyHex; callHash: string }[] = [];
    walkDispatch(call, root, options, (node, origin) => {
        if (node.pallet !== 'Proxy' || node.call !== 'announce') return;
        const real = accountOf(argOf(node, 'real'));
        const hash = argOf(node, 'call_hash');
        const callHash = hash?.kind === 'bytes' ? hash.hex : null;
        if (real && callHash) out.push({ delegate: origin, real, callHash });
    });
    return out;
}

/**
 * The fee consents a call's own proxies may move its fee by: each plain `proxy`'s real with the
 * account that dispatches it (`RealPaysFeeConsentV1(real, delegate)`, which the fee wrapper
 * follows down three `proxy` levels in all, spec 482). One pair per proxy, never more.
 */
export function proxyFeeConsentsIn(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number }
): { readonly real: PublicKeyHex; readonly delegate: PublicKeyHex }[] {
    const out = new Map<string, { real: PublicKeyHex; delegate: PublicKeyHex }>();
    walkDispatch(call, root, options, (_node, _origin, step) => {
        if (step.kind === 'proxy' && !step.announced) {
            out.set(`${step.real}:${step.delegate}`, { real: step.real, delegate: step.delegate });
        }
    });
    return [...out.values()];
}

/**
 * The relations a call ends (`remove_proxy`), each with the real it is dispatched as — what a
 * run of an announced or approved call removed, for the cleanup at its verdict. Only what
 * the walk follows: a removal it cannot see is not cleaned up, and its row stays.
 */
export function removedRelations(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number } = DESCRIBING
): {
    readonly real: PublicKeyHex;
    readonly delegate: PublicKeyHex;
    readonly proxyType: string;
    readonly delay: number;
}[] {
    const out: ReturnType<typeof removedRelations> = [];
    walkDispatch(call, root, options, (node, origin) => {
        if (node.pallet !== 'Proxy' || node.call !== 'remove_proxy') return;
        const delegate = accountOf(argOf(node, 'delegate'));
        const type = argOf(node, 'proxy_type');
        const delay = intOf(argOf(node, 'delay'));
        if (!delegate || type?.kind !== 'variant' || delay === null) return;
        out.push({ real: origin, delegate, proxyType: type.name, delay: Number(delay) });
    });
    return out;
}

/**
 * The accounts a call would remove for good (`kill_pure`), each as the account it is dispatched
 * as — through every proxy, multisig and derivative around it. A `kill_pure` inside a layer this
 * reader cannot follow is still found, as the account that layer runs as: never skipped. What a
 * pure holds is read again for each before such a call is executed or approved to run (§10.4).
 */
export function killedAccounts(
    call: CallStructure,
    root: PublicKeyHex,
    options: { readonly maxSignatories: number } = DESCRIBING
): PublicKeyHex[] {
    const out = new Set<PublicKeyHex>();
    const kills = (node: CallStructure) => node.pallet === 'Proxy' && node.call === 'kill_pure';
    walkDispatch(call, root, options, (node, origin, step, depth) => {
        if (kills(node)) out.add(origin);
        // A batch item that is not a call is not followed: what it holds is looked through.
        const followed =
            (dispatchedBy(step, origin).length > 0 &&
                !(step.kind === 'batch' && step.items.includes(null))) ||
            step.kind === 'leaf';
        if (followed && depth < MAX_DISPATCH_DEPTH) return;
        // Not followed: whatever it carries is looked through whole, as this layer's account.
        const inside = (value: CallValue): void =>
            callsIn(value).forEach(inner => {
                if (kills(inner)) out.add(origin);
                inner.args.forEach(arg => inside(arg.value));
            });
        node.args.forEach(arg => inside(arg.value));
    });
    return [...out];
}
