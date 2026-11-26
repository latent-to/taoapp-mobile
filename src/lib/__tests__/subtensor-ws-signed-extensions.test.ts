import type { Metadata } from '@polkadot/types/metadata';
import { SubtensorWSClient } from '../subtensor-ws-client';
import {
    SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS,
    SUBTENSOR_SIGNED_EXTENSIONS,
    type SignedExtensionMetadataShape,
} from '../subtensor-signed-extensions';
import { subtensorMetadataCache } from '../subtensor-metadata-cache';

const CURRENT_METADATA: SignedExtensionMetadataShape[] = [
    { identifier: 'CheckNonZeroSender', extraType: 'Null', additionalSignedType: 'Null' },
    { identifier: 'CheckSpecVersion', extraType: 'Null', additionalSignedType: 'u32' },
    { identifier: 'CheckTxVersion', extraType: 'Null', additionalSignedType: 'u32' },
    { identifier: 'CheckGenesis', extraType: 'Null', additionalSignedType: 'H256' },
    { identifier: 'CheckMortality', extraType: 'Era', additionalSignedType: 'H256' },
    { identifier: 'CheckNonce', extraType: 'Compact<u32>', additionalSignedType: 'Null' },
    { identifier: 'CheckWeight', extraType: 'Null', additionalSignedType: 'Null' },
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
    { identifier: 'DrandPriority', extraType: 'Null', additionalSignedType: 'Null' },
    {
        identifier: 'CheckMetadataHash',
        extraType: '{"mode":"FrameMetadataHashExtensionMode"}',
        additionalSignedType: 'Option<[u8;32]>',
    },
];

interface PortableFieldFixture {
    name: string | null;
    typeName: string | null;
    type: PortableTypeFixture;
}

interface PortableVariantFixture {
    name: string;
    index: number;
    fields: readonly PortableFieldFixture[];
}

type PortableTypeFixture =
    | { kind: 'Composite'; fields: readonly PortableFieldFixture[] }
    | { kind: 'Variant'; variants: readonly PortableVariantFixture[] }
    | { kind: 'Array'; len: number; type: PortableTypeFixture }
    | { kind: 'Tuple'; types: readonly PortableTypeFixture[] }
    | { kind: 'Primitive'; primitive: 'U8' | 'U32' | 'U64' }
    | { kind: 'Compact'; type: PortableTypeFixture };

const portableField = (
    name: string | null,
    typeName: string | null,
    type: PortableTypeFixture
): PortableFieldFixture => ({ name, typeName, type });

const primitive = (value: 'U8' | 'U32' | 'U64'): PortableTypeFixture => ({
    kind: 'Primitive',
    primitive: value,
});

const hash256Type = (): PortableTypeFixture => ({
    kind: 'Composite',
    fields: [
        portableField(null, '[u8; 32]', {
            kind: 'Array',
            len: 32,
            type: primitive('U8'),
        }),
    ],
});

const eraType = (): PortableTypeFixture => ({
    kind: 'Composite',
    fields: [
        portableField(null, 'Era', {
            kind: 'Variant',
            variants: [
                { name: 'Immortal', index: 0, fields: [] },
                ...Array.from({ length: 255 }, (_, offset) => ({
                    name: `Mortal${offset + 1}`,
                    index: offset + 1,
                    fields: [portableField(null, null, primitive('U8'))],
                })),
            ],
        }),
    ],
});

const CURRENT_MODE_VARIANTS: readonly PortableVariantFixture[] = [
    { name: 'Disabled', index: 0, fields: [] },
    { name: 'Enabled', index: 1, fields: [] },
];

const MODE_VARIANT_DRIFTS: ReadonlyArray<readonly [string, readonly PortableVariantFixture[]]> = [
    ['reordered', [CURRENT_MODE_VARIANTS[1], CURRENT_MODE_VARIANTS[0]]],
    ['renamed', [{ ...CURRENT_MODE_VARIANTS[0], name: 'Off' }, CURRENT_MODE_VARIANTS[1]]],
    [
        'reindexed',
        [
            { ...CURRENT_MODE_VARIANTS[0], index: 1 },
            { ...CURRENT_MODE_VARIANTS[1], index: 0 },
        ],
    ],
    [
        'changed',
        [
            CURRENT_MODE_VARIANTS[0],
            {
                ...CURRENT_MODE_VARIANTS[1],
                fields: [portableField(null, null, primitive('U8'))],
            },
        ],
    ],
];

