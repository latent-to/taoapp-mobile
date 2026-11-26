/**
 * In-App Wallet Adapter
 *
 * WalletAdapter implementation backed by the native in-app wallet.
 * Supports multiple wallets — the active wallet is set via setActiveWallet().
 *
 * All key material lives in expo-secure-store (iOS Keychain / Android Keystore)
 * and never leaves the device.
 */

import {
    DEFAULT_WALLET_CRYPTO_TYPE,
    type WalletAdapter,
    type TransactionPayload,
    type WalletCryptoType,
} from '@/src/types/wallet';
import {
    hasWallet,
    getAddress,
    signMessage as inAppSignMessage,
    signTransaction as inAppSignTransaction,
} from '@/src/lib/in-app-wallet';
import { getActiveNetworkScope } from '@/src/lib/network-boundaries';

export class InAppWalletAdapter implements WalletAdapter {
    readonly name = 'InAppWallet';

    private activeWalletId: string | null = null;
    private activeCryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE;
    private connectedAddress: string | null = null;

    setActiveWallet(
        walletId: string,
        cryptoType: WalletCryptoType = DEFAULT_WALLET_CRYPTO_TYPE
    ): void {
        this.activeWalletId = walletId;
        this.activeCryptoType = cryptoType;
        this.connectedAddress = null;
    }

    getActiveWalletId(): string | null {
        return this.activeWalletId;
    }

    async isAvailable(): Promise<boolean> {
        return true;
    }

    async connect(): Promise<string> {
        if (!this.activeWalletId) {
            throw new Error('No active wallet set. Call setActiveWallet() first.');
        }
        const address = await getAddress(this.activeWalletId);
        if (!address) {
            throw new Error('No in-app wallet found for the active wallet ID.');
        }
        this.connectedAddress = address;
        return address;
    }

    async disconnect(): Promise<void> {
        this.connectedAddress = null;
    }

    async getAddress(): Promise<string | null> {
        return this.connectedAddress;
    }

    async signMessage(message: string): Promise<string> {
        this.ensureConnected();
        return inAppSignMessage(this.activeWalletId!, message, this.activeCryptoType);
    }

    async signTransaction(payload: TransactionPayload): Promise<string> {
        this.ensureConnected();
        return inAppSignTransaction(this.activeWalletId!, payload, this.activeCryptoType);
    }

    getSupportedChains(): string[] {
        return [getActiveNetworkScope().caip2];
    }

    async checkSessionValid(): Promise<boolean> {
        if (!this.activeWalletId) return false;
        return hasWallet(this.activeWalletId);
    }

    private ensureConnected(): void {
        if (!this.connectedAddress || !this.activeWalletId) {
            throw new Error('Wallet not connected. Call connect() first.');
        }
    }
}
