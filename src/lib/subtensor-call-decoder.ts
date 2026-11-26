/**
 * Metadata-driven decoder for call data someone else built — a site asking this app to sign.
 *
 * The encoder's mirror: pallet and call come from the first two bytes, the arguments from
 * the call's own codec, and an argument that is itself a call (a batch's calls, the call a
 * proxy dispatches) is decoded in turn, so the review shows what will actually run.
 *
 * Decoding is only half of reading: bytes left after the arguments, or arguments that do not
 * encode back to the same bytes, mean the call is not what its decoding says, and the result
 * is `undecodable` rather than a reading the bytes do not support.
 */
import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { Binary, decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { hexToU8a, u8aConcat, u8aEq, u8aToHex, u8aToString } from '@polkadot/util';
import { callHashOf } from './call-hash';
import { decodeAddress } from '@polkadot/util-crypto';

/**
 * How deep wrapped calls are followed. A real one nests a batch in a proxy, a few levels;
 * deeper than this is a call built to be unreadable, and it is refused, not shown partly.
 */
const MAX_DEPTH = 32;

export interface DecodedArg {
    readonly name: string;
    /** One line of text: numbers in full, bytes as hex, addresses as SS58. */
    readonly value: string;
    /**
     * When the argument is one account (`AccountId32`, `MultiAddress::Id`): its SS58 address,
     * so a view can name it. A list of accounts stays text.
     */
    readonly account?: string;
}

export interface DecodedCall {
    /** As the runtime names them: `SubtensorModule`, `add_stake`. */
    readonly pallet: string;
    readonly call: string;
    /** Every argument that is not itself a call. */
    readonly args: readonly DecodedArg[];
    /** The calls this one carries — a batch's calls, the call a proxy dispatches. */
    readonly inner: readonly DecodedCall[];
    /**
     * For a carried call, the argument of the call carrying it: `call`, `calls`, or `main` and
     * `fallback` — which of an `if_else`'s two runs only should the other fail.
     */
    readonly via?: string;
}

export type CallDecodeResult =
    | { readonly status: 'decoded'; readonly call: DecodedCall }
    | {
          readonly status: 'undecodable';
          readonly reason: 'pallet-unknown' | 'call-unknown' | 'args-invalid';
      };

/**
 * A decoded argument by its type, for code that has to reason about a call — filter checks,
 * amounts compared against limits — rather than show it. Every integer is a `bigint`, bytes
 * and accounts are lowercase hex (an account as its 32-byte public key), and a call carries its
 * pallet and call indices, which is how the chain's own filters name them.
 */
export type CallValue =
    | { readonly kind: 'int'; readonly value: bigint }
    | { readonly kind: 'bool'; readonly value: boolean }
    | { readonly kind: 'text'; readonly value: string }
    | { readonly kind: 'bytes'; readonly hex: string }
    | { readonly kind: 'account'; readonly publicKey: string }
    | {
          readonly kind: 'variant';
          readonly name: string;
          readonly index: number;
          readonly value: CallValue | null;
      }
    | { readonly kind: 'none' }
    | { readonly kind: 'some'; readonly value: CallValue }
    /** `()` outside an enum case: a field or element that holds nothing. */
    | { readonly kind: 'unit' }
    | { readonly kind: 'list'; readonly items: readonly CallValue[] }
    | { readonly kind: 'struct'; readonly fields: Readonly<Record<string, CallValue>> }
    | { readonly kind: 'call'; readonly call: CallStructure };

export interface CallStructure {
    /** Hash of this call's exact metadata-encoded bytes, including a nested call. */
    readonly callHash?: string;
    readonly pallet: string;
    readonly palletIndex: number;
    readonly call: string;
    readonly callIndex: number;
    /** In the call's own argument order, a call argument included. */
    readonly args: readonly { readonly name: string; readonly value: CallValue }[];
}

export type CallReadResult =
    | { readonly status: 'read'; readonly call: CallStructure }
    | {
          readonly status: 'undecodable';
          readonly reason: 'pallet-unknown' | 'call-unknown' | 'args-invalid';
      };

export interface SubtensorCallDecoder {
    decodeCall(callData: Uint8Array | string): CallDecodeResult;
    /** The same call, read by type instead of drawn as text; refused on exactly the same bytes. */
    readCall(callData: Uint8Array | string): CallReadResult;
}

class CallDecodeError extends Error {
    constructor(readonly reason: 'pallet-unknown' | 'call-unknown' | 'args-invalid') {
        super(reason);
    }
}

type LookupDef = { tag: string; value: unknown };
type Variant = { name: string; index: number };

/** The parts of a metadata-builders lookup entry a typed read walks. */
type TypeEntry = {
    id: number;
    type: string;
    value?: unknown;
    idx?: number;
};

export function createSubtensorCallDecoder(metadata: Uint8Array): SubtensorCallDecoder {
    const unified = unifyMetadata(decAnyMetadata(metadata));
    const types = getLookupFn(unified);
    const builder = getDynamicBuilder(types);
    const lookup = unified.lookup as unknown as readonly { def: LookupDef }[];

    function callsOf(pallet: (typeof unified.pallets)[number]): readonly Variant[] | null {
        if (pallet.calls == null) return null;
        const typeId =
            typeof pallet.calls === 'object'
                ? (pallet.calls as { type: number }).type
                : (pallet.calls as unknown as number);
        const def = lookup[typeId]?.def;
        if (!def || def.tag !== 'variant') return null;
        return def.value as readonly Variant[];
    }

    function palletByName(name: string) {
        return unified.pallets.find(pallet => pallet.name === name);
    }

    /** A decoded argument that is a runtime call: `{ type: pallet, value: { type: call } }`. */
    function asRuntimeCall(value: unknown): { pallet: string; call: string; args: unknown } | null {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
        const outer = value as { type?: unknown; value?: unknown };
        if (typeof outer.type !== 'string' || !outer.value || typeof outer.value !== 'object') {
            return null;
        }
        const inner = outer.value as { type?: unknown; value?: unknown };
        if (typeof inner.type !== 'string') return null;
        const pallet = palletByName(outer.type);
        const calls = pallet ? callsOf(pallet) : null;
        if (!calls?.some(variant => variant.name === inner.type)) return null;
        return { pallet: outer.type, call: inner.type, args: inner.value ?? {} };
    }

    function build(pallet: string, call: string, rawArgs: unknown, depth: number): DecodedCall {
        if (depth > MAX_DEPTH) throw new CallDecodeError('args-invalid');
        const args: DecodedArg[] = [];
        const inner: DecodedCall[] = [];
        const entries =
            rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
                ? Object.entries(rawArgs as Record<string, unknown>)
                : [];
        for (const [name, value] of entries) {
            const single = asRuntimeCall(value);
            if (single) {
                inner.push({
                    ...build(single.pallet, single.call, single.args, depth + 1),
                    via: name,
                });
                continue;
            }
            if (Array.isArray(value) && value.length > 0) {
                const calls = value.map(asRuntimeCall);
                if (calls.every(Boolean)) {
                    for (const each of calls) {
                        inner.push({
                            ...build(each!.pallet, each!.call, each!.args, depth + 1),
                            via: name,
                        });
                    }
                    continue;
                }
            }
            const account = accountArg(value);
            args.push({
                name,
                value: formatDecodedValue(value),
                ...(account ? { account } : {}),
            });
        }
        return { pallet, call, args, inner };
    }

    /** Pallet, call and arguments of call data, or a throw: the one reading both views share. */
    function parse(callData: Uint8Array | string): {
        pallet: string;
        call: string;
        args: unknown;
    } {
        const bytes = typeof callData === 'string' ? hexToU8a(callData) : callData.slice();
        if (bytes.length < 2) throw new CallDecodeError('pallet-unknown');
        const pallet = unified.pallets.find(entry => entry.index === bytes[0]);
        if (!pallet) throw new CallDecodeError('pallet-unknown');
        const variant = callsOf(pallet)?.find(entry => entry.index === bytes[1]);
        if (!variant) throw new CallDecodeError('call-unknown');

        const { codec } = builder.buildCall(pallet.name, variant.name);
        // A copy, not a view: scale-ts reads through the underlying buffer, and a
        // subarray's offset would be lost to it.
        const argBytes = bytes.slice(2);
        let args: unknown;
        try {
            args = codec.dec(argBytes);
        } catch {
            throw new CallDecodeError('args-invalid');
        }
        // The reading has to be the whole call: trailing bytes, or arguments that do
        // not encode back to these bytes, are something the decoding does not show.
        let reencoded: Uint8Array;
        try {
            reencoded = codec.enc(args as never);
        } catch {
            throw new CallDecodeError('args-invalid');
        }
        if (!u8aEq(reencoded, argBytes)) throw new CallDecodeError('args-invalid');
        return { pallet: pallet.name, call: variant.name, args };
    }

    function refusal(error: unknown): {
        status: 'undecodable';
        reason: 'pallet-unknown' | 'call-unknown' | 'args-invalid';
    } {
        return {
            status: 'undecodable',
            reason: error instanceof CallDecodeError ? error.reason : 'args-invalid',
        };
    }

    // -----------------------------------------------------------------------------------
    // The typed read: every value walked beside its own type entry, so a call is found
    // because its type is the runtime's call type, never because its value looks like one.
    // -----------------------------------------------------------------------------------

    function variantsOf(entry: TypeEntry): Record<string, TypeEntry> {
        return (entry.value ?? {}) as Record<string, TypeEntry>;
    }

    function readStructure(
        pallet: string,
        call: string,
        raw: unknown,
        depth: number
    ): CallStructure {
        if (depth > MAX_DEPTH || types.call === null) throw new CallDecodeError('args-invalid');
        const palletVariant = variantsOf(types(types.call))[pallet];
        if (!palletVariant || palletVariant.type !== 'lookupEntry') {
            throw new CallDecodeError('pallet-unknown');
        }
        const callVariant = variantsOf(palletVariant.value as TypeEntry)[call];
        if (!callVariant) throw new CallDecodeError('call-unknown');
        const fields =
            callVariant.type === 'struct'
                ? (callVariant.value as Record<string, TypeEntry>)
                : ({} as Record<string, TypeEntry>);
        const values = (raw ?? {}) as Record<string, unknown>;
        const encoded = builder.buildCall(pallet, call);
        // parse() proved the outer bytes round-trip. Each nested call uses that same
        // metadata codec and decoded raw values, not a reconstruction from display fields.
        const callHash = callHashOf(
            u8aToHex(u8aConcat(Uint8Array.from(encoded.location), encoded.codec.enc(raw as never)))
        );
        return {
            callHash,
            pallet,
            palletIndex: palletVariant.idx ?? -1,
            call,
            callIndex: callVariant.idx ?? -1,
            args: Object.entries(fields).map(([name, entry]) => ({
                name,
                value: readValue(entry, values[name], depth),
            })),
        };
    }

    function readCallValue(value: unknown, depth: number): CallValue {
        const outer = value as { type?: unknown; value?: { type?: unknown; value?: unknown } };
        if (typeof outer?.type !== 'string' || typeof outer.value?.type !== 'string') {
            throw new CallDecodeError('args-invalid');
        }
        return {
            kind: 'call',
            call: readStructure(outer.type, outer.value.type, outer.value.value, depth + 1),
        };
    }

    function bytesHex(value: unknown): string {
        if (value instanceof Binary) return value.asHex().toLowerCase();
        if (value instanceof Uint8Array) return u8aToHex(value);
        if (typeof value === 'string' && /^0x[0-9a-fA-F]*$/.test(value)) return value.toLowerCase();
        throw new CallDecodeError('args-invalid');
    }

    function readValue(entry: TypeEntry, value: unknown, depth: number): CallValue {
        const isCall = types.call !== null && entry.id === types.call;
        switch (entry.type) {
            case 'primitive':
                if (entry.value === 'bool') return { kind: 'bool', value: value === true };
                if (entry.value === 'str' || entry.value === 'char') {
                    return { kind: 'text', value: String(value) };
                }
                return { kind: 'int', value: BigInt(value as number | bigint) };
            case 'compact':
                return { kind: 'int', value: BigInt(value as number | bigint) };
            case 'AccountId32':
                return { kind: 'account', publicKey: u8aToHex(decodeAddress(value as string)) };
            case 'AccountId20':
                return { kind: 'bytes', hex: bytesHex(value) };
            case 'sequence':
            case 'array': {
                const element = entry.value as TypeEntry;
                if (element.type === 'primitive' && element.value === 'u8') {
                    return { kind: 'bytes', hex: bytesHex(value) };
                }
                if (!Array.isArray(value)) throw new CallDecodeError('args-invalid');
                const elementIsCall = types.call !== null && element.id === types.call;
                return {
                    kind: 'list',
                    items: value.map(item =>
                        elementIsCall ? readCallValue(item, depth) : readValue(element, item, depth)
                    ),
                };
            }
            case 'tuple': {
                const elements = entry.value as TypeEntry[];
                if (!Array.isArray(value)) throw new CallDecodeError('args-invalid');
                return {
                    kind: 'list',
                    items: elements.map((element, index) =>
                        readValue(element, value[index], depth)
                    ),
                };
            }
            case 'struct': {
                const fields = entry.value as Record<string, TypeEntry>;
                const record = (value ?? {}) as Record<string, unknown>;
                const read: Record<string, CallValue> = {};
                for (const [name, field] of Object.entries(fields)) {
                    read[name] = readValue(field, record[name], depth);
                }
                return { kind: 'struct', fields: read };
            }
            case 'option':
                return value === undefined
                    ? { kind: 'none' }
                    : { kind: 'some', value: readValue(entry.value as TypeEntry, value, depth) };
            case 'result': {
                const result = value as { success?: boolean; value?: unknown };
                const sides = entry.value as { ok: TypeEntry; ko: TypeEntry };
                const ok = result?.success === true;
                return {
                    kind: 'variant',
                    name: ok ? 'Ok' : 'Err',
                    index: ok ? 0 : 1,
                    value: readValue(ok ? sides.ok : sides.ko, result?.value, depth),
                };
            }
            case 'enum': {
                if (isCall) return readCallValue(value, depth);
                const chosen = value as { type?: unknown; value?: unknown };
                if (typeof chosen?.type !== 'string') throw new CallDecodeError('args-invalid');
                const variant = variantsOf(entry)[chosen.type];
                if (!variant) throw new CallDecodeError('args-invalid');
                // A case that carries nothing — declared bare, or as a reference to `()` (the
                // way `MultiAddress::Index` and `Raw0` are) — has no value either way.
                const carried =
                    variant.type === 'lookupEntry' ? (variant.value as TypeEntry) : variant;
                const inner =
                    carried.type === 'void' ? null : readValue(carried, chosen.value, depth);
                return {
                    kind: 'variant',
                    name: chosen.type,
                    index: variant.idx ?? -1,
                    value: inner,
                };
            }
            case 'void':
                return { kind: 'unit' };
            default:
                throw new CallDecodeError('args-invalid');
        }
    }

    return {
        decodeCall(callData) {
            try {
                const { pallet, call, args } = parse(callData);
                return { status: 'decoded', call: build(pallet, call, args, 0) };
            } catch (error) {
                return refusal(error);
            }
        },
        readCall(callData) {
            try {
                const { pallet, call, args } = parse(callData);
                return { status: 'read', call: readStructure(pallet, call, args, 0) };
            } catch (error) {
                return refusal(error);
            }
        },
    };
}

/** One line for any decoded value. Never JSON: no quotes, no escapes, bigints in full. */
export function formatDecodedValue(value: unknown): string {
    if (value === undefined || value === null) return '—';
    if (typeof value === 'bigint') return value.toString();
    if (value instanceof Binary) return bytesText(value.asBytes());
    if (value instanceof Uint8Array) return bytesText(value);
    if (typeof value !== 'object') return String(value);
    if (Array.isArray(value)) {
        return value.length === 0 ? '[]' : `[${value.map(formatDecodedValue).join(', ')}]`;
    }
    const record = value as Record<string, unknown>;
    // MultiAddress::Id — the one way anything here names an account: the address alone.
    if (record.type === 'Id' && typeof record.value === 'string') return record.value;
    if (typeof record.type === 'string' && Object.keys(record).length <= 2) {
        if (record.value === undefined) return record.type;
        return `${record.type}(${formatDecodedValue(record.value)})`;
    }
    return Object.entries(record)
        .map(([key, entry]) => `${key}: ${formatDecodedValue(entry)}`)
        .join(', ');
}

/** The one account a decoded value names: a bare `AccountId32`, or a `MultiAddress::Id`. */
function accountArg(value: unknown): string | null {
    const address =
        typeof value === 'string'
            ? value
            : value &&
                typeof value === 'object' &&
                (value as Record<string, unknown>).type === 'Id' &&
                typeof (value as Record<string, unknown>).value === 'string'
              ? ((value as Record<string, unknown>).value as string)
              : null;
    // An SS58 address only: a hash written as hex decodes to 32 bytes too, and is no account.
    if (!address || address.startsWith('0x')) return null;
    try {
        return decodeAddress(address).length === 32 ? address : null;
    } catch {
        return null;
    }
}

/** Bytes longer than this are shown by their ends and size: nobody reads a ciphertext. */
const LONG_BYTES = 64;

/** Bytes as the words they spell — a remark, a name — in quotes; anything else as hex. */
function bytesText(bytes: Uint8Array): string {
    if (bytes.length > 0 && bytes.length <= 256) {
        const text = u8aToString(bytes);
        if (!text.includes('\uFFFD') && !/[\u0000-\u001F\u007F]/.test(text)) return `“${text}”`;
    }
    if (bytes.length > LONG_BYTES) {
        const hex = u8aToHex(bytes);
        return `${hex.slice(0, 10)}…${hex.slice(-8)} (${bytes.length} bytes)`;
    }
    return u8aToHex(bytes);
}

/** Every call a value carries, at any depth of options, lists and structs. */
export function callsIn(value: CallValue): CallStructure[] {
    switch (value.kind) {
        case 'call':
            return [value.call];
        case 'some':
            return callsIn(value.value);
        case 'list':
            return value.items.flatMap(callsIn);
        case 'struct':
            return Object.values(value.fields).flatMap(callsIn);
        case 'variant':
            return value.value ? callsIn(value.value) : [];
        default:
            return [];
    }
}
