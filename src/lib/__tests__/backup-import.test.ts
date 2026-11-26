import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import {
    accountsRestoredOnto,
    asksOnPhone,
    buildImportRows,
    selectionOnPhone,
    groupImportRows,
    describeImportOutcome,
    selectableIds,
    summarizeBackup,
    toggleSelection,
    transferReadError,
    transferUnlockError,
    describeRestoreRun,
    droppedTooLargeIn,
    hasRecoveryToKeep,
    restoreRunKeepsRecovery,
    restoreAction,
} from '@/src/lib/backup-import';
import {
    keptAccountCount,
    recoveryFromBackup,
    WalletBackupError,
    type BackupAccountChoice,
    type BackupVault,
} from '@/src/lib/wallet-backup';
import { callHashOf } from '@/src/lib/wallet-recovery';

const choice = (over: Partial<BackupAccountChoice> = {}): BackupAccountChoice => ({
    id: 'acc-1',
    label: 'Main',
    address: '5Grwva',
    kind: 'software',
    importable: true,
    blockedReason: null,
    note: null,
    name: 'Main',
    ...over,
});

describe('backup summary', () => {
    it('describes the file before the password is asked', () => {
        const summary = summarizeBackup({
            format: 'taoapp-wallet-backup',
            version: 1,
            createdAt: '2026-08-20T10:00:00.000Z',
            accountCount: 3,
            hint: 'work laptop',
            vault: {} as never,
        });

        expect(summary.accountCount).toBe(3);
        expect(summary.hint).toBe('work laptop');
        expect(summary.createdAt).not.toBe('Unknown date');
    });

    it('survives a broken date instead of rendering NaN', () => {
        expect(
            summarizeBackup({
                format: 'taoapp-wallet-backup',
                version: 1,
                createdAt: 'not-a-date',
                accountCount: 0,
                vault: {} as never,
            }).createdAt
        ).toBe('Unknown date');
    });
});

describe('import rows', () => {
    it('keeps accounts this device already has visible but unselectable', () => {
        const rows = buildImportRows(
            [choice(), choice({ id: 'acc-2', address: '5Other' })],
            [{ address: '5Grwva', source: 'imported' }]
        );

        expect(rows[0]).toMatchObject({
            alreadyPresent: true,
            selectable: false,
            blockedReason: 'Already in your accounts',
        });
        expect(rows[1]).toMatchObject({ alreadyPresent: false, selectable: true });
        expect(selectableIds(rows)).toEqual(['acc-2']);
    });

    it('lets a watched address through, marked as an upgrade rather than a duplicate', () => {
        const rows = buildImportRows([choice()], [{ address: '5Grwva', source: 'viewonly' }]);

        expect(rows[0]).toMatchObject({
            alreadyPresent: false,
            upgradesWatchOnly: true,
            selectable: true,
        });
        expect(rows[0].blockedReason).toBeNull();
        expect(selectableIds(rows)).toEqual(['acc-1']);
    });

    it('restores an account at the address of a shown dev account', () => {
        const rows = buildImportRows([choice()], [{ address: '5Grwva', source: 'dev' }]);

        expect(rows[0]).toMatchObject({
            alreadyPresent: false,
            upgradesWatchOnly: false,
            selectable: true,
        });
    });

    it('never offers an account whose key the backup does not carry', () => {
        const rows = buildImportRows(
            [
                choice({
                    importable: false,
                    blockedReason: 'Ledger account — needs the hardware wallet',
                }),
            ],
            []
        );

        expect(rows[0].selectable).toBe(false);
        expect(rows[0].blockedReason).toMatch(/Ledger/);
        expect(selectableIds(rows)).toEqual([]);
    });

    it('puts what can be imported first, each group in alphabetical order', () => {
        const rows = buildImportRows(
            [
                choice({ id: '1', label: 'zeta', address: '5Zeta' }),
                choice({ id: '2', label: 'Alpha', address: '5Alpha' }),
                choice({ id: '3', label: 'Beta', address: '5Beta', importable: false }),
                choice({ id: '4', label: 'alfred', address: '5Alfred', importable: false }),
                choice({ id: '5', label: 'Wallet 10', address: '5Ten' }),
                choice({ id: '6', label: 'Wallet 2', address: '5Two' }),
            ],
            []
        );

        const { importable, blocked } = groupImportRows(rows);

        // Case-insensitive and digit-aware within each group.
        expect(importable.map(row => row.label)).toEqual([
            'Alpha',
            'Wallet 2',
            'Wallet 10',
            'zeta',
        ]);
        expect(blocked.map(row => row.label)).toEqual(['alfred', 'Beta']);
    });

    it('keeps an account already on this device out of the importable group', () => {
        const rows = buildImportRows(
            [
                choice({ id: '1', label: 'Aaa', address: '5Here' }),
                choice({ id: '2', label: 'Zzz', address: '5New' }),
            ],
            [{ address: '5Here', source: 'imported' }]
        );

        const { importable, blocked } = groupImportRows(rows);

        expect(importable.map(row => row.label)).toEqual(['Zzz']);
        expect(blocked.map(row => row.label)).toEqual(['Aaa']);
    });

    it('toggles a selection both ways', () => {
        expect(toggleSelection([], 'a')).toEqual(['a']);
        expect(toggleSelection(['a', 'b'], 'a')).toEqual(['b']);
    });
});

