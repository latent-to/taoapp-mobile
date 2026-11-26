let mockStorage: Record<string, string> = {};

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
        removeItem: jest.fn(async (key: string) => {
            delete mockStorage[key];
        }),
    },
}));

jest.mock('uuid', () => ({ v4: () => 'fresh-id' }));

import { getDynamicBuilder, getLookupFn } from '@polkadot-api/metadata-builders';
import { decAnyMetadata, unifyMetadata } from '@polkadot-api/substrate-bindings';
import { encodeAddress } from '@polkadot/util-crypto';
import { LEDGER_APP_NAME, type StoredWallet } from '@/src/types/wallet';
import {
    controlledHere,
    controlProven,
    listDefinitionRows,
    multisigAsked,
    multisigKeptHere,
    multisigVouchedHere,
    proveFullControl,
    takeMultisigSetup,
    type DefinitionRowsChain,
} from '../definition-rows';
import {
    PROXIES_UNREAD,
    SETUP_SIGNER_MISSING,
    SIGNATORIES_NOT_SIGNED_HERE,
} from '../multisig-signatories';
import { buildLedgerDerivationPath } from '../ledger-account';
import { readProxyConstants } from '../proxy-constants';
import { publicKeyOf, type PinnedStateReader } from '../proxy-relations';
import type { ExistingStep } from '../route-calls';
import { resolveRoutes } from '../route-resolver';
import { collectRouteSnapshot, type MultisigDefinition } from '../route-snapshot';
import { settleRestoredRows } from '../restore-routes';
import { signerDescriptorOf } from '../signer-descriptor';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import {
    derivePureAddress,
    deriveMultisigAddress,
    emptyRecoveryPackage,
    type PureMetaRecord,
    type RecoveryAccountDef,
    type RecoveryPackage,
} from '../wallet-recovery';
import {
    forgetAccountRecords,
    keepInRecoveryPackage,
    loadRecoveryPackage,
} from '../wallet-recovery-store';
import { addWallet, getWallets, removeWallet } from '../wallet-store';
import { encode, filterTable, hashOf, read } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

const key = (byte: number) => new Uint8Array(32).fill(byte);
const ALICE = encodeAddress(key(1), 42);
const BOB = encodeAddress(key(2), 42);
const CAROL = encodeAddress(key(3), 42);
const REMARK = { moduleName: 'System', callName: 'remark', args: { remark: '0x' } };
const GENESIS = `0x${'8f'.repeat(32)}`;
const OTHER = `0x${'2f'.repeat(32)}`;
const VAULT = deriveMultisigAddress([ALICE, BOB], 2);
const STRANGERS = deriveMultisigAddress([BOB, CAROL], 2);

/** The pure proxy our Testnet run created (block 8 224 697, extrinsic 6). */
const T1_PURE: Omit<PureMetaRecord, 'status'> = {
    address: '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6',
    spawner: '5Dcdnzwe316d2tnReWmta1PuiQMeyDJUvrRYnZoMCVtNUbr6',
    proxyType: 'Any',
    index: 0,
    height: 8224697,
    extIndex: 6,
};

