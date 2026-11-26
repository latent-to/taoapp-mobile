/**
 * The extension's dApp permissions ride through this app untouched: kept from the latest file
 * that brought them, written back exactly as kept, never trusted when they are not a plain
 * object, and gone with the rest of the wallet on reset. A file of keyless accounts alone is a
 * file the extension's restore path reads.
 */

const mockStorage: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage[key] = value;
        }),
        removeItem: jest.fn(async (key: string) => {
            delete mockStorage[key];
        }),
        getAllKeys: jest.fn(async () => Object.keys(mockStorage)),
        multiRemove: jest.fn(async (keys: string[]) => {
            keys.forEach(key => delete mockStorage[key]);
        }),
    },
}));

jest.mock('@/src/lib/welcome-preference', () => ({
    welcomePreferenceRepository: { reset: jest.fn(async () => ({ ok: true })) },
}));

import { encodeAddress } from '@polkadot/util-crypto';
import {
    createWalletBackup,
    decryptWalletBackup,
    parseWalletBackupJson,
    recoveryFromBackup,
    serializeWalletBackup,
    type BackupVault,
    type WalletBackupEnvelope,
} from '@/src/lib/wallet-backup';
import { emptyRecoveryPackage, mergeRecoveryPackages } from '@/src/lib/wallet-recovery';
import {
    keepInRecoveryPackage,
    loadRecoveryPackage,
    WALLET_RECOVERY_KEY,
} from '@/src/lib/wallet-recovery-store';
import { hasRecoveryToKeep, restoreRunKeepsRecovery } from '@/src/lib/backup-import';
import { exportNoKeysLine } from '@/src/lib/backup-export';
import {
    finalizePendingWalletReset,
    stagePendingWalletReset,
} from '@/src/lib/wallet-reset-pending';

const addr = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const PASSWORD = 'Str0ng!pass';

const FIRST = {
    'https://dapp.one': {
        origin: 'https://dapp.one',
        accountIds: ['ext-1'],
        updatedAt: '2026-09-01T00:00:00.000Z',
    },
};
const SECOND = {
    'https://dapp.two': {
        origin: 'https://dapp.two',
        accountIds: ['ext-2'],
        updatedAt: '2026-09-02T00:00:00.000Z',
    },
};

const file = (permissions: unknown, accounts: unknown[] = []): BackupVault => ({
    version: 1,
    updatedAt: '',
    accounts: accounts as BackupVault['accounts'],
    ...(permissions === undefined ? {} : { permissions }),
});

const watched = (byte: number) => ({
    id: `w${byte}`,
    label: `Watched ${byte}`,
    address: addr(byte),
    signer: { kind: 'watch_only' },
});

/** The extension's own read: PBKDF2-SHA256 → AES-GCM → JSON (`decryptVault`). */
async function extensionPlaintext(envelope: WalletBackupEnvelope, password: string) {
    const key = await crypto.subtle.deriveKey(
        {
            name: 'PBKDF2',
            salt: Buffer.from(envelope.vault.kdf.salt, 'base64'),
            iterations: envelope.vault.kdf.iterations,
            hash: 'SHA-256',
        },
        await crypto.subtle.importKey('raw', Buffer.from(password, 'utf8'), 'PBKDF2', false, [
            'deriveKey',
        ]),
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
    );
    const plaintext = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: Buffer.from(envelope.vault.cipher.iv, 'base64') },
        key,
        Buffer.from(envelope.vault.ciphertext, 'base64')
    );
    return JSON.parse(Buffer.from(plaintext).toString('utf8'));
}

beforeEach(() => {
    for (const key of Object.keys(mockStorage)) delete mockStorage[key];
});

