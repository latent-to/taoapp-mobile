/**
 * Accounts this phone keeps without signing for them: why each cannot sign here (one sentence
 * for the restore list and the kept records page alike), whether watching it keeps what it is in
 * the next backup, and the one watch path both screens add it through.
 */
import { ed25519PairFromSeed, encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
    ledgerRecordState,
    watchableInFile,
    watchKeepsKind,
    watchKeptAccount,
    whyNotSignedHere,
} from '../unsignable-account';
import { listBackupAccounts, type BackupVault } from '../wallet-backup';
import {
    emptyRecoveryPackage,
    type KeylessSigner,
    type RecoveryAccountDef,
    type RecoveryPackage,
} from '../wallet-recovery';

jest.mock('react-native-url-polyfill', () => ({ URL: global.URL }));

const publicKey = ed25519PairFromSeed(new Uint8Array(32).fill(7)).publicKey;
const LEDGER = encodeAddress(publicKey, 42);
const MULTISIG = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
const SIGNATORIES = [
    '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y',
];

const ledger = (deviceName = 'Nano X', over: Record<string, unknown> = {}) => ({
    kind: 'ledger' as const,
    publicKeyHex: u8aToHex(publicKey),
    derivationPath: "m/44'/354'/2'/0'/5'",
    ledgerAccountIndex: 2,
    ledgerAddressOffset: 5,
    ledgerDeviceName: deviceName,
    ...over,
});
const multisig: KeylessSigner = { kind: 'multisig', signatories: SIGNATORIES, threshold: 2 };
const def = (address: string, signer: KeylessSigner): RecoveryAccountDef => ({
    address,
    id: `id-${address.slice(0, 4)}`,
    label: 'Kept',
    createdAt: '2026-10-01T12:00:00.000Z',
    signer,
});
const pkgOf = (...defs: RecoveryAccountDef[]): RecoveryPackage => ({
    ...emptyRecoveryPackage(),
    accounts: Object.fromEntries(defs.map(item => [item.address, item])),
});

describe('a Ledger record, judged once', () => {
    it('holds, holds on a model with no Bluetooth, or does not hold', () => {
        expect(ledgerRecordState(ledger(), LEDGER)).toBe('ok');
        // An unknown model is offered: the device settles it when it connects.
        expect(ledgerRecordState(ledger('My Ledger'), LEDGER)).toBe('ok');
        expect(ledgerRecordState(ledger('Nano S'), LEDGER)).toEqual({
            noBluetooth: 'Ledger Nano S',
        });
        expect(ledgerRecordState(ledger('Nano S Plus'), LEDGER)).toEqual({
            noBluetooth: 'Ledger Nano S Plus',
        });
        // A key that is not the address, a path off its indices, the wrong curve.
        expect(ledgerRecordState(ledger(), MULTISIG)).toBe('mismatch');
        expect(ledgerRecordState(ledger('Nano X', { ledgerAccountIndex: 3 }), LEDGER)).toBe(
            'mismatch'
        );
        expect(ledgerRecordState(ledger(), LEDGER, 'sr25519')).toBe('mismatch');
    });
});

describe('why this phone does not sign for an account', () => {
    it('says one sentence per kind', () => {
        expect(whyNotSignedHere(ledger(), MULTISIG)).toBe(
            'Ledger record is incomplete or does not match its address'
        );
        expect(whyNotSignedHere(ledger('Nano S'), LEDGER)).toBe(
            'Ledger Nano S has no Bluetooth — cannot sign on this phone'
        );
        expect(whyNotSignedHere(ledger(), LEDGER)).toBe('Ledger — not connected on this phone');
        expect(whyNotSignedHere({ kind: 'qr_signer', publicKeyHex: '0x00' }, MULTISIG)).toBe(
            'QR signer — cannot sign on this phone'
        );
        expect(whyNotSignedHere(multisig, MULTISIG)).toBe(
            'Multisig — becomes an account when one of its signers is here'
        );
        expect(whyNotSignedHere({ kind: 'pure_proxy' }, MULTISIG)).toBe(
            'Pure proxy — becomes an account when you control it here'
        );
        expect(whyNotSignedHere({ kind: 'watch_only' }, MULTISIG)).toBe(
            'Watch-only — not in your accounts'
        );
        expect(whyNotSignedHere({ kind: 'dev', name: 'Alice' }, MULTISIG)).toBe(
            'Developer account — kept when you restore'
        );
    });

    it('is the very sentence the restore list shows for each kind it cannot import', () => {
        const accounts = [
            { id: 'q', label: 'Q', address: MULTISIG, signer: { kind: 'qr_signer' } },
            { id: 'm', label: 'M', address: MULTISIG, signer: multisig },
            { id: 'p', label: 'P', address: MULTISIG, signer: { kind: 'pure_proxy' } },
            { id: 'd', label: 'D', address: MULTISIG, signer: { kind: 'dev', name: 'Alice' } },
            {
                id: 'n',
                label: 'N',
                address: LEDGER,
                cryptoType: 'ed25519',
                signer: ledger('Nano S'),
            },
            { id: 'x', label: 'X', address: MULTISIG, signer: ledger() },
        ];
        const listed = listBackupAccounts({ version: 1, updatedAt: '', accounts } as BackupVault);
        expect(listed.map(row => row.blockedReason)).toEqual(
            accounts.map(account =>
                whyNotSignedHere(account.signer, account.address, account.cryptoType)
            )
        );
    });
});

describe('whether watching keeps what an account is', () => {
    it('holds where the package keeps its definition, a dev account never', () => {
        expect(watchKeepsKind(pkgOf(def(MULTISIG, multisig)), MULTISIG)).toBe(true);
        expect(watchKeepsKind(emptyRecoveryPackage(), MULTISIG)).toBe(false);
        expect(watchKeepsKind(pkgOf(def(MULTISIG, { kind: 'dev', name: 'Alice' })), MULTISIG)).toBe(
            false
        );
    });

    it('fails where the stored definition is not the file’s: the stored one would be written', () => {
        const stored = pkgOf(def(MULTISIG, { kind: 'watch_only' }));
        expect(watchKeepsKind(stored, MULTISIG, multisig)).toBe(false);
        expect(watchKeepsKind(pkgOf(def(MULTISIG, multisig)), MULTISIG, multisig)).toBe(true);
    });

    it('offers a file’s account only where its definition survives the keep', () => {
        const file = pkgOf(
            def(MULTISIG, multisig),
            def(LEDGER, { ...ledger('Nano S'), kind: 'ledger' } as KeylessSigner)
        );
        expect([...watchableInFile(emptyRecoveryPackage(), file)].sort()).toEqual(
            [LEDGER, MULTISIG].sort()
        );
        // The phone keeps another definition of the multisig: that one wins, so not offered.
        const stored = pkgOf(def(MULTISIG, { kind: 'watch_only' }));
        expect([...watchableInFile(stored, file)]).toEqual([LEDGER]);
    });
});

describe('the one watch path', () => {
    it('adds through the wallet’s watch, named and dated by the record, active only if none is', async () => {
        const add = jest.fn(async () => undefined);
        await watchKeptAccount(add, {
            address: MULTISIG,
            label: 'Treasury',
            kept: { id: 'file-id' },
        });
        expect(add).toHaveBeenCalledWith(MULTISIG, 'Treasury', {
            activate: 'if-none',
            kept: { id: 'file-id' },
        });
    });
});
