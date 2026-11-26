import type { SiField } from '@polkadot/types/interfaces';
import type { Metadata, PortableRegistry } from '@polkadot/types/metadata';
import type { ExtDef } from '@polkadot/types/extrinsic/signedExtensions/types';
import { bnToU8a, compactToU8a, hexToBn, hexToU8a, u8aConcat } from '@polkadot/util';
import type { TransactionPayload } from '@/src/types/wallet';

export interface SignedExtensionMetadataShape {
    identifier: string;
    extraType: string;
    additionalSignedType: string;
}

const EXPECTED_SIGNED_EXTENSION_METADATA = [
    {
        identifier: 'CheckNonZeroSender',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'CheckSpecVersion',
        extraType: 'Null',
        additionalSignedType: 'u32',
    },
    {
        identifier: 'CheckTxVersion',
        extraType: 'Null',
        additionalSignedType: 'u32',
    },
    {
        identifier: 'CheckGenesis',
        extraType: 'Null',
        additionalSignedType: 'H256',
    },
    {
        identifier: 'CheckMortality',
        extraType: 'Era',
        additionalSignedType: 'H256',
    },
    {
        identifier: 'CheckNonce',
        extraType: 'Compact<u32>',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'CheckWeight',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'ChargeTransactionPayment',
        extraType: 'Compact<u64>',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'SudoTransactionExtension',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'CheckShieldedTxValidity',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'SubtensorTransactionExtension',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'DrandPriority',
        extraType: 'Null',
        additionalSignedType: 'Null',
    },
    {
        identifier: 'CheckMetadataHash',
        extraType: '{"mode":"FrameMetadataHashExtensionMode"}',
        additionalSignedType: 'Option<[u8;32]>',
    },
] as const satisfies readonly SignedExtensionMetadataShape[];

interface PortableSemanticField {
    name: string | null;
    typeName: string | null;
    type: PortableSemanticType;
}

interface PortableSemanticVariant {
    name: string;
    index: number;
    fields: readonly PortableSemanticField[];
}

type PortableSemanticType =
    | { kind: 'Composite'; fields: readonly PortableSemanticField[] }
    | { kind: 'Variant'; variants: readonly PortableSemanticVariant[] }
    | { kind: 'Sequence'; type: PortableSemanticType }
    | { kind: 'Array'; len: number; type: PortableSemanticType }
    | { kind: 'Tuple'; types: readonly PortableSemanticType[] }
    | { kind: 'Primitive'; primitive: string }
    | { kind: 'Compact'; type: PortableSemanticType }
    | {
          kind: 'BitSequence';
          bitStoreType: PortableSemanticType;
          bitOrderType: PortableSemanticType;
      };

const semanticField = (
    name: string | null,
    typeName: string | null,
    type: PortableSemanticType
): PortableSemanticField => ({ name, typeName, type });

const primitiveSemanticType = (primitive: string): PortableSemanticType => ({
    kind: 'Primitive',
    primitive,
});

const semanticFingerprint = (type: PortableSemanticType): string => JSON.stringify(type);

const EMPTY_COMPOSITE_FINGERPRINT = semanticFingerprint({
    kind: 'Composite',
    fields: [],
});
const EMPTY_TUPLE_FINGERPRINT = semanticFingerprint({ kind: 'Tuple', types: [] });
const U32_FINGERPRINT = semanticFingerprint(primitiveSemanticType('U32'));

const H256_FINGERPRINT = semanticFingerprint({
    kind: 'Composite',
    fields: [
        semanticField(null, '[u8; 32]', {
            kind: 'Array',
            len: 32,
            type: primitiveSemanticType('U8'),
        }),
    ],
});

const ERA_VARIANTS: PortableSemanticVariant[] = [
    { name: 'Immortal', index: 0, fields: [] },
    ...Array.from({ length: 255 }, (_, offset) => ({
        name: `Mortal${offset + 1}`,
        index: offset + 1,
        fields: [semanticField(null, null, primitiveSemanticType('U8'))],
    })),
];
const ERA_FINGERPRINT = semanticFingerprint({
    kind: 'Composite',
    fields: [
        semanticField(null, 'Era', {
            kind: 'Variant',
            variants: ERA_VARIANTS,
        }),
    ],
});

const COMPACT_U32_FINGERPRINT = semanticFingerprint({
    kind: 'Composite',
    fields: [
        semanticField(null, 'T::Nonce', {
            kind: 'Compact',
            type: primitiveSemanticType('U32'),
        }),
    ],
});

const COMPACT_U64_FINGERPRINT = semanticFingerprint({
    kind: 'Composite',
    fields: [
        semanticField(null, 'BalanceOf<T>', {
            kind: 'Compact',
            type: {
                kind: 'Composite',
                fields: [semanticField(null, 'u64', primitiveSemanticType('U64'))],
            },
        }),
    ],
});

