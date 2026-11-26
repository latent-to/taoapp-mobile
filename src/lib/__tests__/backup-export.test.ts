import {
    backupExportBlocker,
    backupRows,
    checkBackupPassword,
    carriedData,
    carriedSummary,
    cutForExport,
    exportAccountsBlocker,
    exportContinueLabel,
    exportNoKeysLine,
    keptBadgeOf,
} from '@/src/lib/backup-export';
import { encodeAddress } from '@polkadot/util-crypto';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { validateUntrustedDefinitions } from '@/src/lib/wallet-recovery';
import type { StoredWallet } from '@/src/types/wallet';

const FINNEY_GENESIS = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;

const wallet = (source: StoredWallet['source'], id: string): StoredWallet => ({
    id,
    label: `Wallet ${id}`,
    source,
    address: `5Addr${id}`,
    createdAt: '2026-08-01T00:00:00.000Z',
});

describe('export candidates', () => {
    it('ranks what writes each row: a key, a Ledger, a watch — and skips a broken Ledger row', () => {
        const { phone } = backupRows(
            [
                wallet('created', '1'),
                wallet('imported', '2'),
                // No Ledger descriptor: nothing of it can be written.
                wallet('ledger', '3'),
                wallet('viewonly', '4'),
            ],
            null
        );
        expect(phone.map(row => [row.wallet!.id, row.writes])).toEqual([
            ['1', 'key'],
            ['2', 'key'],
            ['4', 'watch'],
        ]);
        expect(phone[0].cryptoType).toBe('sr25519');
    });

    it('lists them alphabetically, like every other account list', () => {
        const named = (id: string, label: string): StoredWallet => ({
            ...wallet('created', id),
            label,
        });
        const { phone } = backupRows(
            [
                named('1', 'zeta'),
                named('2', 'Alpha'),
                named('3', 'Wallet 10'),
                named('4', 'Wallet 2'),
            ],
            null
        );

        expect(phone.map(row => row.label)).toEqual(['Alpha', 'Wallet 2', 'Wallet 10', 'zeta']);
    });

    it('records an ed25519 account as ed25519, not as the default curve', () => {
        const [row] = backupRows(
            [{ ...wallet('created', '1'), cryptoType: 'ed25519' }],
            null
        ).phone;

        expect(row.cryptoType).toBe('ed25519');
    });
});

describe('backup password', () => {
    it('applies the same rules the extension enforces on restore', () => {
        expect(checkBackupPassword('Sh0rt!').error).toBe('Password must be at least 8 characters.');
        expect(checkBackupPassword('lowercase1!').error).toBe('Add at least one uppercase letter.');
        expect(checkBackupPassword('NoDigits!!').error).toBe('Add at least one number.');
        expect(checkBackupPassword('NoSpecial12').error).toBe(
            'Add at least one special character.'
        );
        expect(checkBackupPassword('Str0ng!Pass')).toMatchObject({ valid: true, error: null });
    });
});

describe('export blocker', () => {
    const valid = { selectedCount: 1, password: 'Str0ng!Pass', confirmation: 'Str0ng!Pass' };

    it('names the one thing standing in the way', () => {
        expect(backupExportBlocker({ ...valid, selectedCount: 0 })).toBe(
            'Select at least one account.'
        );
        expect(backupExportBlocker({ ...valid, password: 'weak', confirmation: 'weak' })).toBe(
            'Password must be at least 8 characters.'
        );
        expect(backupExportBlocker({ ...valid, confirmation: 'Str0ng!Pas' })).toBe(
            'Passwords do not match.'
        );
        expect(backupExportBlocker(valid)).toBeNull();
    });
});

describe('passwords outside the Latin alphabet', () => {
    it('accepts a Cyrillic password that the Latin-only rules used to reject', () => {
        expect(checkBackupPassword('Пароль12!')).toMatchObject({ valid: true, error: null });
    });

    it('still asks for a capital when the alphabet has one', () => {
        expect(checkBackupPassword('пароль12!').error).toBe('Add at least one uppercase letter.');
    });

    it('does not demand a capital from an alphabet that has none', () => {
        expect(checkBackupPassword('密码密码1234!')).toMatchObject({ valid: true });
    });
});

