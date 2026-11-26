/**
 * The `.tawb` format is shared with the browser extension, so these tests check interchange,
 * not just self-consistency: the fixture was produced by WebCrypto exactly the way the
 * extension writes one, and the export path is verified by decrypting it with WebCrypto again.
 */

import * as fs from 'fs';
import * as path from 'path';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { createCipheriv, createHash, pbkdf2Sync, randomBytes } from 'crypto';
import { ed25519PairFromSeed, encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import {
    getBackupLedgerAccount,
    type BackupVault,
    type BackupVaultAccount,
    createWalletBackup,
    keptAccountCount,
    recoveryFromBackup,
    relationsFromBackup,
    decryptWalletBackup,
    getBackupAccountSecret,
    isAccountTransfer,
    listBackupAccounts,
    makeWalletBackupFilename,
    parseWalletBackupJson,
    RECOVERY_QUARANTINE_FIELD,
    serializeWalletBackup,
    WalletBackupError,
} from '@/src/lib/wallet-backup';
import { callHashOf, deriveMultisigAddress } from '@/src/lib/wallet-recovery';
import { LEDGER_APP_NAME } from '@/src/types/wallet';

const FIXTURE_PASSWORD = 'correct horse battery staple';
const MNEMONIC = 'bottom drive obey lake curtain smoke basket hold race lonely fit walk';

const fixtureJson = () =>
    fs.readFileSync(path.join(__dirname, 'fixtures', 'wallet-backup.tawb.json'), 'utf8');

describe('wallet backup envelope', () => {
    it('reads date, account count and hint before asking for a password', () => {
        const envelope = parseWalletBackupJson(fixtureJson());

        expect(envelope.createdAt).toBe('2026-08-20T10:00:00.000Z');
        expect(envelope.accountCount).toBe(3);
        expect(envelope.hint).toBe('test vault');
    });

    it.each([
        ['not json at all', 'Backup file is invalid.'],
        ['{"format":"other","version":1}', 'Unsupported backup format.'],
        ['{"format":"taoapp-wallet-backup","version":2}', 'Unsupported backup version.'],
    ])('rejects %s', (json, message) => {
        expect(() => parseWalletBackupJson(json)).toThrow(message);
    });

    it('refuses a KDF cost outside the safe range', () => {
        const envelope = JSON.parse(fixtureJson());
        envelope.vault.kdf.iterations = 100;
        expect(() => parseWalletBackupJson(JSON.stringify(envelope))).toThrow(
            'Backup file is invalid.'
        );
    });

    it('names the file by its creation date', () => {
        expect(makeWalletBackupFilename('2026-08-20T10:00:00.000Z')).toBe(
            'taoapp-wallet-backup-2026-08-20.tawb'
        );
    });
});

describe('decrypting an extension backup', () => {
    it('opens a vault written by the extension', async () => {
        const vault = await decryptWalletBackup(
            parseWalletBackupJson(fixtureJson()),
            FIXTURE_PASSWORD
        );

        expect(vault.accounts).toHaveLength(3);
        expect(getBackupAccountSecret(vault, 'acc-1')).toEqual({
            secret: MNEMONIC,
            cryptoType: 'sr25519',
        });
    });

    it('reports a wrong password as a password failure, not a broken file', async () => {
        const envelope = parseWalletBackupJson(fixtureJson());

        await expect(decryptWalletBackup(envelope, 'wrong')).rejects.toMatchObject({
            isPasswordError: true,
        });
        await expect(decryptWalletBackup(envelope, '')).rejects.toBeInstanceOf(WalletBackupError);
    });

    it.each([
        ['a ciphertext shorter than its tag', { ciphertext: 'AAAA' }],
        ['a nonce shorter than AES-GCM accepts', { iv: 'AAAA' }],
        ['a field that is not base64', { ciphertext: '***' }],
    ])('calls %s a broken file, never a wrong password', async (_label, patch) => {
        const raw = JSON.parse(fixtureJson());
        if ('ciphertext' in patch) raw.vault.ciphertext = patch.ciphertext;
        if ('iv' in patch) raw.vault.cipher.iv = patch.iv;
        const envelope = parseWalletBackupJson(JSON.stringify(raw));

        await expect(decryptWalletBackup(envelope, FIXTURE_PASSWORD)).rejects.toMatchObject({
            message: 'Backup file is invalid.',
            isPasswordError: false,
        });
    });

    it('lists an entry whose secret is not text as blocked instead of failing', async () => {
        const vault = await decryptWalletBackup(
            parseWalletBackupJson(fixtureJson()),
            FIXTURE_PASSWORD
        );
        (vault.accounts[0].signer as { mnemonic?: unknown }).mnemonic = 42;
        (vault.accounts as unknown[]).push(null);

        const choices = listBackupAccounts(vault);
        expect(choices[0]).toMatchObject({ importable: false });
        expect(choices).toHaveLength(3);
        expect(getBackupAccountSecret(vault, 'acc-1')).toBeNull();
        expect(getBackupAccountSecret(vault, 'missing')).toBeNull();
    });

    it('carries the curve the backup recorded rather than assuming one', async () => {
        const envelope = parseWalletBackupJson(fixtureJson());
        const vault = await decryptWalletBackup(envelope, FIXTURE_PASSWORD);
        vault.accounts[0].cryptoType = 'ed25519';

        expect(getBackupAccountSecret(vault, 'acc-1')?.cryptoType).toBe('ed25519');
        delete vault.accounts[0].cryptoType;
        expect(getBackupAccountSecret(vault, 'acc-1')?.cryptoType).toBe('sr25519');
    });

    it('lists every account, takes watched ones, and blocks a Ledger it cannot read', async () => {
        const vault = await decryptWalletBackup(
            parseWalletBackupJson(fixtureJson()),
            FIXTURE_PASSWORD
        );
        const choices = listBackupAccounts(vault);

        expect(choices.map(choice => [choice.label, choice.kind, choice.importable])).toEqual([
            ['Main', 'software', true],
            ['Cold', 'ledger', false],
            ['Watching', 'watch_only', true],
        ]);
        // The fixture's Ledger entry carries no public key, so there is nothing to describe.
        expect(choices[1].blockedReason).toBe(
            'Ledger record is incomplete or does not match its address'
        );
        expect(choices[2].note).toMatch(/Watch-only/);
        expect(getBackupAccountSecret(vault, 'acc-2')).toBeNull();
    });
});

describe('Ledger accounts from an extension backup', () => {
    const seed = new Uint8Array(32).fill(7);
    const publicKey = ed25519PairFromSeed(seed).publicKey;
    const address = encodeAddress(publicKey, 42);

    /** The account a Ledger entry becomes here, read the way a restore reads it. */
    const descriptorOf = (account: BackupVaultAccount) =>
        getBackupLedgerAccount(
            { version: 1, updatedAt: '', accounts: [account] } as BackupVault,
            account.id
        )?.descriptor ?? null;

    /** A Ledger entry the way the extension writes one (`LedgerSigner` in its vault). */
    const entry = (signer: Partial<BackupVaultAccount['signer']> = {}, over = {}) =>
        ({
            id: 'ledger-1',
            label: 'Cold',
            address,
            cryptoType: 'ed25519',
            signer: {
                kind: 'ledger',
                publicKeyHex: u8aToHex(publicKey),
                derivationPath: "m/44'/354'/2'/0'/5'",
                ledgerAccountIndex: 2,
                ledgerAddressOffset: 5,
                ledgerDeviceName: 'Nano X',
                ...signer,
            },
            ...over,
        }) as BackupVaultAccount;

    it('describes the account the way this app stores a Ledger', () => {
        expect(descriptorOf(entry())).toEqual({
            version: 1,
            protocol: 'generic',
            app: 'Polkadot',
            cryptoType: 'ed25519',
            ss58Prefix: 42,
            publicKey: u8aToHex(publicKey),
            derivationPath: "m/44'/354'/2'/0'/5'",
            accountIndex: 2,
            addressOffset: 5,
            deviceName: 'Nano X',
            deviceModel: 'nanoX',
            deviceModelName: 'Ledger Nano X',
        });
    });

    it('takes a key written without its 0x', () => {
        expect(descriptorOf(entry({ publicKeyHex: u8aToHex(publicKey).slice(2) }))?.publicKey).toBe(
            u8aToHex(publicKey)
        );
    });

    it('offers it with the way to connect it, under the name the backup gave it', () => {
        const vault = { version: 1, updatedAt: '', accounts: [entry()] } as BackupVault;
        expect(listBackupAccounts(vault)[0]).toMatchObject({
            importable: true,
            name: 'Cold',
            note: 'Ledger Nano X — connect it in Accounts to sign',
        });
        expect(getBackupLedgerAccount(vault, 'ledger-1')?.descriptor.accountIndex).toBe(2);
    });

    it.each(['Nano S Plus', 'Nano S'])('does not offer a %s: it has no Bluetooth', name => {
        const vault = {
            version: 1,
            updatedAt: '',
            accounts: [entry({ ledgerDeviceName: name })],
        } as BackupVault;
        expect(listBackupAccounts(vault)[0]).toMatchObject({
            importable: false,
            blockedReason: expect.stringMatching(/has no Bluetooth — cannot sign on this phone$/),
            note: null,
        });
    });

    it('leaves an account the backup did not name for this app to name', () => {
        const vault = {
            version: 1,
            updatedAt: '',
            accounts: [entry({}, { label: '  ' })],
        } as BackupVault;
        const [row] = listBackupAccounts(vault);
        expect(row.name).toBeUndefined();
        expect(row.label).toMatch(/…/);
    });

    it('takes a key written with an uppercase 0X', () => {
        const hex = u8aToHex(publicKey).slice(2);
        expect(descriptorOf(entry({ publicKeyHex: `0X${hex}` }))?.publicKey).toBe(`0x${hex}`);
    });

    it.each([
        [
            'a path that disagrees with its indices',
            entry({ derivationPath: "m/44'/354'/0'/0'/0'" }),
        ],
        ['a key that is not the address', entry({ publicKeyHex: '0x' + '11'.repeat(32) })],
        ['a key that is not hex', entry({ publicKeyHex: 'not a key' })],
        ['an sr25519 account', entry({}, { cryptoType: 'sr25519' })],
        ['missing indices', entry({ ledgerAccountIndex: undefined })],
    ])('refuses %s', (_label, account) => {
        expect(descriptorOf(account)).toBeNull();
        const vault = { version: 1, updatedAt: '', accounts: [account] } as BackupVault;
        expect(listBackupAccounts(vault)[0]).toMatchObject({
            importable: false,
            blockedReason: 'Ledger record is incomplete or does not match its address',
        });
    });

    it('names no model it does not know, and still offers the account', () => {
        const descriptor = descriptorOf(entry({ ledgerDeviceName: 'Ledger Device' }));
        expect(descriptor).not.toBeNull();
        expect(descriptor).not.toHaveProperty('deviceModel');
    });
});

describe('writing a backup', () => {
    const account = {
        id: 'wallet-1',
        label: 'Phone',
        address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        secret: MNEMONIC,
        cryptoType: 'sr25519' as const,
    };

    it('round-trips through its own reader', async () => {
        const envelope = await createWalletBackup([account], 'hunter2 hunter2', { hint: 'phone' });
        const reparsed = parseWalletBackupJson(serializeWalletBackup(envelope));
        const vault = await decryptWalletBackup(reparsed, 'hunter2 hunter2');

        expect(reparsed.accountCount).toBe(1);
        expect(reparsed.hint).toBe('phone');
        expect(getBackupAccountSecret(vault, 'wallet-1')?.secret).toBe(MNEMONIC);
    });

    it('produces a vault the extension can decrypt and validate', async () => {
        const envelope = await createWalletBackup([account], 'hunter2 hunter2');

        // The extension's own path: PBKDF2-SHA256 → AES-GCM → assertVaultPlaintext.
        const key = await crypto.subtle.deriveKey(
            {
                name: 'PBKDF2',
                salt: Buffer.from(envelope.vault.kdf.salt, 'base64'),
                iterations: envelope.vault.kdf.iterations,
                hash: 'SHA-256',
            },
            await crypto.subtle.importKey(
                'raw',
                Buffer.from('hunter2 hunter2', 'utf8'),
                'PBKDF2',
                false,
                ['deriveKey']
            ),
            { name: 'AES-GCM', length: 256 },
            false,
            ['decrypt']
        );
        const plaintext = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: Buffer.from(envelope.vault.cipher.iv, 'base64') },
            key,
            Buffer.from(envelope.vault.ciphertext, 'base64')
        );
        const vault = JSON.parse(Buffer.from(plaintext).toString('utf8'));

        expect(vault.version).toBe(1);
        expect(typeof vault.updatedAt).toBe('string');
        expect(vault.settings.network.genesisHash).toMatch(/^0x2f0555cc/);
        expect(vault.accounts[0].signer).toEqual({ kind: 'software', mnemonic: MNEMONIC });
        expect(vault.accounts[0].cryptoType).toBe('sr25519');
    }, 20_000);

    it('carries a hex secret through the file unchanged', async () => {
        const hexSeed = `0x${'8c'.repeat(32)}`;
        const envelope = await createWalletBackup(
            [{ ...account, id: 'wallet-hex', secret: hexSeed }],
            'hunter2 hunter2'
        );
        const vault = await decryptWalletBackup(envelope, 'hunter2 hunter2');

        expect(getBackupAccountSecret(vault, 'wallet-hex')?.secret).toBe(hexSeed);
        expect(listBackupAccounts(vault)[0].importable).toBe(true);
    }, 20_000);

    it('refuses an empty selection or a missing password', async () => {
        await expect(createWalletBackup([], 'hunter2 hunter2')).rejects.toThrow(
            'Select at least one account'
        );
        await expect(createWalletBackup([account], '')).rejects.toMatchObject({
            isPasswordError: true,
        });
    });
});

