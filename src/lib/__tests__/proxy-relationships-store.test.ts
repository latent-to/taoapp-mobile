/**
 * The relations kept per network: what a read adds and marks, what a removal settled here deletes,
 * what nothing may write back, and the stored bytes never replaced by less.
 */
let mockStorage: Record<string, string> = {};
let mockActive: Record<string, unknown> | null = null;
const mockConsents = jest.fn<Promise<Set<string>>, [unknown, { real: string; delegate: string }[]]>(
    async () => new Set()
);

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockStorage[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
    },
}));

jest.mock('@/src/lib/network-boundaries', () => ({
    getActiveNetworkScope: () => {
        if (!mockActive) throw new Error('no network');
        return mockActive;
    },
}));

// The dev accounts shown here: on this phone, as any account (2026-10-30).
let mockShownDev: unknown[] = [];
// The dev accounts switched on, shown or not: what the unowned sweep reads.
let mockDevOn: string[] = [];
let mockSwitchesUnreadable = false;
jest.mock('../dev-accounts', () => ({
    getShownDevAccounts: () => mockShownDev,
    switchedOnDevAddresses: async () => {
        if (mockSwitchesUnreadable) throw new Error('unreadable switches');
        return mockDevOn;
    },
}));

jest.mock('../proxy-relations', () => ({
    ...jest.requireActual('../proxy-relations'),
    readRealPaysFeeConsents: (reader: unknown, pairs: { real: string; delegate: string }[]) =>
        mockConsents(reader, pairs),
}));

import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex } from '@polkadot/util';
import type { NetworkCacheScope } from '../network-cache-scope';
import type { ProxyRelationshipRow, RelationsRead } from '../proxy-relationships';
import type { PinnedStateReader } from '../proxy-relations';

type Store = typeof import('../proxy-relationships-store');

const GENESIS = `0x${'2f'.repeat(32)}`;
const bytes = (byte: number) => new Uint8Array(32).fill(byte);
const ss58 = (byte: number) => encodeAddress(bytes(byte), 42);
const hex = (byte: number) => u8aToHex(bytes(byte));
const REAL = ss58(1);
const BOB = ss58(2);
const KEY = '@taoapp:proxy_relations';
/** As the chain's event names it: hex keys. */
const RELATION = { real: hex(1), delegate: hex(2), proxyType: 'Staking', delay: 0 };
const wallet = (byte: number) => ({
    id: `w${byte}`,
    label: `W${byte}`,
    source: 'viewonly',
    address: ss58(byte),
    createdAt: '2026-10-01T00:00:00.000Z',
});
const reader = {} as PinnedStateReader;

const scope = (over: Partial<NetworkCacheScope> = {}): NetworkCacheScope => ({
    generation: 1,
    genesisHash: GENESIS,
    backendIdentity: 'none',
    customSessionId: null,
    persistence: 'persistent',
    ...over,
});

function activate(s: NetworkCacheScope, verified = true) {
    mockActive = {
        generation: s.generation,
        expectedGenesisHash: s.genesisHash,
        verifiedGenesisHash: verified ? s.genesisHash : null,
        apiBaseUrl: null,
        persistence: s.persistence,
        customSessionId: s.customSessionId,
    };
}

const read = (
    delegates: { delegate: number; proxyType?: string }[],
    block: number,
    over: Partial<RelationsRead> = {}
): RelationsRead => ({
    real: hex(1),
    block,
    relations: delegates.map(entry => ({
        delegate: hex(entry.delegate),
        proxyType: entry.proxyType ?? 'Staking',
        delay: 0,
    })),
    consenting: new Set(),
    ...over,
});

const stored = (): ProxyRelationshipRow[] =>
    (JSON.parse(mockStorage[KEY] ?? '{}') as Record<string, ProxyRelationshipRow[]>)[GENESIS] ?? [];

let store: Store;

beforeEach(() => {
    // The real account read is on this phone.
    mockStorage = { '@taoapp:wallets': JSON.stringify([wallet(1)]) };
    mockShownDev = [];
    mockDevOn = [];
    mockSwitchesUnreadable = false;
    mockConsents.mockClear();
    activate(scope());
    jest.resetModules();
    store = require('../proxy-relationships-store') as Store;
});

