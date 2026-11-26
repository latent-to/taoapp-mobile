/**
 * The call an open multisig operation holds, read from the extrinsic that opened it (§7.5,
 * the call-data ladder's block rung): the operation's timepoint names that extrinsic, whose
 * call is walked through the wrappers a route may have put around the opening — `proxy`,
 * `proxy_announced`, the batches, `as_derivative`, a nested threshold-1 multisig — down to the
 * `as_multi` carrying a call of the operation's own hash. The hash is the gate: a call is taken
 * only when its bytes hash to the operation's hash, however it was decoded. An operation opened
 * by `approve_as_multi` carries no call on chain: only a share can bring it.
 */
import type { TypeRegistry } from '@polkadot/types';
import { callHashOf } from './call-hash';

/** A call as the walk reads it: its name, its bytes, and the calls it carries. */
export interface CallNode {
    readonly pallet: string;
    readonly call: string;
    readonly hex: string;
    /** For an approval by hash: the hash it names. */
    readonly callHash?: string;
    /** The calls it carries, in argument order. */
    readonly inner: readonly CallNode[];
}

export type OpeningCall =
    | { readonly status: 'found'; readonly callHex: string }
    /** Opened by an approval naming only the hash: the call is on no block. */
    | { readonly status: 'share-only' }
    | { readonly status: 'not-found' };

const WRAPPERS = new Set([
    'Proxy.proxy',
    'Proxy.proxy_announced',
    'Utility.batch',
    'Utility.batch_all',
    'Utility.force_batch',
    'Utility.as_derivative',
    'Multisig.as_multi_threshold_1',
]);

/** Walks `root` for the opening of the operation of `callHash`; at most `depth` wrappers deep. */
export function openingCallOf(root: CallNode, callHash: string, depth = 8): OpeningCall {
    const wanted = callHash.toLowerCase();
    let shareOnly = false;
    const walk = (node: CallNode, left: number): string | null => {
        const name = `${node.pallet}.${node.call}`;
        if (name === 'Multisig.as_multi') {
            const carried = node.inner[0];
            if (carried && callHashOf(carried.hex).toLowerCase() === wanted) return carried.hex;
            return null;
        }
        if (name === 'Multisig.approve_as_multi') {
            if (node.callHash?.toLowerCase() === wanted) shareOnly = true;
            return null;
        }
        if (!WRAPPERS.has(name) || left === 0) return null;
        for (const inner of node.inner) {
            const found = walk(inner, left - 1);
            if (found) return found;
        }
        return null;
    };
    const found = walk(root, depth);
    if (found) return { status: 'found', callHex: found };
    return shareOnly ? { status: 'share-only' } : { status: 'not-found' };
}

type CodecLike = { toHex(): string; toU8a(): Uint8Array };
type CallLike = CodecLike & {
    section: string;
    method: string;
    args: readonly CodecLike[];
    callIndex: Uint8Array;
    meta: { name: { toString(): string }; args: readonly { name: { toString(): string } }[] };
};

const isCall = (value: unknown): value is CallLike =>
    typeof value === 'object' &&
    value !== null &&
    (value as CallLike).callIndex instanceof Uint8Array;

/**
 * The walk's view of a call decoded by a registry holding the runtime's metadata. Pallet and
 * call names as the runtime spells them (`Multisig`, `as_multi`); a call's bytes as the chain
 * hashes them.
 */
export function callNodeOf(registry: TypeRegistry, callHex: string): CallNode {
    const toNode = (call: CallLike): CallNode => {
        const { section } = registry.findMetaCall(call.callIndex);
        const pallet = registry.metadata.pallets
            .find(entry => entry.name.toString().toLowerCase() === section.toLowerCase())
            ?.name.toString();
        const inner: CallNode[] = [];
        let callHash: string | undefined;
        call.args.forEach((arg, at) => {
            if (isCall(arg)) inner.push(toNode(arg));
            else if (Array.isArray(arg)) {
                for (const item of arg) if (isCall(item)) inner.push(toNode(item));
            }
            // The registry names arguments in camelCase: `call_hash` reads as `callHash`.
            if (call.meta.args[at]?.name.toString() === 'callHash') callHash = arg.toHex();
        });
        return {
            pallet: pallet ?? section,
            call: call.meta.name.toString(),
            hex: call.toHex(),
            ...(callHash ? { callHash } : {}),
            inner,
        };
    };
    return toNode(registry.createType('Call', callHex) as unknown as CallLike);
}