describe('reading permissions from a file', () => {
    it('keeps a plain object whole, as the file wrote it', () => {
        const pkg = recoveryFromBackup(file(FIRST));
        expect(pkg.permissions).toEqual(FIRST);
        expect(pkg.quarantine).toEqual([]);
    });

    it('keeps nothing and quarantines nothing when the file has none', () => {
        const pkg = recoveryFromBackup(file(undefined));
        expect(pkg).not.toHaveProperty('permissions');
        expect(pkg.quarantine).toEqual([]);
    });

    it.each([
        ['an array', [FIRST]],
        ['a string', 'all origins'],
        ['a number', 7],
        ['null', null],
    ])(
        'quarantines %s and never keeps it as permissions',
        async (_name, value) => {
            const pkg = recoveryFromBackup(file(value));
            expect(pkg).not.toHaveProperty('permissions');
            expect(pkg.quarantine).toEqual([
                {
                    source: 'backup',
                    genesis: null,
                    path: 'permissions',
                    issue: 'malformed',
                    raw: value,
                },
            ]);
            // Written back out, the quarantined value is never the file's permissions.
            const envelope = await createWalletBackup([], PASSWORD, { recovery: pkg });
            const vault = await extensionPlaintext(envelope, PASSWORD);
            expect(vault.permissions).toEqual({});
        },
        20_000
    );

    const entry = FIRST['https://dapp.one'];
    it.each([
        ['a null entry', { ...FIRST, 'https://x.example': null }],
        [
            'an entry without accountIds',
            { 'https://dapp.one': { ...entry, accountIds: undefined } },
        ],
        ['a non-string account id', { 'https://dapp.one': { ...entry, accountIds: [7] } }],
        ['an origin that differs from its key', { 'https://other.example': entry }],
        [
            'a non-canonical origin',
            { 'https://Dapp.one/': { ...entry, origin: 'https://Dapp.one/' } },
        ],
        [
            'a default port',
            { 'https://dapp.one:443': { ...entry, origin: 'https://dapp.one:443' } },
        ],
        [
            'an origin the URL parser rewrites',
            { 'https://0x7f000001': { ...entry, origin: 'https://0x7f000001' } },
        ],
        [
            'an upper-case host',
            { 'https://APP.example': { ...entry, origin: 'https://APP.example' } },
        ],
        ['a unicode host', { 'https://пример.com': { ...entry, origin: 'https://пример.com' } }],
        [
            'a scheme the extension refuses',
            { 'ftp://dapp.one': { ...entry, origin: 'ftp://dapp.one' } },
        ],
        ['a bad timestamp', { 'https://dapp.one': { ...entry, updatedAt: '2026-09-01' } }],
        ['a non-string app name', { 'https://dapp.one': { ...entry, appName: 3 } }],
    ])('quarantines the whole blob for %s and keeps the last good one', (_name, bad) => {
        const read = recoveryFromBackup(file(bad));
        expect(read).not.toHaveProperty('permissions');
        expect(read.quarantine.map(record => record.path)).toEqual(['permissions']);
        const kept = mergeRecoveryPackages(
            mergeRecoveryPackages(emptyRecoveryPackage(), recoveryFromBackup(file(SECOND))),
            read
        );
        expect(kept.permissions).toEqual(SECOND);
    });

    it('sets a site under an internationalized name aside on its own, and keeps the rest', () => {
        // Valid or not: no IDNA tables here to vouch for one (`xn--lsa` is a lone combining mark).
        const idn = 'https://xn--d1acufc.xn--p1ai';
        const bad = 'https://xn--lsa.com';
        const read = recoveryFromBackup(
            file({
                ...SECOND,
                [idn]: { ...entry, origin: idn },
                [bad]: { ...entry, origin: bad },
            })
        );
        expect(read.permissions).toEqual(SECOND);
        expect(read.quarantine.map(record => record.path).sort()).toEqual(
            [`permissions.${bad}`, `permissions.${idn}`].sort()
        );
    });

    it('accepts the origins the extension itself writes', () => {
        const origins = [
            'https://app.example',
            'http://localhost:3000',
            'wss://node.example:9944',
            'http://127.0.0.1:8080',
            'http://[::1]:3000',
            'https://app.example.',
        ];
        for (const origin of origins) {
            expect(new URL(origin).origin).toBe(origin);
            const pkg = recoveryFromBackup(file({ [origin]: { ...entry, origin } }));
            expect(pkg.quarantine).toEqual([]);
        }
    });

    it('does not make a run worth starting, but a run that goes ahead keeps them', () => {
        const pkg = recoveryFromBackup(file(FIRST));
        expect(hasRecoveryToKeep(pkg, {})).toBe(false);
        expect(restoreRunKeepsRecovery(pkg, {})).toBe(true);
        expect(restoreRunKeepsRecovery(recoveryFromBackup(file(undefined)), {})).toBe(false);
    });
});