describe('a removal settled here', () => {
    it('deletes the relation; an older read cannot bring it back', async () => {
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        await store.forgetRelationship(scope(), RELATION, 100);
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 99)], 0);
        expect(stored()).toEqual([]);
    });

    it('keeps a relation a read after the removal block held again', async () => {
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 101)], 0);
        await store.forgetRelationship(scope(), RELATION, 100);
        expect(stored()).toHaveLength(1);
    });

    it('deletes a relation a later read already marked Not found', async () => {
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        await store.syncRelationships(scope(), [read([], 101)], 0);
        expect(stored()[0].verified).toBe(false);
        await store.forgetRelationship(scope(), RELATION, 100);
        expect(stored()).toEqual([]);
    });

    it('is not held off by an import saying it was found', async () => {
        await store.importRelationships({
            [GENESIS]: [
                {
                    id: 'proxy_x',
                    kind: 'proxy',
                    realAddress: REAL,
                    delegateAddress: BOB,
                    proxyType: 'Staking',
                    delay: 0,
                    createdAt: '2026-10-01T00:00:00.000Z',
                    verified: true,
                    realPaysFee: false,
                },
            ],
        });
        expect(stored()).toHaveLength(1);
        // A read past the removal block without it, then the import: still forgotten.
        await store.syncRelationships(scope(), [read([], 101)], 0);
        await store.importRelationships({ [GENESIS]: [{ ...stored()[0], verified: true }] });
        await store.forgetRelationship(scope(), RELATION, 100);
        expect(stored()).toEqual([]);
    });

    it('deletes after a restart, what any read saw forgotten with it', async () => {
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 101)], 0);
        jest.resetModules();
        store = require('../proxy-relationships-store') as Store;
        await store.forgetRelationship(scope(), RELATION, 100);
        expect(stored()).toEqual([]);
    });

    it('is written while the socket is down, the network still in view', async () => {
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        activate(scope(), false);
        await store.forgetRelationship(scope(), RELATION, 100);
        expect(stored()).toEqual([]);
    });

    it('reads who pays again for the pair on the next sync, a sibling type included', async () => {
        const both = [{ delegate: 2 }, { delegate: 2, proxyType: 'Transfer' }];
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read(both, 90)], pures: [] },
            0,
            () => false
        );
        mockConsents.mockClear();
        await store.forgetRelationship(scope(), RELATION, 100);
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2, proxyType: 'Transfer' }], 101)], pures: [] },
            0,
            () => false
        );
        expect(mockConsents).toHaveBeenCalledTimes(1);
    });
});

