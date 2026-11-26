/**
 * Which of the wallet's accounts an address field offers on the account picker, by what the
 * field is for. Each rule is the one its screen judges an entry by, so the list never offers
 * an account the field would refuse on sight. What only the chain can say (a proxy already in
 * place, a creation point) stays the field's word after the pick.
 */
import { isSameAccount } from './address-format';
import { sortAccountsByLabel } from './account-list';
import { signatoryChoices, signsInWallet } from './multisig-signatories';
import { signerDescriptorOf } from './signer-descriptor';
import type { StoredWallet } from '@/src/types/wallet';

/** What an address field asks for. */
export type AccountPurpose =
    /** Send: whom the TAO goes to — any account but the sender. */
    | 'recipient'
    /** Add proxy: who acts for the account — any account but itself. */
    | 'delegate'
    /** A pure proxy handed over: its new full-control proxy — any account but the pure. */
    | 'controller'
    /** A multisig being created: its signatories, several at once, none listed twice. */
    | 'signatories'
    /** Import Proxy: its real account — any account but the delegate. */
    | 'real'
    /** Import Proxy: its delegate — an account this phone signs for, the real one left out. */
    | 'signer'
    /** Add an existing pure proxy: a watched, proxy or pure row, which the pure upgrades. */
    | 'pure';

/** What the entered real account is to this phone, before any route is read (Import Proxy). */
export function actAsStanding(
    address: string,
    wallets: readonly { address: string; source: string; signer?: unknown }[]
): 'new' | 'watched' | 'delegated' | 'own' {
    const row = wallets.find(wallet => isSameAccount(wallet.address, address));
    if (!row) return 'new';
    if (row.source !== 'viewonly') return 'own';
    return signerDescriptorOf(row as never) ? 'delegated' : 'watched';
}

/**
 * Whether a row of this phone becomes the pure proxy added over it: a watched, proxy or pure
 * row is upgraded; a key or a multisig here is already what it is.
 */
export function upgradesToPure(row: StoredWallet): boolean {
    return row.source === 'viewonly' && signerDescriptorOf(row)?.kind !== 'multisig';
}

/** The accounts the picker offers for a field, by name; `exclude` is the field's own. */
export function accountChoices(
    purpose: AccountPurpose,
    wallets: readonly StoredWallet[],
    exclude: readonly string[] = []
): StoredWallet[] {
    if (purpose === 'signatories') return signatoryChoices(wallets, exclude);
    const offered = (wallet: StoredWallet) => {
        if (exclude.some(address => isSameAccount(address, wallet.address))) return false;
        if (purpose === 'pure') return upgradesToPure(wallet);
        if (purpose === 'signer') return signsInWallet(wallet);
        return true;
    };
    return sortAccountsByLabel(wallets.filter(offered));
}
