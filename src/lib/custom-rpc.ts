import {
    isFinneyGenesis,
    knownNetworkOfGenesis,
    TAO_NETWORK_PROFILES,
    type KnownTaoNetworkId,
    type TaoNetworkCapabilities,
    type TaoNetworkProfile,
    type TaoNetworkRpcEndpoint,
} from '@/src/config/tao-network';

export const DEFAULT_CUSTOM_RPC_ENDPOINT = 'ws://127.0.0.1:9944';
export const MAX_CUSTOM_RPC_ENDPOINT_LENGTH = 2048;

let customSessionSequence = 0;

export function createCustomRpcSessionId(now: () => number = Date.now): string {
    customSessionSequence += 1;
    return `custom-${now().toString(36)}-${customSessionSequence.toString(36)}`;
}

export type CustomRpcValidationResult =
    | { readonly ok: true; readonly endpoint: string }
    | { readonly ok: false; readonly message: string };

export interface CustomRuntimeProbe {
    readonly signingMetadata: boolean;
    readonly subtensorPallet: boolean;
    readonly subnetInfoRuntimeApi: boolean;
    readonly discoverRuntimeApis: boolean;
    readonly walletReadApis: boolean;
    readonly transferCall: boolean;
    readonly stakeCalls: boolean;
    readonly tradeRuntimeApis: boolean;
    /** `ProxyFilterRuntimeApi` is in the runtime's API list. */
    readonly proxyFilterRuntimeApi: boolean;
}

export interface CustomDirectCapabilities {
    readonly account: boolean;
    readonly receive: boolean;
    readonly send: boolean;
    readonly stake: boolean;
    readonly trade: boolean;
    readonly shield: boolean;
    readonly proxyFilters: boolean;
}

const CUSTOM_SERVICE_CAPABILITIES = {
    api: false,
    mcp: false,
    dappConnect: true,
    push: false,
    taoUsd: false,
    backendAnalytics: false,
    backendTransactions: false,
} as const;

