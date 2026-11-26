/**
 * Deleting an account deletes what was cached about it — pinned against the REAL key
 * builders, so a renamed segment or a new account-keyed cache cannot silently escape
 * the predicate (or fall into it).
 */
jest.mock('@/src/lib/tao-api-service', () => ({
    fetchColdkeyTransactionsPage: jest.fn(),
    fetchColdkeyTransfersPage: jest.fn(),
    fetchSubnetHolders: jest.fn(),
    fetchSubnetTransactions: jest.fn(),
}));

import { createAccountCacheClear, isAccountScopedCacheKey } from '../account-cache-clear';
import { HistoricalStakeCache } from '../historical-stake-cache';
import { discardPendingLastGoodWrites, createLastGoodCache } from '../last-good-cache';
import { portfolioWalletSnapshotCacheKey } from '../last-good-source-cache';
import { subnetHoldersFeed, walletTradesFeed, walletTransfersFeed } from '../history-feeds';
import type { NetworkCacheScope } from '../network-cache-scope';

const ADDRESS = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const OTHER = '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';

const finney: NetworkCacheScope = {
    generation: 1,
    genesisHash: 'genesis-finney',
    backendIdentity: 'https://api.tao.app',
    customSessionId: null,
    persistence: 'persistent',
};
const custom: NetworkCacheScope = {
    generation: 3,
    genesisHash: 'genesis-custom',
    backendIdentity: 'none',
    customSessionId: 'sid-1',
    persistence: 'memory-only',
};

describe('which keys belong to a deleted account', () => {
    it('matches every account-keyed cache key the app builds, in every scope', () => {
        for (const scope of [finney, custom]) {
            expect(
                isAccountScopedCacheKey(portfolioWalletSnapshotCacheKey(scope, ADDRESS), ADDRESS)
            ).toBe(true);
            expect(isAccountScopedCacheKey(walletTradesFeed.keyFor(scope, ADDRESS), ADDRESS)).toBe(
                true
            );
            expect(
                isAccountScopedCacheKey(walletTransfersFeed.keyFor(scope, ADDRESS), ADDRESS)
            ).toBe(true);
        }
    });

    it('never matches shared keys, other accounts, or subnet-owned feeds', () => {
        expect(
            isAccountScopedCacheKey(portfolioWalletSnapshotCacheKey(finney, OTHER), ADDRESS)
        ).toBe(false);
        expect(isAccountScopedCacheKey(subnetHoldersFeed.keyFor(finney, 7), ADDRESS)).toBe(false);
        for (const shared of [
            '@taoapp:wallets',
            '@taoapp:auth_token',
            '@taoapp:active_wallet_id',
            '@taoapp:backup_carryover_v1',
            'subtensor-runtime-metadata-manifest-v1',
            `genesis-finney:pending-tx:v1`,
            `subnet_metadata_last_good_v2:genesis-finney`,
        ]) {
            expect(isAccountScopedCacheKey(shared, ADDRESS)).toBe(false);
        }
        // The backend identity's own colons split it into harmless segments.
        expect(isAccountScopedCacheKey(walletTradesFeed.keyFor(finney, OTHER), ADDRESS)).toBe(
            false
        );
    });
});

describe('clearing a deleted account', () => {
    it('sweeps the disk twice with fresh listings, removing only the owned keys', async () => {
        const snapshot = portfolioWalletSnapshotCacheKey(finney, ADDRESS);
        const trades = walletTradesFeed.keyFor(finney, ADDRESS);
        const foreign = portfolioWalletSnapshotCacheKey(finney, OTHER);
        const straggler = walletTransfersFeed.keyFor(finney, ADDRESS);

        const removed: string[][] = [];
        let listings = 0;
        const clear = createAccountCacheClear({
            // The straggler lands between the sweeps: only a fresh listing can see it.
            getAllKeys: async () =>
                ++listings === 1
                    ? ['@taoapp:wallets', snapshot, trades, foreign]
                    : ['@taoapp:wallets', foreign, straggler],
            multiRemove: async keys => {
                removed.push([...keys]);
            },
        });
        await clear(ADDRESS);

        expect(removed).toEqual([[snapshot, trades], [straggler]]);
        expect(listings).toBe(2);
    });

    it('forgets the in-memory stake series for that account only', () => {
        HistoricalStakeCache.set(ADDRESS, [], finney);
        HistoricalStakeCache.set(OTHER, [], finney);
        HistoricalStakeCache.forgetColdkey(ADDRESS);
        expect(HistoricalStakeCache.get(ADDRESS, finney)).toBeNull();
        expect(HistoricalStakeCache.get(OTHER, finney)).toEqual([]);
    });

    it('discards a queued last-good write declared before the fence, not one after', async () => {
        const saves: string[] = [];
        const key = portfolioWalletSnapshotCacheKey(finney, ADDRESS);
        const cache = createLastGoodCache({
            key,
            scope: finney,
            isData: (value): value is string => typeof value === 'string',
            loadRaw: async () => null,
            saveRaw: async target => {
                saves.push(target);
            },
            isScopeActive: () => true,
            isScopeVerified: () => true,
        });
        const queued = cache.store('fenced');
        discardPendingLastGoodWrites(candidate => isAccountScopedCacheKey(candidate, ADDRESS));
        await queued;
        expect(saves).toEqual([]);

        // A write asked for after the fence is a new life for the key: it goes through.
        await cache.store('after');
        expect(saves).toEqual([key]);
    });

    it('fails closed when a discard has already left the bounded window', async () => {
        const saves: string[] = [];
        const key = portfolioWalletSnapshotCacheKey(finney, ADDRESS);
        const cache = createLastGoodCache({
            key,
            scope: finney,
            isData: (value): value is string => typeof value === 'string',
            loadRaw: async () => null,
            saveRaw: async target => {
                saves.push(target);
            },
            isScopeActive: () => true,
            isScopeVerified: () => true,
        });
        const queued = cache.store('older-than-the-window');
        // 17 unrelated discards push the matching epoch out of the 16-slot window: the
        // queued write must be skipped anyway — losing one cache write costs a refresh,
        // leaking one would resurrect a deleted account's data.
        for (let i = 0; i < 17; i++) discardPendingLastGoodWrites(() => false);
        await queued;
        expect(saves).toEqual([]);
    });
});