describe('what a sync writes', () => {
    it('writes nothing for a network left between the read and the write', async () => {
        const left = scope();
        activate(scope({ generation: 2 }));
        await store.syncRelationships(left, [read([{ delegate: 2 }], 90)], 0);
        expect(mockStorage[KEY]).toBeUndefined();
    });

    it('never writes back a relation of an account removed while it was read', async () => {
        await store.syncRelationships(scope(), [read([{ delegate: 3 }], 80)], 0);
        const startedAt = store.relationsEpoch();
        await store.forgetRelationshipsNaming(BOB, 'durable');
        await store.syncRelationships(
            scope(),
            [read([{ delegate: 2 }, { delegate: 3 }], 90)],
            startedAt
        );
        expect(stored().map(row => row.delegateAddress)).toEqual([ss58(3)]);
    });

    it('applies a read only for a real account still on this phone', async () => {
        mockStorage['@taoapp:wallets'] = JSON.stringify([]);
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        expect(mockStorage[KEY]).toBeUndefined();
    });

    it('applies a read for a dev account shown here as for any account, backup included', async () => {
        mockStorage['@taoapp:wallets'] = JSON.stringify([]);
        mockShownDev = [{ ...wallet(1), source: 'dev' }];
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        expect(stored().map(row => row.delegateAddress)).toEqual([ss58(2)]);
        // Its records go with a backup like any account's: the person adds and removes them.
        expect((await store.relationshipsForExport())[GENESIS]).toHaveLength(1);
    });

    it('lets a dev account’s records go when it is switched off, unless a stored row keeps them', async () => {
        mockStorage['@taoapp:wallets'] = JSON.stringify([]);
        mockShownDev = [{ ...wallet(1), source: 'dev' }];
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        expect(stored()).toHaveLength(1);
        // Kept by a stored row of the same address: they stay.
        mockStorage['@taoapp:wallets'] = JSON.stringify([wallet(1)]);
        await store.forgetDevAccountsRecords([REAL]);
        expect(stored()).toHaveLength(1);
        mockStorage['@taoapp:wallets'] = JSON.stringify([]);
        // What is kept about the account goes first, as a removal's does.
        const recovery = require('../wallet-recovery-store');
        const forget = jest.spyOn(recovery, 'forgetAccountRecords');
        await store.forgetDevAccountsRecords([REAL]);
        expect(stored()).toEqual([]);
        expect(forget).toHaveBeenCalledWith(REAL, 'durable');
        forget.mockRestore();
    });

    it('never writes back the relations of a real account removed while it was read', async () => {
        const startedAt = store.relationsEpoch();
        mockStorage['@taoapp:wallets'] = JSON.stringify([]);
        await store.forgetRelationshipsNaming(REAL, 'durable');
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], startedAt);
        expect(mockStorage[KEY]).toBeUndefined();
    });

    it('writes nothing for a network left while the wallets were read', async () => {
        const AsyncStorage = jest.requireMock('@react-native-async-storage/async-storage').default;
        const getItem = AsyncStorage.getItem.getMockImplementation();
        AsyncStorage.getItem.mockImplementation(async (key: string) => {
            if (key === '@taoapp:wallets') activate(scope({ generation: 2 }));
            return getItem(key);
        });
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        AsyncStorage.getItem.mockImplementation(getItem);
        expect(mockStorage[KEY]).toBeUndefined();
    });

    it('refuses a sync queued behind another once its network is left', async () => {
        const first = store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        const queued = store.syncRelationships(scope(), [read([{ delegate: 3 }], 91)], 0);
        activate(scope({ generation: 2 }));
        await Promise.all([first, queued]);
        expect(mockStorage[KEY]).toBeUndefined();
    });

    it('runs one sync after another', async () => {
        await Promise.all([
            store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0),
            store.syncRelationships(scope(), [read([], 91)], 0),
        ]);
        expect(stored().map(row => row.verified)).toEqual([false]);
    });

    it('writes an imported row read live once, then nothing while nothing changes', async () => {
        await store.importRelationships({
            [GENESIS]: [
                {
                    id: 'proxy_1',
                    kind: 'proxy',
                    realAddress: REAL,
                    delegateAddress: BOB,
                    proxyType: 'Staking',
                    delay: 0,
                    createdAt: '2026-10-01T00:00:00.000Z',
                    realPaysFee: false,
                },
            ],
        });
        const AsyncStorage = jest.requireMock('@react-native-async-storage/async-storage').default;
        AsyncStorage.setItem.mockClear();
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 91)], 0);
        expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
    });
});

describe('who pays the fees', () => {
    it('is not read again while the relations stand and the clock is fresh; a pull reads it', async () => {
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 90)], pures: [] },
            0,
            () => false
        );
        expect(mockConsents).toHaveBeenCalledTimes(1);
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 91)], pures: [] },
            0,
            () => false
        );
        expect(mockConsents).toHaveBeenCalledTimes(1);
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 92)], pures: [] },
            0,
            () => true
        );
        expect(mockConsents).toHaveBeenCalledTimes(2);
    });

    it('is read once a fee consent landed, the relations unchanged', async () => {
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 90)], pures: [] },
            0,
            () => false
        );
        store.markConsentsDue(scope(), hex(1));
        mockConsents.mockResolvedValueOnce(new Set([`${hex(1)}:${hex(2)}`]));
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 91)], pures: [] },
            0,
            () => false
        );
        expect(stored()[0].realPaysFee).toBe(true);
    });

    it('is read until a read reaches the block the change landed in', async () => {
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 90)], pures: [] },
            0,
            () => false
        );
        store.markConsentsDue(scope(), hex(1), 95);
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 91)], pures: [] },
            0,
            () => false
        );
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 96)], pures: [] },
            0,
            () => false
        );
        expect(mockConsents).toHaveBeenCalledTimes(3);
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 97)], pures: [] },
            0,
            () => false
        );
        expect(mockConsents).toHaveBeenCalledTimes(3);
    });

    it('is not read again for an account’s proxy of itself kept here', async () => {
        await store.importRelationships({
            [GENESIS]: [
                {
                    id: 'self',
                    kind: 'proxy',
                    realAddress: REAL,
                    delegateAddress: REAL,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2026-10-01T00:00:00.000Z',
                    realPaysFee: false,
                },
            ],
        });
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 90)], pures: [] },
            0,
            () => false
        );
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 91)], pures: [] },
            0,
            () => false
        );
        expect(mockConsents).toHaveBeenCalledTimes(1);
    });

    it('stays as it was when its read fails', async () => {
        mockConsents.mockRejectedValueOnce(new Error('down'));
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [read([{ delegate: 2 }], 90)], pures: [] },
            0,
            () => false
        );
        expect(stored()[0].realPaysFee).toBe(false);
    });
});