describe('saved multisig and proxy accounts in an export', () => {
    const address = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
    const recovery = validateUntrustedDefinitions({
        source: 'backup',
        accounts: [
            { id: 'w', label: 'W', address: address(1), signer: { kind: 'watch_only' } },
            { id: 'd', label: 'D', address: address(2), signer: { kind: 'dev', name: 'x' } },
        ],
        networks: {},
    });
    const none = { pending: false, records: false };

    it('cuts definitions to the ticked addresses, and a dev definition is never a row', () => {
        const ready = { kind: 'ready' as const, recovery, relations: {} };
        expect(
            Object.values(cutForExport(ready, [address(1)]).recovery!.accounts).map(def => def.id)
        ).toEqual(['w']);
        expect(Object.values(cutForExport(ready, []).recovery!.accounts)).toEqual([]);
        // The watch definition is a row of the kept section; the dev one is no row at all.
        expect(backupRows([], recovery).kept.map(row => row.definition!.id)).toEqual(['w']);
    });

    it('waits for the saved accounts, but never lets unreadable ones block the keys', () => {
        expect(
            exportAccountsBlocker({ saved: { kind: 'loading' }, selectedCount: 2, extras: none })
        ).toBe('Reading accounts…');
        expect(
            exportAccountsBlocker({
                saved: { kind: 'unreadable' as const, relations: {} },
                selectedCount: 2,
                extras: none,
            })
        ).toBeNull();
        expect(
            exportAccountsBlocker({
                saved: { kind: 'ready', recovery, relations: {} },
                selectedCount: 1,
                extras: none,
            })
        ).toBeNull();
        expect(
            exportAccountsBlocker({
                saved: { kind: 'unreadable' as const, relations: {} },
                selectedCount: 0,
                extras: none,
            })
        ).toBe('Select at least one account.');
    });

    it('lets saved data alone make a file: quarantine or pending operations', () => {
        const quarantineOnly = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                {
                    id: 'm',
                    label: 'Odd',
                    address: address(4),
                    signer: {
                        kind: 'multisig',
                        signatories: [address(1), address(2)],
                        threshold: 2,
                    },
                },
            ],
            networks: {},
        });
        const pendingOnly = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [],
            networks: {
                [FINNEY_GENESIS]: { pendingOperations: [{ id: 'op', kind: 'transfer' }] },
            },
        });
        const empty = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [],
            networks: {},
        });

        for (const recovery of [quarantineOnly, pendingOnly]) {
            const saved = { kind: 'ready' as const, recovery, relations: {} };
            const { extras } = cutForExport(saved, []);
            expect(carriedData(extras)).toBe(true);
            expect(exportAccountsBlocker({ saved, selectedCount: 0, extras })).toBeNull();
            expect(
                backupExportBlocker({
                    selectedCount: 0,
                    password: 'Str0ng!pass',
                    confirmation: 'Str0ng!pass',
                    carriesData: true,
                })
            ).toBeNull();
            expect(carriedSummary(extras)).toBe('The file also carries pending data.');
            expect(exportContinueLabel(0, extras)).toBe('Continue with pending data');
        }

        const nothing = { kind: 'ready' as const, recovery: empty, relations: {} };
        const cut = cutForExport(nothing, []);
        expect(carriedData(cut.extras)).toBe(false);
        expect(
            exportAccountsBlocker({ saved: nothing, selectedCount: 0, extras: cut.extras })
        ).toBe('Select at least one account.');
        expect(carriedSummary({ pending: false, records: false })).toBeNull();
        expect(carriedSummary({ pending: true, records: false })).toBe(
            'The file also carries pending data.'
        );
        expect(exportContinueLabel(1, { pending: true, records: true })).toBe(
            'Continue with 1 account'
        );
    });

    it('keeps a ticked kept Ledger in the cut and cuts an unticked one', () => {
        const ledgerRecovery = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                {
                    id: 'l',
                    label: 'L',
                    address: address(5),
                    signer: {
                        kind: 'ledger',
                        publicKeyHex: `0x${'05'.repeat(32)}`,
                        derivationPath: "m/44'/354'/0'/0'/0'",
                        ledgerAccountIndex: 0,
                        ledgerAddressOffset: 0,
                    },
                },
            ],
            networks: {},
        });
        const saved = { kind: 'ready' as const, recovery: ledgerRecovery, relations: {} };
        expect(Object.keys(cutForExport(saved, [address(5)]).recovery!.accounts)).toHaveLength(1);
        expect(Object.keys(cutForExport(saved, []).recovery!.accounts)).toHaveLength(0);
    });

    it('reads a password without the spaces around it', () => {
        expect(checkBackupPassword(' Abc1!xy').valid).toBe(false);
        expect(checkBackupPassword(' Abc1!xyz ').valid).toBe(true);
        expect(
            backupExportBlocker({
                selectedCount: 1,
                password: ' Str0ng!pass ',
                confirmation: 'Str0ng!pass',
            })
        ).toBeNull();
    });

    it('carries proxy records apart from pending data, and says them so', () => {
        const record = { id: 'proxy_1', kind: 'proxy' };
        const recordsOnly = {
            kind: 'ready' as const,
            recovery: validateUntrustedDefinitions({
                source: 'backup',
                accounts: [],
                networks: {},
            }),
            relations: { [FINNEY_GENESIS]: [record] },
        };
        const { extras } = cutForExport(recordsOnly, []);
        expect(carriedData(extras)).toBe(true);
        expect(exportAccountsBlocker({ saved: recordsOnly, selectedCount: 0, extras })).toBeNull();
        expect(exportContinueLabel(0, extras)).toBe('Continue with proxy records');
        expect(exportContinueLabel(0, { pending: true, records: true })).toBe(
            'Continue with pending data and proxy records'
        );
        expect(carriedSummary({ pending: true, records: true })).toBe(
            'The file also carries pending data and proxy records.'
        );
        expect(exportNoKeysLine(recordsOnly, extras)).toBe(
            'No accounts here can be backed up. The file will carry proxy records.'
        );
        // Saved accounts that do not read: the records still travel, and the line waits.
        const unreadable = { kind: 'unreadable' as const, relations: recordsOnly.relations };
        const unreadableCut = cutForExport(unreadable, []);
        expect(
            exportAccountsBlocker({
                saved: unreadable,
                selectedCount: 0,
                extras: unreadableCut.extras,
            })
        ).toBeNull();
        expect(exportNoKeysLine(unreadable, unreadableCut.extras)).toBeNull();
        // Another chain's records never travel.
        expect(
            carriedData(
                cutForExport(
                    { ...recordsOnly, relations: { [`0x${'ab'.repeat(32)}`]: [record] } },
                    []
                ).extras
            )
        ).toBe(false);
    });

    it('does not count when the extension last read the chain as data', () => {
        const stampsOnly = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [],
            networks: {
                [FINNEY_GENESIS]: {
                    proxyRelationships: [],
                    pendingAnnouncements: [],
                    pendingOperations: [],
                    pureProxyMetas: [],
                    delegateProxyDiscoveryCheckedAt: 1760000000000,
                    delegateProxyDiscoveryDelegateSetHash: '0xabc',
                    delegateProxyDiscoveryAttemptedAt: 1760000000000,
                },
            },
        });
        expect(
            carriedData(
                cutForExport({ kind: 'ready', recovery: stampsOnly, relations: {} }, []).extras
            )
        ).toBe(false);
    });
});

