let mockStorage: Record<string, string> = {};
const mockWrites: string[] = [];
let mockActive: Record<string, unknown> | null = null;

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            mockWrites.push(key);
            mockStorage[key] = value;
        }),
        getItem: jest.fn(async (key: string) => mockStorage[key] ?? null),
        getAllKeys: jest.fn(async () => Object.keys(mockStorage)),
        multiRemove: jest.fn(async (keys: readonly string[]) => {
            for (const key of keys) delete mockStorage[key];
        }),
        removeItem: jest.fn(async (key: string) => {
            delete mockStorage[key];
        }),
    },
}));

jest.mock('@/src/lib/network-boundaries', () => ({
    getActiveNetworkScope: () => {
        if (!mockActive) throw new Error('no network');
        return mockActive;
    },
}));

import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { encodeAddress } from '@polkadot/util-crypto';
import { clearAccountCaches, isAccountScopedCacheKey } from '../account-cache-clear';
import {
    definitionRefusal,
    ANOTHER_DEFINITION_KEPT,
    CallDataNotKeptError,
    DefinitionRefusedError,
    keepMultisigAccount,
    keepPureProxyAccount,
    takesDefinitionInPlace,
    unlistedDefinitions,
} from '../account-definitions';
import {
    captureNetworkCacheScope,
    disposeCustomSessionCaches,
    genesisCacheKey,
} from '../network-cache-scope';
import { publicKeyOf } from '../proxy-relations';
import {
    clearRemovedDefault,
    exportRoutePreferences,
    forgetRoute,
    invalidateDefault,
    mergeRoutePreferences,
    parseRoutePreference,
    readRemovedDefault,
    readRoutePreference,
    rememberRoute,
    subscribeRoutePreferences,
    writeRemovedDefault,
} from '../route-preferences';
import { accountDetailFacts, signerDescriptorOf } from '../signer-descriptor';
import { keepChosenRoute } from '../signing-route';
import { callHashOf } from '../call-hash';
import { derivePureAddress, deriveMultisigAddress, emptyRecoveryPackage } from '../wallet-recovery';
import {
    forgetAccountRecords,
    keepInRecoveryPackage,
    loadRecoveryPackage,
    loadScopedRecoveryPackage,
    WALLET_RECOVERY_KEY,
} from '../wallet-recovery-store';
import { addWallet, getDurableWallets, getWallets, removeWallet } from '../wallet-store';

const key = (byte: number) => new Uint8Array(32).fill(byte);
const ALICE = encodeAddress(key(1), 42);
const BOB = encodeAddress(key(2), 42);
const CAROL = encodeAddress(key(3), 42);
// Testnet's, where our Testnet run below was made: a network a backup carries.
const GENESIS = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
const row = { id: 'id-1', label: 'Treasury', createdAt: '2026-10-15T00:00:00.000Z' };

/** The pure proxy our Testnet run created on Testnet (block 8 224 697, extrinsic 6). */
const T1_PURE = {
    address: '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6',
    spawner: '5Dcdnzwe316d2tnReWmta1PuiQMeyDJUvrRYnZoMCVtNUbr6',
    proxyType: 'Any',
    index: 0,
    height: 8224697,
    extIndex: 6,
};

function activate(persistence: 'persistent' | 'memory-only', genesis = GENESIS) {
    mockActive = {
        generation: 1,
        expectedGenesisHash: genesis,
        verifiedGenesisHash: genesis,
        apiBaseUrl: null,
        persistence,
        customSessionId: persistence === 'memory-only' ? 'custom-1' : null,
    };
}

beforeEach(() => {
    mockStorage = {};
    mockWrites.length = 0;
    activate('persistent');
});

// A session's rows and package never outlive the test that made them.
afterEach(() => disposeCustomSessionCaches('custom-1'));

