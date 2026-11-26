/**
 * The recovery package holds what the chain cannot give back. These tests pin the three things
 * that make it trustworthy: what arrives from outside is validated (and kept in quarantine when
 * it fails, never dropped), merging is idempotent and never overwrites, and the export is a
 * shape the extension restores without tripping.
 */

import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { encodeAddress } from '@polkadot/util-crypto';
import {
    buildExportNetworkData,
    hasCarriedData,
    callHashOf,
    deriveMultisigAddress,
    derivePureAddress,
    emptyRecoveryPackage,
    exportableRecoveryAccounts,
    mergeRecoveryPackages,
    validateUntrustedDefinitions,
    type ValidationContext,
} from '@/src/lib/wallet-recovery';

const addr = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const [ALICE, BOB, CAROL, DAVE] = [1, 2, 3, 4].map(addr);
// A network a backup carries: Finney's (another chain's data never travels).
const GENESIS = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
const CALL = '0x05030004'; // any bytes; only the hash relation matters here
const CALL_HASH = callHashOf(CALL);

/** The runtime's enum on mainnet: Any = 0, Staking = 8. */
const typeIndex: ValidationContext = {
    proxyTypeIndex: (_genesis, name) => ({ Any: 0, Staking: 8 })[name] ?? null,
};

const multisigAccount = (signatories = [ALICE, BOB, CAROL], threshold = 2) => ({
    id: 'ms-1',
    label: 'Vault',
    address: deriveMultisigAddress(signatories, threshold),
    createdAt: '2026-01-01T00:00:00.000Z',
    signer: { kind: 'multisig', signatories, threshold },
});

describe('derivations match the chain', () => {
    it('derives the pure proxy address the testnet created', () => {
        // Ground truth recorded by the extension's own test against a testnet `create_pure`.
        expect(
            derivePureAddress({
                spawner: '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
                proxyTypeIndex: 0,
                index: 0,
                height: 6759482,
                extIndex: 6,
            })
        ).toBe('5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm');
    });

    it('derives the same multisig address whatever order the signatories come in', () => {
        expect(deriveMultisigAddress([ALICE, BOB, CAROL], 2)).toBe(
            deriveMultisigAddress([CAROL, ALICE, BOB], 2)
        );
        expect(deriveMultisigAddress([ALICE, BOB, CAROL], 2)).not.toBe(
            deriveMultisigAddress([ALICE, BOB, CAROL], 3)
        );
    });
});

