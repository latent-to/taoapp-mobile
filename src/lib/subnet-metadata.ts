import AsyncStorage from '@react-native-async-storage/async-storage';
import { decodeRuntimeApiResult } from './runtime-api-v15';
import { storeData } from './storage';

const SUBNET_METADATA_STORAGE_KEY = 'subnet_metadata_last_good_v1';
const SUBNET_METADATA_SCOPED_KEY_PREFIX = 'subnet_metadata_last_good_v2:';
const SUBNET_METADATA_STORAGE_VERSION = 1;

export interface SubnetMetadata {
    netuid: number;
    logoUrl: string | null;
}

export type SubnetMetadataSnapshot = ReadonlyMap<number, SubnetMetadata>;

interface PersistedSubnetMetadataSnapshot {
    version: typeof SUBNET_METADATA_STORAGE_VERSION;
    entries: SubnetMetadata[];
}

export interface SubnetMetadataPersistence {
    load: () => Promise<unknown>;
    save: (snapshot: PersistedSubnetMetadataSnapshot) => Promise<void>;
}

export function createMemorySubnetMetadataPersistence(): SubnetMetadataPersistence {
    let value: unknown = null;
    return {
        load: async () => value,
        save: async snapshot => {
            value = snapshot;
        },
    };
}

export interface SubnetMetadataLoadResult {
    snapshot: SubnetMetadataSnapshot;
    error: Error | null;
    updatedAt: number | null;
}

export interface SubnetMetadataRefreshResult {
    snapshot: SubnetMetadataSnapshot;
    refreshError: Error | null;
    persistenceError: Error | null;
}

const emptySnapshot = (): SubnetMetadataSnapshot => new Map<number, SubnetMetadata>();

const toError = (error: unknown): Error =>
    error instanceof Error ? error : new Error(String(error));

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

const normalizeNetuid = (value: unknown): number | null => {
    if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) {
        return null;
    }
    const netuid = typeof value === 'number' ? value : Number(value);
    return Number.isInteger(netuid) && netuid >= 0 && netuid <= 0xffff ? netuid : null;
};

const decodeHexText = (value: string): string => {
    if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(value)) return value;

    const bytes = new Uint8Array((value.length - 2) / 2);
    for (let index = 0; index < bytes.length; index += 1) {
        bytes[index] = Number.parseInt(value.slice(index * 2 + 2, index * 2 + 4), 16);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
};

const decodeRuntimeText = (value: unknown): string => {
    if (typeof value === 'string') return decodeHexText(value).trim();

    let bytes: Uint8Array | null = null;
    if (value instanceof Uint8Array) {
        bytes = value;
    } else if (
        Array.isArray(value) &&
        value.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 0xff)
    ) {
        bytes = new Uint8Array(value);
    }

    if (!bytes) return '';
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim();
};

export function normalizeSubnetLogoUrl(value: unknown): string | null {
    const candidate = decodeRuntimeText(value);
    if (!candidate || candidate.includes('\u0000')) return null;

    try {
        const parsed = new URL(candidate);
        if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) {
            return null;
        }
        return candidate;
    } catch {
        return null;
    }
}

export function decodeSubnetMetadataItems(value: unknown): SubnetMetadataSnapshot {
    if (!Array.isArray(value)) {
        throw new Error('Subtensor bulk subnet metadata response is not an array');
    }

    const snapshot = new Map<number, SubnetMetadata>();
    for (const item of value) {
        if (!isRecord(item)) continue;

        const netuid = normalizeNetuid(item.netuid);
        if (netuid === null) continue;

        const identity = isRecord(item.subnetIdentity)
            ? item.subnetIdentity
            : isRecord(item.subnet_identity)
              ? item.subnet_identity
              : null;
        const rawLogoUrl = identity
            ? (identity.logoUrl ?? identity.logo_url ?? identity.logo)
            : null;

        snapshot.set(netuid, {
            netuid,
            logoUrl: normalizeSubnetLogoUrl(rawLogoUrl),
        });
    }

    if (snapshot.size === 0) {
        throw new Error('Subtensor bulk subnet metadata response is empty');
    }

    return snapshot;
}

export function decodeSubnetMetadataRuntimeResult(
    metadataHex: string,
    resultHex: string
): SubnetMetadataSnapshot {
    return decodeSubnetMetadataItems(
        decodeRuntimeApiResult(
            metadataHex,
            'SubnetInfoRuntimeApi',
            'get_all_dynamic_info',
            resultHex
        )
    );
}

const serializeSnapshot = (snapshot: SubnetMetadataSnapshot): PersistedSubnetMetadataSnapshot => ({
    version: SUBNET_METADATA_STORAGE_VERSION,
    entries: [...snapshot.values()]
        .map(entry => ({
            netuid: entry.netuid,
            logoUrl: normalizeSubnetLogoUrl(entry.logoUrl),
        }))
        .sort((left, right) => left.netuid - right.netuid),
});

export function deserializeSubnetMetadataSnapshot(value: unknown): SubnetMetadataSnapshot {
    if (
        !isRecord(value) ||
        value.version !== SUBNET_METADATA_STORAGE_VERSION ||
        !Array.isArray(value.entries)
    ) {
        throw new Error('Invalid persisted subnet metadata snapshot schema');
    }
    if (value.entries.length === 0) {
        throw new Error('Invalid persisted subnet metadata snapshot: entries are empty');
    }

    const snapshot = new Map<number, SubnetMetadata>();
    for (const entry of value.entries) {
        if (!isRecord(entry)) continue;
        const netuid = normalizeNetuid(entry.netuid);
        if (netuid === null) continue;
        snapshot.set(netuid, {
            netuid,
            logoUrl: normalizeSubnetLogoUrl(entry.logoUrl),
        });
    }
    if (snapshot.size === 0) {
        throw new Error('Invalid persisted subnet metadata snapshot: no valid entries');
    }
    return snapshot;
}