describe('a multisig kept as an account', () => {
    it('writes its definition before its row, and the row mirrors it', async () => {
        const wallet = await keepMultisigAccount({
            ...row,
            signatories: [CAROL, ALICE, BOB],
            threshold: 2,
        });
        expect(wallet.address).toBe(deriveMultisigAddress([ALICE, BOB, CAROL], 2));
        expect(mockWrites).toEqual([WALLET_RECOVERY_KEY, '@taoapp:wallets']);
        const def = (await loadRecoveryPackage()).accounts[wallet.address];
        expect(def.signer).toEqual({
            kind: 'multisig',
            signatories: [CAROL, ALICE, BOB],
            threshold: 2,
        });
        const [stored] = await getWallets();
        expect(signerDescriptorOf(stored)).toEqual({
            v: 1,
            kind: 'multisig',
            signatories: [CAROL, ALICE, BOB],
            threshold: 2,
        });
    });

    it.each([
        ['one signatory', [ALICE], 1],
        ['a threshold above the signatories', [ALICE, BOB], 3],
        ['a signatory twice', [ALICE, ALICE], 2],
    ])('is refused with %s, and nothing is written', async (_name, signatories, threshold) => {
        await expect(keepMultisigAccount({ ...row, signatories, threshold })).rejects.toThrow(
            DefinitionRefusedError
        );
        expect(mockWrites).toEqual([]);
    });

    it('loses its definition only when the person removes the account', async () => {
        const wallet = await keepMultisigAccount({
            ...row,
            signatories: [ALICE, BOB],
            threshold: 2,
        });
        // A row lost without its removal (a write cut off): the definition stays and is offered again.
        await removeWallet(wallet.id);
        expect((await loadRecoveryPackage()).accounts[wallet.address]).toBeDefined();
        expect(unlistedDefinitions(await loadRecoveryPackage(), await getWallets())).toHaveLength(
            1
        );
        // Removed by the person: the definition goes first, and nothing is offered again.
        expect(await forgetAccountRecords(wallet.address, 'durable')).toBe(true);
        expect((await loadRecoveryPackage()).accounts[wallet.address]).toBeUndefined();
        expect(unlistedDefinitions(await loadRecoveryPackage(), await getWallets())).toEqual([]);
    });
});

describe('a multisig on a network that keeps nothing or is not verified now', () => {
    it('keeps its definition and row for good on a memory-only network', async () => {
        activate('memory-only');
        const wallet = await keepMultisigAccount({
            ...row,
            signatories: [ALICE, BOB, CAROL],
            threshold: 2,
            scope: captureNetworkCacheScope(),
        });
        disposeCustomSessionCaches('custom-1');
        expect((await loadRecoveryPackage()).accounts[wallet.address]).toBeDefined();
        expect((await getDurableWallets()).map(entry => entry.address)).toEqual([wallet.address]);
    });

    it('keeps the account when its calls cannot be, and says so', async () => {
        const call = '0x00006869';
        const scope = captureNetworkCacheScope();
        mockActive = { ...mockActive, generation: 2 };
        const kept = keepMultisigAccount({
            ...row,
            signatories: [ALICE, BOB, CAROL],
            threshold: 2,
            callData: { genesis: GENESIS, byHash: { [callHashOf(call)]: call } },
            scope,
        });
        await expect(kept).rejects.toBeInstanceOf(CallDataNotKeptError);
        const address = deriveMultisigAddress([ALICE, BOB, CAROL], 2);
        expect((await loadRecoveryPackage()).accounts[address]).toBeDefined();
        expect((await getWallets()).map(entry => entry.address)).toEqual([address]);
    });

    it('refuses calls of another network than the one asked', async () => {
        const call = '0x00006869';
        await expect(
            keepMultisigAccount({
                ...row,
                signatories: [ALICE, BOB, CAROL],
                threshold: 2,
                callData: {
                    genesis: `0x${'11'.repeat(32)}`,
                    byHash: { [callHashOf(call)]: call },
                },
                scope: captureNetworkCacheScope(),
            })
        ).rejects.toThrow(DefinitionRefusedError);
        expect(mockWrites).toEqual([]);
    });

    it('keeps its definition and row while the socket is down', async () => {
        mockActive = { ...mockActive, verifiedGenesisHash: null };
        const wallet = await keepMultisigAccount({
            ...row,
            signatories: [ALICE, BOB, CAROL],
            threshold: 2,
            scope: captureNetworkCacheScope(),
        });
        expect((await loadRecoveryPackage()).accounts[wallet.address]).toBeDefined();
        expect((await getWallets()).map(entry => entry.address)).toEqual([wallet.address]);
    });
});