const METADATA_HASH_MODE_FINGERPRINT = semanticFingerprint({
    kind: 'Composite',
    fields: [
        semanticField('mode', 'Mode', {
            kind: 'Variant',
            variants: [
                { name: 'Disabled', index: 0, fields: [] },
                { name: 'Enabled', index: 1, fields: [] },
            ],
        }),
    ],
});

const OPTIONAL_METADATA_HASH_FINGERPRINT = semanticFingerprint({
    kind: 'Variant',
    variants: [
        { name: 'None', index: 0, fields: [] },
        {
            name: 'Some',
            index: 1,
            fields: [
                semanticField(null, null, {
                    kind: 'Array',
                    len: 32,
                    type: primitiveSemanticType('U8'),
                }),
            ],
        },
    ],
});

const EXPECTED_SIGNED_EXTENSION_SEMANTICS = [
    {
        extra: EMPTY_COMPOSITE_FINGERPRINT,
        additionalSigned: EMPTY_TUPLE_FINGERPRINT,
    },
    { extra: EMPTY_COMPOSITE_FINGERPRINT, additionalSigned: U32_FINGERPRINT },
    { extra: EMPTY_COMPOSITE_FINGERPRINT, additionalSigned: U32_FINGERPRINT },
    { extra: EMPTY_COMPOSITE_FINGERPRINT, additionalSigned: H256_FINGERPRINT },
    { extra: ERA_FINGERPRINT, additionalSigned: H256_FINGERPRINT },
    { extra: COMPACT_U32_FINGERPRINT, additionalSigned: EMPTY_TUPLE_FINGERPRINT },
    {
        extra: EMPTY_COMPOSITE_FINGERPRINT,
        additionalSigned: EMPTY_TUPLE_FINGERPRINT,
    },
    { extra: COMPACT_U64_FINGERPRINT, additionalSigned: EMPTY_TUPLE_FINGERPRINT },
    {
        extra: EMPTY_COMPOSITE_FINGERPRINT,
        additionalSigned: EMPTY_TUPLE_FINGERPRINT,
    },
    {
        extra: EMPTY_COMPOSITE_FINGERPRINT,
        additionalSigned: EMPTY_TUPLE_FINGERPRINT,
    },
    {
        extra: EMPTY_COMPOSITE_FINGERPRINT,
        additionalSigned: EMPTY_TUPLE_FINGERPRINT,
    },
    {
        extra: EMPTY_COMPOSITE_FINGERPRINT,
        additionalSigned: EMPTY_TUPLE_FINGERPRINT,
    },
    {
        extra: METADATA_HASH_MODE_FINGERPRINT,
        additionalSigned: OPTIONAL_METADATA_HASH_FINGERPRINT,
    },
] as const;

export const SUBTENSOR_SIGNED_EXTENSIONS: readonly string[] =
    EXPECTED_SIGNED_EXTENSION_METADATA.map(extension => extension.identifier);

const EMPTY_SIGNED_EXTENSION = Object.freeze({
    extrinsic: Object.freeze({}),
    payload: Object.freeze({}),
});

/**
 * These definitions are safe only while live metadata proves that each custom extension is
 * Null/Null. Callers must validate metadata before passing them to TypeRegistry.
 */
export const SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS: ExtDef = Object.freeze({
    SudoTransactionExtension: EMPTY_SIGNED_EXTENSION,
    CheckShieldedTxValidity: EMPTY_SIGNED_EXTENSION,
    SubtensorTransactionExtension: EMPTY_SIGNED_EXTENSION,
    DrandPriority: EMPTY_SIGNED_EXTENSION,
});

const EXPECTED_BY_IDENTIFIER: ReadonlyMap<string, SignedExtensionMetadataShape> = new Map(
    EXPECTED_SIGNED_EXTENSION_METADATA.map(extension => [extension.identifier, extension])
);

const validationError = (message: string): Error =>
    new Error(`Unsupported Subtensor signed extensions: ${message}`);

export function assertSubtensorSignedExtensionIdentifiers(
    signedExtensions: readonly string[]
): void {
    if (signedExtensions.length !== SUBTENSOR_SIGNED_EXTENSIONS.length) {
        throw validationError(
            `expected ${SUBTENSOR_SIGNED_EXTENSIONS.length} identifiers, received ${signedExtensions.length}`
        );
    }

    for (let index = 0; index < SUBTENSOR_SIGNED_EXTENSIONS.length; index++) {
        const expected = SUBTENSOR_SIGNED_EXTENSIONS[index];
        const actual = signedExtensions[index];
        if (actual !== expected) {
            throw validationError(
                `expected "${expected}" at index ${index}, received "${String(actual)}"`
            );
        }
    }
}

