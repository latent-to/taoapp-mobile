import {
    getTaoNetworkEndpointUrls,
    knownNetworkOfGenesis,
    TAO_NETWORK_PROFILES,
    type TaoNetworkId,
    type TaoNetworkProfile,
} from '@/src/config/tao-network';
import { OWN_NODE_PROOF_MS, proveOwnNode, type ChainReads } from '@/src/backendless/own-node';
import { createCustomNetworkProfile, validateCustomRpcEndpoint } from '@/src/lib/custom-rpc';
import { persistNetworkSelection } from '@/src/lib/network-selection';
import { ChainConnectionError, SubtensorWSClient } from '@/src/lib/subtensor-ws-client';

interface ActiveClientState {
    readonly profile: TaoNetworkProfile;
    readonly client: SubtensorWSClient;
    readonly generation: number;
}

let activeState: ActiveClientState | null = null;

const createClient = (profile: TaoNetworkProfile): SubtensorWSClient =>
    new SubtensorWSClient({
        endpoints: getTaoNetworkEndpointUrls(profile, 'live'),
        expectedGenesisHash: profile.expectedGenesisHash,
    });

const createCustomClient = (endpoint: string): SubtensorWSClient =>
    new SubtensorWSClient({
        endpoints: [endpoint],
        expectedGenesisHash: null,
        metadataPersistence: 'memory-only',
        redactEndpointLogs: true,
    });

/** One of a known network's own endpoints, asked only to prove a node on its chain. */
const createOfficialClient = (profile: TaoNetworkProfile, endpoint: string): SubtensorWSClient =>
    new SubtensorWSClient({
        endpoints: [endpoint],
        expectedGenesisHash: profile.expectedGenesisHash,
        metadataPersistence: 'memory-only',
    });

/** The proof's reads from a client, each once its connection is up. */
function chainReadsOf(client: SubtensorWSClient, ready: Promise<void>): ChainReads {
    return {
        finalizedHash: async () => {
            await ready;
            return client.getFinalizedBlockHash();
        },
        numberOf: async hash => {
            await ready;
            return client.getBlockNumberForHash(hash);
        },
        hashAt: async height => {
            await ready;
            return client.getBlockHashAt(height);
        },
    };
}

/** Initializes the cold-start selected-network client without opening a socket. */
export function initializeActiveSubtensorClient(profile: TaoNetworkProfile): SubtensorWSClient {
    if (!activeState) {
        activeState = { profile, client: createClient(profile), generation: 1 };
    }
    return activeState.client;
}

export function getActiveSubtensorClient(): SubtensorWSClient {
    if (!activeState) {
        throw new Error('Subtensor client is unavailable before network hydration.');
    }
    return activeState.client;
}

interface HistoricalClientState {
    readonly profile: TaoNetworkProfile;
    readonly client: SubtensorWSClient;
}

let historicalState: HistoricalClientState | null = null;

/**
 * A client on the network's archive endpoints, for history a pruned live node has thrown
 * away: a light node keeps block bodies but only ~256 blocks of state, so reading the
 * events of an older block — was a found extrinsic executed? — needs an archive.
 *
 * Lazy, and never on a hot path: the live client watches live trades; this one settles
 * journal entries from before the app was last closed. Null when the network names no
 * historical endpoint beyond what the live pool already tried. Follows the active
 * network, with the same genesis pinning as the live client: the first ask after a
 * switch retires the previous network's client and builds this one's. Until then the old
 * one sits idle — nothing reaches it except through this getter.
 */
export function getHistoricalSubtensorClient(): SubtensorWSClient | null {
    if (!activeState) return null;
    const { profile } = activeState;
    if (historicalState && historicalState.profile !== profile) {
        historicalState.client.retire();
        historicalState = null;
    }
    if (!historicalState) {
        const endpoints = getTaoNetworkEndpointUrls(profile, 'historical');
        if (endpoints.length === 0) return null;
        historicalState = {
            profile,
            client: new SubtensorWSClient({
                endpoints,
                expectedGenesisHash: profile.expectedGenesisHash,
                // A recovery tool, not a session: nothing it caches is worth a disk write.
                metadataPersistence: 'memory-only',
                // Your own node is among them: its address stays out of the logs.
                redactEndpointLogs: profile.customSession !== null,
            }),
        };
    }
    return historicalState.client;
}