describe('backup rows', () => {
    const address = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
    const row = (
        source: StoredWallet['source'],
        id: string,
        at: number,
        extra: Partial<StoredWallet> = {}
    ): StoredWallet => ({
        id,
        label: `Wallet ${id}`,
        source,
        address: address(at),
        createdAt: '2026-08-01T00:00:00.000Z',
        ...extra,
    });
    const keptLedger = (at: number, id = `l${at}`) => ({
        id,
        label: `Kept ${id}`,
        address: address(at),
        signer: {
            kind: 'ledger',
            publicKeyHex: `0x${at.toString(16).padStart(2, '0').repeat(32)}`,
            derivationPath: "m/44'/354'/0'/0'/0'",
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
        },
    });

    it('splits the rows: the phone section and the kept definitions with no row here', () => {
        const recovery = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                keptLedger(9),
                {
                    id: 'w9',
                    label: 'Kept watch',
                    address: address(8),
                    signer: { kind: 'watch_only' },
                },
            ],
            networks: {},
        });
        const rows = backupRows([row('created', 'k', 1), row('viewonly', 'v', 2)], recovery);
        expect(rows.phone.map(r => [r.key, r.writes])).toEqual([
            [address(1), 'key'],
            [address(2), 'watch'],
        ]);
        expect(rows.kept.map(r => [r.definition!.id, r.writes])).toEqual([
            ['l9', 'definition'],
            ['w9', 'definition'],
        ]);
    });

    it('never rows a dev account or a dev definition', () => {
        const recovery = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                { id: 'd', label: 'D', address: address(3), signer: { kind: 'dev', name: 'x' } },
            ],
            networks: {},
        });
        const rows = backupRows([row('dev', 'alice', 4)], recovery);
        expect(rows.phone).toEqual([]);
        expect(rows.kept).toEqual([]);
    });

    it('lets a kept Ledger outrank the watched row of the same address, and a key outrank both', () => {
        const recovery = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [keptLedger(5), keptLedger(6, 'l6')],
            networks: {},
        });
        const rows = backupRows([row('viewonly', 'v', 5), row('created', 'k', 6)], recovery);
        const bySection = Object.fromEntries(rows.phone.map(r => [r.wallet!.id, r.writes]));
        expect(bySection).toEqual({ v: 'definition', k: 'key' });
        // Both addresses are the phone's rows: the kept section is empty.
        expect(rows.kept).toEqual([]);
    });

    it('leaves a definition row untickable while the package does not hold its definition', () => {
        const pureRow: StoredWallet = {
            ...wallet('viewonly', 'm'),
            address: encodeAddress(new Uint8Array(32).fill(21), 42),
            signer: { v: 1, kind: 'pure_proxy' } as StoredWallet['signer'],
        };
        // The package did not read: the row has nothing to write.
        const [bare] = backupRows([pureRow], null).phone;
        expect(bare.writes).toBe('definition');
        expect(bare.writable).toBe(false);
        // The package holds it: the row writes its definition.
        const recovery = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                { id: 'm', label: 'M', address: pureRow.address, signer: { kind: 'pure_proxy' } },
            ],
            networks: {},
        });
        const [held] = backupRows([pureRow], recovery).phone;
        expect(held.writable).toBe(true);
        expect(held.definition!.id).toBe('m');
    });

    it('keeps one row per address', () => {
        const rows = backupRows([row('created', 'k', 7), row('viewonly', 'v', 7)], null);
        expect(rows.phone.map(r => r.wallet!.id)).toEqual(['k']);
    });

    it('names a kept kind the way its badge reads', () => {
        expect(keptBadgeOf('qr_signer')).toEqual({ label: 'QR signer', kind: 'vault' });
        expect(keptBadgeOf('multisig')).toEqual({ label: 'Multisig', kind: 'multisig' });
        expect(keptBadgeOf('pure_proxy')).toEqual({ label: 'Pure proxy', kind: 'pure' });
        expect(keptBadgeOf('ledger')).toEqual({ label: 'Ledger', kind: 'ledger' });
        expect(keptBadgeOf('watch_only')).toEqual({ label: 'Watch', kind: 'watch' });
    });
});