describe('proxy records and other networks in a file', () => {
    const finney = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
    const testnet = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
    const other = `0x${'ab'.repeat(32)}`;
    const real = encodeAddress(new Uint8Array(32).fill(1), 42);
    const delegate = encodeAddress(new Uint8Array(32).fill(2), 42);
    const foreign = encodeAddress(new Uint8Array(32).fill(7), 0);
    const tuple = { realAddress: real, delegateAddress: delegate, proxyType: 'Any', delay: 0 };
    // The extension's rows as it writes them: a random id, a pure's row beside a proxy's of one
    // relation, a real not on this phone, an address that does not read.
    const rows = [
        { id: 'proxy_8f2c', kind: 'proxy', ...tuple, createdAt: 'x', realPaysFee: false },
        { id: 'chain-pure:1', kind: 'pure_proxy', ...tuple, createdAt: 'x', realPaysFee: false },
        { id: 'proxy_f', kind: 'proxy', ...tuple, realAddress: foreign, realPaysFee: true },
        { id: 'proxy_bad', kind: 'proxy', ...tuple, delegateAddress: 'not an address' },
    ];
    const vault = (networkData: Record<string, unknown>) => ({
        version: 1 as const,
        updatedAt: '2026-10-29T00:00:00.000Z',
        accounts: [],
        networkData,
    });
    const account = {
        id: 'wallet-1',
        label: 'Phone',
        address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        secret: MNEMONIC,
        cryptoType: 'sr25519' as const,
    };

    it('writes every row back as the extension wrote it', async () => {
        const relations = relationsFromBackup(vault({ [finney]: { proxyRelationships: rows } }));
        expect(relations).toEqual({ [finney]: rows });
        const envelope = await createWalletBackup([account], 'hunter2 hunter2', { relations });
        const written = await decryptWalletBackup(envelope, 'hunter2 hunter2');
        expect(
            (written.networkData as Record<string, { proxyRelationships: unknown[] }>)[finney]
                .proxyRelationships
        ).toEqual(rows);
    });

    it('makes a file of proxy records alone', async () => {
        const envelope = await createWalletBackup([], 'hunter2 hunter2', {
            relations: { [testnet]: rows },
        });
        expect(envelope.accountCount).toBe(0);
    });

    it('leaves another chain’s data, records and quarantine out, both ways', async () => {
        const file = vault({
            [finney]: { pendingOperations: [{ id: 'op', kind: 'transfer' }] },
            [other]: {
                proxyRelationships: rows,
                pendingOperations: [{ id: 'op2', kind: 'transfer' }],
                multisigCallDataCache: { nonsense: 1 },
            },
        });
        const recovery = recoveryFromBackup(file);
        expect(Object.keys(recovery.networks)).toEqual([finney]);
        expect(recovery.quarantine).toEqual([]);
        expect(relationsFromBackup(file)).toEqual({});
        const kept = {
            ...recovery,
            networks: { ...recovery.networks, [other]: recovery.networks[finney] },
            quarantine: [
                {
                    source: 'backup' as const,
                    genesis: other,
                    path: 'x',
                    issue: 'malformed' as const,
                    raw: 1,
                },
            ],
        };
        const envelope = await createWalletBackup([account], 'hunter2 hunter2', {
            recovery: kept,
            relations: { [other]: rows },
        });
        const written = await decryptWalletBackup(envelope, 'hunter2 hunter2');
        expect(Object.keys(written.networkData as object)).toEqual([finney]);
        expect(JSON.stringify(written)).not.toContain(other.slice(2));
    });

    it('opens a file whatever spaces surround its password', async () => {
        const envelope = await createWalletBackup([account], ' hunter2 hunter2 ');
        await expect(decryptWalletBackup(envelope, 'hunter2 hunter2')).resolves.toBeTruthy();
        const plain = await createWalletBackup([account], 'hunter2 hunter2');
        await expect(decryptWalletBackup(plain, '  hunter2 hunter2')).resolves.toBeTruthy();
        await expect(createWalletBackup([account], '   ')).rejects.toBeInstanceOf(
            WalletBackupError
        );
    });
});

