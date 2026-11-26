/**
 * What the app offers on a network, by the thing the user sees. Every screen, context and
 * hook outside this module that hides, disables or swaps a part of itself off Finney asks
 * here — never a capability flag of its own — so what a network lacks is decided in one
 * table (`__tests__/boundary.test.ts` holds the rest of the app to it).
 *
 * The flags themselves are the network's description (`src/config/tao-network.ts`, the
 * custom runtime probe); the transport guards that refuse a backend call on a network
 * without it (`src/lib/network-boundaries.ts`) are enforcement, not presentation, and stay
 * with the transport.
 */
import type {
    TaoNetworkCapabilities,
    TaoNetworkId,
    TaoNetworkProfile,
} from '@/src/config/tao-network';
import { ACCESS_NOT_PROVEN, NO_ACCESS_HERE, unavailableOnNetwork } from '@/src/backendless/wording';
import type { SwapOperation } from '@/src/lib/swap/types';

export const NETWORK_FEATURES = {
    /** The TAO.app subnet screener: the subnet list, subnet detail and its backend tabs. */
    subnetAnalytics: 'backendAnalytics',
    /** Trades, transfers and balance history of an account. */
    walletHistory: 'backendAnalytics',
    /** Price alerts, kept by the TAO.app backend. */
    alerts: 'api',
    /** Names for dispatch errors, fetched from the TAO.app backend. */
    dispatchErrorNames: 'api',
    savant: 'mcp',
    push: 'push',
    /** Sites connecting to this app as their wallet. */
    dappConnect: 'dappConnect',
    /** TAO's USD price and every fiat figure made from it. */
    usd: 'taoUsd',
    send: 'directSend',
    stake: 'directStake',
    trade: 'directTrade',
    /** The chain's shield pallet: encrypted submission, with or without a relay. */
    mevShield: 'directShield',
    /** Signing as another account through a proxy or a multisig. */
    routedSigning: 'directProxyFilters',
} as const satisfies Record<string, keyof TaoNetworkCapabilities>;

export type NetworkFeature = keyof typeof NETWORK_FEATURES;

/** The capability flag that decides a feature. */
type FlagOf<F extends NetworkFeature> = (typeof NETWORK_FEATURES)[F];

/** Whether a network with these capabilities offers the feature. */
export function offers<F extends NetworkFeature>(
    capabilities: Pick<TaoNetworkCapabilities, FlagOf<F>>,
    feature: F
): boolean {
    return capabilities[NETWORK_FEATURES[feature]];
}

/**
 * What an account that acts through others (a proxy's real, a multisig, a pure proxy) says
 * where it cannot sign (§7.8): "No access here" once the network in view has read no
 * route to it; "Could not prove access" where the search was cut short (2026-10-21).
 * Nothing while it is read, nor where the network cannot prove a route at all: null leaves
 * the account's own words.
 */
export function noAccessLabelOf(input: {
    /** The row carries a signer descriptor: delegated, multisig or pure proxy. */
    actsThroughOthers: boolean;
    /** `useSigningRouteReach` on the network in view: only `none` is a read that found none. */
    reach: 'routes' | 'none' | 'unproven' | 'unread' | 'unknown';
    capabilities: Pick<TaoNetworkCapabilities, FlagOf<'routedSigning'>>;
}): string | null {
    if (!input.actsThroughOthers || !offers(input.capabilities, 'routedSigning')) return null;
    if (input.reach === 'unproven') return ACCESS_NOT_PROVEN;
    return input.reach === 'none' ? NO_ACCESS_HERE : null;
}

/**
 * Whether a network lets the swap carry out an operation on this subnet: Root's stake and
 * unstake are staking, everything else — a subnet buy or sell, a move between subnets — is
 * trading. The swap's own gate and every entry that opens it ask the same question here.
 */
export function swapOperationOffered(
    capabilities: Pick<TaoNetworkCapabilities, 'directStake' | 'directTrade'>,
    { onRoot, operation }: { onRoot: boolean; operation: SwapOperation }
): boolean {
    return onRoot && operation !== 'swap'
        ? offers(capabilities, 'stake')
        : offers(capabilities, 'trade');
}

/**
 * Whether the TAO.app backend serves this network's data (Finney only): the one switch
 * between backend figures and the chain's own, for the subnet list and the validators.
 */
export function servesBackend(
    capabilities: Pick<TaoNetworkCapabilities, 'backendAnalytics'>
): boolean {
    return offers(capabilities, 'subnetAnalytics');
}

/** "Unavailable on Testnet" where the feature is missing; null where it is offered. */
export function unavailableOn(
    capabilities: TaoNetworkCapabilities,
    feature: NetworkFeature,
    networkId: TaoNetworkId
): string | null {
    return offers(capabilities, feature) ? null : unavailableOnNetwork(networkId);
}

/** A custom node whose runtime has no transfer call: the endpoint, not the account, stops Send. */
export function endpointBlocksSend(
    profile: Pick<TaoNetworkProfile, 'kind' | 'capabilities'>
): boolean {
    return profile.kind === 'custom' && !offers(profile.capabilities, 'send');
}

/**
 * Whether the network runs a TAO.app relay. Encryption is the chain's and stays (see
 * `mevShield`); the relay is a service we deploy, so it is described by the profile.
 */
export function hasTaoAppRelay(profile: Pick<TaoNetworkProfile, 'relay'>): boolean {
    return profile.relay !== null;
}

/** Whether the portfolio may reach the watch: only from Finney, never a developer network. */
export function sharesPortfolioWithWatch(profile: Pick<TaoNetworkProfile, 'id'>): boolean {
    return profile.id === 'finney';
}
