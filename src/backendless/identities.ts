/**
 * Validators' names and logos from the chain, for callers that cannot subscribe to a feed
 * (a sheet that asks once on opening). Same cached read as `useValidatorIdentities`, keyed
 * by the network and the set of hotkeys asked for.
 */
import { chainValidatorIdentitiesFeed } from '@/src/backendless/feeds';
import { hotkeySetOwner, hotkeysOfSetOwner } from '@/src/backendless/validators';
import { captureNetworkCacheScope } from '@/src/lib/network-cache-scope';
import { getActiveSubtensorClient } from '@/src/lib/subtensor-client-owner';
import type { ValidatorIdentity } from '@/src/types/api';
import { activeNetworkDataSource } from '@/src/backendless/availability';
import { loadValidatorIdentities } from '@/src/lib/validators-data';

export async function loadChainValidatorIdentities(
    hotkeys: readonly string[]
): Promise<readonly ValidatorIdentity[]> {
    const owner = hotkeySetOwner(hotkeys);
    if (owner === '') return [];
    const scope = captureNetworkCacheScope();
    const key = chainValidatorIdentitiesFeed.keyFor(scope, owner);
    await chainValidatorIdentitiesFeed.sync({
        key,
        scope,
        fetch: async () => {
            const client = getActiveSubtensorClient();
            await client.ensureConnected();
            return client.getValidatorIdentitiesFromChain(hotkeysOfSetOwner(owner));
        },
    });
    return chainValidatorIdentitiesFeed.read(key).data ?? [];
}

/**
 * Accounts' on-chain identity names by address (a multisig's signatories among them) — read from the
 * chain on every network, as an identity is the chain's own; before the network is known,
 * nothing is read and every account keeps its name on this phone or its short address.
 */
export async function loadAccountIdentityNames(
    addresses: readonly string[]
): Promise<Map<string, string>> {
    if (activeNetworkDataSource() === null || addresses.length === 0) return new Map();
    const client = getActiveSubtensorClient();
    await client.ensureConnected();
    return client.getAccountIdentityNamesFromChain(addresses);
}

/**
 * Validator identity names by hotkey — the one map every list that shows validators
 * resolves names through. With a backend its whole directory is read; without one the
 * names of the hotkeys asked for are read from the chain; before the network is known,
 * nothing is read and every row keeps its hotkey.
 */
export async function loadValidatorIdentityNames(
    hotkeys: readonly string[]
): Promise<Map<string, string>> {
    const source = activeNetworkDataSource();
    const identities =
        source === 'backend'
            ? await loadValidatorIdentities()
            : source === 'chain'
              ? await loadChainValidatorIdentities(hotkeys)
              : [];
    return new Map(identities.map(identity => [identity.hotkey, identity.name]));
}
