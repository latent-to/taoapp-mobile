/**
 * The guards each validator feed checks a restored copy with, and the keys that keep one
 * subnet's list out of another's. The feed machinery itself is pinned by cached-feed.test.
 */
import type { NetworkCacheScope as Scope } from '../network-cache-scope';

const scope: Scope = {
    generation: 1,
    genesisHash: '0xfinney',
    backendIdentity: 'api-finney',
    customSessionId: null,
    persistence: 'persistent',
};

jest.mock('@/src/lib/network-cache-scope', () => ({
    captureNetworkCacheScope: () => ({ ...scope }),
    isNetworkCacheScopeActive: () => true,
    networkCacheKey: (s: Scope, ...parts: Array<string | number>) =>
        [s.genesisHash, s.backendIdentity, ...parts].join(':'),
    genesisCacheKey: (s: Scope, ...parts: Array<string | number>) =>
        [s.genesisHash, ...parts].join(':'),
    registerCustomSessionCache: () => undefined,
    deleteCustomSessionEntries: () => undefined,
}));

import { ROOT_NETUID } from '../swap/types';
import {
    isApyObservation,
    isListOf,
    isMetagraphRow,
    isValidatorIdentity,
    rootMetagraphFeed,
    validatorApyFeed,
    validatorIdentitiesFeed,
    WHOLE_CHAIN,
} from '../validator-feeds';

const metagraphRow = { block_number: 1, netuid: 0, uid: 3, hotkey: '5a', alpha_stake: 10 };
const apyRow = {
    timestamp: '2026-09-27T09:07:26',
    netuid: 0,
    hotkey: '5a',
    validator_name: '5a',
    alpha_apy: null,
    vtrust: 0,
    alpha_dividends_per_hotkey: 1,
    alpha_stake: 10,
    nominated_stake: 10,
};

describe('what a restored copy has to look like', () => {
    it('takes a metagraph row and refuses one without a stake', () => {
        expect(isMetagraphRow(metagraphRow)).toBe(true);
        expect(isMetagraphRow({ ...metagraphRow, alpha_stake: undefined })).toBe(false);
        expect(isMetagraphRow({ ...metagraphRow, alpha_stake: NaN })).toBe(false);
    });

    it('takes an APY row with a null rate, which is what "not calculated" looks like', () => {
        expect(isApyObservation(apyRow)).toBe(true);
        expect(isApyObservation({ ...apyRow, alpha_apy: 6.9 })).toBe(true);
        expect(isApyObservation({ ...apyRow, timestamp: 17 })).toBe(false);
        expect(isApyObservation({ ...apyRow, nominated_stake: 'a lot' })).toBe(false);
    });

    it('takes an identity with or without a logo', () => {
        expect(isValidatorIdentity({ hotkey: '5a', name: 'Taostats' })).toBe(true);
        expect(isValidatorIdentity({ hotkey: '5a', name: 'T', image: 'https://a/b' })).toBe(true);
        expect(isValidatorIdentity({ hotkey: '5a', name: 'T', image: 7 })).toBe(false);
    });

    it('refuses a copy that is not a list at all', () => {
        expect(isListOf(isMetagraphRow)({ hotkey: '5a' })).toBe(false);
        expect(isListOf(isMetagraphRow)(null)).toBe(false);
        expect(isListOf(isMetagraphRow)([])).toBe(true);
    });
});

describe('keys', () => {
    it('gives every subnet its own APY list', () => {
        expect(validatorApyFeed.keyFor(scope, ROOT_NETUID)).not.toBe(
            validatorApyFeed.keyFor(scope, 8)
        );
    });

    it('keeps the Root membership apart from the Root APY', () => {
        expect(rootMetagraphFeed.keyFor(scope, ROOT_NETUID)).not.toBe(
            validatorApyFeed.keyFor(scope, ROOT_NETUID)
        );
    });

    it('keeps one network out of another', () => {
        const other: Scope = { ...scope, genesisHash: '0xtestnet' };
        expect(validatorIdentitiesFeed.keyFor(scope, WHOLE_CHAIN)).not.toBe(
            validatorIdentitiesFeed.keyFor(other, WHOLE_CHAIN)
        );
    });
});
