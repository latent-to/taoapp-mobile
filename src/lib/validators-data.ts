/**
 * The backend's validator identity directory, for callers that cannot subscribe to its
 * feed. Which source a caller reads — this one or the chain — is decided in
 * `src/backendless/identities.ts` (`loadValidatorIdentityNames`).
 *
 * Screens read the feeds directly (`validator-feeds`, through `useCachedFeed`); a sheet
 * that asks once on opening reads it here instead. Either way it is the same copy: one
 * per network session, fetched once for however many ask at a time, and kept when a
 * refresh fails.
 */
import { fetchMetagraph, fetchValidatorIdentities } from '@/src/lib/tao-api-service';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import { rootMetagraphFeed, validatorIdentitiesFeed, WHOLE_CHAIN } from '@/src/lib/validator-feeds';
import { ROOT_NETUID } from '@/src/lib/swap/types';
import type { MetagraphItem, ValidatorIdentity } from '@/src/types/api';

export async function loadValidatorIdentities(): Promise<readonly ValidatorIdentity[]> {
    const scope = captureNetworkCacheScope();
    const key = validatorIdentitiesFeed.keyFor(scope, WHOLE_CHAIN);
    await validatorIdentitiesFeed.sync({ key, scope, fetch: fetchValidatorIdentities });
    return validatorIdentitiesFeed.read(key).data ?? [];
}

/** Root's metagraph — the hotkeys registered on netuid 0 — from the same copy Root's list reads. */
export async function loadRootMetagraph(): Promise<readonly MetagraphItem[]> {
    const scope = captureNetworkCacheScope();
    const key = rootMetagraphFeed.keyFor(scope, ROOT_NETUID);
    await rootMetagraphFeed.sync({ key, scope, fetch: () => fetchMetagraph(ROOT_NETUID) });
    return rootMetagraphFeed.read(key).data ?? [];
}
