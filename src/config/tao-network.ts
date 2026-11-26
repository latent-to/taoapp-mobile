import { ENV } from '@/src/config/env';

export type KnownTaoNetworkId = 'finney' | 'testnet';
export type TaoNetworkId = KnownTaoNetworkId | 'custom';

export type TaoNetworkEndpointRole = 'live' | 'historical';

export interface TaoNetworkRpcEndpoint {
    readonly id: string;
    readonly url: string;
    readonly roles: readonly TaoNetworkEndpointRole[];
}

export interface TaoNetworkCapabilities {
    readonly api: boolean;
    readonly mcp: boolean;
    /**
     * Sites can connect to this app as a wallet over WalletConnect and ask it to sign. On a
     * custom node too (2026-10-21): a site asks for a chain by its genesis, and the node's
     * is the one the probe verified. A node on Finney's or Testnet's genesis serves that network's
     * sites only once proven it (`backendless/own-node.ts`); a node that comes back with another genesis
     * ends the old one's sessions (`backendless/site-sessions.ts`).
     */
    readonly dappConnect: boolean;
    readonly push: boolean;
    readonly taoUsd: boolean;
    readonly backendAnalytics: boolean;
    readonly backendTransactions: boolean;
    readonly directChainTransactions: boolean;
    readonly directSend: boolean;
    readonly directStake: boolean;
    readonly directTrade: boolean;
    /**
     * Encrypted submission is part of the current Subtensor runtime supported by the app,
     * including compatible Custom RPC connections. Relay availability is separate.
     */
    readonly directShield: boolean;
    /**
     * The runtime states its own proxy filters (`ProxyFilterRuntimeApi`). Signing as another
     * account through a proxy or a multisig is only offered where the chain can say what each
     * proxy type allows: the wallet keeps no table of its own to fall back on.
     */
    readonly directProxyFilters: boolean;
}

export interface CustomNetworkSession {
    readonly sessionId: string;
    readonly endpoint: string;
    readonly verifiedGenesisHash: string;
    readonly generation: number;
    /**
     * The known network this node was proven to be at connect (`backendless/own-node.ts`):
     * the same chain as its own endpoints, close enough to their head. Null for any other.
     */
    readonly provenAs: KnownTaoNetworkId | null;
}

/**
 * A relay that will submit an encrypted transaction on the user's behalf.
 *
 * Encryption itself is a chain feature and works on every endpoint; a relay is a backend
 * we deploy, so it belongs to the network description rather than to the code. A network
 * without one simply does not offer that mode — no code change is needed to turn it on
 * later, only this object.
 */
export interface TaoNetworkRelay {
    readonly url: string;
    /** What the relay charges, in rao. The relay sets the price; the client only reports it. */
    readonly feeRao: bigint;
    /**
     * Where the charge is paid, or null when there is no charge.
     *
     * A relay someone runs for themselves has nobody to bill, and a transfer of zero is a
     * call in the batch that costs a fee to say nothing.
     */
    readonly feeAddress: string | null;
}

export interface TaoNetworkProfile {
    readonly id: TaoNetworkId;
    readonly kind: 'known' | 'custom';
    readonly persistence: 'persistent' | 'memory-only';
    /** Bump when this identity contract changes; persisted choices then fail closed. */
    readonly revision: 1;
    readonly expectedGenesisHash: string;
    readonly caip2: string;
    readonly ss58Prefix: 42;
    readonly rpcEndpoints: readonly TaoNetworkRpcEndpoint[];
    /** URLs are deliberately absent for networks that cannot use TAO.app services. */
    readonly apiBaseUrl: string | null;
    readonly mcpServerUrl: string | null;
    /** Null on networks where we run no relay; those get the direct on-chain shield only. */
    readonly relay: TaoNetworkRelay | null;
    readonly capabilities: TaoNetworkCapabilities;
    readonly customSession: CustomNetworkSession | null;
}

const FINNEY_GENESIS = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
const TESTNET_GENESIS = '0x8f9cf856bf558a14440e75569c9e58594757048d7b3a84b5d25f6bd978263105';

const FINNEY_CAPABILITIES: TaoNetworkCapabilities = {
    api: true,
    mcp: true,
    dappConnect: true,
    push: true,
    taoUsd: true,
    backendAnalytics: true,
    backendTransactions: true,
    directChainTransactions: true,
    directSend: true,
    directStake: true,
    directTrade: true,
    directShield: true,
    directProxyFilters: true,
};

