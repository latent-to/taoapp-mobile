/**
 * What a Ledger row asks of its device, one rule for every place that offers it — its row in the
 * account's menu, its page's notice, the wallet's prompt. It says which action, never how it runs:
 * each place runs it its own way (the prompt reconnects in place, the menu opens Connect Ledger).
 */
import type { WalletSource } from '@/src/types/wallet';

/**
 * - `connect`: no device recorded, and it is the active account — connected and linked at once.
 * - `link`: no device recorded, and another account is active — linked, its session closed after.
 * - `reconnect`: a device recorded, the active account, not connected now.
 */
export type LedgerAction = 'connect' | 'link' | 'reconnect';

interface LedgerRow {
    readonly source: WalletSource;
    readonly ledger?: { readonly deviceId?: string | null } | null;
}

/** A Ledger row with no device recorded yet (one restored from a backup): never connected here. */
export function ledgerUnlinked(wallet: LedgerRow): boolean {
    return wallet.source === 'ledger' && !wallet.ledger?.deviceId;
}

export function ledgerActionOf(
    wallet: LedgerRow,
    state: { readonly active: boolean; readonly connected: boolean }
): LedgerAction | null {
    if (wallet.source !== 'ledger') return null;
    if (ledgerUnlinked(wallet)) return state.active ? 'connect' : 'link';
    return state.active && !state.connected ? 'reconnect' : null;
}