function portableTypeFor(
    type: string,
    position: 'extra' | 'additionalSigned',
    modeVariants: readonly PortableVariantFixture[]
): PortableTypeFixture {
    switch (type) {
        case 'Null':
            return position === 'extra'
                ? { kind: 'Composite', fields: [] }
                : { kind: 'Tuple', types: [] };
        case 'u8':
            return primitive('U8');
        case 'u32':
            return primitive('U32');
        case 'H256':
            return hash256Type();
        case 'Era':
            return eraType();
        case 'Compact<u32>':
            return {
                kind: 'Composite',
                fields: [
                    portableField(null, 'T::Nonce', {
                        kind: 'Compact',
                        type: primitive('U32'),
                    }),
                ],
            };
        case 'Compact<u64>':
            return {
                kind: 'Composite',
                fields: [
                    portableField(null, 'BalanceOf<T>', {
                        kind: 'Compact',
                        type: {
                            kind: 'Composite',
                            fields: [portableField(null, 'u64', primitive('U64'))],
                        },
                    }),
                ],
            };
        case '{"mode":"FrameMetadataHashExtensionMode"}':
            return {
                kind: 'Composite',
                fields: [
                    portableField('mode', 'Mode', {
                        kind: 'Variant',
                        variants: modeVariants,
                    }),
                ],
            };
        case 'Option<[u8;32]>':
            return {
                kind: 'Variant',
                variants: [
                    { name: 'None', index: 0, fields: [] },
                    {
                        name: 'Some',
                        index: 1,
                        fields: [
                            portableField(null, null, {
                                kind: 'Array',
                                len: 32,
                                type: primitive('U8'),
                            }),
                        ],
                    },
                ],
            };
        default:
            throw new Error(`Missing portable fixture for ${type}`);
    }
}

const codecNumber = (value: number) => ({ toNumber: () => value });
const codecText = (value: string) => ({ toString: () => value });
const codecOptionText = (value: string | null) => ({
    isSome: value !== null,
    unwrap: () => {
        if (value === null) throw new Error('Cannot unwrap None');
        return codecText(value);
    },
});

