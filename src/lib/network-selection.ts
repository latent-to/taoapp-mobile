import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    getTaoNetworkProfile,
    isTaoNetworkId,
    type TaoNetworkId,
    type TaoNetworkProfile,
} from '@/src/config/tao-network';

export const NETWORK_SELECTION_STORAGE_KEY = 'tao-network-selection-v1';
const NETWORK_SELECTION_SCHEMA_VERSION = 1;

export interface NetworkSelectionEnvelope {
    readonly schemaVersion: 1;
    readonly networkId: TaoNetworkId;
    readonly expectedGenesisHash: string;
    readonly profileRevision: 1;
}

export interface NetworkSelectionStorage {
    getItem(key: string): Promise<string | null>;
    setItem(key: string, value: string): Promise<void>;
}

export function createNetworkSelectionEnvelope(
    profile: TaoNetworkProfile
): NetworkSelectionEnvelope {
    if (profile.kind !== 'known') {
        throw new Error('Custom network selection is memory-only and cannot be persisted.');
    }
    return {
        schemaVersion: NETWORK_SELECTION_SCHEMA_VERSION,
        networkId: profile.id,
        expectedGenesisHash: profile.expectedGenesisHash,
        profileRevision: profile.revision,
    };
}

export function resolveNetworkSelection(
    raw: string | null,
    buildDefault: TaoNetworkProfile
): TaoNetworkProfile {
    if (!raw) return buildDefault;

    try {
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return buildDefault;
        const envelope = parsed as Partial<NetworkSelectionEnvelope>;
        if (
            envelope.schemaVersion !== NETWORK_SELECTION_SCHEMA_VERSION ||
            !isTaoNetworkId(envelope.networkId)
        ) {
            return buildDefault;
        }

        const profile = getTaoNetworkProfile(envelope.networkId);
        return envelope.expectedGenesisHash === profile.expectedGenesisHash &&
            envelope.profileRevision === profile.revision
            ? profile
            : buildDefault;
    } catch {
        return buildDefault;
    }
}

export async function hydrateNetworkSelection(
    buildDefault: TaoNetworkProfile,
    storage: NetworkSelectionStorage = AsyncStorage
): Promise<TaoNetworkProfile> {
    try {
        return resolveNetworkSelection(
            await storage.getItem(NETWORK_SELECTION_STORAGE_KEY),
            buildDefault
        );
    } catch {
        return buildDefault;
    }
}

export async function persistNetworkSelection(
    profile: TaoNetworkProfile,
    storage: NetworkSelectionStorage = AsyncStorage
): Promise<void> {
    if (profile.kind !== 'known') {
        throw new Error('Custom network selection is memory-only and cannot be persisted.');
    }
    await storage.setItem(
        NETWORK_SELECTION_STORAGE_KEY,
        JSON.stringify(createNetworkSelectionEnvelope(profile))
    );
}