export function getActiveSubtensorClientState() {
    return activeState
        ? { networkId: activeState.profile.id, generation: activeState.generation }
        : { networkId: null, generation: 0 };
}

export function getActiveSubtensorClientBoundaryState() {
    return activeState
        ? {
              networkId: activeState.profile.id,
              profile: activeState.profile,
              generation: activeState.generation,
              verifiedGenesisHash: activeState.client.getVerifiedGenesisHash(),
          }
        : { networkId: null, profile: null, generation: 0, verifiedGenesisHash: null };
}

export function isActiveSubtensorClientGeneration(
    client: SubtensorWSClient,
    generation: number
): boolean {
    return activeState?.client === client && activeState.generation === generation;
}

export interface NetworkSwitchGuards {
    isForeground(): boolean;
    isUnlocked(): boolean;
    isTransactionIdle(): boolean;
}

export class NetworkSwitchBlockedError extends Error {
    readonly code = 'NETWORK_SWITCH_BLOCKED';
}

export class NetworkSwitchConsistencyError extends Error {
    readonly code = 'NETWORK_SWITCH_PERSISTENCE_INCONSISTENT';

    constructor(readonly rollbackError: unknown) {
        super(
            'Network switch was blocked after persistence and the saved selection rollback failed'
        );
    }
}

export class SubtensorClientCoordinator {
    private switchPromise: Promise<ActiveClientState> | null = null;

    constructor(
        private readonly guards: NetworkSwitchGuards,
        private readonly persist: (profile: TaoNetworkProfile) => Promise<void> = profile =>
            persistNetworkSelection(profile),
        private readonly factory: (profile: TaoNetworkProfile) => SubtensorWSClient = createClient,
        private readonly customFactory: (
            endpoint: string
        ) => SubtensorWSClient = createCustomClient,
        private readonly onRetireProfile: (profile: TaoNetworkProfile) => void = () => undefined,
        private readonly officialFactory: (
            profile: TaoNetworkProfile,
            endpoint: string
        ) => SubtensorWSClient = createOfficialClient
    ) {}

    private retireState(state: ActiveClientState): void {
        this.onRetireProfile(state.profile);
        state.client.retire();
    }

    private assertSwitchAllowed(): void {
        if (
            !this.guards.isForeground() ||
            !this.guards.isUnlocked() ||
            !this.guards.isTransactionIdle()
        ) {
            throw new NetworkSwitchBlockedError('Network switching is unavailable right now');
        }
    }

    async switchNetwork(profile: TaoNetworkProfile): Promise<ActiveClientState> {
        if (!activeState) initializeActiveSubtensorClient(profile);
        if (this.switchPromise) {
            try {
                await this.switchPromise;
            } catch {
                // The queued selection gets its own verified attempt after the prior one settles.
            }
            return this.switchNetwork(profile);
        }
        if (activeState?.profile.id === profile.id) {
            return activeState;
        }
        this.switchPromise = this.performSwitch(profile);
        try {
            return await this.switchPromise;
        } finally {
            this.switchPromise = null;
        }
    }

    async switchCustomRpc(input: {
        readonly endpoint: string;
        readonly sessionId: string;
    }): Promise<ActiveClientState> {
        if (!activeState) {
            initializeActiveSubtensorClient(TAO_NETWORK_PROFILES.finney);
        }
        if (this.switchPromise) {
            try {
                await this.switchPromise;
            } catch {
                // The queued custom session receives a fresh verified attempt.
            }
            return this.switchCustomRpc(input);
        }
        const validated = validateCustomRpcEndpoint(input.endpoint);
        if (!validated.ok) throw new Error(validated.message);
        this.switchPromise = this.performCustomSwitch(validated.endpoint, input.sessionId);
        try {
            return await this.switchPromise;
        } finally {
            this.switchPromise = null;
        }
    }