describe('import outcome', () => {
    it('reports a clean run, a total failure and a partial one differently', () => {
        const ok = { id: 'a', label: 'A', status: 'imported' as const };
        const bad = { id: 'b', label: 'B', status: 'failed' as const, error: 'boom' };

        expect(describeImportOutcome([ok]).message).toBe('Imported 1 account.');
        expect(describeImportOutcome([bad]).message).toBe('Could not import 1 account.');

        const partial = describeImportOutcome([ok, bad]);
        expect(partial.message).toBe('Imported 1 of 2 accounts; 1 failed.');
        expect(partial.failed).toEqual([bad]);
    });
});

describe('accounts without a key', () => {
    it('counts a watched address as present when this device already watches it', () => {
        const [row] = buildImportRows(
            [choice({ kind: 'watch_only' })],
            [{ address: '5Grwva', source: 'viewonly' }]
        );
        expect(row).toMatchObject({
            alreadyPresent: true,
            upgradesWatchOnly: false,
            selectable: false,
        });
    });

    it.each(['software', 'ledger'] as const)(
        'lets a %s account land on an address this device only watches, in place',
        kind => {
            const [row] = buildImportRows(
                [choice({ kind })],
                [{ address: '5Grwva', source: 'viewonly' }]
            );
            expect(row).toMatchObject({
                alreadyPresent: false,
                upgradesWatchOnly: true,
                selectable: true,
            });
        }
    );

    it('keeps the own reason of a watched Ledger this phone cannot add', () => {
        const reason = 'Ledger Nano S has no Bluetooth — cannot sign on this phone';
        const [row] = buildImportRows(
            [choice({ kind: 'ledger', importable: false, blockedReason: reason })],
            [{ address: '5Grwva', source: 'viewonly' }]
        );
        expect(row).toMatchObject({ selectable: false, blockedReason: reason });
    });
});

describe('what a transfer says when its backup does not open', () => {
    const newer = 'This backup needs a newer TAOApp. Update the app and scan again.';
    const failure = (message: string, isPasswordError = false) =>
        new WalletBackupError(message, { isPasswordError });

    it('reads a version or cipher it does not know as a newer backup, a foreign format as none', () => {
        expect(transferReadError(failure('Unsupported backup version.'))).toBe(newer);
        expect(transferReadError(failure('Unsupported backup encryption.'))).toBe(newer);
        expect(transferReadError(failure('Unsupported backup format.'))).toBe(
            "These QR codes aren't from TAOApp."
        );
        expect(transferReadError(failure('Backup file is invalid.'))).toBe(
            "These QR codes aren't from TAOApp."
        );
    });

    it('names the extension for a wrong password and leaves every other reason its own words', () => {
        expect(transferUnlockError(failure('Wrong backup password.', true))).toBe(
            'Wrong password. Enter the one you used in the TAOApp extension.'
        );
        // One account is opened with the confirmation code, so that is what was wrong.
        expect(transferUnlockError(failure('Wrong backup password.', true), true)).toBe(
            'Wrong code. Check it in the TAOApp extension and try again.'
        );
        expect(transferUnlockError(failure('Unsupported vault version.'))).toBe(newer);
        // An empty field is not a wrong password; damaged contents are still a TAOApp backup.
        expect(transferUnlockError(failure('Password is required.', true))).toBeNull();
        expect(transferUnlockError(failure('Backup contents are unreadable.'))).toBeNull();
        expect(transferUnlockError(new Error('boom'))).toBeNull();
    });
});

