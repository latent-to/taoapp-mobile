/**
 * Sites on a custom node (2026-10-21). A site's session is bound to the chain it was
 * approved on — its CAIP-2 id, which on a custom node is built from the genesis the probe
 * verified. A node that comes back with another genesis is another network: the sessions of
 * the genesis it had end there and then, and never move to the new one. A session is bound to a
 * genesis, not to an endpoint, so moving to another custom node ends the sessions of any custom
 * genesis but its own. A custom node that carries Finney's or Testnet's genesis is that
 * network's chain, and its sessions are that network's: nothing of Finney's or Testnet's ends. It
 * serves them only once proven that network (`own-node.ts`); unproven, it connects no site
 * (2026-10-30).
 */
import { TAO_NETWORK_PROFILES, type TaoNetworkProfile } from '@/src/config/tao-network';
import { durableTokenOf, type DurableToken } from '@/src/lib/network-cache-scope';

/** The topics of the sessions a custom network ends: those bound only to unknown chains not its own. */
export function sessionsEndedByCustomGenesis(
    profile: Pick<TaoNetworkProfile, 'kind' | 'caip2'>,
    sessions: readonly { readonly topic: string; readonly chains: readonly string[] }[]
): string[] {
    if (profile.kind !== 'custom') return [];
    const kept = new Set([
        profile.caip2,
        ...Object.values(TAO_NETWORK_PROFILES).map(known => known.caip2),
    ]);
    return sessions
        .filter(session => !session.chains.some(chain => kept.has(chain)))
        .map(session => session.topic);
}

/** The genesis of the known network a session's chain names; null for any other chain. */
export function knownGenesisOfCaip2(caip2: string): string | null {
    return (
        Object.values(TAO_NETWORK_PROFILES).find(known => known.caip2 === caip2)
            ?.expectedGenesisHash ?? null
    );
}

/**
 * Whose proxy relations a site's sheet reads for its accounts' marks: the network in view for a
 * request or session of its chain, or a proposal of none yet (`undefined`); the durable network
 * of Finney's or Testnet's chain out of view; none for any other chain (`null`).
 */
export function siteRelationsToken(
    chainIds: readonly string[],
    chainInView: string
): DurableToken | null | undefined {
    if (chainIds.length === 0 || chainIds.includes(chainInView)) return undefined;
    const genesis = chainIds.map(knownGenesisOfCaip2).find(known => known !== null);
    return genesis ? durableTokenOf(genesis) : null;
}
