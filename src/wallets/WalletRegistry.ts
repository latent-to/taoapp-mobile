/**
 * Wallet Registry
 *
 * Central registry that manages wallet adapter instances.
 * Holds one InAppWalletAdapter and one LedgerWalletAdapter.
 * The active adapter is determined by the active wallet's source.
 */

import {
    DEFAULT_WALLET_CRYPTO_TYPE,
    type StoredWallet,
    type WalletAdapter,
    type WalletSource,
    isInAppSource,
} from '@/src/types/wallet';
import { InAppWalletAdapter } from './InAppWalletAdapter';
import { LedgerWalletAdapter } from './LedgerWalletAdapter';

export class WalletRegistryClass {
    private inAppAdapter: InAppWalletAdapter;
    private ledgerAdapter: LedgerWalletAdapter;

    constructor(ledgerAdapter = new LedgerWalletAdapter()) {
        this.inAppAdapter = new InAppWalletAdapter();
        this.ledgerAdapter = ledgerAdapter;
    }

    /** Get the right adapter for a wallet source. */
    getAdapter(source: WalletSource): WalletAdapter {
        if (source === 'ledger') return this.ledgerAdapter;
        return this.inAppAdapter;
    }

    setActiveLedgerWallet(wallet: StoredWallet): void {
        this.ledgerAdapter.setActiveWallet(wallet);
    }

    getLedgerAdapter(): LedgerWalletAdapter {
        return this.ledgerAdapter;
    }

    /** Point the in-app adapter at a persisted local wallet and resolve legacy metadata. */
    setActiveInAppWallet(wallet: Pick<StoredWallet, 'id' | 'source' | 'cryptoType'>): void {
        if (!isInAppSource(wallet.source)) {
            throw new Error('Only local wallets can activate the in-app adapter.');
        }
        this.inAppAdapter.setActiveWallet(
            wallet.id,
            wallet.cryptoType ?? DEFAULT_WALLET_CRYPTO_TYPE
        );
    }

    getInAppAdapter(): InAppWalletAdapter {
        return this.inAppAdapter;
    }
}

export const WalletRegistry = new WalletRegistryClass();
