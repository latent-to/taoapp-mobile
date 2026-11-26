/**
 * The accounts on this phone as a site sees them: each with how it signs for one — its
 * own key, a route proven on chain, a route still being proven, or none — and what the chain
 * said of its route on the network it was read on (`readOn`). `active` off reads no route.
 */
import { useCallback, useMemo } from 'react';
import { offers } from '@/src/backendless/features';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useWallet } from '@/src/hooks/useWallet';
import { isSameAccount } from '@/src/lib/address-format';
import { useHeldDevAccounts } from '@/src/lib/dev-accounts';
import { useSigningRouteReachOf, type SigningRouteReach } from '@/src/hooks/useSigningRouteReach';
import {
    siteKeptAccount,
    siteSignerOf,
    type SiteKeptAccount,
    type SiteSigner,
} from '@/src/lib/walletconnect/site-signers';
import type { StoredWallet } from '@/src/types/wallet';

export interface SiteAccount {
    readonly wallet: StoredWallet;
    readonly signer: SiteSigner;
    readonly reach: SigningRouteReach;
    /** The genesis its reach was read on; null when nothing was read. */
    readonly readOn: string | null;
}

const NONE: readonly StoredWallet[] = [];

export function useSiteSigners(active = true, visit: string | number = 0): readonly SiteAccount[] {
    const { wallets } = useWallet();
    const watched = useMemo(
        () => (active ? wallets.filter(wallet => wallet.source === 'viewonly') : NONE),
        [wallets, active]
    );
    const reaches = useSigningRouteReachOf(watched, visit);
    const signature = `${reaches.readOn}|${watched
        .map(wallet => `${wallet.address}:${reaches.get(wallet.address)}`)
        .join(',')}`;
    return useMemo(
        () =>
            wallets.map(wallet => {
                const reach =
                    wallet.source === 'viewonly'
                        ? (reaches.get(wallet.address) ?? 'unknown')
                        : 'none';
                return {
                    wallet,
                    signer: siteSignerOf(wallet, reach),
                    reach,
                    readOn: wallet.source === 'viewonly' ? reaches.readOn : null,
                };
            }),
        // `signature` stands for the reaches read and the network they were read on.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [wallets, signature]
    );
}

/**
 * Who a site's session keeps (`siteKeptAccount`), for the host's sync and Manage site alike, read
 * over `accounts` as the caller sees them; and the dev accounts held while the network's verdict
 * is pending, out of the wallets list.
 */
export function useSiteKeeper(accounts: readonly SiteAccount[]): {
    readonly keeps: (address: string, chainId: string) => SiteKeptAccount | null;
    readonly awaitingVerdict: readonly StoredWallet[];
} {
    const { wallets, walletsDurable, pureKeptOn } = useWallet();
    const { capabilities } = useNetwork();
    const heldDevAccounts = useHeldDevAccounts();
    const awaitingVerdict = useMemo(
        () =>
            (heldDevAccounts ?? []).filter(
                dev => !wallets.some(wallet => isSameAccount(wallet.address, dev.address))
            ),
        [wallets, heldDevAccounts]
    );
    const routedOffered = offers(capabilities, 'routedSigning');
    const keeps = useCallback(
        (address: string, chainId: string) =>
            siteKeptAccount({
                address,
                chainId,
                accounts,
                awaitingVerdict,
                durable: walletsDurable,
                pureKeptOn,
                routedOffered,
            }),
        [accounts, awaitingVerdict, walletsDurable, pureKeptOn, routedOffered]
    );
    return { keeps, awaitingVerdict };
}