function metadataFrom(
    shapes: SignedExtensionMetadataShape[],
    modeVariants: readonly PortableVariantFixture[] = CURRENT_MODE_VARIANTS
): Metadata {
    const typeDefinitions = new Map<number, string>();
    const portableTypes = new Map<number, PortableTypeFixture>();
    const portableTypeIds = new Map<PortableTypeFixture, number>();
    let nextNestedTypeId = 1000;

    const registerPortableType = (type: PortableTypeFixture, requestedId?: number): number => {
        const existing = portableTypeIds.get(type);
        if (existing !== undefined) return existing;

        const id = requestedId ?? nextNestedTypeId++;
        portableTypes.set(id, type);
        portableTypeIds.set(type, id);

        if (type.kind === 'Composite') {
            type.fields.forEach(field => registerPortableType(field.type));
        } else if (type.kind === 'Variant') {
            type.variants.forEach(variant =>
                variant.fields.forEach(field => registerPortableType(field.type))
            );
        } else if (type.kind === 'Array' || type.kind === 'Compact') {
            registerPortableType(type.type);
        } else if (type.kind === 'Tuple') {
            type.types.forEach(registerPortableType);
        }

        return id;
    };

    const signedExtensions = shapes.map((shape, index) => {
        const extraId = index * 2;
        const additionalSignedId = extraId + 1;
        typeDefinitions.set(extraId, shape.extraType);
        typeDefinitions.set(additionalSignedId, shape.additionalSignedType);
        registerPortableType(portableTypeFor(shape.extraType, 'extra', modeVariants), extraId);
        registerPortableType(
            portableTypeFor(shape.additionalSignedType, 'additionalSigned', modeVariants),
            additionalSignedId
        );
        return {
            identifier: { toString: () => shape.identifier },
            type: { toNumber: () => extraId },
            additionalSigned: { toNumber: () => additionalSignedId },
        };
    });

    return {
        version: 14,
        asV14: {
            extrinsic: {
                version: { toNumber: () => 4 },
                signedExtensions,
            },
            lookup: {
                getTypeDef: (id: number) => ({ type: typeDefinitions.get(id) }),
                getSiType: (id: number) => {
                    const type = portableTypes.get(id);
                    if (!type) throw new Error(`Unknown portable type ${id}`);

                    const codecField = (field: PortableFieldFixture) => ({
                        name: codecOptionText(field.name),
                        typeName: codecOptionText(field.typeName),
                        type: codecNumber(portableTypeIds.get(field.type)!),
                    });
                    const def: Record<string, unknown> = {
                        isComposite: type.kind === 'Composite',
                        isVariant: type.kind === 'Variant',
                        isSequence: false,
                        isArray: type.kind === 'Array',
                        isTuple: type.kind === 'Tuple',
                        isPrimitive: type.kind === 'Primitive',
                        isCompact: type.kind === 'Compact',
                        isBitSequence: false,
                        isHistoricMetaCompat: false,
                        type: codecText(type.kind),
                    };

                    if (type.kind === 'Composite') {
                        def.asComposite = { fields: type.fields.map(codecField) };
                    } else if (type.kind === 'Variant') {
                        def.asVariant = {
                            variants: type.variants.map(variant => ({
                                name: codecText(variant.name),
                                index: codecNumber(variant.index),
                                fields: variant.fields.map(codecField),
                            })),
                        };
                    } else if (type.kind === 'Array') {
                        def.asArray = {
                            len: codecNumber(type.len),
                            type: codecNumber(portableTypeIds.get(type.type)!),
                        };
                    } else if (type.kind === 'Tuple') {
                        def.asTuple = type.types.map(child =>
                            codecNumber(portableTypeIds.get(child)!)
                        );
                    } else if (type.kind === 'Primitive') {
                        def.asPrimitive = { type: codecText(type.primitive) };
                    } else if (type.kind === 'Compact') {
                        def.asCompact = {
                            type: codecNumber(portableTypeIds.get(type.type)!),
                        };
                    }

                    return { def };
                },
            },
        },
    } as unknown as Metadata;
}

function instrumentMetadataLoad(client: SubtensorWSClient, metadata: Metadata) {
    const internal = client as any;
    const registry = {
        createType: jest.fn(() => metadata),
        setMetadata: jest.fn(),
    };
    internal.registry = registry;
    internal.verifiedGenesisHash =
        '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
    internal.connectionGeneration = 1;
    internal.ws = { readyState: 1 };
    internal.call = jest.fn(async (method: string) => {
        if (method === 'chain_getBlockHash') return '0xpin';
        // Shaped as V14 ('meta' magic, version byte): the shared loader checks the
        // artifact's shape; the decode itself is the mocked registry's.
        if (method === 'state_getMetadata') return '0x6d6574610e00';
        throw new Error(`Unexpected RPC: ${method}`);
    });
    internal.getRuntimeVersion = jest.fn(async () => ({
        specVersion: 447,
        transactionVersion: 1,
    }));
    return { internal, registry };
}

