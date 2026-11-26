import AsyncStorage from '@react-native-async-storage/async-storage';
import type * as ExpoFileSystem from 'expo-file-system';
import { blake2AsHex } from '@polkadot/util-crypto';
import { hexToU8a } from '@polkadot/util';

const MANIFEST_KEY = 'subtensor-runtime-metadata-manifest-v1';
const SCHEMA_VERSION = 1;

export type MetadataArtifact = 'signing-v14' | 'runtime-api-v15';

export interface MetadataCacheIdentity {
    readonly genesisHash: string;
    readonly specVersion: number;
    readonly metadataVersion: 14 | 15;
    readonly artifact: MetadataArtifact;
}

interface MetadataCacheRecord extends MetadataCacheIdentity {
    readonly schemaVersion: 1;
    readonly digest: string;
    readonly blobName: string;
}

interface MetadataManifestStorage {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
}

export interface MetadataBlobStorage {
    read(name: string): Promise<string | null>;
    writeAtomically(name: string, value: string, digest: string): Promise<void>;
}

export class MetadataCacheConflictError extends Error {
    readonly code = 'METADATA_CACHE_CONFLICT';

    constructor() {
        super('Conflicting runtime metadata for the same verified chain identity and specVersion');
        this.name = 'MetadataCacheConflictError';
    }
}

const keyFor = (identity: MetadataCacheIdentity): string =>
    [
        identity.genesisHash.toLowerCase(),
        identity.specVersion,
        identity.metadataVersion,
        identity.artifact,
    ].join(':');

const isRecordForIdentity = (
    record: MetadataCacheRecord | undefined,
    identity: MetadataCacheIdentity
): record is MetadataCacheRecord =>
    !!record &&
    record.schemaVersion === SCHEMA_VERSION &&
    typeof record.genesisHash === 'string' &&
    record.genesisHash.toLowerCase() === identity.genesisHash.toLowerCase() &&
    record.specVersion === identity.specVersion &&
    record.metadataVersion === identity.metadataVersion &&
    record.artifact === identity.artifact &&
    typeof record.digest === 'string' &&
    /^0x[0-9a-f]{64}$/.test(record.digest) &&
    typeof record.blobName === 'string' &&
    record.blobName === `${record.digest.slice(2)}.scale`;

export const digestMetadataHex = (metadataHex: string): string =>
    blake2AsHex(hexToU8a(metadataHex), 256).toLowerCase();

const createFileBlobStorage = (): MetadataBlobStorage => {
    let directory: InstanceType<typeof ExpoFileSystem.Directory> | null = null;
    const getFileSystem = (): typeof ExpoFileSystem => require('expo-file-system');
    const getDirectory = () => {
        if (!directory) {
            const { Directory, Paths } = getFileSystem();
            directory = new Directory(Paths.cache, 'subtensor-runtime-metadata-v1');
        }
        return directory;
    };
    const ensureDirectory = () => {
        const target = getDirectory();
        if (!target.exists) target.create({ intermediates: true, idempotent: true });
    };

    return {
        async read(name) {
            const { File } = getFileSystem();
            const file = new File(getDirectory(), name);
            return file.exists ? file.text() : null;
        },
        async writeAtomically(name, value, digest) {
            ensureDirectory();
            const { File } = getFileSystem();
            const destination = new File(getDirectory(), name);
            if (destination.exists) {
                const existing = await destination.text();
                if (digestMetadataHex(existing) === digest) return;
                destination.delete();
            }
            const temporary = new File(getDirectory(), `${name}.${Date.now()}.tmp`);
            // `move` repoints this very File at the destination (iOS and Android both), so
            // once it has run, `temporary` names the blob just saved — cleaning it up then
            // would delete the cache entry it exists to create.
            let moved = false;
            try {
                temporary.create();
                await temporary.write(value);
                const written = await temporary.text();
                if (digestMetadataHex(written) !== digest) {
                    throw new Error('Runtime metadata atomic write verification failed');
                }
                await temporary.move(destination);
                moved = true;
            } finally {
                if (!moved && temporary.exists) temporary.delete();
            }
        },
    };
};

export class SubtensorMetadataCache {
    private writeQueue: Promise<void> = Promise.resolve();

    constructor(
        private readonly manifest: MetadataManifestStorage = AsyncStorage,
        private readonly blobs: MetadataBlobStorage = createFileBlobStorage()
    ) {}

    private async records(): Promise<Record<string, MetadataCacheRecord>> {
        const raw = await this.manifest.getItem(MANIFEST_KEY);
        if (!raw) return {};
        try {
            const parsed = JSON.parse(raw) as unknown;
            return parsed && typeof parsed === 'object'
                ? (parsed as Record<string, MetadataCacheRecord>)
                : {};
        } catch {
            return {};
        }
    }

    async load(identity: MetadataCacheIdentity): Promise<string | null> {
        const record = (await this.records())[keyFor(identity)];
        if (!isRecordForIdentity(record, identity)) return null;
        const value = await this.blobs.read(record.blobName);
        if (!value || digestMetadataHex(value) !== record.digest) return null;
        return value;
    }

    /**
     * The newest verified artifact this device holds for a chain, before the node has said
     * which runtime it runs — what a cold start can prepare while it connects. Read-only:
     * the caller may use it only once the node confirms the same genesis and specVersion.
     */
    async loadLatest(
        genesisHash: string,
        artifact: MetadataArtifact
    ): Promise<{ identity: MetadataCacheIdentity; hex: string } | null> {
        const metadataVersion = artifact === 'signing-v14' ? 14 : 15;
        const candidates = Object.values(await this.records())
            .filter(record =>
                isRecordForIdentity(record, {
                    genesisHash,
                    specVersion: record?.specVersion,
                    metadataVersion,
                    artifact,
                })
            )
            .sort((a, b) => b.specVersion - a.specVersion);
        const newest = candidates[0];
        if (!newest) return null;
        const identity: MetadataCacheIdentity = {
            genesisHash: newest.genesisHash.toLowerCase(),
            specVersion: newest.specVersion,
            metadataVersion,
            artifact,
        };
        const hex = await this.load(identity);
        return hex === null ? null : { identity, hex };
    }

    async save(identity: MetadataCacheIdentity, canonicalHex: string): Promise<void> {
        const operation = this.writeQueue.then(() => this.saveNow(identity, canonicalHex));
        this.writeQueue = operation.catch(() => undefined);
        return operation;
    }

    private async saveNow(identity: MetadataCacheIdentity, canonicalHex: string): Promise<void> {
        const records = await this.records();
        const key = keyFor(identity);
        const digest = digestMetadataHex(canonicalHex);
        const existing = records[key];
        if (isRecordForIdentity(existing, identity) && existing.digest !== digest) {
            throw new MetadataCacheConflictError();
        }
        const blobName = `${digest.slice(2)}.scale`;
        await this.blobs.writeAtomically(blobName, canonicalHex, digest);
        records[key] = { ...identity, schemaVersion: SCHEMA_VERSION, digest, blobName };
        await this.manifest.setItem(MANIFEST_KEY, JSON.stringify(records));
    }
}

export const subtensorMetadataCache = new SubtensorMetadataCache();
