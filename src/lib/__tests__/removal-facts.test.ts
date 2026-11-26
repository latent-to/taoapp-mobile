import { encodeAddress } from '@polkadot/util-crypto';
import type { StoredWallet } from '@/src/types/wallet';
import type { PendingView } from '../pending-center';
import { publicKeyOf } from '../proxy-relations';
import type { PureIntent } from '../pure-creation';
import {
    keptRemovalLead,
    multisigsOnlyThrough,
    removalFactsOf,
    type RemovalFactsInput,
} from '../removal-facts';
import { deriveMultisigAddress, emptyRecoveryPackage } from '../wallet-recovery';

const address = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
const KEY = address(1);
const OTHER_KEY = address(2);
const STRANGER = address(3);
const PURE = address(4);
const GENESIS = `0x${'ab'.repeat(32)}`;
const SOLO = deriveMultisigAddress([KEY, STRANGER], 2);
const SHARED = deriveMultisigAddress([KEY, OTHER_KEY], 2);
const HASH = `0x${'cd'.repeat(32)}`;

const row = (id: string, at: string, rest: Partial<StoredWallet> = {}): StoredWallet => ({
    id,
    label: id,
    address: at,
    source: 'viewonly',
    createdAt: '2026-10-19T00:00:00.000Z',
    ...rest,
});
const key = row('Key', KEY, { source: 'created' });
const otherKey = row('Other key', OTHER_KEY, { source: 'ledger' });
const solo = row('Solo', SOLO, {
    signer: { v: 1, kind: 'multisig', signatories: [KEY, STRANGER], threshold: 2 },
});
const shared = row('Shared', SHARED, {
    signer: { v: 1, kind: 'multisig', signatories: [KEY, OTHER_KEY], threshold: 2 },
});
const pure = row('Vault', PURE, { signer: { v: 1, kind: 'pure_proxy' } });
const wallets = [key, otherKey, solo, shared, pure];

const operation = (depositor: string, callHash: string) => ({
    kind: 'multisig-op' as const,
    multisig: publicKeyOf(SOLO),
    threshold: 2,
    signatories: [publicKeyOf(KEY), publicKeyOf(STRANGER)],
    operation: {
        callHash,
        when: { height: 1, index: 0 },
        depositRao: 1n,
        depositor: publicKeyOf(depositor),
        approvals: [],
    },
});
const view = (items: PendingView['items']): PendingView => ({
    genesisHash: GENESIS,
    blockHash: '0x00',
    blockNumber: 1,
    readAt: 0,
    account: publicKeyOf(SOLO),
    items,
    announcementDepositRao: 0n,
    watched: false,
    relations: [],
});

const input = (over: Partial<RemovalFactsInput>): RemovalFactsInput => ({
    account: key,
    kind: 'key',
    wallets,
    stored: over.wallets ?? wallets,
    network: 'Finney',
    pkg: null,
    here: null,
    genesis: GENESIS,
    views: new Map(),
    intents: [],
    ownCalls: [],
    controllers: new Map(),
    ...over,
});

