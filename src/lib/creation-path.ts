/**
 * Where a signed call creates pure proxies, and what each creation passes through before it runs:
 * read from the call's own bytes, so a creation is followed by the hashes the chain itself will
 * name — never guessed from a route or from "the one operation in the block" (§10.7).
 *
 * Each `as_multi` of a multisig of two or more on the way to a `create_pure` holds the call under
 * it until its signatories approve: the chain stores, and later names, that call's hash
 * (frame/multisig lib.rs 647-653). Each `announce` stores the hash of the call a delegate runs
 * later (pallets/proxy 446-480); the call itself is not in the bytes signed, so it is followed
 * only where this phone holds it — the call data of its own announcement. Who a creation runs as
 * is taken step by step from the same dispatch reader every rule uses (`unwrapDispatch`). Pure
 * apart from the reads it is given.
 */
import { callHashOf } from './call-hash';
import {
    accountOf,
    argOf,
    DESCRIBING,
    intOf,
    MAX_DISPATCH_DEPTH,
    unwrapDispatch,
} from './call-dispatch';
import type { CallNode } from './opening-call';
import { publicKeyOf, type PublicKeyHex } from './proxy-relations';
import type { CallStructure } from './subtensor-call-decoder';

/** One wait on the way to a creation: the record the chain keeps of it, by its own keys. */
export type CreationStep =
    /** An operation of `multisig` holding the call of `callHash` until it runs. */
    | { readonly kind: 'multisig'; readonly multisig: PublicKeyHex; readonly callHash: string }
    /** An announcement by `delegate` for `real` of the call of `callHash`. */
    | {
          readonly kind: 'announce';
          readonly real: PublicKeyHex;
          readonly delegate: PublicKeyHex;
          readonly callHash: string;
      };

/** A `create_pure` a call dispatches: as whom, with what, and what it waits on first. */
export interface CallCreation {
    readonly spawner: PublicKeyHex;
    readonly proxyType: string;
    readonly index: number;
    /** Outermost first: the order the chain runs them in. */
    readonly path: readonly CreationStep[];
}

export async function creationsIn(input: {
    readonly root: CallNode;
    /** The account the root call is dispatched as: its signer. */
    readonly origin: string;
    /** The call a node's bytes make, or null where this runtime cannot read them. */
    readonly read: (callHex: string) => Promise<CallStructure | null>;
    /** The call an `announce` names, where this phone holds its bytes. */
    readonly announced?: (callHash: string) => CallNode | null;
}): Promise<CallCreation[]> {
    const found: CallCreation[] = [];
    const walk = async (
        node: CallNode,
        origin: PublicKeyHex,
        path: readonly CreationStep[],
        depth: number
    ): Promise<void> => {
        if (depth > MAX_DISPATCH_DEPTH) return;
        const call = await input.read(node.hex);
        if (!call) return;
        if (call.pallet === 'Proxy' && call.call === 'create_pure') {
            const type = argOf(call, 'proxy_type');
            const index = intOf(argOf(call, 'index'));
            if (type?.kind === 'variant' && type.value === null && index !== null) {
                found.push({ spawner: origin, proxyType: type.name, index: Number(index), path });
            }
            return;
        }
        if (call.pallet === 'Proxy' && call.call === 'announce') {
            const real = accountOf(argOf(call, 'real'));
            const later = node.callHash ? input.announced?.(node.callHash) : null;
            if (real && node.callHash && later) {
                // `proxy_announced` runs it as `real`, once the delay has passed.
                const step = {
                    kind: 'announce' as const,
                    real,
                    delegate: origin,
                    callHash: node.callHash.toLowerCase(),
                };
                await walk(later, real, [...path, step], depth + 1);
            }
            return;
        }
        const step = unwrapDispatch(call, origin, DESCRIBING);
        const [first, second] = node.inner;
        switch (step.kind) {
            case 'proxy':
                if (first) await walk(first, step.real, path, depth + 1);
                return;
            case 'multisig': {
                if (!first) return;
                const held =
                    step.threshold >= 2
                        ? [
                              ...path,
                              {
                                  kind: 'multisig' as const,
                                  multisig: step.multisig,
                                  callHash: callHashOf(first.hex).toLowerCase(),
                              },
                          ]
                        : path;
                await walk(first, step.multisig, held, depth + 1);
                return;
            }
            case 'derivative':
                if (first) await walk(first, step.account, path, depth + 1);
                return;
            case 'batch':
                for (const item of node.inner) await walk(item, origin, path, depth + 1);
                return;
            case 'if-else':
                if (first) await walk(first, origin, path, depth + 1);
                if (second) await walk(second, origin, path, depth + 1);
                return;
            default:
                return;
        }
    };
    await walk(input.root, publicKeyOf(input.origin), [], 0);
    return found;
}
