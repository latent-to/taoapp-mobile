/**
 * One account's wallet as the chain reports it — its stakes, its free balance and what its
 * root baskets would pay on a claim, all in rao — read the one way every reader uses: the
 * wallet page for the active account, the accounts overview for the rest. The read returns
 * its answer and writes nothing; what to keep, and under whose name, is the caller's
 * decision.
 */
import { createLastGoodCache, type LastGoodCache } from './last-good-cache';
import {
    isPortfolioWalletSnapshotCachePayload,
    portfolioWalletSnapshotCacheKey,
    type PortfolioWalletSnapshotCachePayload,
} from './last-good-source-cache';
import type { NetworkCacheScope } from './network-cache-scope';
import { readAgainOnSocketClose, type ReadAgainResult } from './read-again-on-socket-close';
import type { BasketValue } from './root-claim';
import type { StakeInfo } from './subtensor-ws-client';
import { logChainFailure } from './subtensor-ws-client';

export interface WalletSnapshotReaders {
    readonly getStakeInfoStrict: (coldkey: string) => Promise<StakeInfo[]>;
    readonly getBalanceRaoStrict: (address: string) => Promise<bigint>;
    readonly getBasketValueStrict: (coldkey: string) => Promise<BasketValue>;
}

/** Stakes, free balance, and the baskets — null when they could not be read this time. */
export type WalletSnapshotRead = [StakeInfo[], bigint, BasketValue | null];

export function readWalletSnapshot(
    readers: WalletSnapshotReaders,
    address: string,
    options: { untilActive: () => Promise<void>; stillWanted: () => boolean }
): Promise<ReadAgainResult<WalletSnapshotRead>> {
    // A socket that died while the app was away is not an answer about the wallet: the
    // read is asked again once the app is back (see readAgainOnSocketClose).
    return readAgainOnSocketClose(
        () =>
            Promise.all([
                readers.getStakeInfoStrict(address),
                readers.getBalanceRaoStrict(address),
                // The baskets never cost the wallet its stakes and balance: unread, they
                // are unknown — the total waits for them — not a failed wallet.
                readers.getBasketValueStrict(address).catch(error => {
                    logChainFailure('[Wallet] Basket value read failed:', error);
                    return null;
                }),
            ]),
        options
    );
}

/** The last good snapshot of one account on one network. A new handle every call. */
export function walletSnapshotCache(
    scope: NetworkCacheScope,
    address: string
): LastGoodCache<PortfolioWalletSnapshotCachePayload> {
    return createLastGoodCache({
        key: portfolioWalletSnapshotCacheKey(scope, address),
        scope,
        isData: isPortfolioWalletSnapshotCachePayload,
    });
}