    private async performSwitch(profile: TaoNetworkProfile): Promise<ActiveClientState> {
        this.assertSwitchAllowed();
        const oldState = activeState;
        if (!oldState) throw new Error('Subtensor client is unavailable before network hydration.');
        const candidate = this.factory(profile);
        try {
            await candidate.connect();
            this.assertSwitchAllowed();
            if (
                candidate.getVerifiedGenesisHash()?.toLowerCase() !==
                profile.expectedGenesisHash.toLowerCase()
            ) {
                throw new Error('Verified candidate identity does not match selected network');
            }
            await this.persist(profile);
            try {
                this.assertSwitchAllowed();
            } catch (guardError) {
                try {
                    await this.persist(
                        oldState.profile.kind === 'known'
                            ? oldState.profile
                            : TAO_NETWORK_PROFILES.finney
                    );
                } catch (rollbackError) {
                    throw new NetworkSwitchConsistencyError(rollbackError);
                }
                throw guardError;
            }
            const promoted = {
                profile,
                client: candidate,
                generation: oldState.generation + 1,
            };
            activeState = promoted;
            this.retireState(oldState);
            return promoted;
        } catch (error) {
            if (activeState?.client !== candidate) candidate.disconnect();
            throw error;
        }
    }

    private async performCustomSwitch(
        endpoint: string,
        sessionId: string
    ): Promise<ActiveClientState> {
        this.assertSwitchAllowed();
        const oldState = activeState;
        if (!oldState) throw new Error('Subtensor client is unavailable before network hydration.');
        const candidate = this.customFactory(endpoint);
        // A node on a known network's chain is proven against that network's own endpoints,
        // raced; they are asked for nothing else and retired however the switch ends.
        const officials: SubtensorWSClient[] = [];
        try {
            try {
                await candidate.connect();
            } catch (error) {
                // A phone radio often drops the first dial on a slow link; one more dial
                // is cheap. A genesis verdict is an answer, not a connection failure.
                if (!(error instanceof ChainConnectionError)) throw error;
                this.assertSwitchAllowed();
                await candidate.connect();
            }
            this.assertSwitchAllowed();
            const verifiedGenesisHash = candidate.getVerifiedGenesisHash();
            if (!verifiedGenesisHash || candidate.getSessionGenesisHash() !== verifiedGenesisHash) {
                throw new Error('Custom RPC did not bind a verified immutable genesis.');
            }
            const known = knownNetworkOfGenesis(verifiedGenesisHash);
            // Started before the probe, so the network's own answer is on its way meanwhile.
            const official =
                known === null
                    ? []
                    : getTaoNetworkEndpointUrls(TAO_NETWORK_PROFILES[known], 'live').map(url => {
                          const client = this.officialFactory(TAO_NETWORK_PROFILES[known], url);
                          officials.push(client);
                          const ready = client.connect({ reportConnectAllFailed: false });
                          ready.catch(() => undefined);
                          return chainReadsOf(client, ready);
                      });
            const direct = await candidate.probeCustomRuntimeCapabilities();
            this.assertSwitchAllowed();
            const verdict =
                known === null
                    ? null
                    : await proveOwnNode(
                          { node: chainReadsOf(candidate, Promise.resolve()), official },
                          OWN_NODE_PROOF_MS
                      );
            this.assertSwitchAllowed();
            // Custom identity stays in memory. Persist only the known Finney cold-start fallback.
            await this.persist(TAO_NETWORK_PROFILES.finney);
            try {
                this.assertSwitchAllowed();
            } catch (guardError) {
                try {
                    await this.persist(
                        oldState.profile.kind === 'known'
                            ? oldState.profile
                            : TAO_NETWORK_PROFILES.finney
                    );
                } catch (rollbackError) {
                    throw new NetworkSwitchConsistencyError(rollbackError);
                }
                throw guardError;
            }
            const generation = oldState.generation + 1;
            const profile = createCustomNetworkProfile({
                sessionId,
                endpoint,
                verifiedGenesisHash,
                generation,
                direct,
                provenAs: verdict === 'proven' ? known : null,
            });
            const promoted = { profile, client: candidate, generation };
            activeState = promoted;
            this.retireState(oldState);
            return promoted;
        } catch (error) {
            if (activeState?.client !== candidate) candidate.disconnect();
            throw error;
        } finally {
            for (const client of officials) client.retire();
        }
    }
}

export const getNetworkIdForClient = (client: SubtensorWSClient): TaoNetworkId | null =>
    activeState?.client === client ? activeState.profile.id : null;