export function validateCustomRpcEndpoint(value: string): CustomRpcValidationResult {
    if (!value || value !== value.trim()) {
        return { ok: false, message: 'Enter a WebSocket URL without surrounding spaces.' };
    }
    if (value.length > MAX_CUSTOM_RPC_ENDPOINT_LENGTH) {
        return { ok: false, message: 'Custom RPC URL is too long.' };
    }
    if (!value.startsWith('ws://') && !value.startsWith('wss://')) {
        return { ok: false, message: 'Custom RPC must use ws:// or wss://.' };
    }

    try {
        const parsed = new URL(value);
        if ((parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') || !parsed.hostname) {
            return { ok: false, message: 'Enter a valid ws:// or wss:// endpoint.' };
        }
        if (parsed.username || parsed.password) {
            return { ok: false, message: 'Custom RPC credentials are not accepted in the URL.' };
        }
        if (parsed.hash) {
            return { ok: false, message: 'Custom RPC URL fragments are not supported.' };
        }
        if (parsed.port) {
            const port = Number(parsed.port);
            if (!Number.isInteger(port) || port < 1 || port > 65535) {
                return { ok: false, message: 'Custom RPC port must be between 1 and 65535.' };
            }
        }
        return { ok: true, endpoint: value };
    } catch {
        return { ok: false, message: 'Enter a valid ws:// or wss:// endpoint.' };
    }
}

export function deriveCustomDirectCapabilities(
    probe: CustomRuntimeProbe
): CustomDirectCapabilities {
    if (
        !probe.signingMetadata ||
        !probe.subtensorPallet ||
        !probe.subnetInfoRuntimeApi ||
        !probe.discoverRuntimeApis ||
        !probe.walletReadApis
    ) {
        throw new Error('Custom RPC is not a compatible Bittensor/Subtensor runtime.');
    }
    return {
        account: true,
        receive: true,
        send: probe.transferCall,
        stake: probe.stakeCalls,
        trade: probe.stakeCalls && probe.tradeRuntimeApis,
        // Supported Subtensor runtimes include Shield; it is not an endpoint option.
        shield: true,
        // Optional: a node without it stays usable, only signing through proxies is off.
        proxyFilters: probe.proxyFilterRuntimeApi,
    };
}

export function createCustomNetworkProfile(input: {
    readonly sessionId: string;
    readonly endpoint: string;
    readonly verifiedGenesisHash: string;
    readonly generation: number;
    readonly direct: CustomDirectCapabilities;
    /** The known network the node was proven to be at connect (`backendless/own-node.ts`). */
    readonly provenAs?: KnownTaoNetworkId | null;
}): TaoNetworkProfile {
    const genesisHash = input.verifiedGenesisHash.toLowerCase();
    const provenAs = input.provenAs ?? null;
    // A proven node is that network: its services and relay, with what this node's runtime
    // can do directly. The node's own reads come first; history falls back to the network's
    // archives before the node itself.
    const proven = provenAs === null ? null : TAO_NETWORK_PROFILES[provenAs];
    const services =
        proven === null
            ? {
                  ...CUSTOM_SERVICE_CAPABILITIES,
                  // Sites ask for a network's chain by its genesis: an unproven node on Finney's
                  // or Testnet's is not that network's to sign for (2026-10-30); a chain of
                  // its own connects sites on itself.
                  dappConnect: knownNetworkOfGenesis(genesisHash) === null,
              }
            : {
                  api: proven.capabilities.api,
                  mcp: proven.capabilities.mcp,
                  dappConnect: proven.capabilities.dappConnect,
                  push: proven.capabilities.push,
                  taoUsd: proven.capabilities.taoUsd,
                  backendAnalytics: proven.capabilities.backendAnalytics,
                  backendTransactions: proven.capabilities.backendTransactions,
              };
    const capabilities: TaoNetworkCapabilities = {
        ...services,
        directChainTransactions: input.direct.send || input.direct.stake || input.direct.trade,
        directSend: input.direct.send,
        directStake: input.direct.stake,
        directTrade: input.direct.trade,
        directShield: input.direct.shield,
        directProxyFilters: input.direct.proxyFilters,
    };
    const rpcEndpoints: TaoNetworkRpcEndpoint[] =
        proven === null
            ? [{ id: 'custom-session', url: input.endpoint, roles: ['live', 'historical'] }]
            : [
                  { id: 'custom-session', url: input.endpoint, roles: ['live'] },
                  ...proven.rpcEndpoints
                      .filter(endpoint => endpoint.roles.includes('historical'))
                      .map(endpoint => ({
                          id: endpoint.id,
                          url: endpoint.url,
                          roles: ['historical' as const],
                      })),
                  { id: 'custom-session-history', url: input.endpoint, roles: ['historical'] },
              ];
    return {
        id: 'custom',
        kind: 'custom',
        // A proven node is that network's storage too; any other is kept until you leave.
        persistence: proven === null ? 'memory-only' : 'persistent',
        revision: 1,
        expectedGenesisHash: genesisHash,
        caip2: `polkadot:${genesisHash.slice(2, 34)}`,
        ss58Prefix: 42,
        rpcEndpoints,
        apiBaseUrl: proven === null ? null : proven.apiBaseUrl,
        mcpServerUrl: proven === null ? null : proven.mcpServerUrl,
        // A custom endpoint is not ours to relay for; a proven one is the network's own.
        relay: proven === null ? null : proven.relay,
        capabilities,
        customSession: {
            sessionId: input.sessionId,
            endpoint: input.endpoint,
            verifiedGenesisHash: genesisHash,
            generation: input.generation,
            provenAs,
        },
    };
}

export function isKnownFinneyCustomNetwork(profile: TaoNetworkProfile): boolean {
    return profile.kind === 'custom' && isFinneyGenesis(profile.expectedGenesisHash);
}
