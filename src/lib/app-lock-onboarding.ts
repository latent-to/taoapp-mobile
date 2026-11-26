/**
 * Whether a finalized account is the device's first in-app (secret-bearing)
 * wallet. The old App Lock offer is gone — the PIN now gates the head of
 * every secret-bearing setup flow — but the fact itself still matters to the
 * wallet provider's bookkeeping.
 */
import { isInAppSource, type StoredWallet } from '@/src/types/wallet';

export function hasNoPersistedLocalWallet(
    wallets: ReadonlyArray<Pick<StoredWallet, 'source'>>
): boolean {
    return !wallets.some(wallet => isInAppSource(wallet.source));
}