describe('restoring a file with accounts that have no key here', () => {
    it('keeps multisig and proxy accounts even when no key is selected', () => {
        expect(restoreAction({ selectedCount: 0, keptCount: 2, retrying: false })).toEqual({
            enabled: true,
            label: 'Keep 2 accounts for later',
        });
        expect(restoreAction({ selectedCount: 0, keptCount: 0, retrying: false }).enabled).toBe(
            false
        );
        expect(restoreAction({ selectedCount: 3, keptCount: 2, retrying: true }).label).toBe(
            'Try again with 3 accounts'
        );
    });

    it('says what was kept, and what could not be, beside the import result', () => {
        expect(
            describeRestoreRun({
                importMessage: 'Imported 1 account.',
                keptCount: 2,
                keptSaved: true,
            })
        ).toBe('Imported 1 account. Kept 2 accounts for later.');
        expect(describeRestoreRun({ importMessage: null, keptCount: 1, keptSaved: false })).toMatch(
            /^Could not keep 1 account/
        );
        expect(
            describeRestoreRun({
                importMessage: 'Imported 1 account.',
                keptCount: 0,
                keptSaved: true,
            })
        ).toBe('Imported 1 account.');
    });

    it('says the multisigs and pure proxies it made accounts of', () => {
        expect(
            describeRestoreRun({
                importMessage: 'Imported 1 account.',
                keptCount: 1,
                keptSaved: true,
                listed: { multisigs: 1, pures: 2 },
            })
        ).toBe(
            'Imported 1 account. Added 1 multisig and 2 pure proxies. Kept 1 account for later.'
        );
        expect(
            describeRestoreRun({
                importMessage: null,
                keptCount: 0,
                keptSaved: true,
                listed: { multisigs: 2, pures: 0 },
            })
        ).toBe('Added 2 multisigs.');
        expect(
            describeRestoreRun({
                importMessage: null,
                keptCount: 0,
                keptSaved: true,
                listed: { multisigs: 0, pures: 0 },
            })
        ).toBe('Kept the rest of this backup.');
    });
});