describe('a multisig taken from a share', () => {
    it('keeps the call data filed under its own hash, and nothing else', async () => {
        const remark = '0x0000041234';
        const hash = callHashOf(remark);
        const wallet = await keepMultisigAccount({
            ...row,
            signatories: [ALICE, BOB],
            threshold: 2,
            source: 'taomsig',
            callData: {
                genesis: GENESIS,
                byHash: { [hash]: remark, [`0x${'00'.repeat(32)}`]: remark },
            },
        });
        const slice = (await loadRecoveryPackage()).networks[GENESIS];
        expect(slice.multisigPreimages).toEqual({ [`${wallet.address}:${hash}`]: remark });
        expect(signerDescriptorOf((await getWallets())[0])).toMatchObject({ kind: 'multisig' });
    });

    it('promotes a watched definition: the address proves the multisig whatever brought it', async () => {
        const address = deriveMultisigAddress([ALICE, BOB], 2);
        await keepInRecoveryPackage(
            {
                ...emptyRecoveryPackage(),
                accounts: {
                    [address]: {
                        address,
                        id: 'watched',
                        label: 'Watched',
                        createdAt: row.createdAt,
                        signer: { kind: 'watch_only' },
                    },
                },
            },
            'local'
        );
        await expect(
            keepMultisigAccount({
                ...row,
                signatories: [ALICE, BOB],
                threshold: 2,
                source: 'taomsig',
            })
        ).resolves.toMatchObject({ address });
        const def = (await loadRecoveryPackage()).accounts[address];
        expect(def.signer.kind).toBe('multisig');
        expect(def.id).toBe('watched');
        // A file still promotes nothing: it disagrees with what is kept, and is quarantined.
        const pure = T1_PURE.address;
        await keepInRecoveryPackage(
            {
                ...emptyRecoveryPackage(),
                accounts: {
                    [pure]: { ...def, address: pure, signer: { kind: 'watch_only' } },
                },
            },
            'local'
        );
        await keepInRecoveryPackage(
            {
                ...emptyRecoveryPackage(),
                accounts: { [pure]: { ...def, address: pure, signer: { kind: 'pure_proxy' } } },
            },
            'taomsig'
        );
        expect((await loadRecoveryPackage()).accounts[pure].signer.kind).toBe('watch_only');
    });
});

describe('a pure proxy kept as an account', () => {
    it('re-derives the T1 pure proxy from its creation point', () => {
        expect(
            derivePureAddress({
                spawner: T1_PURE.spawner,
                proxyTypeIndex: 0,
                index: T1_PURE.index,
                height: T1_PURE.height,
                extIndex: T1_PURE.extIndex,
            })
        ).toBe(T1_PURE.address);
    });

    it("keeps it only once the runtime's type index proves its creation point", async () => {
        await expect(
            keepPureProxyAccount({ ...row, genesis: GENESIS, meta: T1_PURE, proxyTypeIndex: null })
        ).rejects.toThrow('could not be checked yet');
        expect(mockWrites).toEqual([]);
        const verified = await keepPureProxyAccount({
            ...row,
            genesis: GENESIS,
            meta: T1_PURE,
            proxyTypeIndex: 0,
        });
        const slice = (await loadRecoveryPackage()).networks[GENESIS];
        expect(slice.pureMetas[verified.address].status).toBe('verified');
        expect(signerDescriptorOf((await getWallets())[0])).toEqual({ v: 1, kind: 'pure_proxy' });
    });

    it('keeps one made on a memory-only network in its session alone, gone when it ends', async () => {
        activate('memory-only');
        const scope = captureNetworkCacheScope();
        const kept = await keepPureProxyAccount({
            ...row,
            genesis: GENESIS,
            meta: T1_PURE,
            proxyTypeIndex: 0,
            scope,
        });
        expect(mockWrites).toEqual([]);
        expect(kept.ephemeral).toBe(true);
        expect((await loadScopedRecoveryPackage(scope)).accounts[kept.address]).toBeDefined();
        expect((await getWallets()).map(wallet => wallet.address)).toEqual([kept.address]);
        disposeCustomSessionCaches('custom-1');
        expect(await getWallets()).toEqual([]);
        expect((await loadScopedRecoveryPackage(scope)).accounts).toEqual({});
    });

    it('over a stored watched row keeps the row and the file as they are on a memory-only network', async () => {
        await addWallet({ ...row, source: 'viewonly', address: T1_PURE.address });
        const before = { ...mockStorage };
        activate('memory-only');
        const scope = captureNetworkCacheScope();
        await keepPureProxyAccount({
            ...row,
            genesis: GENESIS,
            meta: T1_PURE,
            proxyTypeIndex: 0,
            scope,
        });
        expect(mockStorage).toEqual(before);
        expect(signerDescriptorOf((await getWallets())[0])).toEqual({ v: 1, kind: 'pure_proxy' });
        expect(signerDescriptorOf((await getDurableWallets())[0])).toBeNull();
        disposeCustomSessionCaches('custom-1');
        expect(signerDescriptorOf((await getWallets())[0])).toBeNull();
    });

    it('is refused when its creation point derives another address', async () => {
        await expect(
            keepPureProxyAccount({
                ...row,
                genesis: GENESIS,
                meta: { ...T1_PURE, extIndex: 7 },
                proxyTypeIndex: 0,
            })
        ).rejects.toThrow('pure-address-mismatch');
        expect(mockWrites).toEqual([]);
    });
});