export function validateSubtensorSignedExtensionMetadata(
    extensions: readonly SignedExtensionMetadataShape[]
): string[] {
    const identifiers = extensions.map(extension => extension.identifier);

    const unknown = identifiers.find(identifier => !EXPECTED_BY_IDENTIFIER.has(identifier));
    if (unknown) {
        throw validationError(`unknown identifier "${unknown}"`);
    }

    const missing = SUBTENSOR_SIGNED_EXTENSIONS.find(
        identifier => !identifiers.includes(identifier)
    );
    if (missing) {
        throw validationError(`missing identifier "${missing}"`);
    }

    assertSubtensorSignedExtensionIdentifiers(identifiers);

    for (let index = 0; index < extensions.length; index++) {
        const actual = extensions[index];
        const expected = EXPECTED_SIGNED_EXTENSION_METADATA[index];
        if (
            actual.extraType !== expected.extraType ||
            actual.additionalSignedType !== expected.additionalSignedType
        ) {
            throw validationError(
                `"${actual.identifier}" expected Extra=${expected.extraType} and AdditionalSigned=${expected.additionalSignedType}, received Extra=${actual.extraType} and AdditionalSigned=${actual.additionalSignedType}`
            );
        }
    }

    return identifiers;
}

const MAX_PORTABLE_TYPE_DEPTH = 32;

const optionText = (value: SiField['name']): string | null =>
    value.isSome ? value.unwrap().toString() : null;

function extractPortableSemanticType(
    lookup: PortableRegistry,
    typeId: number,
    activeTypeIds: ReadonlySet<number> = new Set(),
    depth = 0
): PortableSemanticType {
    if (depth > MAX_PORTABLE_TYPE_DEPTH) {
        throw validationError(`portable type ${typeId} exceeds the supported semantic depth`);
    }
    if (activeTypeIds.has(typeId)) {
        throw validationError(`recursive portable type ${typeId} is not supported`);
    }

    const nextActiveTypeIds = new Set(activeTypeIds);
    nextActiveTypeIds.add(typeId);
    const type = lookup.getSiType(typeId);
    const def = type.def;
    const extractField = (field: SiField): PortableSemanticField => ({
        name: optionText(field.name),
        typeName: optionText(field.typeName),
        type: extractPortableSemanticType(
            lookup,
            field.type.toNumber(),
            nextActiveTypeIds,
            depth + 1
        ),
    });

    if (def.isComposite) {
        return {
            kind: 'Composite',
            fields: Array.from(def.asComposite.fields, extractField),
        };
    }
    if (def.isVariant) {
        return {
            kind: 'Variant',
            variants: Array.from(def.asVariant.variants, variant => ({
                name: variant.name.toString(),
                index: variant.index.toNumber(),
                fields: Array.from(variant.fields, extractField),
            })),
        };
    }
    if (def.isSequence) {
        return {
            kind: 'Sequence',
            type: extractPortableSemanticType(
                lookup,
                def.asSequence.type.toNumber(),
                nextActiveTypeIds,
                depth + 1
            ),
        };
    }
    if (def.isArray) {
        return {
            kind: 'Array',
            len: def.asArray.len.toNumber(),
            type: extractPortableSemanticType(
                lookup,
                def.asArray.type.toNumber(),
                nextActiveTypeIds,
                depth + 1
            ),
        };
    }
    if (def.isTuple) {
        return {
            kind: 'Tuple',
            types: Array.from(def.asTuple, nestedTypeId =>
                extractPortableSemanticType(
                    lookup,
                    nestedTypeId.toNumber(),
                    nextActiveTypeIds,
                    depth + 1
                )
            ),
        };
    }
    if (def.isPrimitive) {
        return {
            kind: 'Primitive',
            primitive: def.asPrimitive.type.toString(),
        };
    }
    if (def.isCompact) {
        return {
            kind: 'Compact',
            type: extractPortableSemanticType(
                lookup,
                def.asCompact.type.toNumber(),
                nextActiveTypeIds,
                depth + 1
            ),
        };
    }
    if (def.isBitSequence) {
        return {
            kind: 'BitSequence',
            bitStoreType: extractPortableSemanticType(
                lookup,
                def.asBitSequence.bitStoreType.toNumber(),
                nextActiveTypeIds,
                depth + 1
            ),
            bitOrderType: extractPortableSemanticType(
                lookup,
                def.asBitSequence.bitOrderType.toNumber(),
                nextActiveTypeIds,
                depth + 1
            ),
        };
    }

    throw validationError(
        `portable type ${typeId} has unsupported definition ${def.type.toString()}`
    );
}

function portableSemanticFingerprint(lookup: PortableRegistry, typeId: number): string {
    return semanticFingerprint(extractPortableSemanticType(lookup, typeId));
}

