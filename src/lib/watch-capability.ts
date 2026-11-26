/**
 * Which rows a route is read for and where one starts. The answer itself is the full proof
 * (`useWatchedRoutes`, `proveRoutes`), at any depth.
 */
import { isInAppSource, type StoredWallet } from '@/src/types/wallet';
import { isValidLedgerAccountDescriptor } from './ledger-account';
import type { ProxyFilterTable } from './proxy-filters';
import { signerDescriptorOf } from './signer-descriptor';

/**
 * The proxy types that allow something on this runtime: a deprecated type allows nothing, and
 * one the runtime does not name is not trusted to.
 */
export function usableProxyTypes(table: Pick<ProxyFilterTable, 'types'>) {
    const usable = new Set(table.types.filter(type => !type.deprecated).map(type => type.name));
    return (proxyType: string) => usable.has(proxyType);
}

/** Where a route from this phone starts: its own keys and the multisigs it holds definitions for. */
export function routeStartPoints(wallets: readonly StoredWallet[]): string[] {
    return wallets
        .filter(
            wallet =>
                isInAppSource(wallet.source) ||
                (wallet.source === 'ledger' &&
                    isValidLedgerAccountDescriptor(wallet.ledger, wallet.address)) ||
                signerDescriptorOf(wallet)?.kind === 'multisig'
        )
        .map(wallet => wallet.address);
}

/** Watched rows with no route kept for them yet: the ones whose capability is read. */
/** The rows that sign by a route, stored or proven: every row but a key here and a Ledger. */
export function routedRows(wallets: readonly StoredWallet[]): StoredWallet[] {
    return wallets.filter(wallet => !isInAppSource(wallet.source) && wallet.source !== 'ledger');
}

export function plainWatchedRows(wallets: readonly StoredWallet[]): StoredWallet[] {
    return wallets.filter(
        wallet => wallet.source === 'viewonly' && signerDescriptorOf(wallet) === null
    );
}
