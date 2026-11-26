/**
 * The metadata cache over its REAL file storage. The fake file system reproduces the one
 * behaviour the cache's atomic write depends on: `move` repoints the File object at its
 * destination, as expo-file-system does on iOS and Android. The unit tests beside this one
 * replace the whole blob storage, which is how a write that deleted its own blob went
 * unseen.
 */
import { SubtensorMetadataCache, type MetadataCacheIdentity } from '../subtensor-metadata-cache';

const mockFiles = new Map<string, string>();

jest.mock('expo-file-system', () => {
    class Directory {
        uri: string;
        constructor(parent: { uri: string }, name: string) {
            this.uri = `${parent.uri}/${name}`;
        }
        get exists() {
            return true;
        }
        create() {}
    }
    class File {
        uri: string;
        constructor(parent: { uri: string }, name: string) {
            this.uri = `${parent.uri}/${name}`;
        }
        get exists() {
            return mockFiles.has(this.uri);
        }
        create() {
            mockFiles.set(this.uri, '');
        }
        // Asynchronous, as expo-file-system's is since SDK 58: the content lands a tick later.
        async write(value: string) {
            await Promise.resolve();
            mockFiles.set(this.uri, value);
        }
        async text() {
            return mockFiles.get(this.uri) ?? '';
        }
        async move(destination: { uri: string }) {
            const value = mockFiles.get(this.uri) ?? '';
            mockFiles.delete(this.uri);
            mockFiles.set(destination.uri, value);
            this.uri = destination.uri;
        }
        delete() {
            mockFiles.delete(this.uri);
        }
    }
    return { Directory, File, Paths: { cache: { uri: 'cache:' } } };
});

const genesis = `0x${'22'.repeat(32)}`;
const identity = (
    specVersion: number,
    artifact: 'signing-v14' | 'runtime-api-v15' = 'signing-v14'
): MetadataCacheIdentity => ({
    genesisHash: genesis,
    specVersion,
    metadataVersion: artifact === 'signing-v14' ? 14 : 15,
    artifact,
});

function memoryManifest() {
    let manifest: string | null = null;
    return {
        getItem: jest.fn(async () => manifest),
        setItem: jest.fn(async (_key: string, value: string) => {
            manifest = value;
        }),
    };
}

describe('Subtensor metadata cache on file storage', () => {
    beforeEach(() => mockFiles.clear());

    it('keeps the blob it saved and leaves no temporary file behind', async () => {
        const cache = new SubtensorMetadataCache(memoryManifest());
        await cache.save(identity(470), '0x0102');

        await expect(cache.load(identity(470))).resolves.toBe('0x0102');
        expect([...mockFiles.keys()].some(uri => uri.endsWith('.tmp'))).toBe(false);
        expect([...mockFiles.keys()].filter(uri => uri.endsWith('.scale'))).toHaveLength(1);
    });

    it('loads the newest runtime it holds for a genesis and artifact', async () => {
        const cache = new SubtensorMetadataCache(memoryManifest());
        await cache.save(identity(469), '0x0469');
        await cache.save(identity(470), '0x0470');
        await cache.save(identity(471, 'runtime-api-v15'), '0x0471');
        await cache.save({ ...identity(480), genesisHash: `0x${'33'.repeat(32)}` }, '0x0480');

        await expect(cache.loadLatest(genesis, 'signing-v14')).resolves.toEqual({
            identity: identity(470),
            hex: '0x0470',
        });
        await expect(cache.loadLatest(genesis, 'runtime-api-v15')).resolves.toEqual({
            identity: identity(471, 'runtime-api-v15'),
            hex: '0x0471',
        });
    });

    it('holds nothing to prepare when the newest blob is gone', async () => {
        const cache = new SubtensorMetadataCache(memoryManifest());
        await cache.save(identity(470), '0x0470');
        mockFiles.clear();

        await expect(cache.loadLatest(genesis, 'signing-v14')).resolves.toBeNull();
        await expect(cache.loadLatest(`0x${'44'.repeat(32)}`, 'signing-v14')).resolves.toBeNull();
    });
});
