import { swapOperationOffered } from '@/src/backendless/features';
import type { TaoNetworkCapabilities } from '@/src/config/tao-network';
import { ROOT_NETUID } from '@/src/lib/swap/types';
import type { StoredWallet, TransactionSigningProfile } from '@/src/types/wallet';

/**
 * `routed`: an account whose key is not on this phone, which a key here reaches through a proxy
 * or a multisig — proven on chain, not claimed (§7.9.7). It sends and trades by its route.
 */
export type WalletTradeCapability = 'ready' | 'routed' | 'connect' | 'reconnect' | 'view-only';

/** What the active account can do right now. */
export function resolveWalletTradeCapability({
    activeWallet,
    address,
    isConnected,
    routed = false,
}: {
    activeWallet: StoredWallet | null;
    address: string | null;
    isConnected: boolean;
    /** A route to the account is proven on a finalized block (`useSigningRouteReach`). */
    routed?: boolean;
}): WalletTradeCapability {
    if (activeWallet?.source === 'viewonly') return routed ? 'routed' : 'view-only';
    const isActiveAddress = Boolean(activeWallet && address === activeWallet.address);
    if (activeWallet?.source === 'ledger' && (!isActiveAddress || !isConnected)) {
        return 'reconnect';
    }
    if (!activeWallet || !isActiveAddress || !isConnected) return 'connect';
    return 'ready';
}

/**
 * Whether the wallet offers Buy and Sell on a position — its sheet's buttons and its row's
 * swipes alike, so a row never offers by gesture what its own sheet does not. Offered while
 * the swap has a way forward: ready, routed, or an account to connect or reconnect there (a
 * Ledger at rest reads as reconnect). Not for a watch-only account, and not where the network does
 * not carry the operation at all. Buying and selling a subnet are gated alike: both are
 * staking on Root and trading elsewhere.
 */
export function offersWalletTrade(
    capability: WalletTradeCapability,
    networkCapabilities: Pick<TaoNetworkCapabilities, 'directStake' | 'directTrade'>,
    netuid: number
): boolean {
    if (capability === 'view-only') return false;
    return swapOperationOffered(networkCapabilities, {
        onRoot: netuid === ROOT_NETUID,
        operation: 'stake',
    });
}

/** The signing format priced, reviewed and built for this exact account. */
export function getTransactionSigningProfile(
    wallet: Pick<StoredWallet, 'source'> | null | undefined
): TransactionSigningProfile {
    return wallet?.source === 'ledger' ? 'ledger' : 'standard';
}
