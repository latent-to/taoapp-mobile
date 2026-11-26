import {
    MetadataCacheConflictError,
    SubtensorMetadataCache,
    digestMetadataHex,
    type MetadataBlobStorage,
    type MetadataCacheIdentity,
} from '../subtensor-metadata-cache';

const identity = (specVersion = 447): MetadataCacheIdentity => ({
    genesisHash: `0x${'11'.repeat(32)}`,
    specVersion,
    metadataVersion: 14,
    artifact: 'signing-v14',
});

function memoryBackends() {
    let manifest: string | null = null;
    const blobs = new Map<string, string>();
    const manifestStorage = {
        getItem: jest.fn(async () => manifest),
        setItem: jest.fn(async (_key: string, value: string) => {
            manifest = value;
        }),
    };
    const blobStorage: MetadataBlobStorage = {
        read: jest.fn(async name => blobs.get(name) ?? null),
        writeAtomically: jest.fn(async (name, value, digest) => {
            if (digestMetadataHex(value) !== digest) throw new Error('digest mismatch');
            blobs.set(name, value);
        }),
    };
    return { manifestStorage, blobStorage, blobs, getManifest: () => manifest };
}

describe('Subtensor metadata cache', () => {
    it('hits only the exact genesis/spec/version/artifact identity', async () => {
        const memory = memoryBackends();
        const cache = new SubtensorMetadataCache(memory.manifestStorage, memory.blobStorage);
        await cache.save(identity(), '0x0102');
        await expect(cache.load(identity())).resolves.toBe('0x0102');
        await expect(cache.load(identity(448))).resolves.toBeNull();
        await expect(
            cache.load({ ...identity(), artifact: 'runtime-api-v15', metadataVersion: 15 })
        ).resolves.toBeNull();
    });

    it('rejects corrupt blob bytes and detects a different valid digest for the same key', async () => {
        const memory = memoryBackends();
        const cache = new SubtensorMetadataCache(memory.manifestStorage, memory.blobStorage);
        await cache.save(identity(), '0x0102');
        const blobName = [...memory.blobs.keys()][0];
        memory.blobs.set(blobName, '0x0304');
        await expect(cache.load(identity())).resolves.toBeNull();
        await expect(cache.save(identity(), '0x0506')).rejects.toBeInstanceOf(
            MetadataCacheConflictError
        );
    });

    it('does not publish a manifest record when the atomic blob write fails', async () => {
        const memory = memoryBackends();
        memory.blobStorage.writeAtomically = jest.fn(async () => {
            throw new Error('disk full');
        });
        const cache = new SubtensorMetadataCache(memory.manifestStorage, memory.blobStorage);
        await expect(cache.save(identity(), '0x0102')).rejects.toThrow('disk full');
        expect(memory.manifestStorage.setItem).not.toHaveBeenCalled();
        expect(memory.getManifest()).toBeNull();
    });
});