describe('the Not found a person forgets', () => {
    it('goes, and one a read found again stays', async () => {
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], 0);
        await store.forgetNotFoundRelationship(scope(), RELATION);
        expect(stored()).toHaveLength(1);
        await store.syncRelationships(scope(), [read([], 91)], 0);
        await store.forgetNotFoundRelationship(scope(), RELATION);
        expect(stored()).toEqual([]);
    });
});

describe('reading the rows', () => {
    const broken: ProxyRelationshipRow = {
        id: 'broken',
        kind: 'proxy',
        realAddress: 'not an address',
        delegateAddress: BOB,
        proxyType: 'Any',
        delay: 0,
        createdAt: '2026-10-01T00:00:00.000Z',
        realPaysFee: false,
    };

    it('shows the rows that read, and exports every row, right after a cold start', async () => {
        mockStorage[KEY] = JSON.stringify({
            [GENESIS]: [broken, { ...broken, id: 'ok', realAddress: REAL }],
        });
        expect(Object.values(await store.relationshipsForExport())[0]).toHaveLength(2);
        expect(store.relationshipsNow(store.relationsTokenOf(scope())).map(row => row.id)).toEqual([
            'ok',
        ]);
    });

    it('tells a reader mounted before the load once it lands', async () => {
        mockStorage[KEY] = JSON.stringify({ [GENESIS]: [{ ...broken, realAddress: REAL }] });
        const told = jest.fn();
        store.subscribeRelationships(told);
        expect(store.relationshipsNow(store.relationsTokenOf(scope()))).toEqual([]);
        await store.relationsLoaded();
        expect(told).toHaveBeenCalled();
        expect(store.relationshipsNow(store.relationsTokenOf(scope()))).toHaveLength(1);
    });

    it('takes a removed account’s rows that do not read with it, as the extension drops them', async () => {
        const broken = (delegate: string) => ({
            kind: 'proxy',
            realAddress: REAL,
            delegateAddress: delegate,
            proxyType: 'Staking',
            delay: 'soon',
        });
        await store.importRelationships({ [GENESIS]: [broken(BOB), broken(ss58(3))] });
        await store.forgetRelationshipsNaming(BOB, 'durable');
        expect(stored().map(row => row.delegateAddress)).toEqual([ss58(3)]);
    });

    it('takes the first of a file’s two rows of one relation', async () => {
        const row = (id: string) => ({
            id,
            kind: 'proxy',
            realAddress: REAL,
            delegateAddress: BOB,
            proxyType: 'Staking',
            delay: 0,
            createdAt: '2026-10-01T00:00:00.000Z',
            realPaysFee: false,
        });
        await store.importRelationships({ [GENESIS]: [row('first'), row('second')] });
        expect(stored().map(entry => entry.id)).toEqual(['first']);
    });

    it('takes the same file twice as once', async () => {
        const file = {
            [GENESIS]: [
                { kind: 'pure_proxy', realAddress: REAL },
                {
                    id: 'pp',
                    kind: 'pure_proxy',
                    realAddress: REAL,
                    delegateAddress: BOB,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2026-10-01T00:00:00.000Z',
                    realPaysFee: false,
                },
                {
                    id: 'self',
                    kind: 'proxy',
                    realAddress: REAL,
                    delegateAddress: REAL,
                    proxyType: 'Any',
                    delay: 0,
                    createdAt: '2026-10-01T00:00:00.000Z',
                    realPaysFee: false,
                },
            ],
        };
        await store.importRelationships(file);
        const AsyncStorage = jest.requireMock('@react-native-async-storage/async-storage').default;
        AsyncStorage.setItem.mockClear();
        await store.importRelationships(file);
        expect(AsyncStorage.setItem).not.toHaveBeenCalled();
        expect(stored()).toHaveLength(3);
    });

    it('keeps a backup’s rows of other kinds and rows that do not read as they are', async () => {
        const noId = { kind: 'pure_proxy', realAddress: REAL };
        await store.importRelationships({
            [GENESIS.toUpperCase().replace('0X', '0x')]: [noId, noId, 'junk', null],
        });
        expect(stored()).toEqual([noId, noId, 'junk', null]);
        expect(store.relationshipsNow(store.relationsTokenOf(scope()))).toEqual([]);
    });

    it('refuses every write over a key that does not read, and keeps its bytes', async () => {
        mockStorage[KEY] = '{not json';
        await expect(store.relationsLoaded()).rejects.toBeInstanceOf(
            store.UnreadableRelationsError
        );
        await expect(store.relationshipsForExport()).rejects.toBeInstanceOf(
            store.UnreadableRelationsError
        );
        await expect(store.forgetRelationshipsNaming(BOB, 'durable')).rejects.toBeInstanceOf(
            store.UnreadableRelationsError
        );
        await expect(
            store.importRelationships({ [GENESIS]: [{ ...broken, realAddress: REAL }] })
        ).rejects.toBeInstanceOf(store.UnreadableRelationsError);
        await expect(
            store.syncRelationships(scope(), [read([{ delegate: 3 }], 90)], 0)
        ).rejects.toBeInstanceOf(store.UnreadableRelationsError);
        expect(mockStorage[KEY]).toBe('{not json');
    });
});

