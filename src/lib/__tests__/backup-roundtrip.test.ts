/**
 * Backups between this app and the TAOApp extension, both ways, on files each side really wrote.
 * extension-backup.json is the extension's own export, written by its
 * `backup-mobile-roundtrip.test.ts` and copied here as data. With WRITE_FIXTURES=1 the first test
 * writes this app's file to mobile-backup.json, which is copied to the extension's fixtures and
 * read there. A restore of the extension's file followed by an export here gives the file back,
 * apart from what this app does not keep: the envelope's dates, salt and iv.
 */
import * as fs from 'fs';
import * as path from 'path';
import { u8aToHex } from '@polkadot/util';
import { encodeAddress } from '@polkadot/util-crypto';
import {
    createWalletBackup,
    decryptWalletBackup,
    getBackupAccountSecret,
    getBackupLedgerAccount,
    listBackupAccounts,
    parseWalletBackupJson,
    recoveryFromBackup,
    serializeWalletBackup,
    type BackupVault,
    type ExportableAccount,
} from '@/src/lib/wallet-backup';
import { deriveMultisigAddress } from '@/src/lib/wallet-recovery';
import { LEDGER_APP_NAME } from '@/src/types/wallet';

// The remembered routes a backup carries: served by the store, mocked here as data.
const mockPrefGenesis = `0x${'8f'.repeat(32)}`;
const mockPrefAccount = `0x${'11'.repeat(32)}`;
const mockPref = {
    v: 2 as const,
    prefix: [
        {
            kind: 'proxy' as const,
            real: `0x${'22'.repeat(32)}`,
            delegate: `0x${'11'.repeat(32)}`,
            proxyType: 'Any',
            delay: 0,
        },
    ],
    mode: 'immediate' as const,
    payer: null,
    updatedAt: 7,
};
jest.mock('@/src/lib/route-preferences', () => ({
    exportRoutePreferences: async () => ({ [mockPrefGenesis]: { [mockPrefAccount]: mockPref } }),
}));

const FIXTURES = path.join(__dirname, 'fixtures', 'backup');
const PASSWORD = 'Fixture-Pass1!';
const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';
const FINNEY = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
const CREATED = '2026-10-01T00:00:00.000Z';
const keyOf = (byte: number) => new Uint8Array(32).fill(byte);
const addr = (byte: number) => encodeAddress(keyOf(byte), 42);
const OWN = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';

/** A restore here of `vault`'s accounts as rows, each with what the file says of it. */
function restoredAccounts(vault: BackupVault): ExportableAccount[] {
    return listBackupAccounts(vault).flatMap((choice): ExportableAccount[] => {
        const kept = {
            id: choice.id,
            label: choice.label,
            address: choice.address,
            ...(choice.createdAt ? { createdAt: choice.createdAt } : {}),
            ...(choice.pinned === false ? { pinned: false as const } : {}),
        };
        if (choice.kind === 'software') {
            const secret = getBackupAccountSecret(vault, choice.id)!;
            return [{ ...kept, secret: secret.secret, cryptoType: secret.cryptoType }];
        }
        if (choice.kind === 'ledger') {
            return [
                {
                    ...kept,
                    kind: 'ledger',
                    ledger: getBackupLedgerAccount(vault, choice.id)!.descriptor,
                },
            ];
        }
        return choice.kind === 'watch_only' ? [{ ...kept, kind: 'watch_only' }] : [];
    });
}

