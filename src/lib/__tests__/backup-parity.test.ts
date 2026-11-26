/**
 * A backup goes through the extension and back without losing what it says of its accounts:
 * watched and delegated accounts, ids, dates, pins, a Ledger's key hint and the
 * extension's settings.
 */
import { encodeAddress } from '@polkadot/util-crypto';
import {
    createWalletBackup,
    decryptWalletBackup,
    getBackupLedgerAccount,
    listBackupAccounts,
    recoveryFromBackup,
    type BackupVault,
} from '@/src/lib/wallet-backup';
import { mergeRecoveryPackages } from '@/src/lib/wallet-recovery';
import { backupRows } from '@/src/lib/backup-export';
import { rowIdentity } from '@/src/lib/kept-identity';
import { delegateProvenWatched } from '@/src/lib/restore-routes';
import { LEDGER_APP_NAME, type StoredWallet } from '@/src/types/wallet';

const addr = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const keyOf = (byte: number) => `0x${Buffer.from(new Uint8Array(32).fill(byte)).toString('hex')}`;
const genesis = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
const SETTINGS = {
    autoLockMinutes: 30,
    network: { name: 'Mine', rpcEndpoint: 'wss://node.example', genesisHash: genesis },
    developerMode: true,
};
const vault = (extra: Partial<BackupVault> = {}): BackupVault => ({
    version: 1,
    updatedAt: '2026-10-01T00:00:00.000Z',
    accounts: [
        {
            id: 'nano',
            label: 'Nano',
            address: addr(4),
            createdAt: '2026-01-01T00:00:00.000Z',
            pinned: false,
            signer: {
                kind: 'ledger',
                publicKeyHex: keyOf(4),
                derivationPath: "m/44'/354'/0'/0'/0'",
                ledgerAccountIndex: 0,
                ledgerAddressOffset: 0,
                ledgerKeyHint: 'ae0faa5f',
            },
        } as BackupVault['accounts'][number],
    ],
    ...extra,
});
const row = (id: string, extra: Partial<StoredWallet> = {}): StoredWallet => ({
    id,
    label: `Row ${id}`,
    source: 'viewonly',
    address: addr(Number(id)),
    createdAt: '2026-02-02T00:00:00.000Z',
    ...extra,
});

describe('reading what a file says of its accounts', () => {
    it('keeps the date, an unpin and a Ledger key hint', () => {
        const [choice] = listBackupAccounts(vault());
        expect(choice).toMatchObject({ createdAt: '2026-01-01T00:00:00.000Z', pinned: false });
        expect(getBackupLedgerAccount(vault(), 'nano')?.descriptor.keyHint).toBe('ae0faa5f');
    });

    it('keeps the settings of the latest extension file, and a copy only where none is kept', () => {
        const first = recoveryFromBackup(vault({ settings: SETTINGS }));
        expect(first.settings).toEqual(SETTINGS);
        const later = { ...SETTINGS, autoLockMinutes: 5 };
        expect(
            mergeRecoveryPackages(first, recoveryFromBackup(vault({ settings: later }))).settings
        ).toEqual(later);
        const copied = recoveryFromBackup(vault({ settings: later, writtenHere: true }));
        expect(mergeRecoveryPackages(first, copied).settings).toEqual(SETTINGS);
        expect(mergeRecoveryPackages(recoveryFromBackup(vault()), copied).settings).toEqual(later);
    });

    it('sets aside settings the extension could not restore', () => {
        const broken = recoveryFromBackup(vault({ settings: { autoLockMinutes: 15 } }));
        expect(broken.settings).toBeUndefined();
        expect(broken.quarantine.map(record => record.path)).toContain('settings');
    });
});