describe('a remembered route', () => {
    const real = publicKeyOf(ALICE);
    const route = {
        v: 2 as const,
        prefix: [
            {
                kind: 'proxy' as const,
                real,
                delegate: publicKeyOf(BOB),
                proxyType: 'Staking',
                delay: 0,
            },
        ],
        updatedAt: 1,
    };

    it("is kept per network and found whatever the account's spelling", async () => {
        await expect(rememberRoute(ALICE, route)).resolves.toBe(true);
        expect(await readRoutePreference(encodeAddress(key(1), 0))).toEqual(route);
        activate('persistent', `0x${'2f'.repeat(32)}`);
        expect(await readRoutePreference(ALICE)).toBeNull();
    });

    it("lives only in memory on a custom node's session", async () => {
        activate('memory-only');
        await rememberRoute(ALICE, route);
        expect(await readRoutePreference(ALICE)).toEqual(route);
        expect(Object.keys(mockStorage)).toEqual([]);
    });

    it('keeps the face it was set with', async () => {
        const faced = { ...route, mode: 'collect' as const, payer: publicKeyOf(BOB) };
        await rememberRoute(ALICE, faced);
        expect(await readRoutePreference(ALICE)).toEqual(faced);
    });

    it('a removed default leaves its one-shot marker until an explicit choice clears it', async () => {
        expect(await readRemovedDefault(ALICE)).toBeNull();
        await writeRemovedDefault(ALICE, 'gone');
        expect(await readRemovedDefault(ALICE)).toMatchObject({ reason: 'gone' });
        await clearRemovedDefault(ALICE);
        expect(await readRemovedDefault(ALICE)).toBeNull();
    });

    it('the person forgetting a default takes an older removal marker along', async () => {
        await writeRemovedDefault(ALICE, 'gone');
        await rememberRoute(ALICE, route);
        await forgetRoute(ALICE);
        expect(await readRoutePreference(ALICE)).toBeNull();
        expect(await readRemovedDefault(ALICE)).toBeNull();
    });

    it('tells every subscriber after a kept write, and lets one leave', async () => {
        const seen: number[] = [];
        const stop = subscribeRoutePreferences(() => seen.push(seen.length));
        await rememberRoute(ALICE, route);
        expect(seen).toHaveLength(1);
        await forgetRoute(ALICE);
        expect(seen).toHaveLength(2);
        stop();
        await rememberRoute(ALICE, route);
        expect(seen).toHaveLength(2);
    });

    it('invalidates only the exact default a plan judged: a newer one survives', async () => {
        await rememberRoute(ALICE, route);
        const newer = { ...route, updatedAt: 9 };
        // The plan judged `newer`, the store holds `route`: nothing is touched.
        expect(await invalidateDefault(ALICE, newer, 'gone')).toBe(false);
        expect(await readRoutePreference(ALICE)).toEqual(route);
        expect(await readRemovedDefault(ALICE)).toBeNull();
        // The plan judged exactly what is stored: removed, and the marker says why.
        expect(await invalidateDefault(ALICE, route, 'changed')).toBe(true);
        expect(await readRoutePreference(ALICE)).toBeNull();
        expect(await readRemovedDefault(ALICE)).toMatchObject({ reason: 'changed' });
    });

    it('never writes a removed marker into a network switched during invalidation', async () => {
        await rememberRoute(ALICE, route);
        const stop = subscribeRoutePreferences(() =>
            activate('persistent', `0x${'2f'.repeat(32)}`)
        );
        try {
            await invalidateDefault(ALICE, route, 'gone');
            expect(await readRemovedDefault(ALICE)).toBeNull();
            expect(mockWrites.filter(key => key.startsWith(`0x${'2f'.repeat(32)}:`))).toEqual([]);
        } finally {
            stop();
        }
    });

    it('travels in a backup by genesis, and merges newest-wins on restore', async () => {
        const otherGenesis = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
        // Another chain's defaults never travel: dropped from a backup, written nowhere.
        const unknownGenesis = `0x${'3a'.repeat(32)}`;
        await rememberRoute(ALICE, { ...route, updatedAt: 5 });
        // Only persistent stores travel: a custom session's defaults die with it.
        activate('memory-only', otherGenesis);
        await rememberRoute(ALICE, { ...route, updatedAt: 9 });
        activate('persistent');
        // Another chain's defaults kept here never travel.
        mockStorage[`0x${'3b'.repeat(32)}:route-preferences:v1`] = JSON.stringify({
            [real]: { ...route, updatedAt: 6 },
        });
        const carried = await exportRoutePreferences();
        expect(Object.keys(carried)).toEqual([GENESIS]);
        expect(carried[GENESIS][real]).toMatchObject({ prefix: route.prefix, updatedAt: 5 });
        // An incoming newer default wins; an older one loses; garbage is dropped quietly.
        await mergeRoutePreferences({
            [GENESIS]: {
                [real]: { ...route, updatedAt: 9, mode: 'collect' },
                ['not-a-key']: { ...route, updatedAt: 99 },
                [publicKeyOf(BOB)]: 'garbage',
            },
            'not-a-genesis': { [real]: { ...route, updatedAt: 99 } },
            [otherGenesis]: { [real]: { ...route, updatedAt: 3 } },
            [unknownGenesis]: { [real]: { ...route, updatedAt: 4 } },
        });
        expect(mockStorage[`${unknownGenesis}:route-preferences:v1`]).toBeUndefined();
        expect(await readRoutePreference(ALICE)).toMatchObject({ updatedAt: 9, mode: 'collect' });
        await mergeRoutePreferences({ [GENESIS]: { [real]: { ...route, updatedAt: 7 } } });
        expect(await readRoutePreference(ALICE)).toMatchObject({ updatedAt: 9 });
        // The other genesis store was written apart, read once that network is active.
        activate('persistent', otherGenesis);
        expect(await readRoutePreference(ALICE)).toMatchObject({ updatedAt: 3 });
        activate('persistent');
        // A migrated v1 (updatedAt 0) always loses to a dated incoming default.
        const legacy = { v: 1, hops: route.prefix };
        await mergeRoutePreferences({ [GENESIS]: { [real]: legacy } });
        expect(await readRoutePreference(ALICE)).toMatchObject({ updatedAt: 9 });
    });

    it('keeps the chooser’s word once its step signed', async () => {
        const live = {
            hops: route.prefix,
            modes: ['immediate'],
            block: null,
            stages: [{ fee: { payer: null } }],
        } as never as Parameters<typeof keepChosenRoute>[0]['route'];
        // The Default toggle on: the signed chain is remembered with its face.
        expect(await keepChosenRoute({ account: ALICE, route: live, remember: true })).toBe(true);
        expect(await readRoutePreference(ALICE)).toMatchObject({
            v: 2,
            prefix: route.prefix,
            mode: 'immediate',
            payer: null,
        });
        // Off: a stored default the signed chain matches is forgotten…
        expect(await keepChosenRoute({ account: ALICE, route: live, remember: false })).toBe(true);
        expect(await readRoutePreference(ALICE)).toBeNull();
        // …and any other default stays untouched.
        const other = {
            ...route,
            prefix: [{ ...route.prefix[0], proxyType: 'Any' }],
        };
        await rememberRoute(ALICE, other);
        expect(await keepChosenRoute({ account: ALICE, route: live, remember: false })).toBe(false);
        expect(await readRoutePreference(ALICE)).toEqual(other);
    });

    it('keeps the account’s own key as its default, without a payer', async () => {
        const own = {
            hops: [],
            modes: [],
            block: null,
            stages: [{ fee: { payer: publicKeyOf(ALICE) } }],
        } as never as Parameters<typeof keepChosenRoute>[0]['route'];
        expect(await keepChosenRoute({ account: ALICE, route: own, remember: true })).toBe(true);
        const kept = await readRoutePreference(ALICE);
        expect(kept).toMatchObject({ v: 2, prefix: [], mode: 'own-key' });
        expect(kept).not.toHaveProperty('payer');
    });

    it('keeps a chosen prefix rather than its completed signing chain', async () => {
        const tail = { ...route.prefix[0], real: publicKeyOf(BOB), delegate: publicKeyOf(CAROL) };
        const live = {
            hops: [...route.prefix, tail],
            modes: ['immediate'],
            block: null,
            stages: [{ fee: { payer: null } }],
        } as never;
        await keepChosenRoute({
            account: ALICE,
            route: live,
            remember: true,
            prefix: route.prefix,
        });
        expect(await readRoutePreference(ALICE)).toMatchObject({
            prefix: route.prefix,
            mode: 'immediate',
        });
    });

    it('deleting an account clears its defaults across genesis stores and custom memory', async () => {
        await rememberRoute(ALICE, route);
        await writeRemovedDefault(ALICE, 'gone');
        const otherGenesis = `0x${'2f'.repeat(32)}`;
        activate('persistent', otherGenesis);
        await rememberRoute(ALICE, route);
        const unrelated = {
            ...route,
            prefix: [
                { ...route.prefix[0], real: publicKeyOf(CAROL), delegate: publicKeyOf(CAROL) },
            ],
        };
        await rememberRoute(CAROL, unrelated);
        activate('memory-only');
        await rememberRoute(ALICE, route);
        await clearAccountCaches(ALICE);
        expect(await readRoutePreference(ALICE)).toBeNull();
        activate('persistent', otherGenesis);
        expect(await readRoutePreference(ALICE)).toBeNull();
        expect(await readRoutePreference(CAROL)).toEqual(unrelated);
        activate('persistent');
        expect(await readRoutePreference(ALICE)).toBeNull();
        expect(await readRemovedDefault(ALICE)).toBeNull();
    });

    it('is forgotten on request', async () => {
        await rememberRoute(ALICE, route);
        await forgetRoute(ALICE);
        expect(await readRoutePreference(ALICE)).toBeNull();
    });

    it('reads anything it does not understand as no preference', () => {
        expect(parseRoutePreference({ v: 3, prefix: route.prefix })).toBeNull();
        expect(parseRoutePreference({ v: 2, prefix: route.prefix })).toBeNull();
        expect(parseRoutePreference({ v: 1, hops: route.prefix })).toEqual({
            v: 2,
            prefix: route.prefix,
            updatedAt: 0,
        });
        expect(parseRoutePreference({ v: 1, hops: [] })).toBeNull();
        // No hops is the own key, and only with its own face.
        expect(parseRoutePreference({ v: 2, prefix: [], mode: 'own-key', updatedAt: 1 })).toEqual({
            v: 2,
            prefix: [],
            mode: 'own-key',
            updatedAt: 1,
        });
        expect(parseRoutePreference({ v: 2, prefix: [], updatedAt: 1 })).toBeNull();
        expect(
            parseRoutePreference({ v: 2, prefix: [], mode: 'immediate', updatedAt: 1 })
        ).toBeNull();
        expect(
            parseRoutePreference({ v: 1, hops: [{ kind: 'proxy', real, delay: 0 }] })
        ).toBeNull();
        expect(parseRoutePreference('route')).toBeNull();
    });

    it('sits under a key no account sweep can reach', () => {
        const storageKey = genesisCacheKey(
            {
                generation: 1,
                genesisHash: GENESIS,
                backendIdentity: 'none',
                customSessionId: null,
                persistence: 'persistent',
            },
            'route-preferences',
            'v1'
        );
        expect(isAccountScopedCacheKey(storageKey, ALICE)).toBe(false);
    });
});