const def = (address: string, signer: RecoveryAccountDef['signer']): RecoveryAccountDef => ({
    address,
    id: `def-${address.slice(0, 6)}`,
    label: `Kept ${address.slice(0, 4)}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    signer,
});

/** A backup's definitions, kept by a restore: the pure's point unverified, on one network. */
function backup(genesis = GENESIS): RecoveryPackage {
    return {
        ...emptyRecoveryPackage(),
        accounts: {
            [VAULT]: def(VAULT, { kind: 'multisig', signatories: [ALICE, BOB], threshold: 2 }),
            [STRANGERS]: def(STRANGERS, {
                kind: 'multisig',
                signatories: [BOB, CAROL],
                threshold: 2,
            }),
            [T1_PURE.address]: def(T1_PURE.address, { kind: 'pure_proxy' }),
        },
        networks: {
            [genesis]: {
                pureMetas: { [T1_PURE.address]: { ...T1_PURE, status: 'unverified' } },
                multisigPreimages: {},
                announcementPreimages: {},
                blob: {},
            },
        },
    };
}

const alice: StoredWallet = {
    id: 'alice',
    label: 'Alice',
    source: 'created',
    address: ALICE,
    createdAt: '2026-01-01T00:00:00.000Z',
};

const any = (delegate: string) => ({ delegate: publicKeyOf(delegate), proxyType: 'Any', delay: 0 });

async function list(
    controllers: Record<string, readonly ReturnType<typeof any>[]>,
    typed = true,
    provesRoute: (
        target: string,
        wallets: readonly StoredWallet[]
    ) => Promise<boolean> = async () => true
) {
    return listDefinitionRows({
        pkg: await loadRecoveryPackage(),
        wallets: await getWallets(),
        genesis: GENESIS,
        chain: {
            controllersOf: async pure => controllers[pure] ?? [],
            proxyTypeIndex: type => (typed && type === 'Any' ? 0 : null),
            provesRoute,
        },
    });
}

beforeEach(async () => {
    mockStorage = {};
    await addWallet(alice);
});

describe('rows for kept definitions', () => {
    it('lists a multisig only when this wallet signs for one of its signatories', async () => {
        await keepInRecoveryPackage(backup());
        const rows = await list({});
        expect(rows.map(row => row.address)).toEqual([VAULT]);
        const [vault] = rows;
        expect(vault).toMatchObject({
            id: `def-${VAULT.slice(0, 6)}`,
            label: `Kept ${VAULT.slice(0, 4)}`,
        });
        expect(signerDescriptorOf(vault)?.kind).toBe('multisig');
    });

    it('lists a pure once its point re-derives and an Any proxy of it is held here', async () => {
        await keepInRecoveryPackage(backup());
        expect((await list({}, true)).map(row => row.address)).toEqual([VAULT]);
        // Its Any proxy is the multisig listed in the same pass.
        const rows = await list({ [T1_PURE.address]: [any(VAULT)] });
        expect(rows.map(row => row.address)).toEqual([T1_PURE.address]);
        const pkg = await loadRecoveryPackage();
        expect(pkg.networks[GENESIS].pureMetas[T1_PURE.address].status).toBe('verified');
        expect(signerDescriptorOf(rows[0])?.kind).toBe('pure_proxy');
    });

    it('lists a pure under a multisig that is still only a definition, multisigs first', async () => {
        await keepInRecoveryPackage(backup());
        const rows = await list({ [T1_PURE.address]: [any(VAULT)] });
        expect(rows.map(row => row.address)).toEqual([VAULT, T1_PURE.address]);
    });

    it('leaves a pure a definition without a proof on the network in view', async () => {
        await keepInRecoveryPackage(backup(OTHER));
        expect(await list({ [T1_PURE.address]: [any(ALICE)] })).toHaveLength(1);
        mockStorage = {};
        await addWallet(alice);
        await keepInRecoveryPackage(backup());
        expect(await list({ [T1_PURE.address]: [any(ALICE)] }, false)).toHaveLength(1);
        expect(
            await list({ [T1_PURE.address]: [{ ...any(ALICE), proxyType: 'Staking' }] })
        ).toEqual([]);
        expect(await list({ [T1_PURE.address]: [any(CAROL)] })).toEqual([]);
        expect((await getWallets()).map(row => row.address)).toEqual([ALICE, VAULT]);
    });

    it('gives an address reached by a route its definition in place', async () => {
        await addWallet({
            id: 'routed',
            label: 'Routed',
            source: 'viewonly',
            address: VAULT,
            createdAt: '2026-02-01T00:00:00.000Z',
            signer: { v: 1, kind: 'delegated' },
        });
        await keepInRecoveryPackage(backup());
        const rows = await list({});
        expect(rows.map(row => [row.id, row.address])).toEqual([['routed', VAULT]]);
        expect(signerDescriptorOf(rows[0])?.kind).toBe('multisig');
        expect((await getWallets()).filter(row => row.address === VAULT)).toHaveLength(1);
    });

    it('keeps a file’s pin, and its id only while well formed and free here', async () => {
        const pkg = backup();
        pkg.accounts[VAULT] = { ...pkg.accounts[VAULT], id: 'alice', pinned: false };
        await keepInRecoveryPackage(pkg);
        const [vault] = await list({});
        expect(vault).toMatchObject({ id: 'fresh-id', pinned: false });
        expect((await getWallets()).map(row => row.id)).toEqual(['alice', 'fresh-id']);

        mockStorage = {};
        await addWallet(alice);
        const broken = backup();
        broken.accounts[VAULT] = {
            ...broken.accounts[VAULT],
            id: '../secret key',
            createdAt: 'yesterday',
        };
        await keepInRecoveryPackage(broken);
        const [again] = await list({});
        expect(again.id).toBe('fresh-id');
        expect(Number.isNaN(Date.parse(again.createdAt))).toBe(false);
        expect(again).not.toHaveProperty('pinned');
    });

    it('passes over a point that derives another address, and lists the rest', async () => {
        const pkg = backup();
        pkg.networks[GENESIS].pureMetas[T1_PURE.address] = {
            ...T1_PURE,
            extIndex: 7,
            status: 'unverified',
        };
        await keepInRecoveryPackage(pkg);
        const rows = await list({ [T1_PURE.address]: [any(ALICE)] });
        expect(rows.map(row => row.address)).toEqual([VAULT]);
    });
});

describe('a pure held here', () => {
    it('needs an Any proxy of an account this wallet signs for', () => {
        const vaultRow = {
            address: VAULT,
            source: 'viewonly' as const,
            signer: {
                v: 1 as const,
                kind: 'multisig' as const,
                signatories: [ALICE, BOB],
                threshold: 2,
            },
        };
        const pureRow = {
            address: BOB,
            source: 'viewonly' as const,
            signer: { v: 1 as const, kind: 'pure_proxy' as const },
        };
        const delegatedRow = {
            address: CAROL,
            source: 'viewonly' as const,
            signer: { v: 1 as const, kind: 'delegated' as const },
        };
        const watched = { address: CAROL, source: 'viewonly' as const };
        const bareLedger = { address: BOB, source: 'ledger' as const };
        expect(controlledHere([any(ALICE)], [alice])).toBe(true);
        expect(controlledHere([any(VAULT)], [vaultRow])).toBe(true);
        expect(controlledHere([any(BOB)], [pureRow])).toBe(true);
        expect(controlledHere([any(CAROL)], [delegatedRow])).toBe(true);
        expect(controlledHere([any(CAROL)], [alice, watched])).toBe(false);
        expect(controlledHere([any(BOB)], [bareLedger])).toBe(false);
        expect(controlledHere([{ ...any(ALICE), proxyType: 'Staking' }], [alice])).toBe(false);
    });
});

describe('a chain of definitions', () => {
    let height = 8_300_000;
    /** A pure whose creation point truly derives its address. */
    const pureAt = (): Omit<PureMetaRecord, 'status'> => {
        height += 1;
        return {
            address: derivePureAddress({
                spawner: T1_PURE.spawner,
                proxyTypeIndex: 0,
                index: 0,
                height,
                extIndex: 1,
            }),
            spawner: T1_PURE.spawner,
            proxyType: 'Any',
            index: 0,
            height,
            extIndex: 1,
        };
    };
    const multisig = (signatories: string[], threshold = 2) => ({
        address: deriveMultisigAddress(signatories, threshold),
        signatories,
        threshold,
    });
    /** A package holding these, in this order, the pures kept for `genesis`. */
    const packageOf = (
        multisigs: readonly ReturnType<typeof multisig>[],
        pures: readonly Omit<PureMetaRecord, 'status'>[],
        genesis = GENESIS
    ): RecoveryPackage => ({
        ...emptyRecoveryPackage(),
        accounts: Object.fromEntries([
            ...multisigs.map(entry => [
                entry.address,
                def(entry.address, {
                    kind: 'multisig',
                    signatories: entry.signatories,
                    threshold: entry.threshold,
                }),
            ]),
            ...pures.map(entry => [entry.address, def(entry.address, { kind: 'pure_proxy' })]),
        ]),
        networks: {
            [genesis]: {
                pureMetas: Object.fromEntries(
                    pures.map(entry => [entry.address, { ...entry, status: 'unverified' as const }])
                ),
                multisigPreimages: {},
                announcementPreimages: {},
                blob: {},
            },
        },
    });
    const watch = (address: string, signer?: StoredWallet['signer']): StoredWallet => ({
        id: `row-${address.slice(0, 6)}`,
        label: 'Row',
        source: 'viewonly',
        address,
        createdAt: '2026-01-01T00:00:00.000Z',
        ...(signer ? { signer } : {}),
    });
    const addresses = (rows: readonly StoredWallet[]) => rows.map(row => row.address).sort();

    it('lists a multisig under a multisig, whichever the file names first', async () => {
        const inner = multisig([ALICE, BOB]);
        const outer = multisig([inner.address, CAROL]);
        for (const order of [
            [outer, inner],
            [inner, outer],
        ]) {
            mockStorage = {};
            await addWallet(alice);
            await keepInRecoveryPackage(packageOf(order, []));
            expect(addresses(await list({}))).toEqual([inner.address, outer.address].sort());
            expect(await list({})).toEqual([]);
        }
    });

    it('lists a pure under a multisig whose signatory is itself a pure', async () => {
        const signer = pureAt();
        const held = multisig([signer.address, CAROL]);
        const top = pureAt();
        await keepInRecoveryPackage(packageOf([held], [top, signer]));
        const rows = await list({
            [signer.address]: [any(ALICE)],
            [top.address]: [any(held.address)],
        });
        expect(addresses(rows)).toEqual([signer.address, held.address, top.address].sort());
        expect(await list({})).toEqual([]);
    });

    it('lists a pure under a pure, and under a delegated row', async () => {
        const under = pureAt();
        const top = pureAt();
        const beside = pureAt();
        await addWallet(watch(CAROL, { v: 1, kind: 'delegated' }));
        await keepInRecoveryPackage(packageOf([], [top, under, beside]));
        const rows = await list({
            [under.address]: [any(ALICE)],
            [top.address]: [any(under.address)],
            [beside.address]: [any(CAROL)],
        });
        expect(addresses(rows)).toEqual([under.address, top.address, beside.address].sort());
    });

    it('reads a pure’s controllers once in a run, however many passes it takes', async () => {
        const under = pureAt();
        const top = pureAt();
        await keepInRecoveryPackage(packageOf([], [top, under]));
        const controllersOf = jest.fn(async (pure: string) =>
            pure === under.address ? [any(ALICE)] : [any(under.address)]
        );
        const rows = await listDefinitionRows({
            pkg: await loadRecoveryPackage(),
            wallets: await getWallets(),
            genesis: GENESIS,
            chain: {
                controllersOf,
                proxyTypeIndex: type => (type === 'Any' ? 0 : null),
                provesRoute: async () => true,
            },
        });
        expect(rows).toHaveLength(2);
        expect(controllersOf).toHaveBeenCalledTimes(2);
    });

    it('does not stand on what only a watched address holds, nor on a ring', async () => {
        const held = multisig([BOB, CAROL]);
        const first = pureAt();
        const second = pureAt();
        await addWallet(watch(BOB));
        await keepInRecoveryPackage(packageOf([held], [first, second]));
        // No proxy reaches the watched address from a key here: no route is proven.
        expect(
            await list(
                {
                    [first.address]: [any(second.address)],
                    [second.address]: [any(first.address)],
                },
                true,
                async () => false
            )
        ).toEqual([]);
    });

    it('lists a multisig whose watched signatory this phone signs for through a proxy', async () => {
        const held = multisig([BOB, CAROL]);
        await addWallet(watch(BOB));
        await keepInRecoveryPackage(packageOf([held], []));
        const asked: unknown[] = [];
        const rows = await list(
            {},
            true,
            async (target: string, _rows: unknown, options?: unknown) => {
                asked.push({ target, options });
                return true;
            }
        );
        // The proof decides, for the watched signatory itself: Any proxies only, none delayed.
        expect(asked).toEqual([{ target: BOB, options: { throughProxies: true } }]);
        expect(addresses(rows)).toEqual([held.address]);
    });

    it('does not stand on a pure this network does not show', async () => {
        const hidden = pureAt();
        const held = multisig([hidden.address, CAROL]);
        const top = pureAt();
        await addWallet(watch(hidden.address, { v: 1, kind: 'pure_proxy' }));
        const pkg = packageOf([held], [top]);
        pkg.accounts[hidden.address] = def(hidden.address, { kind: 'pure_proxy' });
        pkg.networks[OTHER] = {
            pureMetas: { [hidden.address]: { ...hidden, status: 'unverified' } },
            multisigPreimages: {},
            announcementPreimages: {},
            blob: {},
        };
        await keepInRecoveryPackage(pkg);
        expect(await list({ [top.address]: [any(hidden.address)] })).toEqual([]);
    });

    it('lists nothing where no account here signs at all', async () => {
        const watchedOnly = BOB;
        const held = multisig([watchedOnly, CAROL]);
        const top = pureAt();
        mockStorage = {};
        await addWallet(watch(watchedOnly));
        await keepInRecoveryPackage(packageOf([held], [top]));
        // With no key here at all, no route can be proven.
        expect(await list({ [top.address]: [any(held.address)] }, true, async () => false)).toEqual(
            []
        );
    });

    it('gives a watched row of a pure its definition, once', async () => {
        const held = pureAt();
        await addWallet(watch(held.address));
        await keepInRecoveryPackage(packageOf([], [held]));
        const rows = await list({ [held.address]: [any(ALICE)] });
        expect(addresses(rows)).toEqual([held.address]);
        const stored = (await getWallets()).filter(row => row.address === held.address);
        expect(stored).toHaveLength(1);
        expect(signerDescriptorOf(stored[0])?.kind).toBe('pure_proxy');
    });

    it('gives a delegated row of a pure its definition, once', async () => {
        const held = pureAt();
        await addWallet(watch(held.address, { v: 1, kind: 'delegated' }));
        await keepInRecoveryPackage(packageOf([], [held]));
        const rows = await list({ [held.address]: [any(ALICE)] });
        expect(addresses(rows)).toEqual([held.address]);
        const stored = (await getWallets()).filter(row => row.address === held.address);
        expect(stored).toHaveLength(1);
        expect(signerDescriptorOf(stored[0])?.kind).toBe('pure_proxy');
    });

    it('ends on a definition whose address its signatories do not derive', async () => {
        const damaged: RecoveryPackage = {
            ...emptyRecoveryPackage(),
            accounts: {
                [BOB]: def(BOB, { kind: 'multisig', signatories: [ALICE, CAROL], threshold: 2 }),
            },
        };
        const rows = await listDefinitionRows({
            pkg: damaged,
            wallets: await getWallets(),
            genesis: GENESIS,
            chain: {
                controllersOf: async () => [],
                proxyTypeIndex: () => 0,
                provesRoute: async () => true,
            },
        });
        expect(rows.length).toBeLessThanOrEqual(1);
    });

    it('still lists multisigs when the chain’s proxy types are not read', async () => {
        const held = multisig([ALICE, BOB]);
        const top = pureAt();
        await keepInRecoveryPackage(packageOf([held], [top]));
        expect(addresses(await list({ [top.address]: [any(held.address)] }, false))).toEqual([
            held.address,
        ]);
    });

    it('does not bring back an account the person removed', async () => {
        const held = multisig([ALICE, BOB]);
        await keepInRecoveryPackage(packageOf([held], []));
        const [row] = await list({});
        await forgetAccountRecords(row.address, 'durable');
        await removeWallet(row.id);
        expect(await list({})).toEqual([]);
    });
});

describe('a row standing on more than its name', () => {
    const metadata = subtensorMetadata479();
    const storage = createSubtensorStorageCodec(metadata);
    const builder = getDynamicBuilder(getLookupFn(unifyMetadata(decAnyMetadata(metadata))));
    const BLOCK = `0x${'ab'.repeat(32)}`;
    const held = (signer?: StoredWallet['signer']): StoredWallet => ({
        id: 'carol',
        label: 'Carol',
        source: 'viewonly',
        address: CAROL,
        createdAt: '2026-01-01T00:00:00.000Z',
        ...(signer ? { signer } : {}),
    });
    type Relations = Record<
        string,
        readonly (string | readonly [string, string] | readonly [string, string, number])[]
    >;
    /** A finalized block holding only these relations. */
    const readerOn = (relations: Relations): PinnedStateReader => {
        const values = new Map<string, string>();
        for (const [real, delegates] of Object.entries(relations)) {
            values.set(
                storage.key('Proxy', 'Proxies', real),
                builder.buildStorage('Proxy', 'Proxies').value.enc([
                    delegates.map(entry => {
                        const [delegate, type, delay = 0] =
                            typeof entry === 'string' ? ([entry, 'Any'] as const) : entry;
                        return { delegate, proxy_type: { type, value: undefined }, delay };
                    }),
                    60_000_000n,
                ]) as unknown as string
            );
        }
        return {
            genesisHash: GENESIS,
            blockHash: BLOCK,
            specVersion: 479,
            blockNumber: 9_000_000,
            storage,
            getStorageBatch: async keys =>
                new Map(keys.map(entry => [entry, values.get(entry) ?? null])),
            getKeysPaged: async () => [],
        };
    };
    const tableHere = () => ({ ...filterTable('479'), genesisHash: GENESIS });
    /** The real proof over a chain holding only these relations. */
    const provenOn =
        (relations: Relations) =>
        (
            target: string,
            wallets: readonly StoredWallet[],
            options?: { readonly throughProxies?: boolean }
        ) =>
            proveFullControl(
                {
                    getFinalizedBlockHash: async () => BLOCK,
                    pinnedStateReader: async () => readerOn(relations),
                    getProxyFilterTable: async () => tableHere(),
                    getRouteCodec: async () => ({ encodeHex: encode, read, hashOf }),
                    estimateFeeRao: async () => 1_000_000n,
                    estimateShieldWrapperFeeRao: async () => 400_000n,
                },
                target,
                wallets,
                options
            );
    const pure: Omit<PureMetaRecord, 'status'> = T1_PURE;
    const onCarol = deriveMultisigAddress([CAROL, BOB], 2);
    const kept = (): RecoveryPackage => ({
        ...emptyRecoveryPackage(),
        accounts: {
            [pure.address]: def(pure.address, { kind: 'pure_proxy' }),
            [onCarol]: def(onCarol, { kind: 'multisig', signatories: [CAROL, BOB], threshold: 2 }),
        },
        networks: {
            [GENESIS]: {
                pureMetas: { [pure.address]: { ...pure, status: 'unverified' } },
                multisigPreimages: {},
                announcementPreimages: {},
                blob: {},
            },
        },
    });

    it('lists nothing on a delegated row the chain no longer backs', async () => {
        await addWallet(held({ v: 1, kind: 'delegated' }));
        await keepInRecoveryPackage(kept());
        const rows = await list(
            { [pure.address]: [any(CAROL)] },
            true,
            provenOn({ [pure.address]: [CAROL] })
        );
        expect(rows).toEqual([]);
        expect((await getWallets()).map(row => row.address)).toEqual([ALICE, CAROL]);
    });

    it('lists both on a delegated row the chain still backs', async () => {
        await addWallet(held({ v: 1, kind: 'delegated' }));
        await keepInRecoveryPackage(kept());
        const rows = await list(
            { [pure.address]: [any(CAROL)] },
            true,
            provenOn({ [pure.address]: [CAROL], [CAROL]: [ALICE] })
        );
        expect(rows.map(row => row.address).sort()).toEqual([pure.address, onCarol].sort());
    });

    it('does not take a route the chain filters, or one narrower than Any, for control', async () => {
        await addWallet(held({ v: 1, kind: 'delegated' }));
        await keepInRecoveryPackage(kept());
        const controllers = { [pure.address]: [any(CAROL)] };
        // The delegated row is stale, and a key here is only a Staking proxy of the pure.
        expect(
            await list(controllers, true, provenOn({ [pure.address]: [CAROL, [ALICE, 'Staking']] }))
        ).toEqual([]);
        // The row is reached, but only through a Staking proxy.
        expect(
            await list(
                controllers,
                true,
                provenOn({ [pure.address]: [CAROL], [CAROL]: [[ALICE, 'Staking']] })
            )
        ).toEqual([]);
        // A call a narrow proxy may run is still not full control of the pure.
        expect(
            await list(
                controllers,
                true,
                provenOn({ [pure.address]: [CAROL], [CAROL]: [[ALICE, 'NonTransfer']] })
            )
        ).toEqual([]);
    });

    it('keeps a multisig on a watched signatory only through an Any proxy with no delay', async () => {
        // BOB is watched here; ALICE is the key. The multisig has no proxies of its own.
        const watchedBob: StoredWallet = {
            id: 'bob',
            label: 'Bob',
            source: 'viewonly',
            address: BOB,
            createdAt: '2026-11-05T00:00:00.000Z',
        };
        const multisig = multisigAsked(
            { id: 'asked', createdAt: '2026-11-05T00:00:00.000Z' },
            deriveMultisigAddress([BOB, CAROL], 2),
            [BOB, CAROL],
            2
        );
        const keptOn = (relations: Relations) =>
            multisigKeptHere({
                asked: multisig,
                wallets: [alice, watchedBob],
                proves: provenOn(relations),
            });
        expect(await keptOn({ [BOB]: [ALICE] })).toBe(true);
        expect(await keptOn({ [BOB]: [[ALICE, 'Any', 1]] })).toBe(false);
        expect(await keptOn({ [BOB]: [[ALICE, 'Staking']] })).toBe(false);
        expect(await keptOn({})).toBe(false);
        // The multisig's own proxy approves nothing as a signatory.
        expect(await keptOn({ [multisig.address]: [ALICE] })).toBe(false);
    });

    describe('one answer for who keeps a multisig here (restore, Create, a setup)', () => {
        const watched = (address: string, signer?: StoredWallet['signer']): StoredWallet => ({
            id: `row-${address.slice(0, 6)}`,
            label: 'Row',
            source: 'viewonly',
            address,
            createdAt: '2026-11-06T00:00:00.000Z',
            ...(signer ? { signer } : {}),
        });
        const delegatedBob = watched(BOB, { v: 1, kind: 'delegated' });
        const plainBob = watched(BOB);
        const inner = watched(deriveMultisigAddress([ALICE, CAROL], 2), {
            v: 1,
            kind: 'multisig',
            signatories: [ALICE, CAROL],
            threshold: 2,
        });
        const pureBob = watched(BOB, { v: 1, kind: 'pure_proxy' });
        const DAVE = encodeAddress(key(4), 42);
        const outer = watched(deriveMultisigAddress([inner.address, BOB], 2), {
            v: 1,
            kind: 'multisig',
            signatories: [inner.address, BOB],
            threshold: 2,
        });
        const cases: {
            readonly name: string;
            readonly signatories: string[];
            readonly wallets: StoredWallet[];
            readonly relations: Relations;
            readonly kept: boolean;
        }[] = [
            {
                name: 'a key',
                signatories: [ALICE, CAROL],
                wallets: [alice],
                relations: {},
                kept: true,
            },
            {
                name: 'a multisig on a key',
                signatories: [inner.address, BOB],
                wallets: [alice, inner],
                relations: {},
                kept: true,
            },
            {
                name: 'a delegated row the chain still backs',
                signatories: [BOB, CAROL],
                wallets: [alice, delegatedBob],
                relations: { [BOB]: [ALICE] },
                kept: true,
            },
            {
                name: 'a delegated row whose relation was given up elsewhere',
                signatories: [BOB, CAROL],
                wallets: [alice, delegatedBob],
                relations: {},
                kept: false,
            },
            {
                name: 'a watched row signed for at once',
                signatories: [BOB, CAROL],
                wallets: [alice, plainBob],
                relations: { [BOB]: [ALICE] },
                kept: true,
            },
            {
                name: 'a watched row behind a delay',
                signatories: [BOB, CAROL],
                wallets: [alice, plainBob],
                relations: { [BOB]: [[ALICE, 'Any', 1]] },
                kept: false,
            },
            {
                name: 'a delegated row behind a delay',
                signatories: [BOB, CAROL],
                wallets: [alice, delegatedBob],
                relations: { [BOB]: [[ALICE, 'Any', 1]] },
                kept: false,
            },
            {
                name: 'a pure row the chain still backs',
                signatories: [BOB, CAROL],
                wallets: [alice, pureBob],
                relations: { [BOB]: [ALICE] },
                kept: true,
            },
            {
                name: 'a pure row no longer backed',
                signatories: [BOB, CAROL],
                wallets: [alice, pureBob],
                relations: {},
                kept: false,
            },
            {
                name: 'a stale delegated row beside a watched one behind a delay',
                signatories: [BOB, DAVE],
                wallets: [alice, delegatedBob, watched(DAVE)],
                relations: { [DAVE]: [[ALICE, 'Any', 1]] },
                kept: false,
            },
            {
                name: 'a stale delegated row beside a watched one signed for at once',
                signatories: [BOB, DAVE],
                wallets: [alice, delegatedBob, watched(DAVE)],
                relations: { [DAVE]: [ALICE] },
                kept: true,
            },
            {
                name: 'a multisig three levels above a key',
                signatories: [outer.address, CAROL],
                wallets: [alice, inner, outer],
                relations: {},
                kept: false,
            },
        ];
        const asked = (signatories: string[]) =>
            multisigAsked(
                { id: 'asked', createdAt: '2026-11-06T00:00:00.000Z' },
                deriveMultisigAddress(signatories, 2),
                signatories,
                2
            );

        it.each(cases)('$name: a restore, a setup and Create read one answer', async item => {
            const proves = provenOn(item.relations);
            const restored = await multisigKeptHere({
                asked: asked(item.signatories),
                wallets: item.wallets,
                proves,
            });
            const setup = await takeMultisigSetup({
                opened: {
                    address: deriveMultisigAddress(item.signatories, 2),
                    config: {
                        version: 1,
                        genesisHash: GENESIS,
                        signatories: item.signatories,
                        threshold: 2,
                    },
                },
                context: { genesisHash: GENESIS },
                wallets: item.wallets,
                proves,
                alreadyHere: false,
            });
            expect(restored).toBe(item.kept);
            expect('taken' in setup && setup.taken.status === 'ok').toBe(item.kept);
            // Create reads nothing only where nothing is to be read.
            expect(multisigVouchedHere(asked(item.signatories), item.wallets)).toBe(
                item.name === 'a key' || item.name === 'a multisig on a key'
            );
        });

        it.each([
            ['a delegated row', [alice, delegatedBob]],
            ['a watched row whose relation was given up', [alice, plainBob]],
            ['no row at all any more', [alice]],
        ] as const)(
            'takes a setup of a multisig already here as it is, its signatory %s: who keeps it was decided then',
            async (_name, wallets) => {
                const proves = jest.fn(async () => {
                    throw new Error('nothing is read for a multisig already here');
                });
                const setup = await takeMultisigSetup({
                    opened: {
                        address: deriveMultisigAddress([BOB, CAROL], 2),
                        config: {
                            version: 1,
                            genesisHash: GENESIS,
                            signatories: [BOB, CAROL],
                            threshold: 2,
                            pendingCallData: { [hashOf(REMARK)]: encode(REMARK) },
                        },
                    },
                    context: { genesisHash: GENESIS },
                    wallets,
                    proves,
                    alreadyHere: true,
                });
                expect(setup).toEqual({
                    taken: expect.objectContaining({
                        status: 'ok',
                        callData: { [hashOf(REMARK)]: encode(REMARK) },
                    }),
                });
                expect(proves).not.toHaveBeenCalled();
            }
        );
    });

    describe('a shared setup taken here (Import Multisig Setup)', () => {
        const watchedBob: StoredWallet = {
            id: 'bob',
            label: 'Bob',
            source: 'viewonly',
            address: BOB,
            createdAt: '2026-11-05T00:00:00.000Z',
        };
        const setupOf = (signatories: string[]) => ({
            address: deriveMultisigAddress(signatories, 2),
            config: { version: 1 as const, genesisHash: GENESIS, signatories, threshold: 2 },
        });
        const take = (
            signatories: string[],
            wallets: readonly StoredWallet[],
            proves: DefinitionRowsChain['provesRoute']
        ) =>
            takeMultisigSetup({
                opened: setupOf(signatories),
                context: { genesisHash: GENESIS },
                wallets,
                proves,
                alreadyHere: false,
            });
        const statusOf = (result: Awaited<ReturnType<typeof take>>) =>
            'taken' in result ? result.taken.status : result.refused;

        it('takes a setup a signatory signs by itself, reading nothing', async () => {
            const proves = jest.fn(provenOn({}));
            expect(statusOf(await take([ALICE, CAROL], [alice, watchedBob], proves))).toBe('ok');
            expect(proves).not.toHaveBeenCalled();
        });

        it('takes it on a watched signatory signed for through an Any proxy with no delay', async () => {
            const result = await take(
                [BOB, CAROL],
                [alice, watchedBob],
                provenOn({ [BOB]: [ALICE] })
            );
            expect(result).toEqual({
                taken: expect.objectContaining({
                    status: 'ok',
                    address: deriveMultisigAddress([BOB, CAROL], 2),
                    signatories: [BOB, CAROL],
                    threshold: 2,
                }),
            });
        });

        it('refuses it through a delayed or narrow proxy, saying why', async () => {
            const refusing: Relations[] = [
                { [BOB]: [[ALICE, 'Any', 1]] },
                { [BOB]: [[ALICE, 'Staking']] },
                {},
            ];
            for (const relations of refusing) {
                expect(
                    statusOf(await take([BOB, CAROL], [alice, watchedBob], provenOn(relations)))
                ).toBe(SIGNATORIES_NOT_SIGNED_HERE);
            }
        });

        it('says a failed chain read as such', async () => {
            const result = await take([BOB, CAROL], [alice, watchedBob], async () => {
                throw new Error('node gone');
            });
            expect(result).toEqual({ refused: PROXIES_UNREAD });
        });

        it('refuses a setup no row here signs for, saying so, reading nothing', async () => {
            const proves = jest.fn(provenOn({ [BOB]: [ALICE] }));
            expect(statusOf(await take([BOB, CAROL], [alice], proves))).toBe(SETUP_SIGNER_MISSING);
            expect(proves).not.toHaveBeenCalled();
        });
    });

    it('does not take a route that can never be signed for control', async () => {
        await addWallet(held({ v: 1, kind: 'delegated' }));
        await keepInRecoveryPackage(kept());
        // Announcing through two delayed proxies.
        expect(
            await list(
                { [pure.address]: [any(CAROL)] },
                true,
                provenOn({ [pure.address]: [[CAROL, 'Any', 5]], [CAROL]: [[ALICE, 'Any', 5]] })
            )
        ).toEqual([]);
        // A multisig opened through a delayed proxy: its timepoint would shift.
        expect(await list({}, true, provenOn({ [CAROL]: [[ALICE, 'Any', 5]] }))).toEqual([]);
    });

    it('takes one delayed proxy on the way: it is slower, not refused', async () => {
        await addWallet(held({ v: 1, kind: 'delegated' }));
        await keepInRecoveryPackage({
            ...kept(),
            accounts: { [pure.address]: kept().accounts[pure.address] },
        });
        const rows = await list(
            { [pure.address]: [any(CAROL)] },
            true,
            provenOn({ [pure.address]: [CAROL], [CAROL]: [[ALICE, 'Any', 5]] })
        );
        expect(rows.map(row => row.address)).toEqual([pure.address]);
    });

    describe('a route as a way of acting signs it', () => {
        /** I a proxy, D a delayed one, O a multisig of one, C a multisig of two; a key at the end. */
        const chainOfShape = (shape: string) => {
            let next = ALICE;
            let fresh = 100;
            const relations: Record<string, (readonly [string, string, number])[]> = {};
            const rows: StoredWallet[] = [alice];
            const multisigs = new Map<string, MultisigDefinition>();
            for (const kind of [...shape].reverse()) {
                if (kind === 'I' || kind === 'D') {
                    const real = encodeAddress(key(fresh++), 42);
                    relations[real] = [[next, 'Any', kind === 'D' ? 5 : 0]];
                    next = real;
                    continue;
                }
                const threshold = kind === 'C' ? 2 : 1;
                const signatories = [next, BOB];
                const address = deriveMultisigAddress(signatories, threshold);
                rows.push({
                    ...held({ v: 1, kind: 'multisig', signatories, threshold }),
                    id: address,
                    address,
                });
                multisigs.set(publicKeyOf(address), {
                    signatories: signatories.map(publicKeyOf),
                    threshold,
                });
                next = address;
            }
            return { target: next, relations, rows, multisigs };
        };
        /** The resolver's word: nothing open yet, or an open operation on any multisig of it. */
        const signs = async (built: ReturnType<typeof chainOfShape>) => {
            const reader = readerOn(built.relations);
            const target = publicKeyOf(built.target);
            const snapshot = await collectRouteSnapshot(reader, {
                target,
                multisigs: built.multisigs,
            });
            const steps: (ExistingStep | undefined)[] = [
                undefined,
                ...[...built.multisigs.keys()].map((multisig): ExistingStep => ({
                    kind: 'multisig-approve',
                    multisig,
                    callHash: hashOf(REMARK),
                    timepoint: { height: 5, index: 1 },
                    callKnown: false,
                })),
            ];
            return steps.some(existing => {
                const resolved = resolveRoutes({
                    target,
                    intent: REMARK,
                    snapshot,
                    table: tableHere(),
                    constants: readProxyConstants(reader.storage),
                    multisigs: built.multisigs,
                    leaves: new Map([[publicKeyOf(ALICE), 'in-app' as const]]),
                    preference: null,
                    read,
                    hashOf,
                    ...(existing ? { existing } : {}),
                });
                return resolved.ok && resolved.routes.some(route => route.block === null);
            });
        };
        const shapesTo = (hops: number): string[] =>
            hops === 0
                ? []
                : [...'IDOC'].flatMap(kind => [
                      kind,
                      ...shapesTo(hops - 1).map(rest => kind + rest),
                  ]);

        it('proves exactly the shapes the resolver signs', async () => {
            const wrong: string[] = [];
            for (const shape of shapesTo(4)) {
                const built = chainOfShape(shape);
                const proven = await provenOn(built.relations)(built.target, built.rows);
                if (proven !== (await signs(built))) wrong.push(shape);
            }
            expect(wrong).toEqual([]);
        }, 120_000);

        it('vouches, with no read, only for what the resolver signs', async () => {
            for (const delay of [0, 5]) {
                for (const shape of ['', 'C', 'O', 'CC', 'CO', 'OC', 'OO']) {
                    const built = chainOfShape(shape);
                    const provesRoute = jest.fn(async () => false);
                    const vouched = await controlProven({
                        relations: [
                            { delegate: publicKeyOf(built.target), proxyType: 'Any', delay },
                        ],
                        wallets: built.rows,
                        target: T1_PURE.address,
                        proves: provesRoute,
                    });
                    if (vouched) {
                        const kind = delay > 0 ? 'D' : 'I';
                        expect([shape, await signs(chainOfShape(kind + shape))]).toEqual([
                            shape,
                            true,
                        ]);
                    } else {
                        expect(provesRoute).toHaveBeenCalled();
                    }
                }
            }
        });
    });

    it('leaves a definition whose address its signatories do not derive as it is', async () => {
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            accounts: {
                [BOB]: def(BOB, { kind: 'multisig', signatories: [ALICE, CAROL], threshold: 2 }),
            },
        });
        expect(await list({}, true, provenOn({}))).toEqual([]);
    });

    it('stops at two collecting multisigs, the most a route can approve through', async () => {
        const first = deriveMultisigAddress([ALICE, BOB], 2);
        const second = deriveMultisigAddress([first, CAROL], 2);
        const third = deriveMultisigAddress([second, CAROL], 2);
        const entry = (address: string, signatories: string[], threshold = 2) =>
            [address, def(address, { kind: 'multisig', signatories, threshold })] as const;
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            accounts: Object.fromEntries([
                entry(third, [second, CAROL]),
                entry(second, [first, CAROL]),
                entry(first, [ALICE, BOB]),
            ]),
        });
        const rows = await list({}, true, provenOn({}));
        expect(rows.map(row => row.address).sort()).toEqual([first, second].sort());
        expect((await getWallets()).some(row => row.address === third)).toBe(false);
    });

    it('goes deeper when the multisigs on the way do not collect', async () => {
        const first = deriveMultisigAddress([ALICE, BOB], 1);
        const second = deriveMultisigAddress([first, CAROL], 1);
        const third = deriveMultisigAddress([second, CAROL], 1);
        const entry = (address: string, signatories: string[]) =>
            [address, def(address, { kind: 'multisig', signatories, threshold: 1 })] as const;
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            accounts: Object.fromEntries([
                entry(third, [second, CAROL]),
                entry(second, [first, CAROL]),
                entry(first, [ALICE, BOB]),
            ]),
        });
        const rows = await list({}, true, provenOn({}));
        expect(rows.map(row => row.address).sort()).toEqual([first, second, third].sort());
    });

    it('asks no proof of a multisig under a multisig on a key: its address is its signatories', async () => {
        const inner = deriveMultisigAddress([ALICE, BOB], 2);
        const outer = deriveMultisigAddress([inner, CAROL], 2);
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            accounts: {
                [outer]: def(outer, {
                    kind: 'multisig',
                    signatories: [inner, CAROL],
                    threshold: 2,
                }),
                [inner]: def(inner, { kind: 'multisig', signatories: [ALICE, BOB], threshold: 2 }),
            },
        });
        const provesRoute = jest.fn(async () => false);
        const rows = await list({}, true, provesRoute);
        expect(rows.map(row => row.address).sort()).toEqual([inner, outer].sort());
        expect(provesRoute).not.toHaveBeenCalled();
    });

    it('lists a pure on a multisig of a Ledger not connected here yet', async () => {
        const ledgerAddress = encodeAddress(key(44), 42);
        await addWallet({
            id: 'ledger',
            label: 'Ledger',
            source: 'ledger',
            address: ledgerAddress,
            createdAt: '2026-01-01T00:00:00.000Z',
            cryptoType: 'ed25519',
            ledger: {
                version: 1,
                protocol: 'generic',
                app: LEDGER_APP_NAME,
                cryptoType: 'ed25519',
                ss58Prefix: 42,
                publicKey: `0x${'2c'.repeat(32)}`,
                derivationPath: buildLedgerDerivationPath(0, 0),
                accountIndex: 0,
                addressOffset: 0,
            },
        } as StoredWallet);
        const onLedger = deriveMultisigAddress([ledgerAddress, BOB], 2);
        const point = T1_PURE;
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            accounts: {
                [onLedger]: def(onLedger, {
                    kind: 'multisig',
                    signatories: [ledgerAddress, BOB],
                    threshold: 2,
                }),
                [point.address]: def(point.address, { kind: 'pure_proxy' }),
            },
            networks: {
                [GENESIS]: {
                    pureMetas: { [point.address]: { ...point, status: 'unverified' } },
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: {},
                },
            },
        });
        const provesRoute = jest.fn(async () => false);
        const rows = await list({ [point.address]: [any(onLedger)] }, true, provesRoute);
        expect(rows.map(row => row.address).sort()).toEqual([onLedger, point.address].sort());
        expect(provesRoute).not.toHaveBeenCalled();
    });

    it('asks about a multisig row whose key has gone: no signatory here vouches for it', async () => {
        const gone = deriveMultisigAddress([BOB, CAROL], 2);
        await addWallet({
            id: 'gone',
            label: 'Gone',
            source: 'viewonly',
            address: gone,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { v: 1, kind: 'multisig', signatories: [BOB, CAROL], threshold: 2 },
        });
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            accounts: {
                [pure.address]: def(pure.address, { kind: 'pure_proxy' }),
                [gone]: def(gone, { kind: 'multisig', signatories: [BOB, CAROL], threshold: 2 }),
            },
            networks: {
                [GENESIS]: {
                    pureMetas: { [pure.address]: { ...pure, status: 'unverified' } },
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: {},
                },
            },
        });
        const provesRoute = jest.fn(async () => false);
        expect(await list({ [pure.address]: [any(gone)] }, true, provesRoute)).toEqual([]);
        expect(provesRoute).toHaveBeenCalledWith(pure.address, expect.anything());
    });

    it('asks no proof where a key here is itself the signatory or the proxy', async () => {
        const provesRoute = jest.fn(async () => false);
        await keepInRecoveryPackage(backup());
        const rows = await list({ [T1_PURE.address]: [any(ALICE)] }, true, provesRoute);
        expect(rows.map(row => row.address).sort()).toEqual([VAULT, T1_PURE.address].sort());
        expect(provesRoute).not.toHaveBeenCalled();
    });

    it('shows the proof the multisig it asks about, and leaves it out when refused', async () => {
        const provesRoute = jest.fn(
            async (_target: string, _wallets: readonly StoredWallet[]) => false
        );
        await addWallet(held({ v: 1, kind: 'delegated' }));
        await keepInRecoveryPackage(kept());
        expect(await list({}, true, provesRoute)).toEqual([]);
        const [target, wallets] = provesRoute.mock.calls[0];
        expect(target).toBe(onCarol);
        const asked = wallets.find(row => row.address === onCarol);
        expect(signerDescriptorOf(asked!)?.kind).toBe('multisig');
        expect((await getWallets()).some(row => row.address === onCarol)).toBe(false);
    });

    it('says the same on the page that adds a pure by hand', async () => {
        const delegated = held({ v: 1, kind: 'delegated' });
        const proves = jest.fn(async () => false);
        expect(
            await controlProven({
                relations: [any(ALICE)],
                wallets: [alice],
                target: pure.address,
                proves,
            })
        ).toBe(true);
        expect(proves).not.toHaveBeenCalled();
        expect(
            await controlProven({
                relations: [any(CAROL)],
                wallets: [alice, delegated],
                target: pure.address,
                proves,
            })
        ).toBe(false);
        expect(proves).toHaveBeenCalledTimes(1);
        proves.mockResolvedValue(true);
        expect(
            await controlProven({
                relations: [any(CAROL)],
                wallets: [alice, delegated],
                target: pure.address,
                proves,
            })
        ).toBe(true);
        expect(
            await controlProven({
                relations: [any(CAROL)],
                wallets: [alice, held()],
                target: pure.address,
                proves,
            })
        ).toBe(false);
        expect(proves).toHaveBeenCalledTimes(2);
    });
});

describe('a restore settling', () => {
    const row = (address: string) => ({ ...alice, id: address, address });

    it('repeats while the accounts this wallet signs for grow, each row answered once', async () => {
        const first = row(ALICE);
        const later = row(BOB);
        const signers = [1, 2, 3, 3];
        const list = jest
            .fn<Promise<StoredWallet[]>, []>()
            .mockResolvedValueOnce([first])
            .mockResolvedValueOnce([first, later])
            .mockResolvedValue([]);
        const delegate = jest.fn(async () => undefined);
        const settled = await settleRestoredRows({
            list,
            delegate,
            signers: async () => signers.shift() ?? 3,
        });
        expect(settled).toEqual([first, later]);
        expect(list).toHaveBeenCalledTimes(3);
        expect(delegate).toHaveBeenCalledTimes(3);
    });

    it('ends when a step keeps returning a row and nothing is gained', async () => {
        const same = row(ALICE);
        const list = jest.fn(async () => [same]);
        const settled = await settleRestoredRows({
            list,
            delegate: async () => undefined,
            signers: async () => 2,
        });
        expect(settled).toEqual([same]);
        expect(list).toHaveBeenCalledTimes(1);
    });

    it('ends when the count falls or cannot be read', async () => {
        for (const later of [
            async () => 1,
            async () => {
                throw new Error('storage failed');
            },
        ]) {
            const counts = [async () => 5, later];
            const list = jest.fn(async () => []);
            await settleRestoredRows({
                list,
                delegate: async () => undefined,
                signers: () => (counts.shift() ?? later)(),
            });
            expect(list).toHaveBeenCalledTimes(1);
        }
    });

    it('ends when the first count cannot be read either', async () => {
        const list = jest.fn(async () => []);
        await settleRestoredRows({
            list,
            delegate: async () => undefined,
            signers: async () => {
                throw new Error('storage failed');
            },
        });
        expect(list).toHaveBeenCalledTimes(1);
    });

    it('takes one round more for each gain, no more', async () => {
        for (const gains of [0, 1, 4]) {
            let reads = 0;
            const list = jest.fn(async () => []);
            await settleRestoredRows({
                list,
                delegate: async () => undefined,
                signers: async () => Math.min(reads++, gains),
            });
            expect(list).toHaveBeenCalledTimes(gains + 1);
        }
    });
});

describe('the one rule a multisig is kept by here (restore, Create, a setup)', () => {
    const at = { id: 'asked', createdAt: '2026-11-05T00:00:00.000Z' };
    const keyRow = (address: string): StoredWallet => ({
        ...at,
        id: `key-${address}`,
        label: 'Key',
        source: 'created',
        address,
    });
    const watchedRow = (address: string): StoredWallet => ({
        ...at,
        id: `watch-${address}`,
        label: 'Watched',
        source: 'viewonly',
        address,
    });
    const asked = (signatories: string[]) =>
        multisigAsked(at, deriveMultisigAddress(signatories, 2), signatories, 2);

    it('stands on a key signatory without reading the chain', async () => {
        const proves = jest.fn(async () => false);
        expect(
            await multisigKeptHere({
                asked: asked([ALICE, BOB]),
                wallets: [keyRow(ALICE)],
                proves,
            })
        ).toBe(true);
        expect(proves).not.toHaveBeenCalled();
    });

    it('asks the route to the watched signatory itself, through Any proxies only', async () => {
        const multisig = asked([BOB, CAROL]);
        const wallets = [keyRow(ALICE), watchedRow(BOB)];
        const proves = jest.fn(async () => true);
        expect(await multisigKeptHere({ asked: multisig, wallets, proves })).toBe(true);
        // Never the multisig's own proxies: they approve nothing as a signatory.
        expect(proves).toHaveBeenCalledWith(BOB, wallets, { throughProxies: true });
        expect(proves).toHaveBeenCalledTimes(1);
        expect(
            await multisigKeptHere({ asked: multisig, wallets, proves: async () => false })
        ).toBe(false);
    });

    it('keeps the route proof of the multisig for a signatory that signs by itself', async () => {
        const multisig = asked([BOB, CAROL]);
        const delegated: StoredWallet = {
            ...watchedRow(BOB),
            signer: { v: 1, kind: 'delegated' },
        };
        const proves = jest.fn(async () => true);
        expect(
            await multisigKeptHere({ asked: multisig, wallets: [keyRow(ALICE), delegated], proves })
        ).toBe(true);
        expect(proves).toHaveBeenCalledWith(multisig.address, expect.arrayContaining([multisig]));
    });

    it('reads nothing where no signatory is a row here, or no key here could start a route', async () => {
        const proves = jest.fn(async () => true);
        expect(
            await multisigKeptHere({ asked: asked([BOB, CAROL]), wallets: [keyRow(ALICE)], proves })
        ).toBe(false);
        expect(
            await multisigKeptHere({
                asked: asked([BOB, CAROL]),
                wallets: [watchedRow(BOB)],
                proves,
            })
        ).toBe(false);
        expect(proves).not.toHaveBeenCalled();
    });

    it('lets a read that fails say so, never taken for a no', async () => {
        await expect(
            multisigKeptHere({
                asked: asked([BOB, CAROL]),
                wallets: [keyRow(ALICE), watchedRow(BOB)],
                proves: async () => {
                    throw new Error('node gone');
                },
            })
        ).rejects.toThrow('node gone');
    });
});