describe('what a restore run keeps beside the keys, on every run', () => {
    const genesis = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
    const call = '0x05030004';
    const softwareOnly = (networkData: unknown): BackupVault => ({
        version: 1,
        updatedAt: '2026-08-20T10:00:00.000Z',
        accounts: [
            {
                id: 's',
                label: 'Phone',
                address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
                signer: { kind: 'software', mnemonic: 'bottom drive obey lake' },
            },
        ],
        networkData,
    });

    it('keeps the network data of a file holding software accounts only', () => {
        const vault = softwareOnly({
            [genesis]: {
                proxyRelationships: [],
                pendingAnnouncements: [{ id: 'ann-1', callHash: callHashOf(call) }],
                pendingOperations: [],
                announcementCallDataCache: { [callHashOf(call)]: call },
            },
        });
        // Nothing keyless to count, so the old `keptCount > 0` gate would have dropped it.
        expect(keptAccountCount(vault, [])).toBe(0);
        const recovery = recoveryFromBackup(vault);
        expect(hasRecoveryToKeep(recovery, {})).toBe(true);
        expect(recovery.accounts).toEqual({});
        expect(recovery.networks[genesis].announcementPreimages[callHashOf(call)]).toBe(call);
        expect(recovery.networks[genesis].blob.pendingAnnouncements).toHaveLength(1);
    });

    it('keeps an unfinished pure proxy setup carried only in pending operations', () => {
        const pureAddress = '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm';
        const recovery = recoveryFromBackup(
            softwareOnly({
                [genesis]: {
                    pendingOperations: [
                        {
                            id: 'op-1',
                            kind: 'pure_proxy_setup',
                            data: {
                                pureAddress,
                                meta: {
                                    spawner: '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
                                    proxyType: 'Any',
                                    spawnerIndex: 0,
                                    creationHeight: 6759482,
                                    creationExtrinsicIndex: 6,
                                },
                            },
                        },
                    ],
                },
            })
        );
        expect(hasRecoveryToKeep(recovery, {})).toBe(true);
        expect(Object.keys(recovery.networks[genesis].pureMetas)).toEqual([pureAddress]);
    });

    it('keeps a file whose only news is its proxy records', () => {
        const empty = recoveryFromBackup(softwareOnly(undefined));
        const finney = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
        expect(hasRecoveryToKeep(empty, { [finney]: [{ id: 'proxy_1' }] })).toBe(true);
        expect(restoreRunKeepsRecovery(empty, { [finney]: [{ id: 'proxy_1' }] })).toBe(true);
        expect(hasRecoveryToKeep(empty, { [`0x${'ab'.repeat(32)}`]: [{ id: 'x' }] })).toBe(false);
    });

    it('skips only a package with nothing in it', () => {
        expect(hasRecoveryToKeep(recoveryFromBackup(softwareOnly(undefined)), {})).toBe(false);
        expect(
            hasRecoveryToKeep(
                recoveryFromBackup(
                    softwareOnly({
                        [genesis]: {
                            proxyRelationships: [],
                            pendingAnnouncements: [],
                            pendingOperations: [],
                            regularProxySyncCheckedAt: {},
                        },
                    })
                ),
                {}
            )
        ).toBe(false);
        // What the extension writes for any wallet that can sign: when it last read the chain.
        expect(
            hasRecoveryToKeep(
                recoveryFromBackup(
                    softwareOnly({
                        [genesis]: {
                            proxyRelationships: [],
                            pendingAnnouncements: [],
                            pendingOperations: [],
                            pureProxyMetas: [],
                            regularProxySyncCheckedAt: {
                                '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu': 1760000000000,
                            },
                            delegateProxyDiscoveryCheckedAt: 1760000000000,
                            delegateProxyDiscoveryDelegateSetHash: '0xabc',
                            delegateProxyDiscoveryAttemptedAt: 1760000000000,
                        },
                    })
                ),
                {}
            )
        ).toBe(false);
        // A broken entry is kept too: it goes to quarantine, and quarantine is kept.
        expect(hasRecoveryToKeep(recoveryFromBackup(softwareOnly({ nope: {} })), {})).toBe(true);
    });

    it('says when the file’s data could not be kept even with no account kept for later', () => {
        expect(
            describeRestoreRun({
                importMessage: 'Imported 1 account.',
                keptCount: 0,
                keptSaved: false,
            })
        ).toBe(
            'Imported 1 account. Could not keep the rest of this backup. Tap Keep to try again.'
        );
        expect(describeRestoreRun({ importMessage: null, keptCount: 0, keptSaved: true })).toBe(
            'Kept the rest of this backup.'
        );
    });

    it('a package with no room left is said as that, never as something to tap again', () => {
        expect(
            describeRestoreRun({
                importMessage: 'Imported 1 account.',
                keptCount: 0,
                keptSaved: false,
                keptFull: true,
            })
        ).toBe(
            'Imported 1 account. There is no room left on this phone to keep the rest of this backup.'
        );
        const accounts = describeRestoreRun({
            importMessage: null,
            keptCount: 2,
            keptSaved: false,
            keptFull: true,
        });
        expect(accounts).toBe('There is no room left on this phone to keep 2 accounts for later.');
        expect(accounts).not.toMatch(/Tap Keep/);
    });

    it('keeps the action available while pending data remains, whatever is selected', () => {
        // Every key in the file is already on this device: nothing to select, data to keep.
        expect(
            restoreAction({
                selectedCount: 0,
                keptCount: 0,
                retrying: false,
                recoveryToKeep: true,
            })
        ).toEqual({ enabled: true, label: 'Keep the rest of this backup' });
        // The keys went in, the save failed: the run left nothing selected and no failures.
        expect(
            restoreAction({
                selectedCount: 0,
                keptCount: 0,
                retrying: false,
                recoveryToKeep: true,
            }).enabled
        ).toBe(true);
        // Keyless accounts keep their own label.
        expect(
            restoreAction({
                selectedCount: 0,
                keptCount: 2,
                retrying: false,
                recoveryToKeep: true,
            }).label
        ).toBe('Keep 2 accounts for later');
        // Nothing to import and nothing to keep.
        expect(
            restoreAction({
                selectedCount: 0,
                keptCount: 0,
                retrying: false,
                recoveryToKeep: false,
            })
        ).toEqual({ enabled: false, label: 'Import 0 accounts' });
    });
});