describe('the row a file account becomes', () => {
    const fresh = () => 'fresh';

    it('keeps a well-formed id not taken here, a readable date and the pin', () => {
        expect(
            rowIdentity(
                { id: 'ext-1', createdAt: '2026-01-01T00:00:00.000Z', pinned: false },
                [],
                fresh
            )
        ).toEqual({ id: 'ext-1', createdAt: '2026-01-01T00:00:00.000Z', pinned: false });
    });

    it('takes a fresh id and today when the file gives neither usably', () => {
        const taken = rowIdentity({ id: 'ext-1' }, [{ id: 'ext-1' }], fresh);
        expect(taken.id).toBe('fresh');
        expect(taken).not.toHaveProperty('pinned');
        expect(rowIdentity({ pinned: true } as never, [], fresh)).not.toHaveProperty('pinned');
        expect(rowIdentity({ id: '../secret key' }, [], fresh).id).toBe('fresh');
        expect(rowIdentity({ createdAt: 'yesterday' }, [], fresh).createdAt).not.toBe('yesterday');
        expect(rowIdentity(undefined, [], fresh).id).toBe('fresh');
    });
});

describe('watched accounts in a backup', () => {
    it('go in whole, delegated ones too, while a multisig or pure row goes as its definition', () => {
        const wallets = [
            row('5', { pinned: false }),
            row('6', { signer: { v: 1, kind: 'delegated' } }),
            row('7', { signer: { v: 1, kind: 'pure_proxy' } }),
            row('8', { source: 'imported' }),
        ];
        const { phone } = backupRows(wallets, null);
        expect(phone.map(entry => [entry.wallet!.id, entry.writes])).toEqual([
            ['5', 'watch'],
            ['6', 'watch'],
            ['7', 'definition'],
            ['8', 'key'],
        ]);
    });

    it('come back delegated only where a key here is proven to reach them', async () => {
        let wallets: StoredWallet[] = [row('5'), row('6'), row('8', { source: 'imported' })];
        const attach = jest.fn(async (address: string) => {
            wallets = wallets.map(wallet =>
                wallet.address === address
                    ? { ...wallet, signer: { v: 1 as const, kind: 'delegated' as const } }
                    : wallet
            );
            return wallets.find(wallet => wallet.address === address) ?? null;
        });
        const attached = await delegateProvenWatched([addr(5), addr(6), addr(8), addr(9)], {
            wallets: async () => wallets,
            proven: async target => {
                if (target === addr(6)) throw new Error('read failed');
                return true;
            },
            attach,
        });
        expect(attached).toBe(1);
        expect(attach.mock.calls.map(([address]) => address)).toEqual([addr(5)]);
    });
});

describe('a file written here for the extension', () => {
    it('carries watched accounts, pins, the key hint and the kept settings as read', async () => {
        const recovery = recoveryFromBackup(vault({ accounts: [], settings: SETTINGS }));
        const envelope = await createWalletBackup(
            [
                {
                    kind: 'watch_only',
                    id: 'w',
                    label: 'Watched',
                    address: addr(5),
                    createdAt: '2026-02-02T00:00:00.000Z',
                    pinned: false,
                },
                {
                    kind: 'ledger',
                    id: 'nano',
                    label: 'Nano',
                    address: addr(4),
                    pinned: false,
                    ledger: {
                        version: 1,
                        protocol: 'generic',
                        app: LEDGER_APP_NAME,
                        cryptoType: 'ed25519',
                        ss58Prefix: 42,
                        publicKey: keyOf(4),
                        derivationPath: "m/44'/354'/0'/0'/0'",
                        accountIndex: 0,
                        addressOffset: 0,
                        keyHint: 'ae0faa5f',
                    },
                },
            ],
            'hunter2 hunter2',
            { recovery }
        );
        const written = await decryptWalletBackup(envelope, 'hunter2 hunter2');
        expect(written.settings).toEqual(SETTINGS);
        const byId = Object.fromEntries(written.accounts.map(account => [account.id, account]));
        expect(byId.w).toEqual({
            id: 'w',
            label: 'Watched',
            address: addr(5),
            createdAt: '2026-02-02T00:00:00.000Z',
            pinned: false,
            signer: { kind: 'watch_only' },
        });
        expect(byId.nano).toMatchObject({ pinned: false, signer: { ledgerKeyHint: 'ae0faa5f' } });
        expect(byId.nano).not.toHaveProperty('cryptoType');
    }, 60_000);
});