describe('several imports', () => {
    it('lets the latest file win whole, with no deep merge', () => {
        const kept = mergeRecoveryPackages(
            mergeRecoveryPackages(emptyRecoveryPackage(), recoveryFromBackup(file(FIRST))),
            recoveryFromBackup(file(SECOND))
        );
        expect(kept.permissions).toEqual(SECOND);
        expect(kept.quarantine).toEqual([]);
    });

    it('lets an empty object win too: every site was revoked in the extension', () => {
        const kept = mergeRecoveryPackages(
            mergeRecoveryPackages(emptyRecoveryPackage(), recoveryFromBackup(file(FIRST))),
            recoveryFromBackup(file({}))
        );
        expect(kept.permissions).toEqual({});
    });

    it('never lets a file this app wrote replace kept ones, only fill an empty package', async () => {
        const phoneFile = async (permissions: unknown) => {
            const recovery = mergeRecoveryPackages(
                emptyRecoveryPackage(),
                recoveryFromBackup(file(permissions, [watched(6)]))
            );
            const envelope = await createWalletBackup([], PASSWORD, { recovery });
            return recoveryFromBackup(
                await decryptWalletBackup(
                    parseWalletBackupJson(serializeWalletBackup(envelope)),
                    PASSWORD
                )
            );
        };
        const base = mergeRecoveryPackages(emptyRecoveryPackage(), recoveryFromBackup(file(FIRST)));
        expect(mergeRecoveryPackages(base, await phoneFile(undefined)).permissions).toEqual(FIRST);
        expect(mergeRecoveryPackages(base, await phoneFile(SECOND)).permissions).toEqual(FIRST);
        const filled = mergeRecoveryPackages(emptyRecoveryPackage(), await phoneFile(SECOND));
        // A permission pointing at no account in the file was dropped when it was written, as
        // the extension prunes one whose accounts are removed. The field itself stays, so a
        // restore there still replaces its own permissions with the file's.
        expect(filled.permissions).toEqual({});
        expect(filled).not.toHaveProperty('permissionsCopied');
    }, 60_000);

    it('replaces the kept ones when every site in the file is set aside: it no longer grants them', () => {
        const idn = 'https://xn--d1acufc.xn--p1ai';
        const kept = mergeRecoveryPackages(
            mergeRecoveryPackages(emptyRecoveryPackage(), recoveryFromBackup(file(FIRST))),
            recoveryFromBackup(
                file({
                    [idn]: {
                        origin: idn,
                        accountIds: ['ext-1'],
                        updatedAt: '2026-09-03T00:00:00.000Z',
                    },
                })
            )
        );
        expect(kept.permissions).toEqual({});
        expect(kept.quarantine.map(record => record.path)).toEqual([`permissions.${idn}`]);
    });

    it('leaves the kept ones alone when the file brings none, or only bad ones', () => {
        const base = mergeRecoveryPackages(emptyRecoveryPackage(), recoveryFromBackup(file(FIRST)));
        expect(
            mergeRecoveryPackages(base, recoveryFromBackup(file(undefined))).permissions
        ).toEqual(FIRST);
        const afterBad = mergeRecoveryPackages(base, recoveryFromBackup(file('bad')));
        expect(afterBad.permissions).toEqual(FIRST);
        expect(afterBad.quarantine.map(record => record.path)).toEqual(['permissions']);
    });

    it('is kept by the store across restores', async () => {
        await keepInRecoveryPackage(recoveryFromBackup(file(FIRST, [watched(1)])));
        expect((await loadRecoveryPackage()).permissions).toEqual(FIRST);

        await keepInRecoveryPackage(recoveryFromBackup(file(SECOND)));
        expect((await loadRecoveryPackage()).permissions).toEqual(SECOND);

        // Restores that bring none keep the stored ones.
        await keepInRecoveryPackage(recoveryFromBackup(file(undefined, [watched(2)])));
        const kept = await loadRecoveryPackage();
        expect(kept.permissions).toEqual(SECOND);
        expect(Object.keys(kept.accounts)).toHaveLength(2);
    });
});