describe('a single account from the extension', () => {
    // Shared with the extension, which seals the same account to these exact bytes
    // (scripts/account-transfer-vector.mjs, an independent Node oracle). Both pin the SHA-256.
    const VECTOR_SHA256 = '05566d1ba37de8c11df39ca07a019783cd90dd862f21debb373faadbd9789617';
    const vectorText = fs.readFileSync(
        path.join(__dirname, 'fixtures', 'account-transfer-vector.json')
    );
    const vector = JSON.parse(vectorText.toString('utf8'));
    const envelopeJson = (patch: Record<string, unknown> = {}) =>
        JSON.stringify({ ...vector.envelope, ...patch });

    /** An account-transfer envelope around any plaintext, sealed the way the extension seals. */
    const sealed = (plaintext: unknown, code: string) => {
        const salt = randomBytes(16);
        const iv = randomBytes(12);
        const key = pbkdf2Sync(Buffer.from(code), salt, 10_000, 32, 'sha256');
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        const body = Buffer.concat([
            cipher.update(Buffer.from(JSON.stringify(plaintext))),
            cipher.final(),
            cipher.getAuthTag(),
        ]);
        return envelopeJson({
            vault: {
                ...vector.envelope.vault,
                kdf: {
                    ...vector.envelope.vault.kdf,
                    iterations: 10_000,
                    salt: salt.toString('base64'),
                },
                cipher: { algorithm: 'AES-GCM', iv: iv.toString('base64') },
                ciphertext: body.toString('base64'),
            },
        });
    };

    it('is the vector the extension seals', () => {
        expect(createHash('sha256').update(vectorText).digest('hex')).toBe(VECTOR_SHA256);
    });

    it('opens with the confirmation code into its one account and its key', async () => {
        const envelope = parseWalletBackupJson(envelopeJson());
        expect(isAccountTransfer(envelope)).toBe(true);
        expect(envelope.accountCount).toBe(1);

        const vault = await decryptWalletBackup(envelope, vector.code);
        const [choice] = listBackupAccounts(vault);
        expect(choice).toMatchObject({
            address: vector.account.address,
            name: vector.account.label,
            kind: 'software',
            importable: true,
        });
        expect(getBackupAccountSecret(vault, choice.id)?.secret).toBe(MNEMONIC);
    });

    it('treats a wrong code as a wrong password, not a broken transfer', async () => {
        const envelope = parseWalletBackupJson(envelopeJson());
        await expect(decryptWalletBackup(envelope, '4821093755126605')).rejects.toMatchObject({
            isPasswordError: true,
        });
    });

    it('carries no hint, and announces exactly one account', () => {
        expect(parseWalletBackupJson(envelopeJson({ hint: 'my code' })).hint).toBeUndefined();
        expect(() => parseWalletBackupJson(envelopeJson({ accountCount: 2 }))).toThrow(
            'Backup file is invalid.'
        );
    });

    it('refuses a transfer that opens to anything but one account', async () => {
        const account = {
            id: 'a',
            label: 'A',
            address: vector.account.address,
            signer: { kind: 'watch_only' },
        };
        for (const accounts of [[], [account, { ...account, id: 'b' }]]) {
            const envelope = parseWalletBackupJson(
                sealed({ version: 1, accounts }, '1234567890123456')
            );
            await expect(decryptWalletBackup(envelope, '1234567890123456')).rejects.toThrow(
                'Backup contents are unreadable.'
            );
        }
    });
});

