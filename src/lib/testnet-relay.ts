/**
 * Pointing Testnet at a relay while developing.
 *
 * No relay is deployed against Testnet, so the external mode has nothing to reach and is
 * correctly not offered there. Anyone running the relay themselves — see
 * `docs/relay.md` — needs a way to say where it is without editing the shipped
 * network profile.
 *
 * The mode appears when this is set and disappears when it is cleared. A relay you run for
 * yourself charges nothing, so no fee transfer is built for it.
 */
import type { TaoNetworkRelay } from '@/src/config/tao-network';
import { takesTypedRelay } from '@/src/backendless/own-node';

export const TESTNET_RELAY_URL_KEY = 'testnet_relay_url_v1';

/**
 * Accepts an http(s) URL and nothing else. A ws:// address here would be a confusion with
 * the chain endpoint, and a relative path has no host to reach.
 */
export function isValidRelayUrl(value: string): boolean {
    if (value !== value.trim() || value === '') return false;
    try {
        const parsed = new URL(value);
        return (
            (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== ''
        );
    } catch {
        return false;
    }
}

export function parseStoredTestnetRelayUrl(raw: unknown): string | null {
    return typeof raw === 'string' && isValidRelayUrl(raw) ? raw : null;
}

/** Null keeps Testnet exactly as it ships: no relay, so no external mode. */
export function buildTestnetRelay(url: string | null): TaoNetworkRelay | null {
    if (url === null || !isValidRelayUrl(url)) return null;
    return { url, feeRao: 0n, feeAddress: null };
}

/**
 * Applies the override to the dev networks it belongs to — Testnet and a custom RPC —
 * and to no other.
 *
 * Finney's relay is deployed and described in the build; a setting must never be able to
 * redirect real trades at something someone typed. The dev networks ship with no relay at
 * all, so there the override is the only way to have one. A node on Finney's chain is Finney's,
 * proven or not: no typed address reaches it either.
 */
export function withTestnetRelay<
    T extends { id: string; expectedGenesisHash: string; relay: TaoNetworkRelay | null },
>(profile: T, url: string | null): T {
    if (!takesTypedRelay(profile)) return profile;
    const relay = buildTestnetRelay(url);
    return relay === profile.relay ? profile : { ...profile, relay };
}