describe('Subtensor metadata registration', () => {
    it('registers the exact list and explicit no-ops only after validation succeeds', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const { internal, registry } = instrumentMetadataLoad(new SubtensorWSClient(), metadata);

        await expect(internal.ensureMetadataLoaded(447)).resolves.toMatchObject({
            metadata,
            signedExtensions: SUBTENSOR_SIGNED_EXTENSIONS,
            specVersion: 447,
        });
        expect(registry.setMetadata).toHaveBeenCalledWith(
            metadata,
            SUBTENSOR_SIGNED_EXTENSIONS,
            SUBTENSOR_NULL_SIGNED_EXTENSION_DEFS
        );
    });

    it('does not register no-ops or cache metadata when a custom shape drifts', async () => {
        const drifted = CURRENT_METADATA.map(extension =>
            extension.identifier === 'CheckShieldedTxValidity'
                ? { ...extension, extraType: 'u8' }
                : extension
        );
        const { internal, registry } = instrumentMetadataLoad(
            new SubtensorWSClient(),
            metadataFrom(drifted)
        );

        await expect(internal.ensureMetadataLoaded(447)).rejects.toThrow(
            '"CheckShieldedTxValidity" expected Extra=Null and AdditionalSigned=Null'
        );
        expect(registry.setMetadata).not.toHaveBeenCalled();
        expect(internal.cachedMetadata).toBeNull();
    });

    it('does not register metadata when specVersion changes during the load', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const { internal, registry } = instrumentMetadataLoad(new SubtensorWSClient(), metadata);
        internal.getRuntimeVersion.mockResolvedValue({
            specVersion: 448,
            transactionVersion: 1,
        });

        await expect(internal.ensureMetadataLoaded(447)).rejects.toThrow(
            'runtime changed while loading metadata'
        );
        expect(registry.setMetadata).not.toHaveBeenCalled();
        expect(internal.cachedMetadata).toBeNull();
    });

    it('retries one runtime race and fails closed when the second attempt also races', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const first = instrumentMetadataLoad(new SubtensorWSClient(), metadata).internal;
        first.getRuntimeVersion
            .mockResolvedValueOnce({ specVersion: 447, transactionVersion: 1 })
            .mockResolvedValueOnce({ specVersion: 448, transactionVersion: 1 })
            .mockResolvedValueOnce({ specVersion: 447, transactionVersion: 1 })
            .mockResolvedValueOnce({ specVersion: 447, transactionVersion: 1 })
            .mockResolvedValueOnce({ specVersion: 447, transactionVersion: 1 });
        await expect(first.ensureMetadataLoaded(447)).resolves.toMatchObject({ specVersion: 447 });
        // The raced attempt never reached the download: one fetch in all.
        expect(
            first.call.mock.calls.filter(([method]: [string]) => method === 'state_getMetadata')
        ).toHaveLength(1);

        const second = instrumentMetadataLoad(new SubtensorWSClient(), metadata).internal;
        second.getRuntimeVersion
            .mockResolvedValueOnce({ specVersion: 447, transactionVersion: 1 })
            .mockResolvedValueOnce({ specVersion: 448, transactionVersion: 1 })
            .mockResolvedValueOnce({ specVersion: 447, transactionVersion: 1 })
            .mockResolvedValueOnce({ specVersion: 448, transactionVersion: 1 });
        await expect(second.ensureMetadataLoaded(447)).rejects.toThrow(
            'runtime changed while loading metadata'
        );
        expect(
            second.call.mock.calls.filter(([method]: [string]) => method === 'state_getMetadata')
        ).toHaveLength(0);
    });

    it('keeps the saved artifact when the connection changes during the save', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const { internal, registry } = instrumentMetadataLoad(new SubtensorWSClient(), metadata);
        const load = jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        const save = jest.spyOn(subtensorMetadataCache, 'save').mockImplementation(async () => {
            await Promise.resolve();
            internal.connectionGeneration += 1;
        });

        try {
            // The artifact belongs to the runtime, not to the socket: the save stands,
            // and the retry registers the same bytes without a second download or save.
            await expect(internal.ensureMetadataLoaded(447)).resolves.toMatchObject({
                specVersion: 447,
            });
            expect(save).toHaveBeenCalledTimes(1);
            expect(
                internal.call.mock.calls.filter(
                    ([method]: [string]) => method === 'state_getMetadata'
                )
            ).toHaveLength(1);
            expect(registry.setMetadata).toHaveBeenCalledTimes(1);
        } finally {
            load.mockRestore();
            save.mockRestore();
        }
    });

    it('keeps custom V14 signing metadata in memory without persistent cache access', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const { internal } = instrumentMetadataLoad(client, metadata);
        const load = jest.spyOn(subtensorMetadataCache, 'load');
        const save = jest.spyOn(subtensorMetadataCache, 'save');

        try {
            await expect(internal.ensureMetadataLoaded(447)).resolves.toMatchObject({
                specVersion: 447,
            });
            expect(load).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalled();
        } finally {
            load.mockRestore();
            save.mockRestore();
        }
    });

    it('puts only the genesis verified by the active connection into a signing payload', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const client = new SubtensorWSClient();
        const { internal } = instrumentMetadataLoad(client, metadata);
        const verifiedGenesis = `0x${'22'.repeat(32)}`;
        internal.verifiedGenesisHash = verifiedGenesis;
        internal.getBlockInfo = jest.fn(async () => ({
            blockHash: `0x${'33'.repeat(32)}`,
            blockNumber: 100,
        }));
        internal.getAccountNonce = jest.fn(async () => 0);
        internal.encodeCallAsHex = jest.fn(async () => '0x0102');
        await expect(client.buildTransactionPayload('signer', {} as never)).resolves.toMatchObject({
            genesisHash: verifiedGenesis,
        });
    });
});

