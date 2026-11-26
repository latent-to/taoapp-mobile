/**
 * The signer descriptor of a watched row, read and checked. Pure.
 *
 * A row is only ever a mirror: a multisig's definition is the recovery package's, a delegated
 * account's rights are the chain's. So a descriptor that does not hold up — on a row that is not
 * watched, of a version or kind this build does not know, a multisig whose signatories do not
 * derive the row's address — is read as no descriptor at all, and the row as a plain watched
 * address. Nothing is rewritten on read: what a later build wrote stays for that build.
 */
import { isSameAccount } from '@/src/lib/address-format';
import { isValidLedgerAccountDescriptor } from '@/src/lib/ledger-account';
import { canonicalAddress, deriveMultisigAddress } from '@/src/lib/wallet-recovery';
import {
    DEFAULT_WALLET_CRYPTO_TYPE,
    isInAppSource,
    type StoredSignerDescriptor,
    type StoredSignerRecord,
    type StoredWallet,
    type WalletCryptoType,
} from '@/src/types/wallet';

const MAX_SIGNATORIES = 100;

/**
 * Each record's verdict per address. Judging a multisig derives its address from every
 * signatory, and the app asks it of the same rows over and over (each lookup, each sort); a
 * stored record is replaced whole, never changed in place, so its verdict for an address holds.
 */
const verdicts = new WeakMap<StoredSignerRecord, Map<string, boolean>>();

/** Whether `signer` is a descriptor this build reads, and true of `address`. */
export function isValidSignerDescriptor(
    signer: StoredSignerRecord,
    address: string
): signer is StoredSignerDescriptor {
    let byAddress = verdicts.get(signer);
    const known = byAddress?.get(address);
    if (known !== undefined) return known;
    const valid = judgeSignerDescriptor(signer, address);
    if (!byAddress) {
        byAddress = new Map();
        verdicts.set(signer, byAddress);
    }
    byAddress.set(address, valid);
    return valid;
}

function judgeSignerDescriptor(signer: StoredSignerRecord, address: string): boolean {
    if (signer.v !== 1) return false;
    if (signer.kind === 'delegated' || signer.kind === 'pure_proxy') {
        return Object.keys(signer).length === 2;
    }
    if (signer.kind !== 'multisig') return false;
    const { signatories, threshold } = signer as { signatories?: unknown; threshold?: unknown };
    if (
        !Array.isArray(signatories) ||
        signatories.length < 2 ||
        signatories.length > MAX_SIGNATORIES ||
        typeof threshold !== 'number' ||
        !Number.isInteger(threshold) ||
        threshold < 1 ||
        threshold > signatories.length
    ) {
        return false;
    }
    const canonical = signatories.map(canonicalAddress);
    if (canonical.some(entry => entry === null) || new Set(canonical).size !== canonical.length) {
        return false;
    }
    try {
        return isSameAccount(deriveMultisigAddress(canonical as string[], threshold), address);
    } catch {
        return false;
    }
}

/**
 * Whether a row's own key is on this phone, as the resolver counts it for the account itself:
 * an in-app key, or its Ledger whether or not that Ledger was connected here yet.
 */
export function holdsOwnKey(row: Pick<StoredWallet, 'source' | 'address' | 'ledger'>): boolean {
    return (
        isInAppSource(row.source) ||
        (row.source === 'ledger' && isValidLedgerAccountDescriptor(row.ledger, row.address))
    );
}

/** The row's descriptor when it holds up, else null: the row is then a plain watched address. */
export function signerDescriptorOf(
    wallet: Pick<StoredWallet, 'source' | 'address' | 'signer'>
): StoredSignerDescriptor | null {
    if (wallet.source !== 'viewonly' || !wallet.signer) return null;
    return isValidSignerDescriptor(wallet.signer, wallet.address) ? wallet.signer : null;
}

/**
 * What the Account page tells of an account beside its address and holdings, from
 * the row itself — never read from the chain here. One page for every kind; what a kind has
 * not, it does not show: the key's type only where the key is this wallet's (in the app or on
 * its Ledger), the threshold and signatories only for a multisig. Pure.
 */
export function accountDetailFacts(
    wallet: Pick<StoredWallet, 'source' | 'address' | 'signer' | 'cryptoType' | 'ledger'>
): {
    readonly keyType: WalletCryptoType | null;
    readonly multisig: {
        readonly threshold: number;
        readonly signatories: readonly string[];
    } | null;
} {
    const descriptor = signerDescriptorOf(wallet);
    return {
        keyType: isInAppSource(wallet.source)
            ? (wallet.cryptoType ?? DEFAULT_WALLET_CRYPTO_TYPE)
            : wallet.source === 'ledger' && wallet.ledger
              ? wallet.ledger.cryptoType
              : null,
        multisig:
            descriptor?.kind === 'multisig'
                ? { threshold: descriptor.threshold, signatories: descriptor.signatories }
                : null,
    };
}

/**
 * What a flow that signs only with the account's own key (Basket, Claim Root, Identity)
 * says of an account it cannot sign for: one that acts through others needs its own key; a
 * plain watched address keeps the flow's own watch-only words.
 */
export function ownKeyRefusal(
    wallet: Pick<StoredWallet, 'source' | 'address' | 'signer'> | null | undefined,
    watchOnly: string
): string {
    return wallet && signerDescriptorOf(wallet) !== null ? 'Needs its own key' : watchOnly;
}
