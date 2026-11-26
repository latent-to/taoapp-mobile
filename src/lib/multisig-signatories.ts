/**
 * Who may sign for a multisig from this wallet, and whom the signatory picker offers (§7.6).
 *
 * A multisig takes any account as a signatory, as the chain does; how it is signed later is up
 * to its signatories — one this wallet signs for signs here, the others are only seen. So the
 * picker offers every account of the wallet, and a multisig is kept only when at least one of
 * its signatories is an account this wallet signs for: anything but a watched address. A
 * multisig, pure proxy or delegated account of the wallet counts — it signs through its own
 * route. A watched one counts only once a route puts the multisig in this phone's control
 * (`multisigKeptHere`).
 */
import { isSameAccount } from './address-format';
import { sortAccountsByLabel } from './account-list';
import { isValidLedgerAccountDescriptor } from './ledger-account';
import { signerDescriptorOf } from './signer-descriptor';
import { plainWatchedRows } from './watch-capability';
import { isInAppSource, type StoredWallet } from '@/src/types/wallet';

/** The most signatories a multisig takes on Subtensor (`MaxSignatories`). */
export const MAX_SIGNATORIES = 100;

/** Whether this wallet signs for the account: a key here, a Ledger, or a route it holds. */
export function signsInWallet(
    wallet: Pick<StoredWallet, 'address' | 'source' | 'signer' | 'ledger'>
): boolean {
    if (isInAppSource(wallet.source)) return true;
    if (wallet.source === 'ledger') {
        return isValidLedgerAccountDescriptor(wallet.ledger, wallet.address);
    }
    return signerDescriptorOf(wallet) !== null;
}

/** The addresses of the accounts this wallet signs for. */
export function walletSigners(wallets: readonly StoredWallet[]): string[] {
    return wallets.filter(signsInWallet).map(wallet => wallet.address);
}

/** Whether at least one of the signatories is an account this wallet signs for. */
export function hasWalletSigner(
    signatories: readonly string[],
    wallets: readonly StoredWallet[]
): boolean {
    const signers = walletSigners(wallets);
    return signatories.some(signatory => signers.some(signer => isSameAccount(signer, signatory)));
}

/**
 * The signatories that are watched rows here: none signs by itself, but this phone may sign for
 * one through a proxy — what only the route proof Send and Pending read can tell.
 */
export function watchedSignatories(
    signatories: readonly string[],
    wallets: readonly StoredWallet[]
): StoredWallet[] {
    return plainWatchedRows(wallets).filter(wallet =>
        signatories.some(signatory => isSameAccount(signatory, wallet.address))
    );
}

/** Said where no signatory is an account here: the way to add one. */
export const NO_SIGNER_HERE = 'Add one of your own accounts as a signatory to sign for it here.';

/** Said of a shared setup none of whose signatories is an account on this phone. */
export const SETUP_SIGNER_MISSING =
    'None of its signatories is an account in your wallet that can sign.';

/** Said where a watched signatory is here, but no route signs for one at once. */
export const SIGNATORIES_NOT_SIGNED_HERE = 'This phone signs for none of these signatories.';

/** Said where a watched signatory's route could not be read: never taken for a no. */
export const PROXIES_UNREAD =
    'Couldn’t check this phone’s proxies. Check your connection and try again.';

/** The picker's list: every account of the wallet not already a signatory, by name. */
export function signatoryChoices(
    wallets: readonly StoredWallet[],
    signatories: readonly string[]
): StoredWallet[] {
    return sortAccountsByLabel(
        wallets.filter(
            wallet => !signatories.some(signatory => isSameAccount(signatory, wallet.address))
        )
    );
}

/**
 * The signatories with the picked ones appended, in the order picked: one already listed is
 * not added twice, and none past `max`.
 */
export function withPickedSignatories(
    signatories: readonly string[],
    picked: readonly string[],
    max: number
): string[] {
    const next = [...signatories];
    for (const address of picked) {
        if (next.length >= max) break;
        if (!next.some(existing => isSameAccount(existing, address))) next.push(address);
    }
    return next;
}
