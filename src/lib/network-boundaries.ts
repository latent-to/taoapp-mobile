import type { AppLockState } from '@/src/lib/app-lock';
import type { TaoNetworkCapabilities, TaoNetworkProfile } from '@/src/config/tao-network';
import { getActiveSubtensorClientBoundaryState } from '@/src/lib/subtensor-client-owner';

export type NetworkCapability = keyof TaoNetworkCapabilities;

export class NetworkCapabilityUnavailableError extends Error {
    readonly code = 'NETWORK_CAPABILITY_UNAVAILABLE';

    constructor(
        readonly capability: NetworkCapability,
        readonly networkId: string | null
    ) {
        super(
            networkId
                ? `${capability} is unavailable on ${networkId}`
                : `${capability} is unavailable before network hydration`
        );
        this.name = 'NetworkCapabilityUnavailableError';
    }
}

/** Execution-boundary guard for code that cannot consume React context. */
export function assertActiveNetworkCapability(capability: NetworkCapability): void {
    const state = getActiveSubtensorClientBoundaryState();
    if (!state.profile?.capabilities[capability]) {
        throw new NetworkCapabilityUnavailableError(capability, state.networkId);
    }
}

/** Runs a transport/native entry point only while the active owner permits it. */
export function executeActiveNetworkCapability<T>(
    capability: NetworkCapability,
    operation: () => T
): T {
    assertActiveNetworkCapability(capability);
    return operation();
}

/**
 * The session a network's data is keyed by: a node kept on this phone until you leave keys it by
 * its session; a node proven to be a known network keys it as that network does.
 */
export function customSessionIdOf(
    profile: Pick<TaoNetworkProfile, 'customSession'>
): string | null {
    const session = profile.customSession;
    return session !== null && session.provenAs === null ? session.sessionId : null;
}

export function getActiveNetworkScope() {
    const state = getActiveSubtensorClientBoundaryState();
    if (!state.profile) {
        throw new NetworkCapabilityUnavailableError('directChainTransactions', null);
    }
    return {
        networkId: state.profile.id,
        generation: state.generation,
        expectedGenesisHash: state.profile.expectedGenesisHash.toLowerCase(),
        verifiedGenesisHash: state.verifiedGenesisHash?.toLowerCase() ?? null,
        apiBaseUrl: state.profile.apiBaseUrl,
        caip2: state.profile.caip2,
        persistence: state.profile.persistence,
        customSessionId: customSessionIdOf(state.profile),
    };
}

/** Local network selection cannot start while App Lock is still hydrating. */
export function shouldStartNetworkBootstrap(appLockState: AppLockState): boolean {
    return appLockState.status !== 'hydrating';
}

export function effectiveNetworkPreference(
    capabilities: TaoNetworkCapabilities,
    capability: NetworkCapability,
    requested: boolean
): boolean {
    return requested && capabilities[capability];
}