describe.each(MODE_VARIANT_DRIFTS)(
    'CheckMetadataHash nested Mode %s drift',
    (_drift, modeVariants) => {
        it.each(['buildTransactionPayload', 'buildMevRelayTransactionPayload'] as const)(
            'makes %s fail before any signer or payload work',
            async builderName => {
                const metadata = metadataFrom(CURRENT_METADATA, modeVariants);
                const client = new SubtensorWSClient();
                const { internal } = instrumentMetadataLoad(client, metadata);
                internal.getBlockInfo = jest.fn(async () => ({
                    blockHash: `0x${'11'.repeat(32)}`,
                    blockNumber: 100,
                }));
                internal.getAccountNonce = jest.fn(async () => 0);
                internal.encodeCallAsHex = jest.fn(async () => '0x0102');
                const signer = jest.fn(async (_payload: unknown) => '0xsigned');
                const build =
                    builderName === 'buildTransactionPayload'
                        ? client.buildTransactionPayload.bind(client)
                        : client.buildMevRelayTransactionPayload.bind(client);

                expect((metadata as any).asV14.lookup.getTypeDef(24).type).toBe(
                    '{"mode":"FrameMetadataHashExtensionMode"}'
                );

                await expect(
                    (async () => signer(await build('signer', {} as never)))()
                ).rejects.toThrow('"CheckMetadataHash" Extra portable semantic fingerprint');
                expect(signer).not.toHaveBeenCalled();
                expect(internal.getBlockInfo).not.toHaveBeenCalled();
                expect(internal.getAccountNonce).not.toHaveBeenCalled();
                expect(internal.encodeCallAsHex).not.toHaveBeenCalled();
            }
        );
    }
);

class FakeWebSocket {
    static readonly OPEN = 1;
    static instances: FakeWebSocket[] = [];

    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: ((event: { reason?: string }) => void) | null = null;

    constructor(readonly url: string) {
        FakeWebSocket.instances.push(this);
    }

    send(): void {}

    close(): void {
        this.readyState = 3;
    }
}