const grant = (ids: string[]) => ({
    'https://dapp.one': {
        origin: 'https://dapp.one',
        accountIds: ids,
        updatedAt: '2026-10-01T00:00:00.000Z',
        appName: 'Dapp',
    },
});

describe('writing permissions back', () => {
    it('writes them as kept when the ids are still the ones in the file', async () => {
        const recovery = mergeRecoveryPackages(
            emptyRecoveryPackage(),
            recoveryFromBackup(file(grant(['w3']), [watched(3)]))
        );
        const envelope = await createWalletBackup([], PASSWORD, { recovery });
        expect((await extensionPlaintext(envelope, PASSWORD)).permissions).toEqual(grant(['w3']));
        const reread = await decryptWalletBackup(
            parseWalletBackupJson(serializeWalletBackup(envelope)),
            PASSWORD
        );
        expect(reread.permissions).toEqual(grant(['w3']));
    }, 30_000);

    it('points a key imported here under a new id at that id, and drops ids with no account', async () => {
        const fileKey = {
            id: 'ext-key',
            label: 'Key',
            address: addr(9),
            signer: { kind: 'software', mnemonic: 'not read here' },
        };
        const recovery = recoveryFromBackup(file(grant(['ext-key', 'ext-gone']), [fileKey]));
        // The extension's own file never names the import's new id.
        const envelope = await createWalletBackup(
            [
                {
                    id: 'phone-uuid',
                    label: 'Key',
                    // Same account, another ss58 prefix: matched by its public key.
                    address: encodeAddress(new Uint8Array(32).fill(9), 0),
                    secret: 'secret',
                    cryptoType: 'sr25519',
                },
            ],
            PASSWORD,
            { recovery }
        );
        const vault = await extensionPlaintext(envelope, PASSWORD);
        expect(vault.permissions).toEqual(grant(['phone-uuid']));
        expect(vault.accounts.map((a: { id: string }) => a.id)).toEqual(['phone-uuid']);
        // The kept blob is never rewritten.
        expect(recovery.permissions).toEqual(grant(['ext-key', 'ext-gone']));
    }, 20_000);

    it('points an id from a re-import at the definition kept from the first one', async () => {
        const first = recoveryFromBackup(file(undefined, [watched(3)]));
        const again = recoveryFromBackup(
            file(grant(['other-id']), [{ ...watched(3), id: 'other-id' }])
        );
        const recovery = mergeRecoveryPackages(
            mergeRecoveryPackages(emptyRecoveryPackage(), first),
            again
        );
        expect(Object.values(recovery.accounts).map(def => def.id)).toEqual(['w3']);
        const envelope = await createWalletBackup([], PASSWORD, { recovery });
        expect((await extensionPlaintext(envelope, PASSWORD)).permissions).toEqual(grant(['w3']));
    }, 20_000);

    it.each([
        ['the first file', 1],
        ['the second file', 2],
    ])(
        'never resolves to another account when two kept definitions share an id (grant in %s)',
        async (_name, grantIn) => {
            // A keeps 'shared-id' from file 1; B arrives with 'shared-id' in file 2.
            const a = { ...watched(11), id: 'shared-id' };
            const b = { ...watched(12), id: 'shared-id' };
            const granted = grantIn === 1 ? a : b;
            const recovery = mergeRecoveryPackages(
                mergeRecoveryPackages(
                    emptyRecoveryPackage(),
                    recoveryFromBackup(file(grantIn === 1 ? grant(['shared-id']) : undefined, [a]))
                ),
                recoveryFromBackup(file(grantIn === 2 ? grant(['shared-id']) : undefined, [b]))
            );
            const envelope = await createWalletBackup([], PASSWORD, { recovery });
            const vault = await extensionPlaintext(envelope, PASSWORD);
            const ids = vault.accounts.map((x: { id: string }) => x.id);
            expect(new Set(ids).size).toBe(2);
            // The first keeps its id; the later one gets one of its own.
            expect(ids[0]).toBe('shared-id');
            const [id] = vault.permissions['https://dapp.one'].accountIds;
            expect(vault.permissions['https://dapp.one'].accountIds).toHaveLength(1);
            expect(vault.accounts.find((x: { id: string }) => x.id === id).address).toBe(
                granted.address
            );
        },
        20_000
    );

    it('gives a definition that collides with a key id an id of its own', async () => {
        const recovery = recoveryFromBackup(file(grant(['k']), [{ ...watched(13), id: 'k' }]));
        const envelope = await createWalletBackup(
            [{ id: 'k', label: 'Key', address: addr(14), secret: 's', cryptoType: 'sr25519' }],
            PASSWORD,
            { recovery }
        );
        const vault = await extensionPlaintext(envelope, PASSWORD);
        expect(vault.accounts[0].id).toBe('k');
        expect(vault.accounts[1].id).not.toBe('k');
        expect(vault.permissions['https://dapp.one'].accountIds).toEqual([vault.accounts[1].id]);
    }, 20_000);

    it('writes an empty object when nothing was ever kept', async () => {
        const recovery = recoveryFromBackup(file(undefined, [watched(4)]));
        const envelope = await createWalletBackup([], PASSWORD, { recovery });
        expect((await extensionPlaintext(envelope, PASSWORD)).permissions).toEqual({});
    }, 20_000);
});

