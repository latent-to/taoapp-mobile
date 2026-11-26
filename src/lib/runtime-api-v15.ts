import { TypeRegistry } from '@polkadot/types';
import type { Metadata } from '@polkadot/types/metadata';

const METADATA_MAGIC_HEX = '6d657461';

const normalizeOpaqueMetadata = (metadataHex: string): string => {
    const index = metadataHex.toLowerCase().indexOf(METADATA_MAGIC_HEX);
    if (index < 0) throw new Error('Subtensor V15 metadata response is missing metadata magic');
    return `0x${metadataHex.slice(index)}`;
};

/**
 * The prepared registry for a metadata blob, built once and shared by every runtime-API
 * reader — prices, trade data and subnet logos alike.
 *
 * Parsing Metadata V15 is the expensive step by orders of magnitude — a multi-megabyte
 * SCALE decode that holds the JS thread for about a second. The vector decodes it feeds
 * cost milliseconds. One entry only, keyed by the blob itself: a runtime upgrade or a
 * network switch delivers a different blob and replaces the entry, so nothing here can
 * ever decode one chain's bytes with another chain's types (the cache key IS the verified
 * artifact's content). This registry is isolated from the signing registry.
 */
let preparedRegistry: { metadataHex: string; registry: TypeRegistry; metadata: Metadata } | null =
    null;

export function prepareRegistry(metadataHex: string): {
    registry: TypeRegistry;
    metadata: Metadata;
} {
    if (preparedRegistry?.metadataHex === metadataHex) return preparedRegistry;
    const registry = new TypeRegistry();
    const metadata = registry.createType(
        'Metadata',
        normalizeOpaqueMetadata(metadataHex)
    ) as unknown as Metadata;
    if (metadata.version !== 15)
        throw new Error(`Expected metadata V15, received V${metadata.version}`);
    // Used only to decode metadata-declared runtime API results, so unknown signed
    // extensions are irrelevant here.
    registry.setMetadata(metadata, undefined, undefined, true);
    preparedRegistry = { metadataHex, registry, metadata };
    return preparedRegistry;
}

/**
 * A runtime API result, decoded by the output type the chain's own V15 metadata declares.
 * `inputs` is how many arguments the method must take — the shape it was called with — so a
 * method of the same name with another signature is refused rather than decoded. `strict`
 * refuses an answer that does not encode back to exactly its own bytes — trailing bytes or a
 * non-canonical encoding — for the reads a signature is decided by (the proxy filters).
 */
export function decodeRuntimeApiResult(
    metadataHex: string,
    apiName: string,
    methodName: string,
    resultHex: string,
    inputs = 0,
    strict = false
): unknown {
    const { registry, metadata } = prepareRegistry(metadataHex);
    const method = metadata.asV15.apis
        .find(api => api.name.toString() === apiName)
        ?.methods.find(candidate => candidate.name.toString() === methodName);
    if (!method || method.inputs.length !== inputs) {
        throw new Error(`Subtensor metadata does not define ${apiName}_${methodName}`);
    }
    const outputType = registry.lookup.getTypeDef(method.output).type;
    return registry.createTypeUnsafe(outputType, [resultHex], { isPedantic: strict }).toJSON();
}