describe('describeRestoreRun: call data too large to keep', () => {
    it('says what was set aside — never that a paste would bring it back (it is over the same limit)', () => {
        expect(
            describeRestoreRun({
                importMessage: null,
                keptCount: 1,
                keptSaved: true,
                droppedTooLarge: 1,
            })
        ).toBe(
            'Kept 1 account for later. Call data for one operation is too large to keep on this phone.'
        );
        expect(
            describeRestoreRun({
                importMessage: null,
                keptCount: 1,
                keptSaved: true,
                droppedTooLarge: 3,
            })
        ).toBe(
            'Kept 1 account for later. Call data for 3 operations is too large to keep on this phone.'
        );
    });
});

describe('call data too large to keep', () => {
    it('is counted from the file, so a second restore of it says so again', () => {
        const record = (issue: string) => ({ issue }) as never;
        expect(
            droppedTooLargeIn({
                quarantine: [record('too-large'), record('bad-ss58'), record('too-large')],
            })
        ).toBe(2);
        expect(droppedTooLargeIn({ quarantine: [] })).toBe(0);
    });
});

describe('add to this phone, or replace it', () => {
    const here = [{ address: '5Grwva', source: 'imported' as const }];
    const choices = [choice(), choice({ id: 'acc-2', address: '5Other' })];
    const rows = {
        add: buildImportRows(choices, accountsRestoredOnto('add', here)),
        replace: buildImportRows(choices, accountsRestoredOnto('replace', here)),
    };

    it('checks the file against nothing once the phone is to be replaced', () => {
        expect(rows.replace.every(row => row.selectable)).toBe(true);
        expect(selectableIds(rows.add)).toEqual(['acc-2']);
    });

    it('selects what the phone already had on replace, and narrows back on add', () => {
        // Removed first, an account the phone had comes back only from the file.
        const replaced = selectionOnPhone(['acc-2'], 'replace', rows);
        expect([...replaced].sort()).toEqual(['acc-1', 'acc-2']);
        expect(selectionOnPhone(replaced, 'add', rows)).toEqual(['acc-2']);
    });

    it('says replacing on the action only when replacing', () => {
        const run = { selectedCount: 2, keptCount: 0, retrying: false };
        expect(restoreAction(run).label).toBe('Import 2 accounts');
        expect(restoreAction({ ...run, replacing: true }).label).toBe(
            'Replace and import 2 accounts'
        );
        expect(restoreAction({ ...run, selectedCount: 0, replacing: true })).toEqual(
            restoreAction({ ...run, selectedCount: 0 })
        );
    });

    it('asks only where the phone holds accounts, and never for a single account sent over', () => {
        expect(asksOnPhone({ accountTransfer: false, rowsHere: 0, devAccountsOn: 0 })).toBe(false);
        expect(asksOnPhone({ accountTransfer: false, rowsHere: 1, devAccountsOn: 0 })).toBe(true);
        expect(asksOnPhone({ accountTransfer: false, rowsHere: 0, devAccountsOn: 1 })).toBe(true);
        expect(asksOnPhone({ accountTransfer: true, rowsHere: 3, devAccountsOn: 1 })).toBe(false);
    });
});