const TESTNET_CAPABILITIES: TaoNetworkCapabilities = {
    api: false,
    mcp: false,
    // Sites under test connect on Testnet, where the tokens are worthless.
    dappConnect: true,
    push: false,
    // The market price of TAO is a fact about TAO, not about the chain in front:
    // Testnet shows the same USD figures as Finney, and the TESTNET badge is the
    // one reminder needed that the tokens under them are worthless.
    taoUsd: true,
    backendAnalytics: false,
    backendTransactions: false,
    directChainTransactions: true,
    directSend: true,
    directStake: true,
    directTrade: true,
    directShield: true,
    directProxyFilters: true,
};

export const TAO_NETWORK_PROFILES: Readonly<Record<KnownTaoNetworkId, TaoNetworkProfile>> = {
    finney: {
        id: 'finney',
        kind: 'known',
        persistence: 'persistent',
        revision: 1,
        expectedGenesisHash: FINNEY_GENESIS,
        caip2: 'polkadot:2f0555cc76fc2840a25a6ea3b9637146',
        ss58Prefix: 42,
        rpcEndpoints: [
            { id: 'latent-light', url: 'wss://lite.sub.latent.to:443', roles: ['live'] },
            {
                id: 'opentensor-light',
                url: 'wss://entrypoint-finney.opentensor.ai:443',
                roles: ['live'],
            },
            {
                id: 'latent-paritydb-archive',
                url: 'wss://archive-paritydb.sub.latent.to',
                roles: ['live', 'historical'],
            },
            {
                id: 'latent-archive',
                url: 'wss://archive.sub.latent.to:443',
                roles: ['live', 'historical'],
            },
            {
                id: 'opentensor-archive',
                url: 'wss://archive.chain.opentensor.ai:443',
                roles: ['live', 'historical'],
            },
        ],
        apiBaseUrl: ENV.API_BASE_URL,
        mcpServerUrl: ENV.MCP_SERVER_URL,
        relay: {
            url: `${ENV.API_BASE_URL}/api/relay/submit`,
            feeAddress: '5CGFafirkRFzQRRtRqEXXgmGH91wVbsKRfdGxuqAAQb8kLUi',
            feeRao: 210_000n,
        },
        capabilities: FINNEY_CAPABILITIES,
        customSession: null,
    },
    testnet: {
        id: 'testnet',
        kind: 'known',
        persistence: 'persistent',
        revision: 1,
        expectedGenesisHash: TESTNET_GENESIS,
        caip2: 'polkadot:8f9cf856bf558a14440e75569c9e5859',
        ss58Prefix: 42,
        rpcEndpoints: [
            {
                id: 'opentensor-testnet',
                url: 'wss://test.finney.opentensor.ai:443',
                roles: ['live', 'historical'],
            },
        ],
        apiBaseUrl: null,
        mcpServerUrl: null,
        // No relay is deployed against Testnet. One can be pointed at from Settings while
        // testing — see `src/lib/testnet-relay.ts` — which is why this is the shipped value
        // rather than the only possible one.
        relay: null,
        capabilities: TESTNET_CAPABILITIES,
        customSession: null,
    },
};

/**
 * Whether a genesis hash is Finney's chain — the one test of it in the app, whichever
 * endpoint it came from. Hashes arrive in either case.
 */
export function isFinneyGenesis(genesisHash: string): boolean {
    return genesisHash.toLowerCase() === FINNEY_GENESIS;
}

/** The known network a genesis hash is, beside `isFinneyGenesis`; null for any other chain. */
export function knownNetworkOfGenesis(genesisHash: string): KnownTaoNetworkId | null {
    if (isFinneyGenesis(genesisHash)) return 'finney';
    return genesisHash.toLowerCase() === TESTNET_GENESIS ? 'testnet' : null;
}

/**
 * Whether a backup carries a network's data: Finney's and Testnet's only. Another chain is a node
 * kept until you leave, whose data never outlives its session.
 */
export const isCarriedGenesis = (genesis: string): boolean =>
    knownNetworkOfGenesis(genesis) !== null;

export function isTaoNetworkId(value: unknown): value is KnownTaoNetworkId {
    return value === 'finney' || value === 'testnet';
}

export function getTaoNetworkProfile(networkId: KnownTaoNetworkId): TaoNetworkProfile {
    return TAO_NETWORK_PROFILES[networkId];
}

export function getTaoNetworkEndpointUrls(
    profile: TaoNetworkProfile,
    role: TaoNetworkEndpointRole = 'live'
): readonly string[] {
    return profile.rpcEndpoints
        .filter(endpoint => endpoint.roles.includes(role))
        .map(endpoint => endpoint.url);
}