describe('what a Pending read gives the sync', () => {
    const view = (byte: number) => ({
        account: hex(byte),
        blockNumber: 90,
        relations: [{ delegate: hex(9), proxyType: 'Any', delay: 0 }],
    });
    const views = new Map([1, 3].map(byte => [hex(byte), view(byte)]));
    const rows = [
        wallet(1),
        { ...wallet(3), signer: { v: 1, kind: 'pure_proxy' } },
        wallet(4),
    ] as never[];

    it('takes every account’s own relations, and a pure’s apart as its controllers', () => {
        expect(store.pendingRelationsOf(rows, views, GENESIS, scope())).toEqual({
            reals: [{ real: hex(1), block: 90, relations: view(1).relations }],
            pures: [{ real: hex(3), block: 90, relations: view(3).relations }],
        });
    });

    it('takes none from a read made on another network', () => {
        expect(store.pendingRelationsOf(rows, views, `0x${'11'.repeat(32)}`, scope())).toBeNull();
    });
});

describe('a sync asked for when due', () => {
    it('goes to the first reader in view that has accounts to read', () => {
        const idle = jest.fn(() => false);
        const reading = jest.fn(() => true);
        store.registerRelationsReader(idle);
        store.registerRelationsReader(reading);
        store.syncRelationshipsDue(scope());
        expect(idle).toHaveBeenCalledTimes(1);
        expect(reading).toHaveBeenCalledTimes(1);
        // Asked again within the clock: nothing.
        store.relationsAttempted(scope());
        store.syncRelationshipsDue(scope());
        expect(reading).toHaveBeenCalledTimes(1);
    });
});