export const subnetMetadataPersistence: SubnetMetadataPersistence = {
    load: async () => {
        const stored = await AsyncStorage.getItem(SUBNET_METADATA_STORAGE_KEY);
        if (stored === null) return null;

        let parsed: unknown;
        try {
            parsed = JSON.parse(stored);
        } catch (error) {
            throw new Error(
                `Failed to parse persisted subnet metadata JSON: ${toError(error).message}`
            );
        }
        if (parsed === null) {
            throw new Error('Invalid persisted subnet metadata snapshot schema');
        }
        return parsed;
    },
    save: snapshot => storeData(SUBNET_METADATA_STORAGE_KEY, snapshot),
};

export function createSubnetMetadataPersistence(
    genesisHash: string,
    options: { allowLegacyFinney?: boolean } = {}
): SubnetMetadataPersistence {
    const normalizedGenesis = genesisHash.toLowerCase();
    const key = `${SUBNET_METADATA_SCOPED_KEY_PREFIX}${normalizedGenesis}`;
    return {
        load: async () => {
            let stored = await AsyncStorage.getItem(key);
            if (stored === null && options.allowLegacyFinney) {
                stored = await AsyncStorage.getItem(SUBNET_METADATA_STORAGE_KEY);
                if (stored !== null) {
                    const legacy = JSON.parse(stored) as PersistedSubnetMetadataSnapshot;
                    const migrated = {
                        ...legacy,
                        genesisHash: normalizedGenesis,
                        updatedAt: Date.now(),
                    };
                    await AsyncStorage.setItem(key, JSON.stringify(migrated));
                    return migrated;
                }
            }
            if (stored === null) return null;
            const parsed: unknown = JSON.parse(stored);
            if (
                isRecord(parsed) &&
                typeof parsed.genesisHash === 'string' &&
                parsed.genesisHash.toLowerCase() !== normalizedGenesis
            ) {
                throw new Error('Persisted subnet metadata genesis mismatch');
            }
            return parsed;
        },
        save: async snapshot => {
            await AsyncStorage.setItem(
                key,
                JSON.stringify({
                    ...snapshot,
                    genesisHash: normalizedGenesis,
                    updatedAt: Date.now(),
                })
            );
        },
    };
}

export class SubnetMetadataLaunchClient {
    private refreshPromise: Promise<SubnetMetadataRefreshResult> | null = null;

    constructor(
        private readonly fetchSnapshot: () => Promise<SubnetMetadataSnapshot>,
        private readonly persistence: SubnetMetadataPersistence = subnetMetadataPersistence
    ) {}

    async loadLastGood(): Promise<SubnetMetadataLoadResult> {
        try {
            const persisted = await this.persistence.load();
            if (persisted === null || persisted === undefined) {
                return { snapshot: emptySnapshot(), error: null, updatedAt: null };
            }
            return {
                snapshot: deserializeSubnetMetadataSnapshot(persisted),
                error: null,
                updatedAt:
                    isRecord(persisted) && typeof persisted.updatedAt === 'number'
                        ? persisted.updatedAt
                        : null,
            };
        } catch (error) {
            return { snapshot: emptySnapshot(), error: toError(error), updatedAt: null };
        }
    }

    refreshForLaunch(lastGood: SubnetMetadataSnapshot): Promise<SubnetMetadataRefreshResult> {
        if (!this.refreshPromise) {
            this.refreshPromise = this.refresh(lastGood);
        }
        return this.refreshPromise;
    }

    private async refresh(lastGood: SubnetMetadataSnapshot): Promise<SubnetMetadataRefreshResult> {
        try {
            const fresh = new Map(await this.fetchSnapshot());
            if (fresh.size === 0) {
                throw new Error('Subtensor bulk subnet metadata response is empty');
            }

            let persistenceError: Error | null = null;
            try {
                await this.persistence.save(serializeSnapshot(fresh));
            } catch (error) {
                persistenceError = toError(error);
            }

            return { snapshot: fresh, refreshError: null, persistenceError };
        } catch (error) {
            return {
                snapshot: new Map(lastGood),
                refreshError: toError(error),
                persistenceError: null,
            };
        }
    }
}

export class SubnetLogoSessionFailures {
    private readonly failedUrlsByNetuid = new Map<number, Set<string>>();

    has(netuid: number, url: string): boolean {
        const canonicalUrl = canonicalSubnetLogoUrl(url);
        return (
            canonicalUrl !== null && this.failedUrlsByNetuid.get(netuid)?.has(canonicalUrl) === true
        );
    }

    mark(netuid: number, url: string): void {
        const canonicalUrl = canonicalSubnetLogoUrl(url);
        if (canonicalUrl === null) return;

        const failedUrls = this.failedUrlsByNetuid.get(netuid) ?? new Set<string>();
        failedUrls.add(canonicalUrl);
        this.failedUrlsByNetuid.set(netuid, failedUrls);
    }
}

export const subnetLogoSessionFailures = new SubnetLogoSessionFailures();

export function resolveSubnetLogoUrl(
    snapshot: SubnetMetadataSnapshot,
    netuid: number,
    failures: SubnetLogoSessionFailures = subnetLogoSessionFailures
): string | null {
    if (netuid <= 0) return null;

    const url = normalizeSubnetLogoUrl(snapshot.get(netuid)?.logoUrl);
    return url !== null && !failures.has(netuid, url) ? url : null;
}

function canonicalSubnetLogoUrl(value: unknown): string | null {
    const normalized = normalizeSubnetLogoUrl(value);
    return normalized === null ? null : new URL(normalized).href;
}
