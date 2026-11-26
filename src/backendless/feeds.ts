/**
 * The cached reads behind the backendless validator data, kept like the backend's own
 * feeds (`src/lib/validator-feeds.ts`) and keyed by the network they were read on.
 */
import { createCachedFeed } from '@/src/lib/cached-feed';
import { isListOf, isMetagraphRow, isValidatorIdentity } from '@/src/lib/validator-feeds';
import type { MetagraphItem, ValidatorIdentity } from '@/src/types/api';
import type { SubnetValidator } from '@/src/backendless/validators';

/** Root's validators and their stake, read from the chain; kept like the backend's copy. */
export const chainRootMetagraphFeed = createCachedFeed<readonly MetagraphItem[]>({
    name: 'root-metagraph-chain',
    schema: 1,
    persistence: 'disk',
    isData: isListOf(isMetagraphRow),
    staleAfterMs: 6 * 60 * 60 * 1000,
});

/** Names and logos of one set of hotkeys (`hotkeySetOwner`), read from the chain. */
export const chainValidatorIdentitiesFeed = createCachedFeed<readonly ValidatorIdentity[]>({
    name: 'validator-identities-chain',
    schema: 1,
    persistence: 'memory',
    isData: isListOf(isValidatorIdentity),
    staleAfterMs: 10 * 60 * 1000,
});

const isSubnetValidator = (value: unknown): value is SubnetValidator =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).hotkey === 'string' &&
    typeof (value as Record<string, unknown>).stakeAlpha === 'number' &&
    Number.isFinite((value as Record<string, unknown>).stakeAlpha);

/** One subnet's validators and their stake, read from the chain; keyed by netuid. */
export const chainSubnetValidatorsFeed = createCachedFeed<readonly SubnetValidator[]>({
    name: 'subnet-validators-chain',
    schema: 1,
    persistence: 'disk',
    isData: isListOf(isSubnetValidator),
    staleAfterMs: 60_000,
});