describe('a restore’s proxy records', () => {
    const relationRow = {
        id: 'proxy_1',
        kind: 'proxy',
        realAddress: REAL,
        delegateAddress: BOB,
        proxyType: 'Staking',
        delay: 0,
        createdAt: '2026-10-01T00:00:00.000Z',
        realPaysFee: false,
    };
    const vault = (networkData: Record<string, unknown>) => ({
        version: 1 as const,
        updatedAt: '2026-10-29T00:00:00.000Z',
        accounts: [],
        networkData,
    });
    const backup = () => require('../wallet-backup') as typeof import('../wallet-backup');
    // A network a backup carries: Finney's.
    const FINNEY = '0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03';
    const kept = () => (JSON.parse(mockStorage[KEY]) as Record<string, unknown[]>)[FINNEY];

    it('are kept apart, under the genesis however it was spelled', async () => {
        await expect(
            backup().keepBackupRelations(
                vault({
                    [FINNEY.toUpperCase().replace('0X', '0x')]: {
                        proxyRelationships: [relationRow],
                    },
                })
            )
        ).resolves.toBe('kept');
        expect(kept()).toEqual([relationRow]);
        await expect(backup().keepBackupRelations(vault({}))).resolves.toBe('none');
    });

    it('go out again in the next file exactly as the extension wrote them', async () => {
        const rows = [
            { ...relationRow, id: 'proxy_8f2c' },
            { ...relationRow, id: 'chain-pure:1', kind: 'pure_proxy' },
            { ...relationRow, id: 'proxy_dup' },
            { ...relationRow, id: 'proxy_bad', delegateAddress: 'not an address' },
            'junk',
        ];
        const file = vault({ [FINNEY]: { proxyRelationships: rows } });
        await expect(backup().keepBackupRelations(file)).resolves.toBe('kept');
        await expect(backup().keepBackupRelations(file)).resolves.toBe('kept');
        const relations = await store.relationshipsForExport();
        const envelope = await backup().createWalletBackup([], 'hunter2 hunter2', { relations });
        const written = await backup().decryptWalletBackup(envelope, 'hunter2 hunter2');
        expect(
            (written.networkData as Record<string, { proxyRelationships: unknown[] }>)[FINNEY]
                .proxyRelationships
        ).toEqual([rows[0], rows[1], rows[3], rows[4]]);
    });

    it('never stop a restore when they cannot be kept, and are said so', async () => {
        mockStorage[KEY] = '{not json';
        await expect(
            backup().keepBackupRelations(vault({ [FINNEY]: { proxyRelationships: [relationRow] } }))
        ).resolves.toBe('failed');
        expect(mockStorage[KEY]).toBe('{not json');
        const { describeRestoreRun } =
            require('../backup-import') as typeof import('../backup-import');
        expect(
            describeRestoreRun({
                importMessage: 'Imported 1 account.',
                keptCount: 0,
                keptSaved: true,
                recordsKept: false,
            })
        ).toBe('Imported 1 account. The file’s proxy records could not be kept on this phone.');
        // A file of records alone that could not keep them never says the rest was kept.
        expect(
            describeRestoreRun({
                importMessage: null,
                keptCount: 0,
                keptSaved: true,
                recordsKept: false,
            })
        ).toBe('The file’s proxy records could not be kept on this phone.');
    });
});

describe('a node kept until you leave', () => {
    const session = scope({ customSessionId: 'custom-r', persistence: 'memory-only' });

    it('keeps its relations in memory only, gone when it ends', async () => {
        activate(session);
        await store.syncRelationships(session, [read([{ delegate: 2 }], 90)], 0);
        expect(mockStorage[KEY]).toBeUndefined();
        expect(store.relationshipsNow(store.relationsTokenOf(session))).toHaveLength(1);
        const { disposeCustomSessionCaches } =
            require('../network-cache-scope') as typeof import('../network-cache-scope');
        disposeCustomSessionCaches('custom-r');
        expect(store.relationshipsNow(store.relationsTokenOf(session))).toEqual([]);
    });

    it('leaves what a durable read saw of an account its session removed', async () => {
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 101)], 0);
        activate(session);
        await store.forgetRelationshipsNaming(BOB, session);
        activate(scope());
        // Held by a read after the removal's block: the durable network still knows it.
        await store.forgetRelationship(scope(), RELATION, 100);
        expect(stored().map(row => row.delegateAddress)).toEqual([BOB]);
    });

    it('lets a durable network write a relation to an account its session removed', async () => {
        const startedAt = store.relationsEpoch();
        activate(session);
        await store.forgetRelationshipsNaming(BOB, session);
        activate(scope());
        await store.syncRelationships(scope(), [read([{ delegate: 2 }], 90)], startedAt);
        expect(stored().map(row => row.delegateAddress)).toEqual([BOB]);
    });
});