describe('a file with keyless accounts only', () => {
    it('is a vault the extension restore path accepts', async () => {
        const recovery = recoveryFromBackup(file(grant(['w5']), [watched(5), watched(6)]));
        const envelope = await createWalletBackup([], PASSWORD, { recovery });
        const json = JSON.parse(serializeWalletBackup(envelope));
        // `restoreBackup`'s envelope checks.
        expect(json.format).toBe('taoapp-wallet-backup');
        expect(json.version).toBe(1);
        expect(json.accountCount).toBe(2);
        const vault = await extensionPlaintext(envelope, PASSWORD);
        // `assertVaultPlaintext`: version, updatedAt, accounts, settings.
        expect(vault.version).toBe(1);
        expect(typeof vault.updatedAt).toBe('string');
        expect(Array.isArray(vault.accounts)).toBe(true);
        expect(vault.settings.network.genesisHash).toMatch(/^0x2f0555cc/);
        expect(vault.accounts.map((a: { signer: { kind: string } }) => a.signer)).toEqual([
            { kind: 'watch_only' },
            { kind: 'watch_only' },
        ]);
        expect(vault.permissions).toEqual(grant(['w5']));
    }, 20_000);
});

describe('the export screen with no key here', () => {
    const ready = (accounts: unknown[]) => ({
        kind: 'ready' as const,
        recovery: recoveryFromBackup(file(undefined, accounts)),
        relations: {},
    });

    it('says what the file will carry, or that there is nothing', () => {
        // Kept accounts are the kept section's own rows now; the line covers data alone.
        expect(exportNoKeysLine(ready([]), { pending: true, records: false })).toBe(
            'No accounts here can be backed up. The file will carry pending data.'
        );
        expect(exportNoKeysLine(ready([]), { pending: false, records: false })).toBe(
            'No accounts here can be backed up.'
        );
    });

    it('never reads a failed or pending read as nothing', () => {
        const none = { pending: false, records: false };
        expect(exportNoKeysLine({ kind: 'loading' }, none)).toBeNull();
        expect(exportNoKeysLine({ kind: 'unreadable', relations: {} }, none)).toBeNull();
    });
});

it('is cleared with the recovery package by a wallet reset', async () => {
    await keepInRecoveryPackage(recoveryFromBackup(file(FIRST)));
    expect(mockStorage[WALLET_RECOVERY_KEY]).toContain('dapp.one');
    await stagePendingWalletReset();
    expect(await finalizePendingWalletReset()).toBe(true);
    expect(mockStorage[WALLET_RECOVERY_KEY]).toBeUndefined();
    expect(await loadRecoveryPackage()).toEqual(emptyRecoveryPackage());
});