describe('an address already known before its definition', () => {
    const watchedDef = (address: string) => ({
        ...emptyRecoveryPackage(),
        accounts: {
            [address]: {
                address,
                id: 'from-extension',
                label: 'Watched',
                createdAt: '2026-01-01T00:00:00.000Z',
                signer: { kind: 'watch_only' as const },
            },
        },
    });

    it('promotes a watched definition to the multisig the address proves', async () => {
        const address = deriveMultisigAddress([ALICE, BOB], 2);
        await keepInRecoveryPackage(watchedDef(address));
        await keepMultisigAccount({ ...row, signatories: [ALICE, BOB], threshold: 2 });
        const def = (await loadRecoveryPackage()).accounts[address];
        expect(def.signer.kind).toBe('multisig');
        expect(def.id).toBe('from-extension');
        expect((await loadRecoveryPackage()).quarantine).toEqual([]);
    });

    it('promotes a watched pure proxy only with a verified creation point', async () => {
        await keepInRecoveryPackage(watchedDef(T1_PURE.address));
        mockWrites.length = 0;
        await expect(
            keepPureProxyAccount({ ...row, genesis: GENESIS, meta: T1_PURE, proxyTypeIndex: null })
        ).rejects.toThrow(DefinitionRefusedError);
        expect(mockWrites).not.toContain('@taoapp:wallets');
        // A share's pure promotes nothing, verified or not: the share's trust, not this phone's.
        await expect(
            keepPureProxyAccount({
                ...row,
                genesis: GENESIS,
                meta: T1_PURE,
                proxyTypeIndex: 0,
                source: 'taomsig',
            })
        ).rejects.toThrow(DefinitionRefusedError);
        expect((await loadRecoveryPackage()).accounts[T1_PURE.address].signer.kind).toBe(
            'watch_only'
        );
        await keepPureProxyAccount({ ...row, genesis: GENESIS, meta: T1_PURE, proxyTypeIndex: 0 });
        expect((await loadRecoveryPackage()).accounts[T1_PURE.address].signer.kind).toBe(
            'pure_proxy'
        );
    });

    it('writes no row when the package keeps another creation point for the address', async () => {
        // A backup's point, unverified: kept by the restore, not by this door.
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            accounts: {
                [T1_PURE.address]: {
                    address: T1_PURE.address,
                    id: 'from-backup',
                    label: 'Pure',
                    createdAt: row.createdAt,
                    signer: { kind: 'pure_proxy' },
                },
            },
            networks: {
                [GENESIS]: {
                    pureMetas: {
                        [T1_PURE.address]: { ...T1_PURE, index: 1, status: 'unverified' },
                    },
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: {},
                },
            },
        });
        mockWrites.length = 0;
        await expect(
            keepPureProxyAccount({ ...row, genesis: GENESIS, meta: T1_PURE, proxyTypeIndex: 0 })
        ).rejects.toMatchObject({ reason: ANOTHER_DEFINITION_KEPT });
        expect(mockWrites).not.toContain('@taoapp:wallets');
    });

    it('gives an address already watched its definition in place', async () => {
        const address = deriveMultisigAddress([ALICE, BOB], 2);
        await addWallet({
            id: 'watched',
            label: 'Mine',
            source: 'viewonly',
            address,
            createdAt: '2026-01-01T00:00:00.000Z',
        });
        expect(unlistedDefinitions(await loadRecoveryPackage(), await getWallets())).toEqual([]);
        await keepMultisigAccount({ ...row, signatories: [ALICE, BOB], threshold: 2 });
        const wallets = await getWallets();
        expect(wallets).toHaveLength(1);
        expect(wallets[0]).toMatchObject({ id: 'watched', label: 'Mine' });
        expect(signerDescriptorOf(wallets[0])?.kind).toBe('multisig');
    });

    it('raises a row reached by a route to the definition its address proves', async () => {
        const address = deriveMultisigAddress([ALICE, BOB], 2);
        await addWallet({
            id: 'routed',
            label: 'Reached',
            source: 'viewonly',
            address,
            createdAt: '2026-01-01T00:00:00.000Z',
            signer: { v: 1, kind: 'delegated' },
        });
        await keepMultisigAccount({ ...row, signatories: [ALICE, BOB], threshold: 2 });
        const wallets = await getWallets();
        expect(wallets).toHaveLength(1);
        expect(wallets[0]).toMatchObject({ id: 'routed', label: 'Reached' });
        expect(signerDescriptorOf(wallets[0])?.kind).toBe('multisig');
    });

    it('settles the same pure proxy twice into one row', async () => {
        const first = await keepPureProxyAccount({
            ...row,
            genesis: GENESIS,
            meta: T1_PURE,
            proxyTypeIndex: 0,
        });
        const again = await keepPureProxyAccount({
            ...row,
            id: 'id-2',
            genesis: GENESIS,
            meta: T1_PURE,
            proxyTypeIndex: 0,
        });
        expect(again.id).toBe(first.id);
        expect(await getWallets()).toHaveLength(1);
    });

    it('tells the Account page its key type and a multisig’s signatories', () => {
        const base = { address: ALICE, source: 'viewonly' as const };
        // A key of this wallet says its curve; a legacy row without one is sr25519.
        expect(accountDetailFacts({ ...base, source: 'created' }).keyType).toBe('sr25519');
        expect(
            accountDetailFacts({ ...base, source: 'imported', cryptoType: 'ed25519' }).keyType
        ).toBe('ed25519');
        expect(accountDetailFacts({ ...base, source: 'dev' }).keyType).toBe('sr25519');
        expect(
            accountDetailFacts({
                ...base,
                source: 'ledger',
                ledger: { cryptoType: 'ed25519' } as never,
            }).keyType
        ).toBe('ed25519');
        // No key of this wallet, no key type: a watched address, a pure, a delegated account.
        expect(accountDetailFacts(base)).toEqual({ keyType: null, multisig: null });
        expect(accountDetailFacts({ ...base, signer: { v: 1, kind: 'pure_proxy' } }).keyType).toBe(
            null
        );
        expect(
            accountDetailFacts({
                address: deriveMultisigAddress([ALICE, BOB], 2),
                source: 'viewonly',
                signer: { v: 1, kind: 'multisig', signatories: [ALICE, BOB], threshold: 2 },
            })
        ).toEqual({ keyType: null, multisig: { threshold: 2, signatories: [ALICE, BOB] } });
    });

    it('offers a kept definition whose address is watched without it', async () => {
        const address = deriveMultisigAddress([ALICE, BOB], 2);
        await keepMultisigAccount({ ...row, signatories: [ALICE, BOB], threshold: 2 });
        await removeWallet(row.id);
        await addWallet({
            id: 'w',
            label: 'Plain',
            source: 'viewonly',
            address,
            createdAt: '2026-01-01T00:00:00.000Z',
        });
        expect(
            unlistedDefinitions(await loadRecoveryPackage(), await getWallets()).map(
                def => def.address
            )
        ).toEqual([address]);
    });

    it('files a creation point under the network however its genesis is spelled', async () => {
        await keepPureProxyAccount({
            ...row,
            genesis: GENESIS.toUpperCase().replace('0X', '0x'),
            meta: T1_PURE,
            proxyTypeIndex: 0,
        });
        expect(Object.keys((await loadRecoveryPackage()).networks)).toEqual([GENESIS]);
    });
});