export function extractSubtensorSignedExtensionMetadata(
    metadata: Metadata,
    expectedVersion: 14 | 15 = 14
): SignedExtensionMetadataShape[] {
    const metadataVersion = Number(metadata.version);
    if (metadataVersion !== expectedVersion) {
        throw validationError(
            `expected metadata v${expectedVersion}, received v${metadataVersion}`
        );
    }

    const runtimeMetadata = expectedVersion === 15 ? metadata.asV15 : metadata.asV14;
    const extrinsicVersion = runtimeMetadata.extrinsic.version.toNumber();
    if (extrinsicVersion !== 4) {
        throw validationError(`expected extrinsic version 4, received ${extrinsicVersion}`);
    }

    const lookup = runtimeMetadata.lookup;
    const extracted = runtimeMetadata.extrinsic.signedExtensions.map(extension => {
        const extraTypeId = extension.type.toNumber();
        const additionalSignedTypeId = extension.additionalSigned.toNumber();
        return {
            identifier: extension.identifier.toString(),
            extraType: lookup.getTypeDef(extraTypeId).type,
            additionalSignedType: lookup.getTypeDef(additionalSignedTypeId).type,
            extraTypeId,
            additionalSignedTypeId,
        };
    });
    const extensions: SignedExtensionMetadataShape[] = extracted.map(extension => ({
        identifier: extension.identifier,
        extraType: extension.extraType,
        additionalSignedType: extension.additionalSignedType,
    }));

    validateSubtensorSignedExtensionMetadata(extensions);

    for (let index = 0; index < extracted.length; index++) {
        const extension = extracted[index];
        const expected = EXPECTED_SIGNED_EXTENSION_SEMANTICS[index];
        const actualExtra = portableSemanticFingerprint(lookup, extension.extraTypeId);
        if (actualExtra !== expected.extra) {
            throw validationError(
                `"${extension.identifier}" Extra portable semantic fingerprint does not match the supported runtime contract`
            );
        }

        const actualAdditionalSigned = portableSemanticFingerprint(
            lookup,
            extension.additionalSignedTypeId
        );
        if (actualAdditionalSigned !== expected.additionalSigned) {
            throw validationError(
                `"${extension.identifier}" AdditionalSigned portable semantic fingerprint does not match the supported runtime contract`
            );
        }
    }

    return extensions;
}

export interface SubtensorSigningData {
    method: Uint8Array;
    extra: Uint8Array;
    signingPayload: Uint8Array;
}

/** Builds the exact v4 bytes implied by the validated 13-extension metadata order. */
export function buildSubtensorSigningData(payload: TransactionPayload): SubtensorSigningData {
    assertSubtensorSignedExtensionIdentifiers(payload.signedExtensions);

    const method = hexToU8a(payload.method);
    const era = hexToU8a(payload.era);
    const nonce = compactToU8a(hexToBn(payload.nonce));
    const tip = compactToU8a(hexToBn(payload.tip));
    const mode = payload.mode === undefined ? 0 : payload.mode;
    if (mode !== 0 && mode !== 1) throw new Error('Unsupported metadata hash mode');
    if (
        mode === 1
            ? !/^0x[0-9a-fA-F]{64}$/.test(payload.metadataHash ?? '')
            : payload.metadataHash != null
    ) {
        throw new Error('Metadata hash does not match signing mode');
    }
    const metadataMode = new Uint8Array([mode]);
    const specVersion = bnToU8a(hexToBn(payload.specVersion), { bitLength: 32, isLe: true });
    const transactionVersion = bnToU8a(hexToBn(payload.transactionVersion), {
        bitLength: 32,
        isLe: true,
    });
    const genesisHash = hexToU8a(payload.genesisHash);
    const blockHash = hexToU8a(payload.blockHash);
    const metadataHash =
        mode === 1
            ? u8aConcat(new Uint8Array([1]), hexToU8a(payload.metadataHash!))
            : new Uint8Array([0]);
    const extra = u8aConcat(era, nonce, tip, metadataMode);

    return {
        method,
        extra,
        signingPayload: u8aConcat(
            method,
            extra,
            specVersion,
            transactionVersion,
            genesisHash,
            blockHash,
            metadataHash
        ),
    };
}

/** Shared v4 assembly for local signatures, Ledger signatures and unsigned fee probes. */
export function assembleSubtensorExtrinsic(
    data: SubtensorSigningData,
    publicKey: Uint8Array,
    signature: Uint8Array,
    signatureType: number
): Uint8Array {
    if (
        (signatureType !== 0 && signatureType !== 1) ||
        publicKey.length !== 32 ||
        signature.length !== 64
    )
        throw new Error('Invalid signature shape');
    const body = u8aConcat(
        new Uint8Array([0x84, 0]),
        publicKey,
        new Uint8Array([signatureType]),
        signature,
        data.extra,
        data.method
    );
    return u8aConcat(compactToU8a(body.length), body);
}