describe('carrying accounts this app cannot use yet', () => {
    const addr = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
    const signatories = [addr(1), addr(2), addr(3)];
    const multisig = deriveMultisigAddress(signatories, 2);
    const genesis = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
    const call = '0x05030004';
    const pureAddress = '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm';
    const software = {
        id: 'wallet-1',
        label: 'Phone',
        address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        secret: MNEMONIC,
        cryptoType: 'sr25519' as const,
    };
    const extensionVault = {
        version: 1 as const,
        updatedAt: '2026-08-20T10:00:00.000Z',
        accounts: [
            {
                id: 's',
                label: 'Spare',
                address: addr(9),
                signer: { kind: 'software' as const, mnemonic: 'declined words' },
            },
            {
                id: 'm',
                label: 'Vault',
                address: multisig,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: 'multisig' as const, signatories, threshold: 2 },
            },
            {
                id: 'p',
                label: 'Pure',
                address: pureAddress,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: 'pure_proxy' as const },
            },
            {
                id: 'd',
                label: 'Dev',
                address: addr(7),
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: 'dev' as const, name: 'alice' },
            },
        ],
        networkData: {
            [genesis]: {
                proxyRelationships: [{ id: 'rel-1', kind: 'proxy' }],
                pendingAnnouncements: [],
                pendingOperations: [],
                pureProxyMetas: [
                    {
                        address: pureAddress,
                        spawner: '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
                        proxyType: 'Any',
                        spawnerIndex: 0,
                        creationHeight: 6759482,
                        creationExtrinsicIndex: 6,
                    },
                ],
                multisigCallDataCache: { [`${multisig}:${callHashOf(call)}`]: call },
            },
        },
    };

    const decryptAsExtension = async (envelope: Awaited<ReturnType<typeof createWalletBackup>>) => {
        const key = await crypto.subtle.deriveKey(
            {
                name: 'PBKDF2',
                salt: Buffer.from(envelope.vault.kdf.salt, 'base64'),
                iterations: envelope.vault.kdf.iterations,
                hash: 'SHA-256',
            },
            await crypto.subtle.importKey(
                'raw',
                Buffer.from('hunter2 hunter2', 'utf8'),
                'PBKDF2',
                false,
                ['deriveKey']
            ),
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
    };

    const ledgerKey = new Uint8Array(32).fill(4);
    const ledgerEntry = {
        id: 'l',
        label: 'Nano',
        address: addr(4),
        createdAt: '2026-01-01T00:00:00.000Z',
        signer: {
            kind: 'ledger' as const,
            publicKeyHex: `0x${Buffer.from(ledgerKey).toString('hex')}`,
            derivationPath: "m/44'/354'/0'/0'/0'",
            ledgerAccountIndex: 0,
            ledgerAddressOffset: 0,
        },
    };
    const withLedger = { ...extensionVault, accounts: [...extensionVault.accounts, ledgerEntry] };
    const fileAddresses = async (envelope: Awaited<ReturnType<typeof createWalletBackup>>) =>
        ((await decryptAsExtension(envelope)).accounts as { address: string }[]).map(
            account => account.address
        );

    it('counts the accounts a restore keeps for later', () => {
        expect(keptAccountCount(extensionVault, [])).toBe(3);
        expect(keptAccountCount(withLedger, [])).toBe(4);
        // A Ledger row selected, or already here, goes into the list instead.
        expect(keptAccountCount(withLedger, ['l'])).toBe(3);
        // Selecting a key never changes the count: a key is never kept.
        expect(keptAccountCount(withLedger, ['s', 'm'])).toBe(4);
        // A multisig and a pure proxy the run listed are accounts now, not kept for later.
        expect(keptAccountCount(withLedger, [], [multisig])).toBe(3);
        expect(keptAccountCount(withLedger, ['l'], [multisig, pureAddress])).toBe(1);
        expect(keptAccountCount(withLedger, [], ['not an address'])).toBe(4);
    });

    it('carries a kept Ledger only while no Ledger account here holds its address', async () => {
        const recovery = recoveryFromBackup(withLedger);
        const carried = await createWalletBackup([], 'hunter2 hunter2', { recovery });
        expect(await fileAddresses(carried)).toContain(addr(4));

        // Here and left out of the selection: it stays out, never replaced by the kept copy.
        const declined = await createWalletBackup([software], 'hunter2 hunter2', {
            recovery,
            ledgerAddresses: [addr(4)],
        });
        expect(await fileAddresses(declined)).not.toContain(addr(4));

        // Here and selected: written once, as this phone holds it.
        const own = await createWalletBackup(
            [
                {
                    kind: 'ledger',
                    id: 'phone-ledger',
                    label: 'Phone Nano',
                    address: addr(4),
                    ledger: {
                        version: 1,
                        protocol: 'generic',
                        app: LEDGER_APP_NAME,
                        cryptoType: 'ed25519',
                        ss58Prefix: 42,
                        publicKey: ledgerEntry.signer.publicKeyHex,
                        derivationPath: ledgerEntry.signer.derivationPath,
                        accountIndex: 0,
                        addressOffset: 0,
                    },
                },
            ],
            'hunter2 hunter2',
            { recovery, ledgerAddresses: [addr(4)] }
        );
        const vault = await decryptAsExtension(own);
        const ledgers = (vault.accounts as { address: string; label: string }[]).filter(
            account => account.address === addr(4)
        );
        expect(ledgers).toEqual([expect.objectContaining({ label: 'Phone Nano' })]);
    }, 60_000);

    it('round-trips multisig, pure meta and call data into a file the extension restores', async () => {
        const recovery = recoveryFromBackup(extensionVault);
        // The proxy records travel beside the package, read apart and written back as they came.
        const relations = relationsFromBackup(extensionVault);
        const envelope = await createWalletBackup([software], 'hunter2 hunter2', {
            recovery,
            relations,
        });
        const restored = await decryptAsExtension(envelope);

        // The extension's assertVaultPlaintext (domain/crypto.ts:184-191).
        expect(restored.version).toBe(1);
        expect(typeof restored.updatedAt).toBe('string');
        expect(Array.isArray(restored.accounts)).toBe(true);
        expect(typeof restored.settings).toBe('object');

        // What vault-manager.ts:291-315 reads without a guard must be there.
        const nd = restored.networkData[genesis];
        expect(nd.pureProxyMetas.map((meta: { address: string }) => meta.address)).toEqual([
            pureAddress,
        ]);
        expect(nd.proxyRelationships.filter(() => true)).toEqual([{ id: 'rel-1', kind: 'proxy' }]);
        expect(nd.multisigCallDataCache[`${multisig}:${callHashOf(call)}`]).toBe(call);

        expect(
            restored.accounts.map((account: { signer: { kind: string } }) => account.signer.kind)
        ).toEqual(['software', 'multisig', 'pure_proxy']);
        expect(envelope.accountCount).toBe(3);
    }, 20_000);

    it('never writes the secret of an account the user did not import', async () => {
        const recovery = recoveryFromBackup(extensionVault);
        const restored = await decryptAsExtension(
            await createWalletBackup([software], 'hunter2 hunter2', { recovery })
        );
        expect(JSON.stringify(restored)).not.toContain('declined words');
        expect(JSON.stringify(recovery)).not.toContain('declined words');
    }, 20_000);

    it('carries quarantine through backup → restore as quarantine, never promoted', async () => {
        const broken = {
            id: 'q',
            label: 'Odd multisig',
            address: addr(4),
            signer: { kind: 'multisig' as const, signatories, threshold: 2 },
        };
        const first = recoveryFromBackup({
            ...extensionVault,
            accounts: [...extensionVault.accounts, broken],
        });
        expect(first.quarantine.map(record => record.issue)).toEqual(['multisig-address-mismatch']);

        const envelope = await createWalletBackup([software], 'hunter2 hunter2', {
            recovery: first,
        });
        const plaintext = await decryptAsExtension(envelope);
        // Its own top-level field: not an account, not network data, and the extension's
        // assertVaultPlaintext still reads the vault (version, updatedAt, accounts, settings).
        expect(plaintext[RECOVERY_QUARANTINE_FIELD]).toEqual(first.quarantine);
        expect(
            plaintext.accounts.map((account: { address: string }) => account.address)
        ).not.toContain(addr(4));
        expect(JSON.stringify(plaintext.networkData)).not.toContain(addr(4));

        const second = recoveryFromBackup(
            await decryptWalletBackup(
                parseWalletBackupJson(serializeWalletBackup(envelope)),
                'hunter2 hunter2'
            )
        );
        expect(second.quarantine).toEqual(first.quarantine);
        expect(second.accounts[addr(4)]).toBeUndefined();
        // The accepted definitions travel as they were (the dev account stays behind).
        expect(Object.keys(second.accounts).sort()).toEqual(
            Object.keys(first.accounts)
                .filter(address => address !== addr(7))
                .sort()
        );
    }, 30_000);

    it('quarantines a carried quarantine entry that does not read as a record', () => {
        const pkg = recoveryFromBackup({
            ...extensionVault,
            quarantine: [
                { source: 'backup', genesis: null, path: 'accounts[0]', issue: 'invented' },
                'loose',
            ],
        });
        expect(pkg.quarantine.map(record => [record.path, record.issue, record.raw])).toEqual([
            [
                'taoappRecoveryQuarantine[0]',
                'malformed',
                { source: 'backup', genesis: null, path: 'accounts[0]', issue: 'invented' },
            ],
            ['taoappRecoveryQuarantine[1]', 'malformed', 'loose'],
        ]);
    });

    describe('never keeps a secret in quarantine', () => {
        const phrase = 'bottom drive obey lake curtain smoke';
        const noSecret = (pkg: { quarantine: unknown }) => {
            const text = JSON.stringify(pkg.quarantine);
            expect(text).not.toContain(phrase);
            expect(text).not.toMatch(/mnemonic|seedPhrase|privateKey|"seed"|"secret"/i);
        };

        it('scrubs a carried record whose raw holds a software signer', () => {
            const pkg = recoveryFromBackup({
                ...extensionVault,
                quarantine: [
                    {
                        source: 'backup',
                        genesis: null,
                        path: 'accounts[0]',
                        issue: 'malformed',
                        raw: {
                            address: addr(5),
                            label: 'Leaky',
                            signer: { kind: 'software', mnemonic: phrase },
                        },
                    },
                    {
                        source: 'backup',
                        genesis,
                        path: 'networkData',
                        issue: 'blob-rejected',
                        raw: { nested: [{ seed: phrase, privateKey: phrase, keep: 1 }] },
                    },
                ],
            });
            noSecret(pkg);
            expect(pkg.quarantine.map(record => record.raw)).toEqual([
                { address: addr(5), label: 'Leaky', kind: 'software' },
                { nested: [{ keep: 1 }] },
            ]);
        });

        it('scrubs a carried entry that is quarantined whole as malformed', () => {
            const pkg = recoveryFromBackup({
                ...extensionVault,
                quarantine: [
                    {
                        path: 'accounts[0]',
                        issue: 'invented',
                        raw: { signer: { kind: 'software', mnemonic: phrase }, seedPhrase: phrase },
                    },
                ],
            });
            noSecret(pkg);
            expect(pkg.quarantine[0]).toMatchObject({
                path: 'taoappRecoveryQuarantine[0]',
                raw: {
                    path: 'accounts[0]',
                    issue: 'invented',
                    raw: { signer: { kind: 'software' } },
                },
            });
        });

        it('keeps only string identity for an account entry, whatever hides in it', () => {
            const pkg = recoveryFromBackup({
                ...extensionVault,
                quarantine: [
                    {
                        source: 'backup',
                        genesis: null,
                        path: 'accounts[0]',
                        issue: 'malformed',
                        raw: {
                            address: { seed: phrase, value: addr(5) },
                            label: { seed: phrase, words: [phrase] },
                            signer: { kind: 'software', mnemonic: phrase },
                        },
                    },
                ],
            });
            expect(JSON.stringify(pkg.quarantine)).not.toContain(phrase);
            expect(pkg.quarantine[0].raw).toEqual({ kind: 'software' });

            const own = recoveryFromBackup({
                ...extensionVault,
                accounts: [
                    {
                        id: 'z',
                        label: { seed: phrase },
                        address: { mnemonic: phrase },
                        signer: phrase,
                    },
                ] as unknown as BackupVaultAccount[],
            });
            expect(JSON.stringify(own.quarantine)).not.toContain(phrase);
            expect(own.quarantine[0]).toMatchObject({ path: 'accounts[0]', raw: {} });
        });

        it('scrubs what the validator itself quarantines', () => {
            const pkg = recoveryFromBackup({
                ...extensionVault,
                // A hostile file: fields no account type declares.
                accounts: [
                    {
                        id: 'x',
                        label: 'Bad multisig',
                        // Not the address its signatories derive: quarantined with its definition.
                        address: addr(4),
                        secret: phrase,
                        signer: { kind: 'multisig', signatories, threshold: 2, seed: phrase },
                    },
                    {
                        id: 'y',
                        label: 'Ledger',
                        address: addr(6),
                        signer: { kind: 'ledger', accountIndex: 0, privateKey: phrase },
                    },
                ] as unknown as BackupVaultAccount[],
            });
            expect(pkg.quarantine.length).toBeGreaterThan(0);
            noSecret(pkg);
            // A keyless definition keeps what makes it recoverable.
            expect(pkg.quarantine[0].raw).toMatchObject({
                label: 'Bad multisig',
                signer: { kind: 'multisig', signatories, threshold: 2 },
            });
        });
    });

    it('writes a file of quarantine alone, and restores it as quarantine', async () => {
        // No software account selected and no accepted keyless one: a multisig that does not
        // derive from its signatories is all there is.
        const recovery = recoveryFromBackup({
            version: 1,
            updatedAt: '2026-08-20T10:00:00.000Z',
            accounts: [
                {
                    id: 'q',
                    label: 'Odd multisig',
                    address: addr(4),
                    signer: { kind: 'multisig', signatories, threshold: 2 },
                },
            ],
        });
        expect(recovery.accounts).toEqual({});
        expect(recovery.quarantine.map(record => record.issue)).toEqual([
            'multisig-address-mismatch',
        ]);

        const envelope = await createWalletBackup([], 'hunter2 hunter2', { recovery });
        expect(envelope.accountCount).toBe(0);
        const plaintext = await decryptAsExtension(envelope);
        expect(plaintext.accounts).toEqual([]);
        expect(typeof plaintext.settings).toBe('object');

        const restored = recoveryFromBackup(
            await decryptWalletBackup(
                parseWalletBackupJson(serializeWalletBackup(envelope)),
                'hunter2 hunter2'
            )
        );
        expect(restored.quarantine).toEqual(recovery.quarantine);
        expect(restored.accounts).toEqual({});
    }, 30_000);

    it('still refuses a file with nothing in it', async () => {
        await expect(
            createWalletBackup([], 'hunter2 hunter2', {
                recovery: recoveryFromBackup({ version: 1, updatedAt: '', accounts: [] }),
            })
        ).rejects.toThrow('Select at least one account to export.');
    });

    it('exports kept accounts even when no account with a key is selected', async () => {
        const recovery = recoveryFromBackup(extensionVault);
        const envelope = await createWalletBackup([], 'hunter2 hunter2', { recovery });
        expect(envelope.accountCount).toBe(2);
    }, 20_000);
});