describe('a kept account a restore can watch', () => {
    const blocked = (id: string, kind: BackupAccountChoice['kind'], address = `5${id}`) =>
        choice({
            id,
            kind,
            address,
            importable: false,
            blockedReason: `${kind} reason`,
        });
    const choices = [
        choice(),
        blocked('msig', 'multisig'),
        blocked('vault', 'qr_signer'),
        blocked('nano', 'ledger'),
        blocked('dev', 'dev'),
        blocked('lost', 'software'),
    ];
    // What `watchableInFile` offers (a dev account never); a key's row is never watched,
    // whatever the set says — the package never keeps a key.
    const watchable = new Set(['5msig', '5vault', '5nano', '5lost']);

    it('is added as watched, tickable but not ticked, and stays in the blocked group', () => {
        const rows = buildImportRows(choices, [], watchable);
        expect(rows.map(row => [row.id, row.addsAs, row.tickable, row.selectable])).toEqual([
            ['acc-1', 'key', true, true],
            ['msig', 'watch', true, false],
            ['vault', 'watch', true, false],
            ['nano', 'watch', true, false],
            ['dev', null, false, false],
            ['lost', null, false, false],
        ]);
        expect(selectableIds(rows)).toEqual(['acc-1']);
        expect(groupImportRows(rows).blocked.map(row => row.id)).toContain('msig');
    });

    it('is not offered where its definition would not survive, nor where it is already watched', () => {
        const rows = buildImportRows(
            choices,
            [{ address: '5vault', source: 'viewonly' }],
            new Set(['5msig'])
        );
        const by = (id: string) => rows.find(row => row.id === id)!;
        expect([by('nano').addsAs, by('nano').tickable]).toEqual([null, false]);
        expect(by('vault').tickable).toBe(false);
        expect(by('msig').tickable).toBe(true);
    });

    it('brings a kept account this phone watches back on Replace, as every account here', () => {
        const here = [{ address: '5msig', source: 'viewonly' as const }];
        const rows = {
            add: buildImportRows(choices, accountsRestoredOnto('add', here), watchable),
            replace: buildImportRows(choices, accountsRestoredOnto('replace', here), watchable),
        };
        expect(rows.add.find(row => row.id === 'msig')?.alreadyPresent).toBe(true);
        expect(selectionOnPhone(['acc-1'], 'replace', rows)).toEqual(['acc-1', 'msig']);
    });

    it('brings a USB-only Ledger this phone watches back on Replace, its reason kept on Add', () => {
        const here = [{ address: '5nano', source: 'viewonly' as const }];
        const rows = {
            add: buildImportRows(choices, accountsRestoredOnto('add', here), watchable),
            replace: buildImportRows(choices, accountsRestoredOnto('replace', here), watchable),
        };
        const nano = rows.add.find(row => row.id === 'nano')!;
        // On Add it is watched already: not tickable, and it keeps its own reason.
        expect(nano).toMatchObject({
            onPhone: true,
            tickable: false,
            blockedReason: 'ledger reason',
        });
        expect(selectionOnPhone(['acc-1'], 'replace', rows)).toEqual(['acc-1', 'nano']);
    });

    it('keeps a ticked watched row when the choice moves back to add', () => {
        const rows = {
            add: buildImportRows(choices, [], watchable),
            replace: buildImportRows(choices, [], watchable),
        };
        expect(selectionOnPhone(['acc-1', 'msig'], 'add', rows)).toEqual(['acc-1', 'msig']);
    });
});

describe('an account already here under another ss58 spelling', () => {
    // The same key: written with the Polkadot prefix on the phone, the generic one in the file.
    const { encodeAddress, decodeAddress } = jest.requireActual('@polkadot/util-crypto');
    const generic = '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    const polkadot = encodeAddress(decodeAddress(generic), 0);

    it('is already in the accounts, so a kept row is not offered to watch', () => {
        const [row] = buildImportRows(
            [
                choice({
                    kind: 'multisig',
                    address: generic,
                    importable: false,
                    blockedReason: 'reason',
                }),
            ],
            [{ address: polkadot, source: 'viewonly' }],
            new Set([generic])
        );
        expect(row).toMatchObject({
            alreadyPresent: true,
            tickable: false,
            blockedReason: 'Already in your accounts',
        });
    });
});