describe('validating untrusted definitions', () => {
    const validate = (accounts: unknown[], networks: unknown = {}) =>
        validateUntrustedDefinitions({ source: 'backup', accounts, networks }, typeIndex);

    it('accepts a well-formed multisig and never keeps software accounts', () => {
        const pkg = validate([
            multisigAccount(),
            {
                id: 's',
                label: 'Main',
                address: DAVE,
                signer: { kind: 'software', mnemonic: 'x y z' },
            },
        ]);
        const ms = multisigAccount();
        expect(Object.keys(pkg.accounts)).toEqual([ms.address]);
        expect(JSON.stringify(pkg)).not.toContain('x y z');
        expect(pkg.quarantine).toEqual([]);
    });

    it.each([
        ['a malformed signatory', { signatories: [ALICE, 'nope'], threshold: 1 }, 'bad-ss58'],
        [
            'a duplicated signatory',
            { signatories: [ALICE, ALICE, BOB], threshold: 2 },
            'dup-signatory',
        ],
        [
            'a 1-of-1, which can never spend',
            { signatories: [ALICE], threshold: 1 },
            'threshold-one-of-one',
        ],
        ['a threshold of zero', { signatories: [ALICE, BOB], threshold: 0 }, 'threshold'],
        [
            'a threshold above the signatories',
            { signatories: [ALICE, BOB], threshold: 3 },
            'threshold',
        ],
    ])('quarantines %s', (_name, signer, issue) => {
        const pkg = validate([
            { id: 'm', label: 'M', address: ALICE, signer: { kind: 'multisig', ...signer } },
        ]);
        expect(pkg.accounts).toEqual({});
        expect(pkg.quarantine.map(record => record.issue)).toEqual([issue]);
    });

    it('never keeps a delegated row, so no backup ever carries one', () => {
        // A route reaches it, nothing more: re-proven by its address and the scan, never kept.
        const pkg = validate([
            { id: 'd', label: 'D', address: DAVE, signer: { kind: 'delegated' } },
            multisigAccount(),
        ]);
        expect(Object.keys(pkg.accounts)).toEqual([multisigAccount().address]);
        expect(pkg.quarantine.map(record => record.issue)).toEqual(['unsupported-kind']);
        expect(exportableRecoveryAccounts(pkg).map(account => account.signer.kind)).toEqual([
            'multisig',
        ]);
    });

    it('quarantines a multisig whose address is not the one its signatories derive', () => {
        const pkg = validate([{ ...multisigAccount(), address: DAVE }]);
        expect(pkg.quarantine.map(record => record.issue)).toEqual(['multisig-address-mismatch']);
    });

    it('drops a secret found on a keyless account and keeps the definition in quarantine', () => {
        const pkg = validate([
            {
                ...multisigAccount(),
                signer: { ...multisigAccount().signer, mnemonic: 'leaked words' },
            },
        ]);
        expect(pkg.quarantine.map(record => record.issue)).toEqual(['secret-in-keyless']);
        expect(JSON.stringify(pkg)).not.toContain('leaked words');
    });

    it('verifies pure meta by re-deriving the address, and earns the status itself', () => {
        const meta = {
            address: '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm',
            spawner: '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 6759482,
            creationExtrinsicIndex: 6,
            verified: false,
        };
        const verified = validate([], { [GENESIS]: { pureProxyMetas: [meta] } });
        expect(verified.networks[GENESIS].pureMetas[meta.address].status).toBe('verified');

        const wrong = validate([], {
            [GENESIS]: { pureProxyMetas: [{ ...meta, creationExtrinsicIndex: 7 }] },
        });
        expect(wrong.networks[GENESIS].pureMetas).toEqual({});
        expect(wrong.quarantine.map(record => record.issue)).toEqual(['pure-address-mismatch']);

        const offline = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [],
            networks: { [GENESIS]: { pureProxyMetas: [{ ...meta, verified: true }] } },
        });
        expect(offline.networks[GENESIS].pureMetas[meta.address].status).toBe('unverified');
    });

    it('reads the meta of a pure proxy whose multisig setup never finished', () => {
        const pkg = validate([], {
            [GENESIS]: {
                pendingOperations: [
                    {
                        id: 'op',
                        kind: 'pure_proxy_setup',
                        data: {
                            pureAddress: '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm',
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
        });
        expect(Object.keys(pkg.networks[GENESIS].pureMetas)).toEqual([
            '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm',
        ]);
    });

    it('keeps call data only when it hashes to its key', () => {
        const ms = multisigAccount().address;
        const pkg = validate([], {
            [GENESIS]: {
                multisigCallDataCache: {
                    [`${ms}:${CALL_HASH}`]: CALL,
                    [`${ms}:0x${'00'.repeat(32)}`]: CALL,
                },
                announcementCallDataCache: { [CALL_HASH]: CALL },
            },
        });
        expect(pkg.networks[GENESIS].multisigPreimages).toEqual({ [`${ms}:${CALL_HASH}`]: CALL });
        expect(pkg.networks[GENESIS].announcementPreimages).toEqual({ [CALL_HASH]: CALL });
        expect(pkg.quarantine.map(record => record.issue)).toEqual(['preimage-hash-mismatch']);
    });

    it('keeps the rest of a network beside call data too large for the blob', () => {
        const ms = multisigAccount().address;
        const pkg = validate([], {
            [GENESIS]: {
                pendingAnnouncements: [{ id: 'r1' }],
                multisigCallDataCache: { [`${ms}:${CALL_HASH}`]: `0x${'ab'.repeat(2_200_000)}` },
            },
        });
        expect(pkg.networks[GENESIS].blob.pendingAnnouncements).toEqual([{ id: 'r1' }]);
        expect(pkg.quarantine.map(record => record.issue)).not.toContain('blob-rejected');
    });

    it('leaves a network’s proxy records out of the package: they are kept apart', () => {
        const pkg = validate([], { [GENESIS]: { proxyRelationships: [{ id: 'r1' }] } });
        expect(pkg.networks[GENESIS].blob.proxyRelationships).toBeUndefined();
    });

    it('keeps a network’s pending data beside proxy records too large for the blob', () => {
        const pkg = validate([], {
            [GENESIS]: {
                proxyRelationships: [{ id: 'r'.repeat(1_100_000) }],
                pendingAnnouncements: [{ id: 'a1' }],
                pendingOperations: [{ id: 'o1', kind: 'transfer' }],
            },
        });
        expect(pkg.networks[GENESIS].blob.pendingAnnouncements).toEqual([{ id: 'a1' }]);
        expect(pkg.networks[GENESIS].blob.pendingOperations).toEqual([
            { id: 'o1', kind: 'transfer' },
        ]);
        expect(pkg.quarantine.map(record => record.issue)).not.toContain('blob-rejected');
    });

    it('neither exports nor counts proxy records an older package kept in its blob', () => {
        const old = {
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: {},
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: { proxyRelationships: [{ id: 'old' }] },
                },
            },
        };
        expect(hasCarriedData(old)).toBe(false);
        expect(buildExportNetworkData(old, {})[GENESIS].proxyRelationships).toEqual([]);
    });

    it('refuses a network key that is not a genesis hash, and prototype-polluting blobs', () => {
        const pkg = validate([], {
            mainnet: {},
            [GENESIS]: JSON.parse('{"__proto__": {"polluted": true}}'),
        });
        expect(pkg.quarantine.map(record => record.issue).sort()).toEqual([
            'bad-genesis',
            'blob-rejected',
        ]);
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
});

describe('merging packages', () => {
    const one = validateUntrustedDefinitions(
        {
            source: 'backup',
            accounts: [multisigAccount()],
            networks: {
                [GENESIS]: {
                    pendingAnnouncements: [{ id: 'r1' }],
                    regularProxySyncCheckedAt: { a: 5 },
                    announcementCallDataCache: { [CALL_HASH]: CALL },
                },
            },
        },
        typeIndex
    );
    const two = validateUntrustedDefinitions(
        {
            source: 'backup',
            accounts: [
                multisigAccount([ALICE, BOB, DAVE], 2),
                { id: 'w', label: 'W', address: DAVE, signer: { kind: 'watch_only' } },
            ],
            networks: {
                [GENESIS]: {
                    pendingAnnouncements: [{ id: 'r1' }, { id: 'r2' }],
                    regularProxySyncCheckedAt: { a: 9 },
                },
            },
        },
        typeIndex
    );

    it('is idempotent', () => {
        const merged = mergeRecoveryPackages(emptyRecoveryPackage(), one);
        expect(mergeRecoveryPackages(merged, one)).toEqual(merged);
    });

    it('unions two backups without losing or duplicating anything', () => {
        const merged = mergeRecoveryPackages(
            mergeRecoveryPackages(emptyRecoveryPackage(), one),
            two
        );
        expect(Object.keys(merged.accounts)).toHaveLength(3);
        expect(merged.networks[GENESIS].blob.pendingAnnouncements).toEqual([
            { id: 'r1' },
            { id: 'r2' },
        ]);
        expect(merged.networks[GENESIS].blob.regularProxySyncCheckedAt).toEqual({ a: 9 });
        expect(merged.networks[GENESIS].announcementPreimages).toEqual({ [CALL_HASH]: CALL });
    });

    it('never overwrites a kept definition with a disagreeing one', () => {
        const base = mergeRecoveryPackages(emptyRecoveryPackage(), two);
        const clash = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                {
                    id: 'x',
                    label: 'X',
                    address: DAVE,
                    signer: { kind: 'qr_signer', publicKeyHex: '0x01' },
                },
            ],
            networks: {},
        });
        const merged = mergeRecoveryPackages(base, clash);
        expect(merged.accounts[DAVE].signer.kind).toBe('watch_only');
        expect(merged.quarantine.map(record => record.issue)).toContain('conflict');
    });
});