describe('Subtensor runtime cache lifecycle', () => {
    const originalWebSocket = globalThis.WebSocket;

    beforeEach(() => {
        jest.useFakeTimers();
        FakeWebSocket.instances = [];
        globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    });

    afterEach(() => {
        globalThis.WebSocket = originalWebSocket;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('clears metadata and call indices on a natural close before reconnecting', async () => {
        jest.spyOn(console, 'log').mockImplementation(() => {});
        const client = new SubtensorWSClient();
        const internal = client as any;
        internal.sendRpc = jest.fn(async (_ws: unknown, method: string, params: unknown[]) => {
            if (method === 'chain_getBlockHash' && params[0] === 0) {
                return '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
            }
            if (method === 'chain_getHeader') return { number: '0x10' };
            if (method === 'chain_getBlockHash') return '0xhead';
            if (method === 'state_getRuntimeVersion') {
                return { specVersion: 447, transactionVersion: 1 };
            }
            throw new Error(`Unexpected RPC: ${method}`);
        });

        const firstConnect = internal.connectToEndpoint('wss://first');
        const firstSocket = FakeWebSocket.instances[0];
        firstSocket.readyState = FakeWebSocket.OPEN;
        firstSocket.onopen?.();
        jest.advanceTimersByTime(50);
        await firstConnect;

        internal.cachedMetadata = {
            metadata: metadataFrom(CURRENT_METADATA),
            signedExtensions: [...SUBTENSOR_SIGNED_EXTENSIONS],
            specVersion: 447,
        };
        internal.callIndicesCache = {
            indices: new Map([['SubtensorModule.add_stake', { palletIndex: 7, callIndex: 2 }]]),
            specVersion: 447,
        };
        const generationBeforeClose = internal.runtimeCacheGeneration;

        firstSocket.readyState = 3;
        firstSocket.onclose?.({ reason: 'network changed' });

        expect(internal.cachedMetadata).toBeNull();
        expect(internal.callIndicesCache).toBeNull();
        expect(internal.runtimeCacheGeneration).toBe(generationBeforeClose + 1);
        expect(client.isConnected()).toBe(false);

        const secondConnect = internal.connectToEndpoint('wss://second');
        const secondSocket = FakeWebSocket.instances[1];
        secondSocket.readyState = FakeWebSocket.OPEN;
        secondSocket.onopen?.();
        jest.advanceTimersByTime(50);
        await secondConnect;

        expect(client.isConnected()).toBe(true);
        expect(internal.cachedMetadata).toBeNull();
        expect(internal.callIndicesCache).toBeNull();
    });
});

describe('Subtensor metadata reuse', () => {
    const FINNEY_GENESIS = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';

    afterEach(() => jest.restoreAllMocks());

    const drainQueue = (internal: { metadataLoadQueue: Promise<unknown> }) =>
        internal.metadataLoadQueue;

    it('runs concurrent loads once: one download, one decode', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const { internal, registry } = instrumentMetadataLoad(new SubtensorWSClient(), metadata);
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue();

        const [first, second] = await Promise.all([
            internal.ensureMetadataLoaded(),
            internal.ensureMetadataLoaded(447),
        ]);

        expect(second).toBe(first);
        expect(
            internal.call.mock.calls.filter(([method]: [string]) => method === 'state_getMetadata')
        ).toHaveLength(1);
        expect(registry.createType).toHaveBeenCalledTimes(1);
    });

    it('keeps a disk-verified artifact in memory for the life of the client', async () => {
        const internal = new SubtensorWSClient() as any;
        const load = jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue('0xabcd');
        const identity = {
            genesisHash: FINNEY_GENESIS,
            specVersion: 470,
            metadataVersion: 15,
            artifact: 'runtime-api-v15',
        };

        await expect(internal.runtimeMetadata(identity, '0xhead')).resolves.toBe('0xabcd');
        await expect(internal.runtimeMetadata(identity, '0xhead')).resolves.toBe('0xabcd');
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('prepares metadata from disk once and promotes it only for the verified runtime', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const client = new SubtensorWSClient();
        const { internal, registry } = instrumentMetadataLoad(client, metadata);
        const loadLatest = jest.spyOn(subtensorMetadataCache, 'loadLatest').mockResolvedValue({
            identity: {
                genesisHash: FINNEY_GENESIS,
                specVersion: 447,
                metadataVersion: 14,
                artifact: 'signing-v14',
            },
            hex: '0xmetadata',
        });

        client.prewarmMetadata();
        await drainQueue(internal);
        const prepared = internal.stagedMetadata;
        // The provider effect re-runs on its own deps; a later call must not decode again,
        // even once the slot has been spent.
        internal.stagedMetadata = null;
        client.prewarmMetadata();
        await drainQueue(internal);
        internal.stagedMetadata = prepared;

        expect(loadLatest).toHaveBeenCalledTimes(1);
        expect(registry.createType).toHaveBeenCalledTimes(1);
        expect(registry.setMetadata).not.toHaveBeenCalled();
        expect(internal.cachedMetadata).toBeNull();

        await expect(internal.ensureMetadataLoaded(447)).resolves.toMatchObject({
            specVersion: 447,
        });
        expect(internal.call).not.toHaveBeenCalledWith('state_getMetadata', expect.anything());
        expect(registry.createType).toHaveBeenCalledTimes(1);
        expect(registry.setMetadata).toHaveBeenCalledTimes(1);
    });

    it('drops prepared metadata the node does not confirm', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const client = new SubtensorWSClient();
        const { internal, registry } = instrumentMetadataLoad(client, metadata);
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue();
        jest.spyOn(subtensorMetadataCache, 'loadLatest').mockResolvedValue({
            identity: {
                genesisHash: FINNEY_GENESIS,
                specVersion: 446,
                metadataVersion: 14,
                artifact: 'signing-v14',
            },
            hex: '0xolder',
        });

        client.prewarmMetadata();
        await drainQueue(internal);
        await internal.ensureMetadataLoaded(447);

        expect(internal.call).toHaveBeenCalledWith('state_getMetadata', ['0xpin'], 120_000);
        expect(registry.createType).toHaveBeenCalledTimes(2);
        expect(internal.stagedMetadata).toBeNull();
    });

    it('never promotes prepared metadata under another genesis', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const client = new SubtensorWSClient();
        const { internal } = instrumentMetadataLoad(client, metadata);
        internal.verifiedGenesisHash = `0x${'55'.repeat(32)}`;
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue();
        jest.spyOn(subtensorMetadataCache, 'loadLatest').mockResolvedValue({
            identity: {
                genesisHash: FINNEY_GENESIS,
                specVersion: 447,
                metadataVersion: 14,
                artifact: 'signing-v14',
            },
            hex: '0xmetadata',
        });

        client.prewarmMetadata();
        await drainQueue(internal);
        await internal.ensureMetadataLoaded(447);

        expect(internal.call).toHaveBeenCalledWith('state_getMetadata', ['0xpin'], 120_000);
    });

    it('does not prepare anything for an in-memory custom endpoint', async () => {
        const client = new SubtensorWSClient({
            endpoints: ['ws://127.0.0.1:9944'],
            expectedGenesisHash: null,
            metadataPersistence: 'memory-only',
            redactEndpointLogs: true,
        });
        const loadLatest = jest.spyOn(subtensorMetadataCache, 'loadLatest');

        client.prewarmMetadata();
        await drainQueue(client as any);

        expect(loadLatest).not.toHaveBeenCalled();
    });

    it('re-promotes decoded metadata after a reconnect instead of decoding it again', async () => {
        const metadata = metadataFrom(CURRENT_METADATA);
        const { internal, registry } = instrumentMetadataLoad(new SubtensorWSClient(), metadata);
        jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
        jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue();

        const first = await internal.ensureMetadataLoaded(447);
        internal.invalidateRuntimeCaches();
        expect(internal.cachedMetadata).toBeNull();
        const second = await internal.ensureMetadataLoaded(447);

        expect(second).toBe(first);
        expect(registry.createType).toHaveBeenCalledTimes(1);
        expect(registry.setMetadata).toHaveBeenCalledTimes(2);
        expect(
            internal.call.mock.calls.filter(([method]: [string]) => method === 'state_getMetadata')
        ).toHaveLength(1);
    });

    it('builds the same signing payload from prepared metadata as from fetched metadata', async () => {
        const build = async (prepared: boolean) => {
            const metadata = metadataFrom(CURRENT_METADATA);
            const client = new SubtensorWSClient();
            const { internal } = instrumentMetadataLoad(client, metadata);
            jest.spyOn(subtensorMetadataCache, 'load').mockResolvedValue(null);
            jest.spyOn(subtensorMetadataCache, 'save').mockResolvedValue();
            jest.spyOn(subtensorMetadataCache, 'loadLatest').mockResolvedValue(
                prepared
                    ? {
                          identity: {
                              genesisHash: FINNEY_GENESIS,
                              specVersion: 447,
                              metadataVersion: 14,
                              artifact: 'signing-v14',
                          },
                          hex: '0xmetadata',
                      }
                    : null
            );
            internal.getBlockInfo = jest.fn(async () => ({
                blockHash: `0x${'33'.repeat(32)}`,
                blockNumber: 100,
            }));
            internal.getAccountNonce = jest.fn(async () => 0);
            internal.encodeCallAsHex = jest.fn(async () => '0x0102');
            client.prewarmMetadata();
            await drainQueue(internal);
            const payload = await client.buildTransactionPayload('signer', {} as never);
            return { payload, fetched: internal.call.mock.calls.length > 0 };
        };

        const fromDisk = await build(true);
        jest.restoreAllMocks();
        const fromNetwork = await build(false);

        expect(fromDisk.fetched).toBe(false);
        expect(fromNetwork.fetched).toBe(true);
        expect(fromDisk.payload).toEqual(fromNetwork.payload);
    });
});