describe('a file cut to the ticked accounts', () => {
    const addr = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
    const signatories = [addr(1), addr(2), addr(3)];
    const multisig = deriveMultisigAddress(signatories, 2);
    const pureAddress = '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm';
    const software = {
        id: 'wallet-1',
        label: 'Phone',
        address: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
        secret: MNEMONIC,
        cryptoType: 'sr25519' as const,
    };
    const keptVault = {
        version: 1 as const,
        updatedAt: '2026-08-20T10:00:00.000Z',
        accounts: [
            {
                id: 'm',
                label: 'Vault',
                address: multisig,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: 'multisig' as const, signatories, threshold: 2 },
            },
            {
                id: 'p',
                label: 'Pure',
                address: pureAddress,
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: 'pure_proxy' as const },
            },
            {
                id: 'q',
                label: 'Vault QR',
                address: addr(6),
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: {
                    kind: 'qr_signer' as const,
                    publicKeyHex: `0x${'06'.repeat(32)}`,
                },
            },
        ],
        networkData: {},
    };

    const decrypt = async (envelope: Awaited<ReturnType<typeof createWalletBackup>>) => {
        const parsed = parseWalletBackupJson(serializeWalletBackup(envelope));
        return decryptWalletBackup(parsed, 'hunter2 hunter2');
    };

    it('holds exactly the ticked addresses: an unticked definition is not in the file at all', async () => {
        const envelope = await createWalletBackup([software], 'hunter2 hunter2', {
            recovery: recoveryFromBackup(keptVault),
            selected: [software.address, multisig],
            labels: { [multisig]: 'Renamed vault' },
        });
        const vault = await decrypt(envelope);
        expect(vault.accounts.map(account => [account.address, account.label])).toEqual([
            [software.address, 'Phone'],
            [multisig, 'Renamed vault'],
        ]);
    }, 60_000);

    it('writes a kept QR signer over the watched row of its address, under the row’s name', async () => {
        const watchedRow = {
            kind: 'watch_only' as const,
            id: 'w',
            label: 'Watched Vault',
            address: addr(6),
        };
        const envelope = await createWalletBackup([watchedRow], 'hunter2 hunter2', {
            recovery: recoveryFromBackup(keptVault),
            selected: [addr(6)],
            labels: { [addr(6)]: 'Watched Vault' },
        });
        const vault = await decrypt(envelope);
        const rows = vault.accounts.filter(account => account.address === addr(6));
        expect(rows).toHaveLength(1);
        expect(rows[0].label).toBe('Watched Vault');
        expect((rows[0].signer as { kind: string }).kind).toBe('qr_signer');
    }, 60_000);

    it('with everything ticked writes the same accounts a file without a choice held', async () => {
        const recovery = () => recoveryFromBackup(keptVault);
        const createdAt = new Date('2026-11-01T00:00:00.000Z');
        const whole = await decrypt(
            await createWalletBackup([software], 'hunter2 hunter2', {
                recovery: recovery(),
                createdAt,
            })
        );
        const ticked = await decrypt(
            await createWalletBackup([software], 'hunter2 hunter2', {
                recovery: recovery(),
                createdAt,
                selected: [software.address, multisig, pureAddress, addr(6)],
            })
        );
        expect(ticked.accounts).toEqual(whole.accounts);
    }, 120_000);

    it('refuses an empty file: nothing ticked and nothing left after the cut', async () => {
        await expect(
            createWalletBackup([], 'hunter2 hunter2', {
                recovery: recoveryFromBackup(keptVault),
                selected: [],
            })
        ).rejects.toThrow('Select at least one account to export.');
    });
});