describe('backups with the extension', () => {
    (process.env.WRITE_FIXTURES === '1' ? it : it.skip)(
        "writes this app's file for the extension",
        async () => {
            const multisig = deriveMultisigAddress([OWN, addr(2), addr(3)], 2);
            const recovery = recoveryFromBackup({
                version: 1,
                updatedAt: CREATED,
                accounts: [
                    {
                        id: 'm-vault',
                        label: 'Vault',
                        address: multisig,
                        createdAt: CREATED,
                        signer: {
                            kind: 'multisig',
                            signatories: [OWN, addr(2), addr(3)],
                            threshold: 2,
                        },
                    },
                    {
                        id: 'p-pure',
                        label: 'Pure',
                        address: addr(6),
                        createdAt: CREATED,
                        signer: { kind: 'pure_proxy' },
                    },
                    // The account the site's permission names, as the extension's file did.
                    {
                        id: 'phone-key',
                        label: 'Phone key',
                        address: OWN,
                        signer: { kind: 'software' },
                    },
                ],
                settings: {
                    autoLockMinutes: 30,
                    network: {
                        name: 'Latent',
                        rpcEndpoint: 'wss://entrypoint-finney.opentensor.ai:443',
                        genesisHash: FINNEY,
                        chainId: 'bittensor-finney',
                    },
                },
                permissions: {
                    'https://dapp.example': {
                        origin: 'https://dapp.example',
                        accountIds: ['phone-key'],
                        updatedAt: CREATED,
                        appName: 'Dapp',
                    },
                },
                networkData: {
                    [FINNEY]: {
                        proxyRelationships: [],
                        pendingAnnouncements: [],
                        pendingOperations: [],
                        pureProxyMetas: [
                            {
                                address: addr(6),
                                spawner: OWN,
                                proxyType: 'Any',
                                spawnerIndex: 0,
                                creationHeight: 1_000,
                                creationExtrinsicIndex: 2,
                            },
                        ],
                    },
                },
            });
            const envelope = await createWalletBackup(
                [
                    {
                        id: 'phone-key',
                        label: 'Phone key',
                        address: OWN,
                        secret: MNEMONIC,
                        cryptoType: 'sr25519',
                        createdAt: CREATED,
                    },
                    {
                        kind: 'ledger',
                        id: 'phone-nano',
                        label: 'Nano',
                        address: addr(4),
                        createdAt: CREATED,
                        ledger: {
                            version: 1,
                            protocol: 'generic',
                            app: LEDGER_APP_NAME,
                            cryptoType: 'ed25519',
                            ss58Prefix: 42,
                            publicKey: u8aToHex(keyOf(4)),
                            derivationPath: "m/44'/354'/0'/0'/0'",
                            accountIndex: 0,
                            addressOffset: 0,
                            deviceName: 'Nano X',
                            keyHint: 'ae0faa5f',
                        },
                    },
                    {
                        kind: 'watch_only',
                        id: 'phone-watched',
                        label: 'Watched',
                        address: addr(5),
                        createdAt: CREATED,
                        pinned: false,
                    },
                ],
                PASSWORD,
                { recovery }
            );
            fs.writeFileSync(
                path.join(FIXTURES, 'mobile-backup.json'),
                serializeWalletBackup(envelope)
            );
        },
        60_000
    );

    it("gives the extension's file back as it was, through a restore and an export here", async () => {
        const original = await decryptWalletBackup(
            parseWalletBackupJson(
                fs.readFileSync(path.join(FIXTURES, 'extension-backup.json'), 'utf8')
            ),
            PASSWORD
        );
        expect(original.accounts.map(account => account.signer.kind).sort()).toEqual([
            'ledger',
            'multisig',
            'pure_proxy',
            'qr_signer',
            'software',
            'watch_only',
        ]);
        expect(original.settings).toMatchObject({
            network: { rpcEndpoint: 'wss://entrypoint-finney.opentensor.ai:443' },
        });
        const again = await decryptWalletBackup(
            await createWalletBackup(restoredAccounts(original), PASSWORD, {
                recovery: recoveryFromBackup(original),
            }),
            PASSWORD
        );
        const byId = (vault: BackupVault) =>
            Object.fromEntries(vault.accounts.map(account => [account.id, account]));
        expect(byId(again)).toEqual(byId(original));
        expect(again.settings).toEqual(original.settings);
        expect(again.permissions).toEqual(original.permissions);
        const metas = (vault: BackupVault) =>
            (vault.networkData as Record<string, { pureProxyMetas: unknown[] }>)[FINNEY]
                .pureProxyMetas;
        expect(metas(again)).toEqual(metas(original));
    }, 60_000);

    it('carries the remembered routes in their own field, and gives them back', async () => {
        const original = await decryptWalletBackup(
            parseWalletBackupJson(
                fs.readFileSync(path.join(FIXTURES, 'extension-backup.json'), 'utf8')
            ),
            PASSWORD
        );
        const again = await decryptWalletBackup(
            await createWalletBackup(restoredAccounts(original), PASSWORD, {
                recovery: recoveryFromBackup(original),
            }),
            PASSWORD
        );
        expect(again.routePreferences).toEqual({
            [mockPrefGenesis]: { [mockPrefAccount]: mockPref },
        });
    }, 60_000);

    it('writes a multisig and a pure proxy as their definitions, never as watched rows of the same address', async () => {
        const original = await decryptWalletBackup(
            parseWalletBackupJson(
                fs.readFileSync(path.join(FIXTURES, 'extension-backup.json'), 'utf8')
            ),
            PASSWORD
        );
        const defined = original.accounts.filter(
            account => account.signer.kind === 'multisig' || account.signer.kind === 'pure_proxy'
        );
        expect(defined.map(account => account.signer.kind).sort()).toEqual([
            'multisig',
            'pure_proxy',
        ]);
        // The phone holds them as watched rows its build cannot read as more (an earlier
        // build's descriptor): the export used to write them so, and leave the definitions out.
        const watchedRows: ExportableAccount[] = defined.map(account => ({
            kind: 'watch_only',
            id: `row-${account.id}`,
            label: account.label,
            address: account.address,
        }));
        const again = await decryptWalletBackup(
            await createWalletBackup(watchedRows, PASSWORD, {
                recovery: recoveryFromBackup(original),
            }),
            PASSWORD
        );
        for (const account of defined) {
            const written = again.accounts.filter(entry => entry.address === account.address);
            expect(written).toHaveLength(1);
            expect(written[0].signer).toEqual(account.signer);
        }
    }, 60_000);
});
