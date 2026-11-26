import { truncateHash } from './address-format';
import type { TaoNetworkId, TaoNetworkProfile } from '@/src/config/tao-network';
import { isKnownFinneyCustomNetwork } from '@/src/lib/custom-rpc';
import { getNetworkDisplayName } from '@/src/lib/network-name';

export { getNetworkDisplayName };

/**
 * The words for the chain's startup phases, wherever they are shown: a cold page's
 * LoadingState and the network-switch overlay read this one map.
 */
export const CHAIN_SETUP_LABELS = {
    connecting: 'Connecting to the network…',
    loading: 'Loading network data…',
} as const;

export type ChainSetupPhase = keyof typeof CHAIN_SETUP_LABELS;

export function getNetworkBadgeLabel(networkId: TaoNetworkId): string | null {
    return networkId === 'finney' ? null : networkId === 'testnet' ? 'Testnet' : 'Custom Network';
}

const CUSTOM_ENDPOINT_LABEL_LENGTH = 40;

function getCustomEndpointLabel(endpoint: string): string {
    const parsed = new URL(endpoint);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const label = `${parsed.host}${path}`;
    if (label.length <= CUSTOM_ENDPOINT_LABEL_LENGTH) return label;
    const suffixLength = 12;
    const prefixLength = CUSTOM_ENDPOINT_LABEL_LENGTH - suffixLength - 1;
    return `${label.slice(0, prefixLength)}…${label.slice(-suffixLength)}`;
}

export function getNetworkIdentityLabel(profile: TaoNetworkProfile): string | null {
    if (profile.kind === 'known') return getNetworkBadgeLabel(profile.id);
    return `Custom Network · ${getCustomEndpointLabel(profile.customSession!.endpoint)} · ${truncateHash(profile.expectedGenesisHash)}`;
}

export function getCustomFinneyWarning(profile: TaoNetworkProfile): string | null {
    return isKnownFinneyCustomNetwork(profile)
        ? 'Warning: signatures on this Custom Network can affect real Finney assets.'
        : null;
}

export function getNetworkSessionKey(generation: number): string {
    return String(generation);
}

export type NetworkSwitchReadiness =
    | { readonly status: 'waiting' }
    | { readonly status: 'ready' }
    | { readonly status: 'failed'; readonly message: string };

export function getNetworkSwitchReadiness(input: {
    readonly target: TaoNetworkId;
    readonly activeNetwork: TaoNetworkId;
    readonly startGeneration: number;
    readonly activeGeneration: number;
    readonly subtensorReadyGeneration: number | null;
    readonly subnetMetadataStatus: 'loading' | 'live' | 'offline-cache' | 'unavailable';
    readonly subnetMetadataError: string | null;
    readonly subnetMetadataErrorGeneration: number | null;
    readonly subnetTradeError: string | null;
    readonly subnetTradeErrorGeneration: number | null;
    readonly portfolioReadyGeneration: number | null;
    /**
     * Chain-derived portfolio failures only. A backend source that is down (screener prices,
     * analytics) degrades the session but leaves the verified chain identity intact, so it must
     * never be reported here — otherwise a switch that already succeeded is announced as failed.
     */
    readonly portfolioChainError: string | null;
    readonly portfolioChainErrorGeneration: number | null;
    /**
     * The TAO price comes from the backend: once it has settled — read or failed — the switch is
     * done, and a failure only leaves the dollar figures empty until a later read lands. It
     * never fails the switch, as the screener does not.
     */
    readonly taoUsdReadyGeneration: number | null;
    readonly taoUsdErrorGeneration: number | null;
}): NetworkSwitchReadiness {
    if (input.activeNetwork !== input.target || input.activeGeneration <= input.startGeneration) {
        return { status: 'waiting' };
    }
    if (input.subnetMetadataErrorGeneration === input.activeGeneration) {
        return {
            status: 'failed',
            message: input.subnetMetadataError ?? 'Network metadata is unavailable.',
        };
    }
    if (input.subnetTradeErrorGeneration === input.activeGeneration) {
        return {
            status: 'failed',
            message: input.subnetTradeError ?? 'Subnet trade data is unavailable.',
        };
    }
    if (input.portfolioChainErrorGeneration === input.activeGeneration) {
        return {
            status: 'failed',
            message: input.portfolioChainError ?? 'Portfolio data is unavailable.',
        };
    }
    if (
        input.subtensorReadyGeneration === input.activeGeneration &&
        input.portfolioReadyGeneration === input.activeGeneration &&
        (input.taoUsdReadyGeneration === input.activeGeneration ||
            input.taoUsdErrorGeneration === input.activeGeneration)
    ) {
        return { status: 'ready' };
    }
    return { status: 'waiting' };
}