describe('a pure’s controllers, kept for its badge (2026-10-30)', () => {
    const PURES = '@taoapp:pure_controllers';
    const pure = { ...wallet(3), signer: { v: 1, kind: 'pure_proxy' } };
    const pureRead = (delegates: number[], block: number) => ({
        real: hex(3),
        block,
        relations: delegates.map(byte => ({ delegate: hex(byte), proxyType: 'Any', delay: 0 })),
    });
    const sync = (block: number, delegates: number[], over: NetworkCacheScope = scope()) =>
        store.syncFromPendingRead(
            over,
            reader,
            { reals: [], pures: [pureRead(delegates, block)] },
            0,
            () => false
        );
    const kept = (over: NetworkCacheScope = scope()) =>
        // Kept by the pure's account key, as every relation here is.
        store.pureControllersNow(store.relationsTokenOf(over))[ss58(3)] ?? [];

    beforeEach(() => {
        mockStorage['@taoapp:wallets'] = JSON.stringify([wallet(1), pure]);
    });

    it('keeps them under a key of their own, never with the relations a backup carries', async () => {
        await sync(90, [2, 4]);
        expect(kept().map(relation => relation.delegate)).toEqual([hex(2), hex(4)]);
        expect(JSON.parse(mockStorage[PURES])[GENESIS][ss58(3)]).toHaveLength(2);
        expect(mockStorage[KEY]).toBeUndefined();
        expect(await store.relationshipsForExport()).toEqual({});
    });

    it('never lets a read older than a removal settled for it bring a controller back', async () => {
        await sync(90, [2, 4]);
        await store.forgetRelationship(
            scope(),
            { real: hex(3), delegate: hex(4), proxyType: 'Any', delay: 0 },
            100
        );
        await sync(99, [2, 4]);
        await sync(101, [2]);
        expect(kept().map(relation => relation.delegate)).toEqual([hex(2)]);
    });

    it('writes nothing for a pure no longer on this phone, or removed while it was read', async () => {
        mockStorage['@taoapp:wallets'] = JSON.stringify([wallet(1)]);
        await sync(90, [2]);
        expect(kept()).toEqual([]);
        mockStorage['@taoapp:wallets'] = JSON.stringify([wallet(1), pure]);
        const startedAt = store.relationsEpoch();
        await store.forgetRelationshipsNaming(ss58(3), 'durable');
        await store.syncFromPendingRead(
            scope(),
            reader,
            { reals: [], pures: [pureRead([2], 95)] },
            startedAt,
            () => false
        );
        expect(kept()).toEqual([]);
    });

    it('forgets them with the pure, on every network it was kept for', async () => {
        await sync(90, [2]);
        await store.forgetRelationshipsNaming(ss58(3), 'durable');
        expect(kept()).toEqual([]);
        expect(JSON.parse(mockStorage[PURES])[GENESIS]).toBeUndefined();
    });

    it('keeps them whatever the relations kept here read like', async () => {
        mockStorage[KEY] = '{not json';
        await sync(90, [2]);
        expect(kept().map(relation => relation.delegate)).toEqual([hex(2)]);
        expect(mockStorage[KEY]).toBe('{not json');
    });

    it('keeps a node’s in memory only, gone when it ends', async () => {
        const session = scope({ customSessionId: 'custom-p', persistence: 'memory-only' });
        activate(session);
        await sync(90, [2], session);
        expect(kept(session)).toHaveLength(1);
        expect(mockStorage[PURES]).toBeUndefined();
        const { disposeCustomSessionCaches } =
            require('../network-cache-scope') as typeof import('../network-cache-scope');
        disposeCustomSessionCaches('custom-p');
        expect(kept(session)).toEqual([]);
    });
});

describe('a pure controllers’ cache that does not read', () => {
    it('takes only what reads as relations, and is filled again by the next read', async () => {
        mockStorage['@taoapp:wallets'] = JSON.stringify([
            wallet(1),
            { ...wallet(3), signer: { v: 1, kind: 'pure_proxy' } },
        ]);
        mockStorage['@taoapp:pure_controllers'] = JSON.stringify({
            [GENESIS]: { [ss58(3)]: [null], [ss58(4)]: {} },
            other: null,
        });
        const token = store.relationsTokenOf(scope());
        store.pureControllersNow(token);
        await store.syncFromPendingRead(
            scope(),
            reader,
            {
                reals: [],
                pures: [
                    {
                        real: hex(3),
                        block: 90,
                        relations: [{ delegate: hex(2), proxyType: 'Any', delay: 0 }],
                    },
                ],
            },
            0,
            () => false
        );
        expect(store.pureControllersNow(token)[ss58(3)]).toHaveLength(1);
        expect(store.pureControllersNow(token)[ss58(4)]).toBeUndefined();
    });
});

