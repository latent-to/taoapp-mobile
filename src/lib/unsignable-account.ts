/**
 * Accounts this phone keeps but does not sign for — a backup's Ledger, QR signer, multisig, pure
 * proxy or dev account, and the records earlier restores kept. One place says why each cannot
 * sign here, whether watching its address keeps what it is, and adds it as watch-only: the
 * restore list and the kept records page both read it, so the two never word or decide it apart.
 */
import {
    canonicalAddress,
    mergeRecoveryPackages,
    sameSigner,
    type RecoveryPackage,
} from './wallet-recovery';
import type { KeylessSigner } from './wallet-recovery';
import { ledgerDescriptorFromRecord, ledgerModelFromName } from './ledger-account';
import type { AddViewOnlyWalletOptions, KeptRowIdentity } from '@/src/types/wallet';

/** A signer as a file writes it or a kept definition holds it: its kind and its own fields. */
type SignerRecord = Readonly<{ kind: string } & Record<string, unknown>>;

/** A Ledger record, judged once: it holds together, and its model can reach a phone. */
export type LedgerRecordState = 'ok' | 'mismatch' | { readonly noBluetooth: string };

export function ledgerRecordState(
    signer: SignerRecord,
    address: string,
    cryptoType?: unknown
): LedgerRecordState {
    if (ledgerDescriptorFromRecord(signer, address, cryptoType) === null) return 'mismatch';
    const model = ledgerModelFromName(
        typeof signer.ledgerDeviceName === 'string' ? signer.ledgerDeviceName : undefined
    );
    // An unknown model is offered: the device itself settles the key when it first connects.
    return model && !model.bluetooth ? { noBluetooth: model.modelName } : 'ok';
}

/**
 * Why this phone does not sign for an account that carries no usable key here — the one
 * sentence both screens show. A Ledger whose record holds is only "not connected": on the
 * restore list it is importable and never asks.
 */
export function whyNotSignedHere(
    signer: SignerRecord,
    address: string,
    cryptoType?: unknown
): string {
    switch (signer.kind) {
        case 'ledger': {
            const state = ledgerRecordState(signer, address, cryptoType);
            if (state === 'mismatch') {
                return 'Ledger record is incomplete or does not match its address';
            }
            return state === 'ok'
                ? 'Ledger — not connected on this phone'
                : `${state.noBluetooth} has no Bluetooth — cannot sign on this phone`;
        }
        case 'qr_signer':
            return 'QR signer — cannot sign on this phone';
        case 'multisig':
            return 'Multisig — becomes an account when one of its signers is here';
        case 'pure_proxy':
            return 'Pure proxy — becomes an account when you control it here';
        case 'watch_only':
            return 'Watch-only — not in your accounts';
        case 'dev':
            // Only a backup's row says this: a kept dev account never reaches the records page.
            return 'Developer account — kept when you restore';
        default:
            return 'Not supported on mobile';
    }
}

/**
 * Whether watching this address keeps what it is in the next backup: the package holds its
 * definition (a dev account never), and a file's own definition of it, when given, is the same
 * signer — so the file writes the kept definition, not the watched row (`keptOutranksWatch`).
 * A stored definition wins a file's that disagrees, and then watching would write the stored
 * one under the file's name; such a row is not offered.
 */
export function watchKeepsKind(
    pkg: RecoveryPackage,
    address: string,
    fileSigner?: KeylessSigner
): boolean {
    const kept = pkg.accounts[canonicalAddress(address) ?? address];
    if (!kept || kept.signer.kind === 'dev') return false;
    return fileSigner === undefined || sameSigner(kept.signer, fileSigner);
}

/**
 * The file's accounts a restore may watch: those whose definition the package will hold once
 * the run keeps the file (`mergeRecoveryPackages`, what is stored winning) and that is the
 * file's own. Canonical addresses. The run asks `watchKeepsKind` again after its keep.
 */
export function watchableInFile(stored: RecoveryPackage, file: RecoveryPackage): Set<string> {
    const after = mergeRecoveryPackages(stored, file);
    return new Set(
        Object.values(file.accounts)
            .filter(def => watchKeepsKind(after, def.address, def.signer))
            .map(def => canonicalAddress(def.address) ?? def.address)
    );
}

/**
 * Adds a kept or file account as watch-only, through the app's one watch path: the name it
 * carries (or the next free one), the file's identity, and active only when nothing is.
 */
export function watchKeptAccount(
    add: (address: string, label?: string, options?: AddViewOnlyWalletOptions) => Promise<void>,
    account: { readonly address: string; readonly label?: string; readonly kept: KeptRowIdentity }
): Promise<void> {
    return add(account.address, account.label, { activate: 'if-none', kept: account.kept });
}
