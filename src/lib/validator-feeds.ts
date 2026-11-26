/**
 * The backend lists the validator screens read: who is on Root, what every validator of a
 * subnet currently earns, the identity directory, and every validator stake on the chain.
 *
 * Root's metagraph goes to disk and is treated as fresh for hours: the set changed once in
 * the fortnight measured, and the request behind it is the slowest of the four, so the
 * screen opens on the copy it already has. The APY of a subnet goes to disk too, per
 * netuid — the picker and the list open on the last good reading and refresh behind it.
 * The identity directory and the whole-chain stakes stay in memory: at 370 KB and 1.4 MB
 * they are too heavy to keep on disk for what they are, a set of names and one screen's
 * table.
 *
 * The figures here are the backend's display numbers; nothing is signed or sized from them.
 */
import { createCachedFeed } from '@/src/lib/cached-feed';
import { isMyValidatorsSnapshot, type MyValidatorsSnapshot } from '@/src/lib/my-validators';
import type { MetagraphItem, ValidatorApyObservation, ValidatorIdentity } from '@/src/types/api';

/** The owner of a list that is the whole chain's, not one subnet's or one account's. */
export const WHOLE_CHAIN = 'all';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);
const isString = (value: unknown): value is string => typeof value === 'string';

export const isListOf =
    <T>(isItem: (value: unknown) => value is T) =>
    (value: unknown): value is readonly T[] =>
        Array.isArray(value) && value.every(isItem);

/** Only the fields the screens read are checked; the row carries more. */
export function isMetagraphRow(value: unknown): value is MetagraphItem {
    return (
        isRecord(value) &&
        isString(value.hotkey) &&
        isFiniteNumber(value.alpha_stake) &&
        isFiniteNumber(value.netuid) &&
        isFiniteNumber(value.uid)
    );
}

export function isApyObservation(value: unknown): value is ValidatorApyObservation {
    return (
        isRecord(value) &&
        isString(value.timestamp) &&
        isString(value.hotkey) &&
        isString(value.validator_name) &&
        (value.alpha_apy === null || isFiniteNumber(value.alpha_apy)) &&
        isFiniteNumber(value.nominated_stake) &&
        isFiniteNumber(value.alpha_dividends_per_hotkey)
    );
}

export function isValidatorIdentity(value: unknown): value is ValidatorIdentity {
    return (
        isRecord(value) &&
        isString(value.hotkey) &&
        isString(value.name) &&
        (value.image === undefined || isString(value.image))
    );
}

/** Root's metagraph: the hotkeys registered on netuid 0 and the TAO staked on each. */
export const rootMetagraphFeed = createCachedFeed<readonly MetagraphItem[]>({
    name: 'root-metagraph',
    schema: 1,
    persistence: 'disk',
    isData: isListOf(isMetagraphRow),
    staleAfterMs: 6 * 60 * 60 * 1000,
});

/** One subnet's latest APY observations, Root included, keyed by netuid. */
export const validatorApyFeed = createCachedFeed<readonly ValidatorApyObservation[]>({
    name: 'validator-apy',
    schema: 1,
    persistence: 'disk',
    isData: isListOf(isApyObservation),
    staleAfterMs: 60_000,
});

/** The names and logos validators set on chain. */
export const validatorIdentitiesFeed = createCachedFeed<readonly ValidatorIdentity[]>({
    name: 'validator-identities',
    schema: 1,
    persistence: 'memory',
    isData: isListOf(isValidatorIdentity),
    staleAfterMs: 10 * 60 * 1000,
});

/**
 * The My Validators snapshot, keyed by the coldkey it was read for. Chain-read, not
 * backend-read, but cached the same way: the page opens on the last good copy and
 * refreshes behind it. Rao figures travel as decimal strings inside the snapshot.
 */
export const myValidatorsFeed = createCachedFeed<MyValidatorsSnapshot>({
    name: 'my-validators',
    schema: 1,
    persistence: 'disk',
    isData: isMyValidatorsSnapshot,
    staleAfterMs: 60_000,
});