describe('the unowned sweep', () => {
    it('leaves the rows of a dev account switched on but not shown', async () => {
        const alice = ss58(7);
        mockShownDev = [];
        mockStorage[KEY] = JSON.stringify({
            [GENESIS]: [{ id: 'alice', realAddress: alice, delegateAddress: ss58(8) }],
        });
        await expect(store.countUnownedRelations()).resolves.toEqual({
            orphaned: 1,
            unreadable: 0,
        });
        mockDevOn = [alice];
        await expect(store.dropUnownedRelations(true)).resolves.toEqual({
            orphaned: 0,
            unreadable: 0,
        });
        expect(JSON.parse(mockStorage[KEY])[GENESIS]).toHaveLength(1);
    });

    it('refuses while the dev account switches do not read, writing nothing', async () => {
        const rows = JSON.stringify({
            [GENESIS]: [{ id: 'gone', realAddress: ss58(7), delegateAddress: ss58(8) }],
        });
        mockStorage[KEY] = rows;
        mockSwitchesUnreadable = true;
        await expect(store.countUnownedRelations()).rejects.toThrow('unreadable switches');
        await expect(store.dropUnownedRelations(true)).rejects.toThrow('unreadable switches');
        expect(mockStorage[KEY]).toBe(rows);
    });

    it('refuses while the wallet list does not read, writing nothing', async () => {
        const rows = JSON.stringify({
            [GENESIS]: [{ id: 'mine', realAddress: REAL, delegateAddress: BOB }],
        });
        mockStorage[KEY] = rows;
        mockStorage['@taoapp:wallets'] = '{broken';
        await expect(store.countUnownedRelations()).rejects.toThrow();
        await expect(store.dropUnownedRelations(true)).rejects.toThrow();
        expect(mockStorage[KEY]).toBe(rows);
    });

    it('re-reads the wallet list inside its write: an account added meanwhile keeps its rows', async () => {
        const added = ss58(7);
        mockStorage[KEY] = JSON.stringify({
            [GENESIS]: [{ id: 'mine-now', realAddress: added, delegateAddress: ss58(8) }],
        });
        await expect(store.countUnownedRelations()).resolves.toEqual({
            orphaned: 1,
            unreadable: 0,
        });
        mockStorage['@taoapp:wallets'] = JSON.stringify([wallet(1), wallet(7)]);
        await expect(store.dropUnownedRelations(false)).resolves.toEqual({
            orphaned: 0,
            unreadable: 0,
        });
    });

    it('counts and removes exactly the rows no side of which is held here', async () => {
        const gone = ss58(7);
        const other = ss58(8);
        mockStorage[KEY] = JSON.stringify({
            [GENESIS]: [
                { id: 'owned', realAddress: REAL, delegateAddress: gone },
                { id: 'orphan', realAddress: gone, delegateAddress: other },
                { id: 'garbled', realAddress: 'not an address' },
                'junk',
            ],
        });
        await expect(store.countUnownedRelations()).resolves.toEqual({
            orphaned: 1,
            unreadable: 2,
        });
        // The orphaned row only; the unreadable stay until asked.
        await expect(store.dropUnownedRelations(false)).resolves.toEqual({
            orphaned: 1,
            unreadable: 0,
        });
        expect(
            (JSON.parse(mockStorage[KEY]) as Record<string, { id?: string }[]>)[GENESIS].map(row =>
                typeof row === 'string' ? row : row.id
            )
        ).toEqual(['owned', 'garbled', 'junk']);
        await expect(store.dropUnownedRelations(true)).resolves.toEqual({
            orphaned: 0,
            unreadable: 2,
        });
        expect(
            (JSON.parse(mockStorage[KEY]) as Record<string, { id?: string }[]>)[GENESIS].map(row =>
                typeof row === 'string' ? row : row.id
            )
        ).toEqual(['owned']);
    });

    it('a kept definition owns its rows: they are never counted', async () => {
        const kept = ss58(9);
        mockStorage[KEY] = JSON.stringify({
            [GENESIS]: [{ id: 'kept-owned', realAddress: kept, delegateAddress: ss58(8) }],
        });
        mockStorage['@taoapp:wallet_recovery_v1'] = JSON.stringify({
            schema: 1,
            quarantine: [],
            networks: {},
            accounts: {
                [kept]: {
                    address: kept,
                    id: 'k',
                    label: 'Kept',
                    createdAt: '2026-01-01T00:00:00.000Z',
                    signer: { kind: 'pure_proxy' },
                },
            },
        });
        await expect(store.countUnownedRelations()).resolves.toEqual({
            orphaned: 0,
            unreadable: 0,
        });
    });
});