describe('exporting for the extension', () => {
    it('emits every field the extension reads without a guard', () => {
        const pkg = validateUntrustedDefinitions(
            { source: 'backup', accounts: [], networks: { [GENESIS]: { someFutureField: 1 } } },
            typeIndex
        );
        const data = buildExportNetworkData(pkg, {})[GENESIS];
        expect(data).toMatchObject({
            proxyRelationships: [],
            pendingAnnouncements: [],
            pendingOperations: [],
            pureProxyMetas: [],
            multisigCallDataCache: {},
            announcementCallDataCache: {},
            regularProxySyncCheckedAt: {},
            pureProxySyncCheckedAt: {},
            someFutureField: 1,
        });
    });

    it('writes pure meta back under the extension field names', () => {
        const pkg = validateUntrustedDefinitions(
            {
                source: 'backup',
                accounts: [],
                networks: {
                    [GENESIS]: {
                        pureProxyMetas: [
                            {
                                address: '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm',
                                spawner: '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
                                proxyType: 'Any',
                                spawnerIndex: 0,
                                creationHeight: 6759482,
                                creationExtrinsicIndex: 6,
                            },
                        ],
                    },
                },
            },
            typeIndex
        );
        expect(buildExportNetworkData(pkg, {})[GENESIS].pureProxyMetas).toEqual([
            {
                address: '5EaWGMugmRhXL5PnSW2k4GYKMesBVxqkqacFWY3BcpQdyWvm',
                spawner: '5FWwAwGuceE98kkGiKrZzzCrZjEXoAo2nxGSJWwuzh2Avabu',
                proxyType: 'Any',
                spawnerIndex: 0,
                creationHeight: 6759482,
                creationExtrinsicIndex: 6,
            },
        ]);
    });

    it('carries every keyless account except developer ones', () => {
        const pkg = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                multisigAccount(),
                { id: 'd', label: 'Dev', address: DAVE, signer: { kind: 'dev', name: 'alice' } },
            ],
            networks: {},
        });
        expect(exportableRecoveryAccounts(pkg).map(account => account.signer.kind)).toEqual([
            'multisig',
        ]);
    });
});

