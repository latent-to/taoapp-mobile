/**
 * Feeds read straight from the chain for screens that are not about one list of
 * validators: TAO issuance for Halvings, and the root-claim preview for Claim Root.
 * Both are keyed by the network they were read on (`createCachedFeed`).
 */
import { isBasketList, type BasketList } from '@/src/lib/basket-buy';
import { createCachedFeed } from '@/src/lib/cached-feed';
import { isHalvingSnapshot, type HalvingSnapshot } from '@/src/lib/halvings';
import { isRootClaimSnapshot, type RootClaimSnapshot } from '@/src/lib/root-claim';
import { isStakeLockSnapshot, type StakeLockSnapshot } from '@/src/lib/stake-locks';

/**
 * Issuance against the cap and the current block reward, for the whole chain. Kept on
 * disk per network so the Halvings page opens on the last figures.
 */
export const halvingsFeed = createCachedFeed<HalvingSnapshot>({
    name: 'halvings',
    schema: 1,
    persistence: 'disk',
    isData: isHalvingSnapshot,
    staleAfterMs: 60_000,
});

/**
 * What the coldkey can claim from the root baskets, keyed by coldkey. Memory only: the
 * figures lead straight to a signature, so a restart reads them again rather than
 * opening on a copy from another day — and a claim reads them once more before signing.
 */
export const rootClaimFeed = createCachedFeed<RootClaimSnapshot>({
    name: 'root-claim',
    schema: 3,
    persistence: 'memory',
    isData: isRootClaimSnapshot,
    staleAfterMs: 30_000,
});

/** Ledger fees are a different review; owner remains the raw coldkey for deletion fences. */
export const ledgerRootClaimFeed = createCachedFeed<RootClaimSnapshot>({
    name: 'root-claim-ledger',
    schema: 3,
    persistence: 'memory',
    isData: isRootClaimSnapshot,
    staleAfterMs: 30_000,
});

/** Read-only Root directory, scoped by account. Every visit refreshes behind the kept copy. */
export const basketListFeed = createCachedFeed<BasketList>({
    name: 'basket-list',
    schema: 1,
    persistence: 'disk',
    isData: isBasketList,
    staleAfterMs: 0,
});

/** Locked stake by coldkey; every signing decision reads live again. */
export const lockSnapshotFeed = createCachedFeed<StakeLockSnapshot>({
    name: 'stake-locks',
    schema: 3,
    persistence: 'memory',
    isData: isStakeLockSnapshot,
    staleAfterMs: 30_000,
});
