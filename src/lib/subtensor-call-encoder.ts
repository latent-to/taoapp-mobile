/**
 * Metadata-driven SCALE encoder for runtime calls.
 *
 * Call and pallet indices, argument order and argument types all come from the
 * runtime metadata the client already fetches, so adding a chain call needs no
 * branch here. Use the shared metadata-based encoder for every call.
 *
 * `TransactionMethod` has its own wire shape — hex public keys, decimal
 * strings for integers, nested methods for calls — because it is what the method
 * builders produce. This module coerces that shape onto the input the metadata
 * codecs expect.
 *
 * Coercion covers the argument types the wallet actually uses: `AccountId32`,
 * integer and boolean primitives, `Compact`, `Option` (`null` is None), byte blobs
 * of any or of fixed length, structs (`Timepoint`, `Weight`), the `MultiAddress`
 * enum, enums of unit variants named as strings (`ProxyType`), and runtime calls —
 * one, or a sequence — told apart by type, never by shape. An argument of any other
 * type throws by name rather than being guessed at, and so does any value the type
 * cannot hold exactly: an out-of-range or fractional integer, a non-boolean flag, a
 * blob of the wrong length, a struct with a missing or unknown field, an argument
 * the call does not take. Nothing is truncated, wrapped or rounded into the bytes.
 */
import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { Binary, decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { hexToU8a, u8aConcat, u8aEq } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import type { TransactionMethod } from '@/src/types/wallet';

/** Generic Substrate prefix. Only an intermediate form — the codec writes the raw 32 bytes. */
const SS58_PREFIX = 42;

type LookupEntry = {
    id?: number;
    type: string;
    value?: unknown;
    len?: number;
    isBig?: boolean;
    size?: string;
};

type CallVariant = {
    value?: Record<string, LookupEntry>;
};

export interface SubtensorCallEncoder {
    /** SCALE call data: `[palletIndex, callIndex, ...args]`. */
    encodeCall(method: TransactionMethod): Uint8Array;
}

/**
 * A call given by its bytes rather than its parts — one another signatory opened, read from its
 * block or a share — to be wrapped by a route as it is. Kept only when this runtime reads the
 * bytes as a call and writes them back unchanged, so it is never signed as anything else.
 */
const ENCODED = '$encoded';

export function encodedCall(hex: string): TransactionMethod {
    return { moduleName: ENCODED, callName: ENCODED, args: { hex } };
}

export function isEncodedCall(method: TransactionMethod): boolean {
    return method.moduleName === ENCODED && method.callName === ENCODED;
}

function isTransactionMethod(value: unknown): value is TransactionMethod {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as TransactionMethod).callName === 'string' &&
        typeof (value as TransactionMethod).moduleName === 'string'
    );
}

function toSs58(value: unknown): string {
    if (typeof value !== 'string') {
        throw new Error(`Expected an address string, received ${typeof value}`);
    }
    return value.startsWith('0x') ? encodeAddress(hexToU8a(value), SS58_PREFIX) : value;
}

/** Hex string or `Uint8Array` to the codec's `Binary`; anything else is not a byte blob. */
function toBinary(value: unknown): Binary | null {
    if (value instanceof Uint8Array) return Binary.fromBytes(value);
    if (typeof value === 'string' && /^0x([0-9a-fA-F]{2})*$/.test(value)) {
        return Binary.fromBytes(hexToU8a(value));
    }
    return null;
}

/**
 * An integer argument exactly, or a throw: a safe-integer number, a decimal string or a
 * bigint, inside the type's range. The codecs would otherwise wrap 65536 into a u16 as 0 and
 * truncate 1.5 into 1 without a word.
 */
function exactInteger(value: unknown, signed: boolean, bits: number, path: string): bigint {
    let integer: bigint;
    if (typeof value === 'bigint') {
        integer = value;
    } else if (typeof value === 'number' && Number.isSafeInteger(value)) {
        integer = BigInt(value);
    } else if (typeof value === 'string' && /^-?\d+$/.test(value)) {
        integer = BigInt(value);
    } else {
        throw new Error(
            `Expected an integer for ${path}, received ${JSON.stringify(String(value))}`
        );
    }
    const min = signed ? -(1n << BigInt(bits - 1)) : 0n;
    const max = signed ? (1n << BigInt(bits - 1)) - 1n : (1n << BigInt(bits)) - 1n;
    if (integer < min || integer > max) {
        throw new Error(`${path} is outside the range of ${signed ? 'i' : 'u'}${bits}`);
    }
    return integer;
}