describe('hardening', () => {
    it('accepts ledger and QR definitions with their device fields, and nothing less', () => {
        const pkg = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                {
                    id: 'l',
                    label: 'Cold',
                    address: ALICE,
                    signer: {
                        kind: 'ledger',
                        publicKeyHex: '0x' + '01'.repeat(32),
                        derivationPath: "m/44'/354'/0'/0'/0'",
                        ledgerAccountIndex: 0,
                        ledgerAddressOffset: 0,
                    },
                },
                {
                    id: 'q',
                    label: 'Vault',
                    address: BOB,
                    signer: { kind: 'qr_signer', publicKeyHex: '0x02' },
                },
                { id: 'bad', label: 'Bad', address: CAROL, signer: { kind: 'ledger' } },
            ],
            networks: {},
        });
        expect(
            Object.values(pkg.accounts)
                .map(account => account.signer.kind)
                .sort()
        ).toEqual(['ledger', 'qr_signer']);
        expect(pkg.quarantine.map(record => record.issue)).toEqual(['malformed']);
    });

    it('never lets call data or meta that failed verification ride out in the next file', () => {
        const ms = multisigAccount().address;
        const pkg = validateUntrustedDefinitions(
            {
                source: 'backup',
                accounts: [],
                networks: {
                    [GENESIS]: {
                        multisigCallDataCache: { [`${ms}:0x${'00'.repeat(32)}`]: CALL },
                        announcementCallDataCache: { [`0x${'11'.repeat(32)}`]: CALL },
                        pureProxyMetas: [{ address: ALICE, spawner: BOB, proxyType: 'Any' }],
                    },
                },
            },
            typeIndex
        );
        const exported = buildExportNetworkData(pkg, {})[GENESIS];
        expect(exported.multisigCallDataCache).toEqual({});
        expect(exported.announcementCallDataCache).toEqual({});
        expect(exported.pureProxyMetas).toEqual([]);
        expect(pkg.quarantine).toHaveLength(3);
    });

    it('quarantines a genesis key not written in lowercase', () => {
        const pkg = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [],
            networks: { [GENESIS.toUpperCase().replace('0X', '0x')]: {} },
        });
        expect(pkg.networks).toEqual({});
        expect(pkg.quarantine.map(record => record.issue)).toEqual(['bad-genesis']);
    });

    it('keeps no secret from an entry it cannot read', () => {
        const pkg = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [
                {
                    address: ALICE,
                    label: 'X',
                    signer: 'words words words',
                    mnemonic: 'secret words',
                },
            ],
            networks: {},
        });
        expect(JSON.stringify(pkg)).not.toContain('secret words');
        expect(JSON.stringify(pkg)).not.toContain('words words words');
    });
});
