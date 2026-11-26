/**
 * Metadata-driven storage keys and values — the storage counterpart of the call encoder.
 *
 * Hashers, key order and value layout come from the runtime's own metadata, so a storage item
 * is read without a hand-written byte layout to drift from the chain. A key may be given only
 * its first arguments: that is the prefix every entry under them shares (`Multisigs` of one
 * account, any call hash).
 *
 * Arguments use the codecs' own shapes: an account as an SS58 address, a fixed byte array as
 * `Binary`. Values come back the same way — accounts as SS58 (generic prefix), integers as
 * numbers or bigints by width, enums as `{ type, value }` — for a pure reader to turn into the
 * app's own records.
 */
import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';

export interface SubtensorStorageCodec {
    /** The storage key for these leading arguments; fewer than the item's keys is a prefix. */
    key(pallet: string, item: string, ...args: unknown[]): string;
    /** The item's value from its raw hex; `null` (absent) gives the item's own default. */
    value(pallet: string, item: string, valueHex: string | null): unknown;
    /** The arguments a full key was made from. */
    keyArgs(pallet: string, item: string, keyHex: string): unknown[];
    /** A pallet constant, decoded from the metadata itself. Throws when the runtime has none. */
    constant(pallet: string, name: string): unknown;
}

export function createSubtensorStorageCodec(metadata: Uint8Array): SubtensorStorageCodec {
    const unified = unifyMetadata(decAnyMetadata(metadata));
    const builder = getDynamicBuilder(getLookupFn(unified));
    const items = new Map<string, ReturnType<typeof builder.buildStorage>>();
    const item = (pallet: string, name: string) => {
        const id = `${pallet}.${name}`;
        let built = items.get(id);
        if (!built) {
            built = builder.buildStorage(pallet, name);
            items.set(id, built);
        }
        return built;
    };
    return {
        key: (pallet, name, ...args) => item(pallet, name).keys.enc(...args),
        value: (pallet, name, valueHex) => {
            const built = item(pallet, name);
            return valueHex === null ? built.fallback : built.value.dec(valueHex);
        },
        keyArgs: (pallet, name, keyHex) => item(pallet, name).keys.dec(keyHex),
        constant: (pallet, name) => {
            const entry = unified.pallets
                .find(candidate => candidate.name === pallet)
                ?.constants.find(candidate => candidate.name === name);
            if (!entry) throw new Error(`No constant ${pallet}.${name} in this runtime`);
            return builder.buildConstant(pallet, name).dec(entry.value);
        },
    };
}