describe('an unreadable route store', () => {
    it('reads as no preference and is never written over', async () => {
        const storageKey = `${GENESIS}:route-preferences:v1`;
        mockStorage[storageKey] = '{broken';
        expect(await readRoutePreference(ALICE)).toBeNull();
        await expect(
            rememberRoute(ALICE, {
                v: 2,
                prefix: [
                    { kind: 'multisig', multisig: publicKeyOf(BOB), signatory: publicKeyOf(ALICE) },
                ],
                updatedAt: 1,
            })
        ).rejects.toThrow();
        expect(mockStorage[storageKey]).toBe('{broken');
    });
});

describe('an address kept here as a multisig or a pure proxy', () => {
    it('is refused as a plain proxy by its name, a row or not', async () => {
        const wallet = await keepMultisigAccount({
            ...row,
            signatories: [ALICE, BOB],
            threshold: 2,
        });
        await removeWallet(wallet.id);
        expect(definitionRefusal(await loadRecoveryPackage(), wallet.address)).toBe(
            'Treasury is already kept here as a multisig.'
        );
        const pkg = emptyRecoveryPackage();
        pkg.accounts[CAROL] = {
            address: CAROL,
            id: 'pure-1',
            label: 'Vault',
            createdAt: row.createdAt,
            signer: { kind: 'pure_proxy' },
        };
        expect(definitionRefusal(pkg, CAROL)).toBe('Vault is already kept here as a pure proxy.');
    });

    it('lets any other address through', async () => {
        const pkg = emptyRecoveryPackage();
        pkg.accounts[ALICE] = {
            address: ALICE,
            id: 'watch-1',
            label: 'Watched',
            createdAt: row.createdAt,
            signer: { kind: 'watch_only' },
        };
        expect(definitionRefusal(pkg, ALICE)).toBeNull();
        expect(definitionRefusal(pkg, BOB)).toBeNull();
    });
});

describe('a row that becomes what its address proves, in place', () => {
    it('is a watched row or one reached by a route, never a key or a kept account', () => {
        const watched = { address: ALICE, source: 'viewonly' as const };
        expect(takesDefinitionInPlace(watched)).toBe(true);
        expect(takesDefinitionInPlace({ ...watched, signer: { v: 1, kind: 'delegated' } })).toBe(
            true
        );
        expect(takesDefinitionInPlace({ ...watched, signer: { v: 1, kind: 'pure_proxy' } })).toBe(
            false
        );
        const multisig = deriveMultisigAddress([ALICE, BOB], 2);
        expect(
            takesDefinitionInPlace({
                address: multisig,
                source: 'viewonly',
                signer: { v: 1, kind: 'multisig', signatories: [ALICE, BOB], threshold: 2 },
            })
        ).toBe(false);
        expect(takesDefinitionInPlace({ address: ALICE, source: 'created' })).toBe(false);
        expect(takesDefinitionInPlace({ address: ALICE, source: 'ledger' })).toBe(false);
    });
});