describe('what a removal leaves behind', () => {
    it('lists, for a key, the pures it created and the multisigs it signs for', () => {
        const pkg = emptyRecoveryPackage();
        pkg.networks[GENESIS] = {
            pureMetas: {
                [PURE]: {
                    address: PURE,
                    spawner: KEY,
                    proxyType: 'Any',
                    index: 0,
                    height: 9,
                    extIndex: 1,
                    status: 'verified',
                },
            },
            multisigPreimages: {},
            announcementPreimages: {},
            blob: {},
        };
        expect(removalFactsOf(input({ pkg, viewOnlyAfter: ['Solo'] }))).toEqual({
            isLastAccount: false,
            network: 'Finney',
            createdPures: ['Vault'],
            signsFor: ['Solo', 'Shared'],
            viewOnlyAfter: ['Solo'],
        });
    });

    it('names the multisigs a key leaves without a signatory here', () => {
        expect(multisigsOnlyThrough(key, wallets).map(wallet => wallet.label)).toEqual(['Solo']);
        expect(multisigsOnlyThrough(otherKey, wallets)).toEqual([]);
    });

    it('counts, for a multisig, the deposits held here and the calls only this phone holds', () => {
        const facts = removalFactsOf(
            input({
                account: solo,
                kind: 'multisig',
                views: new Map([
                    [
                        solo.id,
                        view([operation(KEY, HASH), operation(STRANGER, `0x${'ef'.repeat(32)}`)]),
                    ],
                ]),
                ownCalls: [{ kind: 'multisig', multisig: SOLO, callHash: HASH.toUpperCase() }],
                // An operation no longer open names nothing.
                announcingOperations: [HASH.toUpperCase(), `0x${'aa'.repeat(32)}`],
                controllers: new Map([
                    [
                        publicKeyOf(PURE),
                        [{ delegate: publicKeyOf(SOLO), proxyType: 'Any', delay: 0 }],
                    ],
                ]),
                intents: [
                    {
                        kind: 'create-pure',
                        spawner: SOLO,
                        state: 'opened',
                    } as unknown as PureIntent,
                ],
            })
        );
        expect(facts).toEqual({
            isLastAccount: false,
            network: 'Finney',
            depositsHeld: 1,
            callDataOnlyHere: 1,
            announcedOnlyHere: 1,
            controlledPures: ['Vault'],
            creatingPure: true,
        });
    });

    it('says, for a pure, the multisigs here that control it and what waits for it', () => {
        const facts = removalFactsOf(
            input({
                account: pure,
                kind: 'pure',
                views: new Map([[pure.id, view([operation(KEY, HASH)])]]),
                controllers: new Map([
                    [
                        publicKeyOf(PURE),
                        [
                            { delegate: publicKeyOf(SHARED), proxyType: 'Any', delay: 0 },
                            { delegate: publicKeyOf(KEY), proxyType: 'Any', delay: 0 },
                        ],
                    ],
                ]),
            })
        );
        expect(facts).toEqual({
            isLastAccount: false,
            network: 'Finney',
            controllingMultisigs: ['Shared'],
            waitingThrough: 1,
            unknownCalls: 0,
        });
    });

    it('counts, for a pure, the calls of its multisigs not held here, and exports a verified creation point', () => {
        const KNOWN = `0x${'ef'.repeat(32)}`;
        const pkg = emptyRecoveryPackage();
        const meta = {
            address: PURE,
            spawner: KEY,
            proxyType: 'Any',
            index: 0,
            height: 9,
            extIndex: 1,
            status: 'verified' as const,
        };
        pkg.networks[GENESIS] = {
            pureMetas: { [PURE]: meta },
            multisigPreimages: { [`${SOLO}:${KNOWN}`]: '0x0000' },
            announcementPreimages: {},
            blob: {},
        };
        const of = (status: 'verified' | 'unverified') => {
            pkg.networks[GENESIS].pureMetas[PURE] = { ...meta, status };
            return removalFactsOf(
                input({
                    account: pure,
                    kind: 'pure',
                    // The network in view's package: the one the menu reads its point from.
                    here: pkg,
                    views: new Map([
                        [solo.id, view([operation(KEY, HASH), operation(KEY, KNOWN)])],
                    ]),
                    controllers: new Map([
                        [
                            publicKeyOf(PURE),
                            [{ delegate: publicKeyOf(SOLO), proxyType: 'Any', delay: 0 }],
                        ],
                    ]),
                })
            );
        };
        const facts = of('verified');
        expect(facts.unknownCalls).toBe(1);
        expect(JSON.parse(facts.creationPoint!)).toEqual({
            address: PURE,
            spawner: KEY,
            proxyType: 'Any',
            spawnerIndex: 0,
            creationHeight: 9,
            creationExtrinsicIndex: 1,
        });
        expect(of('unverified')).not.toHaveProperty('creationPoint');
        // The stored file alone, not the network in view's package, says nothing of a pure.
        pkg.networks[GENESIS].pureMetas[PURE] = meta;
        expect(
            removalFactsOf(input({ account: pure, kind: 'pure', pkg, here: null }))
        ).not.toHaveProperty('creationPoint');
    });

    it('says only the network and the last account for a watched row or a proxy', () => {
        expect(removalFactsOf(input({ account: pure, kind: 'proxy', wallets: [pure] }))).toEqual({
            isLastAccount: true,
            network: 'Finney',
        });
    });

    it('counts the last account among the rows stored, never a session’s row', () => {
        // A pure of another network is stored, though this one does not show it.
        expect(
            removalFactsOf(
                input({ account: key, kind: 'watched', wallets: [key], stored: [key, pure] })
            ).isLastAccount
        ).toBe(false);
        const session = { ...key, id: 'session', ephemeral: true as const };
        expect(
            removalFactsOf(
                input({ account: session, kind: 'watched', wallets: [session], stored: [] })
            ).isLastAccount
        ).toBe(false);
    });

    it('names the pures a key created on every network, not only the one in view', () => {
        const pkg = emptyRecoveryPackage();
        const meta = (address: string, label: string) => {
            pkg.accounts[address] = { ...pkg.accounts[address], label } as never;
            return {
                address,
                spawner: KEY,
                proxyType: 'Any',
                index: 0,
                height: 9,
                extIndex: 1,
                status: 'verified' as const,
            };
        };
        const slice = (address: string, label: string) => ({
            pureMetas: { [address]: meta(address, label) },
            multisigPreimages: {},
            announcementPreimages: {},
            blob: {},
        });
        const ELSEWHERE = '5DfhGyQdFobKM8NsWvEeAKk5EQQgYe9AydgJ7rMB6E1EqRzV';
        pkg.networks[GENESIS] = slice(PURE, 'Vault');
        pkg.networks[`0x${'8f'.repeat(32)}`] = slice(ELSEWHERE, 'Testnet vault');
        expect(removalFactsOf(input({ pkg, genesis: GENESIS })).createdPures).toEqual([
            'Vault',
            'Testnet vault',
        ]);
    });

    it('carries the proxy records it takes and why its chain step cannot run, when known', () => {
        expect(
            removalFactsOf(
                input({
                    account: pure,
                    kind: 'proxy',
                    wallets: [pure],
                    relationRecords: 3,
                    chainBlocks: ['last-controller', 'announcing'],
                })
            )
        ).toMatchObject({ relationRecords: 3, chainBlocks: ['last-controller', 'announcing'] });
        // Empty says it can run; it is carried as known, not dropped.
        expect(
            removalFactsOf(
                input({ account: pure, kind: 'proxy', wallets: [pure], chainBlocks: [] })
            )
        ).toMatchObject({ chainBlocks: [] });
        expect(
            removalFactsOf(input({ account: pure, kind: 'proxy', wallets: [pure] }))
        ).not.toHaveProperty('chainBlocks');
    });
});

describe('what removing a kept record means', () => {
    it('says the chain keeps the account, and what this phone loses', () => {
        expect(keptRemovalLead('multisig', 0)).toBe(
            'The multisig and its funds stay on the chain. This phone and your next backups forget its signatories and how many approvals it needs.'
        );
        expect(keptRemovalLead('ledger', 0)).toContain('forget its Ledger path.');
        expect(keptRemovalLead('watch_only', 0)).toContain('forget only its name and address.');
        expect(keptRemovalLead('qr_signer', 0)).toContain('forget only its name and address.');
    });

    it('names a creation point only where there is one to lose', () => {
        expect(keptRemovalLead('pure_proxy', 1)).toContain('forget its creation point');
        expect(keptRemovalLead('pure_proxy', 0)).toContain('forget only its name and address.');
    });
});