function coercePrimitive(kind: unknown, value: unknown, path: string): unknown {
    if (kind === 'bool') {
        if (typeof value !== 'boolean') throw new Error(`Expected a boolean for ${path}`);
        return value;
    }
    if (kind === 'str') return String(value);
    const width = typeof kind === 'string' ? /^([iu])(8|16|32|64|128|256)$/.exec(kind) : null;
    if (width) {
        const bits = Number(width[2]);
        const integer = exactInteger(value, width[1] === 'i', bits, path);
        return bits <= 32 ? Number(integer) : integer;
    }
    throw new Error(`Unsupported primitive argument type: ${String(kind)}`);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        !(value instanceof Uint8Array) &&
        !isTransactionMethod(value)
    );
}

export function createSubtensorCallEncoder(metadata: Uint8Array): SubtensorCallEncoder {
    const unified = unifyMetadata(decAnyMetadata(metadata));
    const lookup = getLookupFn(unified);
    const builder = getDynamicBuilder(lookup);

    function callVariant(moduleName: string, callName: string): CallVariant {
        const pallet = unified.pallets.find(entry => entry.name === moduleName);
        if (!pallet?.calls) {
            throw new Error(`Pallet not found in runtime metadata: ${moduleName}`);
        }
        const callsTypeId =
            typeof pallet.calls === 'object' && pallet.calls !== null && 'type' in pallet.calls
                ? (pallet.calls as { type: number }).type
                : (pallet.calls as unknown as number);
        const callsType = lookup(callsTypeId);
        if (callsType.type !== 'enum') {
            throw new Error(`Calls type for ${moduleName} is not an enum in runtime metadata`);
        }
        const variants = callsType.value as unknown as Record<string, CallVariant>;
        const variant = variants[callName];
        if (!variant) {
            throw new Error(`Call not found in runtime metadata: ${moduleName}.${callName}`);
        }
        return variant;
    }

    /** A nested call as the runtime's own `RuntimeCall` enum: pallet variant wrapping call variant. */
    function toRuntimeCall(method: TransactionMethod): unknown {
        return {
            type: method.moduleName,
            value: {
                type: method.callName,
                value: buildArgs(method),
            },
        };
    }

    /** The runtime's own call type: an argument of it is a call, whatever its value looks like. */
    function isCallType(entry: LookupEntry | undefined): boolean {
        return entry !== undefined && lookup.call !== null && entry.id === lookup.call;
    }

    const runtimeCall = lookup.call !== null ? builder.buildDefinition(lookup.call) : null;

    /** The bytes of an encoded call, checked to read and write back as themselves. */
    function encodedBytes(method: TransactionMethod): { bytes: Uint8Array; value: unknown } {
        const hex = method.args.hex;
        if (typeof hex !== 'string' || !/^0x([0-9a-fA-F]{2})+$/.test(hex) || !runtimeCall) {
            throw new Error('Expected the bytes of a call');
        }
        const bytes = hexToU8a(hex);
        let value: unknown;
        try {
            value = runtimeCall.dec(bytes);
        } catch {
            throw new Error('These bytes are not a call of this runtime');
        }
        if (!u8aEq(runtimeCall.enc(value as never), bytes)) {
            throw new Error('These bytes are not a call of this runtime');
        }
        return { bytes, value };
    }

    function asCall(value: unknown, path: string): unknown {
        if (!isTransactionMethod(value)) throw new Error(`Expected a call for ${path}`);
        return isEncodedCall(value) ? encodedBytes(value).value : toRuntimeCall(value);
    }

    function coerce(entry: LookupEntry, value: unknown, path: string): unknown {
        switch (entry.type) {
            case 'AccountId32':
                return toSs58(value);
            case 'primitive':
                return coercePrimitive(entry.value, value, path);
            case 'compact': {
                const bits = Number(/^u(\d+)$/.exec(entry.size ?? '')?.[1] ?? 128);
                const integer = exactInteger(value, false, bits, path);
                return entry.isBig ? integer : Number(integer);
            }
            case 'option':
                return value === undefined || value === null || value === ''
                    ? undefined
                    : coerce(entry.value as LookupEntry, value, path);
            case 'sequence': {
                // A sequence of `u8` is not a list in this codec — the metadata builder maps
                // it to `Bin()`, which wants a `Binary`. The shield's ciphertext arrives as
                // hex like every other blob the wallet passes around, so it is converted
                // here rather than making one call site hand-build 1,288 elements.
                //
                // The condition matches the builder's own, so a hex string can never be
                // taken for a wider element type and quietly signed as the wrong bytes.
                const element = entry.value as LookupEntry | undefined;
                if (element?.type === 'primitive' && element.value === 'u8') {
                    const bytes = toBinary(value);
                    if (bytes) return bytes;
                }
                if (!Array.isArray(value)) {
                    throw new Error(`Expected an array for ${path}`);
                }
                if (isCallType(element)) {
                    return value.map((item, index) => asCall(item, `${path}[${index}]`));
                }
                return value.map((item, index) =>
                    coerce(entry.value as LookupEntry, item, `${path}[${index}]`)
                );
            }
            case 'array': {
                // A fixed-length array: `[u8; 32]` is a call hash. Its codec writes a longer
                // input cut short and a shorter one as it is, shifting every byte after it, so
                // the length is checked here, exactly.
                const element = entry.value as LookupEntry | undefined;
                const length = entry.len ?? -1;
                if (element?.type === 'primitive' && element.value === 'u8') {
                    const bytes = toBinary(value);
                    if (!bytes) throw new Error(`Expected hex bytes for ${path}`);
                    if (bytes.asBytes().length !== length) {
                        throw new Error(`${path} must be exactly ${length} bytes`);
                    }
                    return bytes;
                }
                if (!Array.isArray(value) || value.length !== length) {
                    throw new Error(`Expected ${length} items for ${path}`);
                }
                return value.map((item, index) =>
                    coerce(element as LookupEntry, item, `${path}[${index}]`)
                );
            }
            case 'struct': {
                // Every field, and no other: a misspelt field would otherwise vanish unread.
                const fields = entry.value as Record<string, LookupEntry>;
                if (!isPlainRecord(value)) throw new Error(`Expected an object for ${path}`);
                for (const key of Object.keys(value)) {
                    if (!(key in fields)) throw new Error(`Unknown field "${key}" at ${path}`);
                }
                const struct: Record<string, unknown> = {};
                for (const [field, fieldEntry] of Object.entries(fields)) {
                    if (value[field] === undefined && fieldEntry.type !== 'option') {
                        throw new Error(`Missing field "${field}" at ${path}`);
                    }
                    struct[field] = coerce(fieldEntry, value[field], `${path}.${field}`);
                }
                return struct;
            }
            case 'enum': {
                if (isCallType(entry)) return asCall(value, path);
                const variants = entry.value as Record<string, LookupEntry> | undefined;
                // MultiAddress: an account argument, always passed as its Id.
                if (variants && 'Id' in variants) {
                    return { type: 'Id', value: toSs58(value) };
                }
                // An enum of named cases (`ProxyType`): the case by name, and only a case that
                // carries nothing — anything else is a shape the wallet does not build.
                if (typeof value !== 'string' || !variants || !(value in variants)) {
                    throw new Error(`Unknown variant ${JSON.stringify(value)} at ${path}`);
                }
                if (variants[value].type !== 'void') {
                    throw new Error(`Variant "${value}" at ${path} carries a value`);
                }
                return { type: value, value: undefined };
            }
            default:
                throw new Error(`Unsupported argument type "${entry.type}" at ${path}`);
        }
    }

    function buildArgs(method: TransactionMethod): Record<string, unknown> {
        const fields = callVariant(method.moduleName, method.callName).value ?? {};
        const where = `${method.moduleName}.${method.callName}`;
        for (const name of Object.keys(method.args)) {
            if (!(name in fields)) throw new Error(`Unknown argument "${name}" for ${where}`);
        }
        const args: Record<string, unknown> = {};
        for (const [name, entry] of Object.entries(fields)) {
            const raw = method.args[name];
            if (raw === undefined && entry.type !== 'option') {
                throw new Error(`Missing argument "${name}" for ${where}`);
            }
            args[name] = coerce(entry, raw, `${where}.${name}`);
        }
        return args;
    }

    return {
        encodeCall(method: TransactionMethod): Uint8Array {
            if (isEncodedCall(method)) return encodedBytes(method).bytes;
            const call = builder.buildCall(method.moduleName, method.callName);
            return u8aConcat(Uint8Array.from(call.location), call.codec.enc(buildArgs(method)));
        },
    };
}
