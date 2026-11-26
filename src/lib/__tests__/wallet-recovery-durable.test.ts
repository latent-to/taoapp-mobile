let mockStorage: Record<string, string> = {};
let mockLoseWrites = false;
let mockActive: Record<string, unknown> | null = null;

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: {
        setItem: jest.fn(async (key: string, value: string) => {
            if (!mockLoseWrites) mockStorage[key] = value;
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

import { encodeAddress } from '@polkadot/util-crypto';
import { TAO_NETWORK_PROFILES } from '@/src/config/tao-network';
import { isAccountScopedCacheKey } from '../account-cache-clear';
import {
    disposeCustomSessionCaches,
    durableTokenOf,
    type NetworkCacheScope,
} from '../network-cache-scope';
import {
    buildExportNetworkData,
    callHashOf,
    emptyRecoveryPackage,
    MAX_PACKAGE_BYTES,
    MAX_PREIMAGE_BYTES,
    validateUntrustedDefinitions,
    type RecoveryPackage,
} from '../wallet-recovery';
import {
    forgetAccountRecords,
    forgetOwnPreimages,
    keepSharedCall,
    renameDefinition,
    ownPreimageRefs,
    keepInRecoveryPackage,
    keepOwnPreimage,
    loadRecoveryPackage,
    loadScopedRecoveryPackage,
    subscribeRecoveryPackage,
    NotKeptError,
    PREIMAGE_FRESH_MS,
    preimageReader,
    readIntents,
    recordIntent,
    RecoveryPackageFullError,
    subscribeIntents,
    updateIntent,
    WALLET_RECOVERY_KEY,
} from '../wallet-recovery-store';

/** The kept call bytes behind a hash, read the way production reads them: `preimageReader`. */
const readPreimage = async (
    target: Parameters<typeof preimageReader>[0],
    ref: Parameters<Awaited<ReturnType<typeof preimageReader>>>[0]
) => (await preimageReader(target))(ref);

// The two networks a backup carries: another chain's data never travels.
const GENESIS = TAO_NETWORK_PROFILES.finney.expectedGenesisHash;
const OTHER = TAO_NETWORK_PROFILES.testnet.expectedGenesisHash;
const MULTISIG = encodeAddress(new Uint8Array(32).fill(9), 42);
const CALL = '0x00006869'; // System.remark("hi")
const HASH = callHashOf(CALL);

function scope(overrides: Partial<NetworkCacheScope> = {}): NetworkCacheScope {
    return {
        generation: 1,
        genesisHash: GENESIS,
        backendIdentity: 'none',
        customSessionId: null,
        persistence: 'persistent',
        ...overrides,
    };
}

function activate(s: NetworkCacheScope, verified = true) {
    mockActive = {
        generation: s.generation,
        expectedGenesisHash: s.genesisHash,
        verifiedGenesisHash: verified ? s.genesisHash : null,
        apiBaseUrl: s.backendIdentity === 'none' ? null : s.backendIdentity,
        persistence: s.persistence,
        customSessionId: s.customSessionId,
    };
}

const ref = { kind: 'multisig', multisig: MULTISIG, callHash: HASH } as const;
const SESSION_INTENT = {
    id: 'int_aaaaaaaaaaaaaaaaaaaaaaaa',
    kind: 'create_pure',
    state: 'signing' as const,
    createdAt: '2026-10-29T00:00:00.000Z',
    spawner: MULTISIG,
};

beforeEach(() => {
    mockStorage = {};
    mockLoseWrites = false;
    activate(scope());
});

describe("keeping this phone's own call data before anything is signed", () => {
    it('keeps bytes that hash to their key, reads them back, and marks them its own', async () => {
        await keepOwnPreimage(scope(), ref, CALL);
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBe(CALL);
        const pkg = await loadRecoveryPackage();
        expect(pkg.networks[GENESIS].blob.taoappOwnPreimages).toEqual([`m:${MULTISIG}:${HASH}`]);
    });

    it('reads every kept call from one load of the package', async () => {
        await keepOwnPreimage(scope(), ref, CALL);
        const AsyncStorage = jest.requireMock('@react-native-async-storage/async-storage').default;
        AsyncStorage.getItem.mockClear();
        const read = await preimageReader(durableTokenOf(GENESIS));
        expect(read(ref)).toBe(CALL);
        expect(read({ ...ref, callHash: `0x${'00'.repeat(32)}` })).toBeNull();
        expect(read({ kind: 'announcement', callHash: HASH })).toBeNull();
        expect(AsyncStorage.getItem).toHaveBeenCalledTimes(1);
    });

    it('never marks as its own the same bytes a share or a backup already gave', async () => {
        await keepSharedCall(scope(), ref, CALL);
        await keepOwnPreimage(scope(), ref, CALL);
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBe(CALL);
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).toEqual([]);
    });

    it('keeps call data someone gave behind its hash, never as its own', async () => {
        await keepSharedCall(scope(), ref, CALL);
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBe(CALL);
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).toEqual([]);
        // Never collected: only this phone's own call data is ever let go.
        expect(await forgetOwnPreimages(scope(), [ref])).toBe(0);
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBe(CALL);
        await expect(
            keepSharedCall(scope(), { ...ref, callHash: `0x${'00'.repeat(32)}` }, CALL)
        ).rejects.toThrow(NotKeptError);
        await expect(keepSharedCall(scope(), ref, 'not hex')).rejects.toThrow(NotKeptError);
    });

    it('lists its own by their marks, an announcement and an operation alike', async () => {
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).toEqual([]);
        await keepOwnPreimage(scope(), ref, CALL);
        await keepOwnPreimage(scope(), { kind: 'announcement', callHash: HASH }, CALL);
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).toEqual(
            expect.arrayContaining([ref, { kind: 'announcement', callHash: HASH }])
        );
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).toHaveLength(2);
        expect(await ownPreimageRefs(durableTokenOf(`0x${'77'.repeat(32)}`))).toEqual([]);
    });

    it('marks an announcement with its delegate and real, and reads every older shape back', async () => {
        const delegate = `0x${'d1'.repeat(32)}`;
        const real = `0x${'e2'.repeat(32)}`;
        await keepOwnPreimage(
            scope(),
            { kind: 'announcement', callHash: HASH, delegate, real },
            CALL
        );
        await keepOwnPreimage(scope(), { kind: 'announcement', callHash: HASH, delegate }, CALL);
        await keepOwnPreimage(scope(), { kind: 'announcement', callHash: HASH }, CALL);
        const refs = await ownPreimageRefs(durableTokenOf(GENESIS));
        expect(refs).toEqual(
            expect.arrayContaining([
                { kind: 'announcement', callHash: HASH, delegate, real },
                { kind: 'announcement', callHash: HASH, delegate },
                { kind: 'announcement', callHash: HASH },
            ])
        );
        expect(refs).toHaveLength(3);
        // One copy of the bytes serves every mark.
        expect(
            await readPreimage(durableTokenOf(GENESIS), { kind: 'announcement', callHash: HASH })
        ).toBe(CALL);
    });

    it('keeps nothing when any byte of the call or any digit of its hash is wrong', async () => {
        const digits = '0123456789abcdef';
        const flip = (text: string, at: number) =>
            text.slice(0, at) + digits[(digits.indexOf(text[at]) + 1) % 16] + text.slice(at + 1);
        for (let at = 2; at < CALL.length; at++) {
            await expect(keepOwnPreimage(scope(), ref, flip(CALL, at))).rejects.toThrow(
                NotKeptError
            );
        }
        for (let at = 2; at < HASH.length; at++) {
            await expect(
                keepOwnPreimage(scope(), { ...ref, callHash: flip(HASH, at) }, CALL)
            ).rejects.toThrow(NotKeptError);
        }
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBeUndefined();
    });

    it('throws when the write did not land, so the caller signs nothing', async () => {
        mockLoseWrites = true;
        await expect(keepOwnPreimage(scope(), ref, CALL)).rejects.toThrow(NotKeptError);
    });

    it('is refused on a network this session has not verified', async () => {
        activate(scope(), false);
        await expect(keepOwnPreimage(scope(), ref, CALL)).rejects.toThrow(NotKeptError);
    });

    it('keeps it for a memory-only session in that session alone, gone when it ends', async () => {
        const custom = scope({ customSessionId: 'custom-1', persistence: 'memory-only' });
        activate(custom);
        const AsyncStorage = jest.requireMock('@react-native-async-storage/async-storage').default;
        AsyncStorage.setItem.mockClear();
        await keepOwnPreimage(custom, ref, CALL);
        await keepSharedCall(custom, { kind: 'announcement', callHash: HASH }, CALL);
        await recordIntent(custom, SESSION_INTENT);
        expect(AsyncStorage.setItem).not.toHaveBeenCalled();
        expect(await readPreimage(custom, ref)).toBe(CALL);
        expect(await readPreimage(custom, { kind: 'announcement', callHash: HASH })).toBe(CALL);
        expect((await readIntents(custom)).map(entry => entry.id)).toEqual([SESSION_INTENT.id]);
        // Finney's own data, on the same genesis, sees none of it.
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBeNull();
        expect(await readIntents(durableTokenOf(GENESIS))).toEqual([]);
        disposeCustomSessionCaches('custom-1');
        expect(await readPreimage(custom, ref)).toBeNull();
        expect(await readIntents(custom)).toEqual([]);
    });

    it('lets a session forget what it kept, the file left as it is', async () => {
        await recordIntent(scope(), SESSION_INTENT);
        const before = mockStorage[WALLET_RECOVERY_KEY];
        const custom = scope({ customSessionId: 'custom-4', persistence: 'memory-only' });
        activate(custom);
        // A node on Finney's genesis, unproven, sees none of Finney's intents either.
        expect(await readIntents(custom)).toEqual([]);
        await keepInRecoveryPackage(
            validateUntrustedDefinitions({
                source: 'local',
                accounts: [
                    {
                        id: 'w9',
                        label: 'Session',
                        address: MULTISIG,
                        signer: { kind: 'watch_only' },
                    },
                ],
                networks: {},
            }),
            'local',
            custom
        );
        expect((await loadScopedRecoveryPackage(custom)).accounts[MULTISIG]).toBeDefined();
        await expect(forgetAccountRecords(MULTISIG, custom)).resolves.toBe(true);
        expect((await loadScopedRecoveryPackage(custom)).accounts[MULTISIG]).toBeUndefined();
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBe(before);
        disposeCustomSessionCaches('custom-4');
    });

    it('refuses a memory-only session no longer in view', async () => {
        const custom = scope({ customSessionId: 'custom-2', persistence: 'memory-only' });
        await expect(keepOwnPreimage(custom, ref, CALL)).rejects.toThrow(NotKeptError);
        await expect(recordIntent(custom, SESSION_INTENT)).rejects.toThrow(NotKeptError);
    });

    it('refuses a write queued behind another when its network is left meanwhile', async () => {
        const first = keepOwnPreimage(scope(), ref, CALL);
        const queued = recordIntent(scope(), SESSION_INTENT);
        activate(scope({ generation: 2 }));
        await expect(first).rejects.toThrow(NotKeptError);
        await expect(queued).rejects.toThrow(NotKeptError);
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBeUndefined();
    });

    it('leaves Finney’s marks alone when an unproven node on its genesis keeps a call', async () => {
        const start = Date.now();
        const now = jest.spyOn(Date, 'now').mockReturnValue(start);
        await keepOwnPreimage(scope(), ref, CALL);
        const custom = scope({ customSessionId: 'custom-3', persistence: 'memory-only' });
        activate(custom);
        // Kept later on the node: under its session's key, not Finney's.
        now.mockReturnValue(start + PREIMAGE_FRESH_MS / 2);
        await keepOwnPreimage(custom, ref, CALL);
        activate(scope());
        now.mockReturnValue(start + PREIMAGE_FRESH_MS + 1);
        // Finney's own mark is past fresh: its call is collected, the node's later keep aside.
        await expect(forgetOwnPreimages(scope(), [ref])).resolves.toBe(1);
        disposeCustomSessionCaches('custom-3');
        now.mockRestore();
    });

    it('shows an unproven node on Finney’s genesis none of Finney’s pures', async () => {
        mockStorage[WALLET_RECOVERY_KEY] = JSON.stringify({
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: { [MULTISIG]: { address: MULTISIG } },
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: {},
                },
            },
        });
        const custom = scope({ customSessionId: 'custom-5', persistence: 'memory-only' });
        activate(custom);
        expect((await loadScopedRecoveryPackage(custom)).networks).toEqual({});
        expect(
            Object.keys((await loadScopedRecoveryPackage(scope())).networks[GENESIS].pureMetas)
        ).toEqual([MULTISIG]);
    });

    it('renames a session’s own definition, and tells who reads the list', async () => {
        const custom = scope({ customSessionId: 'custom-6', persistence: 'memory-only' });
        activate(custom);
        const told = jest.fn();
        const leave = subscribeRecoveryPackage(told);
        await keepInRecoveryPackage(
            validateUntrustedDefinitions({
                source: 'local',
                accounts: [
                    {
                        id: 'w9',
                        label: 'Session',
                        address: MULTISIG,
                        signer: { kind: 'watch_only' },
                    },
                ],
                networks: {},
            }),
            'local',
            custom
        );
        expect(told).toHaveBeenCalledTimes(1);
        await expect(renameDefinition(MULTISIG, 'Renamed', custom)).resolves.toBe(true);
        expect((await loadScopedRecoveryPackage(custom)).accounts[MULTISIG].label).toBe('Renamed');
        expect((await loadRecoveryPackage()).accounts[MULTISIG]).toBeUndefined();
        disposeCustomSessionCaches('custom-6');
        expect(told).toHaveBeenCalledTimes(3);
        leave();
    });

    it('moves an intent on while the socket is down, the network still in view', async () => {
        await recordIntent(scope(), SESSION_INTENT);
        activate(scope(), false);
        await updateIntent(scope(), SESSION_INTENT.id, { state: 'absent' });
        expect((await readIntents(scope()))[0].state).toBe('absent');
        await expect(keepOwnPreimage(scope(), ref, CALL)).rejects.toThrow(NotKeptError);
    });

    it('takes a call of exactly the budget and refuses one byte more', async () => {
        const call = (bytes: number) => `0x${'00'.repeat(bytes)}`;
        const fits = call(MAX_PREIMAGE_BYTES);
        await keepOwnPreimage(scope(), { ...ref, callHash: callHashOf(fits) }, fits);
        const over = call(MAX_PREIMAGE_BYTES + 1);
        await expect(
            keepOwnPreimage(scope(), { ...ref, callHash: callHashOf(over) }, over)
        ).rejects.toThrow(NotKeptError);
    });
});

describe('one gate for every path into the package', () => {
    it('quarantines a merged preimage that does not hash to its key, keeping nothing of it', async () => {
        const forged: RecoveryPackage = {
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: {},
                    multisigPreimages: { [`${MULTISIG}:${HASH}`]: '0x00006868' },
                    announcementPreimages: { [HASH]: '0x00006868' },
                    blob: {},
                },
            },
        };
        const kept = await keepInRecoveryPackage(forged, 'taomsig');
        expect(kept.networks[GENESIS].multisigPreimages).toEqual({});
        expect(kept.networks[GENESIS].announcementPreimages).toEqual({});
        expect(kept.quarantine.map(record => record.issue)).toEqual([
            'preimage-hash-mismatch',
            'preimage-hash-mismatch',
        ]);
    });

    it('refuses a write that would grow the package past its budget, and keeps what was there', async () => {
        await keepOwnPreimage(scope(), ref, CALL);
        const before = mockStorage[WALLET_RECOVERY_KEY];
        const huge: RecoveryPackage = {
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: {},
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: { notes: 'x'.repeat(MAX_PACKAGE_BYTES) },
                },
            },
        };
        await expect(keepInRecoveryPackage(huge)).rejects.toThrow(RecoveryPackageFullError);
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBe(before);
    });

    it('says a signature waiting on a package already past its budget was not signed', async () => {
        const full: RecoveryPackage = {
            ...emptyRecoveryPackage(),
            networks: {
                [OTHER]: {
                    pureMetas: {},
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: { notes: 'x'.repeat(MAX_PACKAGE_BYTES - 1024), more: 'y'.repeat(2048) },
                },
            },
        };
        mockStorage[WALLET_RECOVERY_KEY] = JSON.stringify(full);
        expect((await loadRecoveryPackage()).networks[OTHER]).toBeDefined();
        const before = mockStorage[WALLET_RECOVERY_KEY];
        await expect(keepOwnPreimage(scope(), ref, CALL)).rejects.toThrow(
            'There is no room left to keep this on the phone. Nothing was signed.'
        );
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBe(before);
    });
});

describe('removing call data', () => {
    const imported = callHashOf('0x00006868');
    const later = () => {
        const now = Date.now() + PREIMAGE_FRESH_MS;
        jest.spyOn(Date, 'now').mockReturnValue(now);
    };

    afterEach(() => jest.restoreAllMocks());

    beforeEach(async () => {
        await keepOwnPreimage(scope(), ref, CALL);
        later();
        // The same network's data from a backup: not this phone's.
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: {},
                    multisigPreimages: { [`${MULTISIG}:${imported}`]: '0x00006868' },
                    announcementPreimages: {},
                    blob: {},
                },
            },
        });
    });

    it('removes only what this phone wrote, and only on the network asked', async () => {
        const importedRef = { ...ref, callHash: imported };
        activate(scope({ genesisHash: OTHER }));
        expect(await forgetOwnPreimages(scope({ genesisHash: OTHER }), [ref])).toBe(0);
        activate(scope());
        expect(await forgetOwnPreimages(scope(), [importedRef])).toBe(0);
        expect(await readPreimage(durableTokenOf(GENESIS), importedRef)).toBe('0x00006868');
        expect(await forgetOwnPreimages(scope(), [ref, importedRef])).toBe(1);
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBeNull();
        expect((await loadRecoveryPackage()).networks[GENESIS].blob.taoappOwnPreimages).toEqual([]);
    });

    it('never removes what this run kept a moment ago: its signature may not be journalled yet', async () => {
        const fresh = { ...ref, callHash: callHashOf('0x0000686a') };
        await keepOwnPreimage(scope(), fresh, '0x0000686a');
        expect(await forgetOwnPreimages(scope(), [fresh])).toBe(0);
        expect(await readPreimage(durableTokenOf(GENESIS), fresh)).toBe('0x0000686a');
        later();
        expect(await forgetOwnPreimages(scope(), [fresh])).toBe(1);
    });

    it('a call announced from here with bytes a share gave is ours, and never collected', async () => {
        const delegate = `0x${'0c'.repeat(32)}`;
        const announced = { kind: 'announcement', callHash: HASH, delegate } as const;
        await keepSharedCall(scope(), { kind: 'announcement', callHash: HASH }, CALL);
        await keepOwnPreimage(scope(), announced, CALL);
        // Announced from here: not the alarm of an announcement made elsewhere.
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).toEqual(
            expect.arrayContaining([announced])
        );
        later();
        // Let go as announced from here, the bytes it did not write stay.
        expect(await forgetOwnPreimages(scope(), [announced])).toBe(0);
        expect(await readPreimage(durableTokenOf(GENESIS), announced)).toBe(CALL);
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).not.toEqual(
            expect.arrayContaining([announced])
        );
        // Kept on this phone as foreign, and nothing of that travels in a file.
        expect(JSON.stringify(mockStorage[WALLET_RECOVERY_KEY])).toContain(
            'taoappForeignPreimages'
        );
        await keepOwnPreimage(scope(), { ...announced, delegate: `0x${'0d'.repeat(32)}` }, CALL);
        const exported = buildExportNetworkData(await loadRecoveryPackage(), {});
        expect(exported[GENESIS]).not.toHaveProperty('taoappForeignPreimages');
        expect(exported[GENESIS]).not.toHaveProperty('taoappOwnPreimages');
    });

    it('files every foreign call of its own, so none of them is ever collected', async () => {
        const other = '0x00006969';
        const delegate = `0x${'0e'.repeat(32)}`;
        const first = { kind: 'announcement', callHash: HASH, delegate } as const;
        const second = { kind: 'announcement', callHash: callHashOf(other), delegate } as const;
        await keepSharedCall(scope(), { kind: 'announcement', callHash: HASH }, CALL);
        await keepSharedCall(scope(), { kind: 'announcement', callHash: second.callHash }, other);
        await keepOwnPreimage(scope(), first, CALL);
        await keepOwnPreimage(scope(), second, other);
        later();
        expect(await forgetOwnPreimages(scope(), [first, second])).toBe(0);
        expect(await readPreimage(durableTokenOf(GENESIS), first)).toBe(CALL);
        expect(await readPreimage(durableTokenOf(GENESIS), second)).toBe(other);
    });

    it("keeps an announced call's bytes until every delegate that announced it lets go", async () => {
        const first = `0x${'0a'.repeat(32)}`;
        const second = `0x${'0b'.repeat(32)}`;
        const announced = (delegate: string) =>
            ({ kind: 'announcement', callHash: HASH, delegate }) as const;
        await keepOwnPreimage(scope(), announced(first), CALL);
        await keepOwnPreimage(scope(), announced(second), CALL);
        // Kept without its delegate: listed as ours, never collected.
        await keepOwnPreimage(scope(), { kind: 'announcement', callHash: imported }, '0x00006868');
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).toEqual(
            expect.arrayContaining([
                announced(first),
                announced(second),
                { kind: 'announcement', callHash: imported },
            ])
        );
        later();
        expect(await forgetOwnPreimages(scope(), [announced(first)])).toBe(0);
        expect(await readPreimage(durableTokenOf(GENESIS), announced(second))).toBe(CALL);
        expect(await forgetOwnPreimages(scope(), [announced(second)])).toBe(1);
        expect(await readPreimage(durableTokenOf(GENESIS), announced(second))).toBeNull();
    });

    it('one delegate announcing the same call against two reals keeps its bytes until both go', async () => {
        const delegate = `0x${'0c'.repeat(32)}`;
        const announced = (real: string) =>
            ({ kind: 'announcement', callHash: HASH, delegate, real }) as const;
        const first = announced(`0x${'1a'.repeat(32)}`);
        const second = announced(`0x${'1b'.repeat(32)}`);
        await keepOwnPreimage(scope(), first, CALL);
        await keepOwnPreimage(scope(), second, CALL);
        expect(await ownPreimageRefs(durableTokenOf(GENESIS))).toEqual(
            expect.arrayContaining([first, second])
        );
        later();
        expect(await forgetOwnPreimages(scope(), [first])).toBe(0);
        expect(await readPreimage(durableTokenOf(GENESIS), second)).toBe(CALL);
        expect(await forgetOwnPreimages(scope(), [second])).toBe(1);
        expect(await readPreimage(durableTokenOf(GENESIS), second)).toBeNull();
    });

    it('sits under a key no account sweep can reach', () => {
        expect(isAccountScopedCacheKey(WALLET_RECOVERY_KEY, MULTISIG)).toBe(false);
    });
});

describe('creation intents', () => {
    const intent = {
        id: 'int_0123456789abcdef01234567',
        kind: 'create_pure',
        state: 'signing' as const,
        createdAt: '2026-10-15T00:00:00.000Z',
        spawner: MULTISIG,
    };

    it('are kept before signing, read back, and moved on in place', async () => {
        await recordIntent(scope(), intent);
        await updateIntent(scope(), intent.id, {
            state: 'submitted',
            extrinsicHash: '0xab',
        });
        expect(await readIntents(durableTokenOf(GENESIS))).toEqual([
            { ...intent, state: 'submitted', extrinsicHash: '0xab' },
        ]);
    });

    it('tell whoever settles them of a move, and of nothing that moved none', async () => {
        await recordIntent(scope(), intent);
        const told = jest.fn();
        const stop = subscribeIntents(told);
        await updateIntent(scope(), intent.id, {
            state: 'submitted',
            extrinsicHash: '0xab',
        });
        expect(told).toHaveBeenCalledTimes(1);
        await updateIntent(
            scope(),
            intent.id,
            { state: 'absent' },
            kept => kept.state === 'signing'
        );
        await updateIntent(scope(), 'int_ffffffffffffffffffffffff', {
            state: 'absent',
        });
        expect(told).toHaveBeenCalledTimes(1);
        stop();
    });

    it('are let go only while still unsent: a signature that went out is never overwritten', async () => {
        await recordIntent(scope(), intent);
        await updateIntent(scope(), intent.id, {
            state: 'submitted',
            extrinsicHash: '0xab',
        });
        await updateIntent(
            scope(),
            intent.id,
            { state: 'absent' },
            kept => kept.state === 'signing'
        );
        expect((await readIntents(durableTokenOf(GENESIS)))[0]).toMatchObject({
            state: 'submitted',
        });
        await updateIntent(
            scope(),
            intent.id,
            { state: 'absent' },
            kept => kept.state === 'submitted'
        );
        expect((await readIntents(durableTokenOf(GENESIS)))[0]).toMatchObject({ state: 'absent' });
    });

    it('decide on the intent as the same write finds it, not as it was read before', async () => {
        await recordIntent(scope(), intent);
        // The signature's write is queued first; the poller's, decided on `signing`, after it.
        await Promise.all([
            updateIntent(scope(), intent.id, {
                state: 'submitted',
                extrinsicHash: '0xab',
            }),
            updateIntent(scope(), intent.id, { state: 'absent' }, kept => kept.state === 'signing'),
        ]);
        expect((await readIntents(durableTokenOf(GENESIS)))[0]).toMatchObject({
            state: 'submitted',
        });
    });

    it('keep a kind this build does not know as it is', async () => {
        const later = {
            ...intent,
            id: 'int_ffffffffffffffffffffffff',
            kind: 'rotate_vault',
            extra: [1],
        };
        await recordIntent(scope(), later);
        expect(await readIntents(durableTokenOf(GENESIS))).toEqual([later]);
    });

    it("refuse an id not spelled the extension's way, and an unverified network", async () => {
        await expect(recordIntent(scope(), { ...intent, id: 'op_1' })).rejects.toThrow(
            NotKeptError
        );
        activate(scope(), false);
        await expect(recordIntent(scope(), intent)).rejects.toThrow(NotKeptError);
    });

    it('survive a backup merged in on top', async () => {
        await recordIntent(scope(), intent);
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: {},
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: { taoappIntents: [{ ...intent, state: 'absent' }] },
                },
            },
        });
        expect(await readIntents(durableTokenOf(GENESIS))).toEqual([intent]);
    });
});

describe("the extension's own records ride through verbatim", () => {
    const extensionData = {
        proxyRelationships: [
            {
                id: 'proxy_0123456789abcdef01234567',
                kind: 'proxy',
                delegateAddress: MULTISIG,
                realAddress: MULTISIG,
                proxyType: 'Staking',
                delay: 0,
                createdAt: 1,
                realPaysFee: false,
            },
            { id: `chain:${MULTISIG}:${MULTISIG}:Any:0`, kind: 'pure_proxy', delay: 0 },
        ],
        pendingAnnouncements: [
            { id: 'ann_0123456789abcdef01234567', callHash: HASH, status: 'pending' },
        ],
        pendingOperations: [
            {
                id: 'op_0123456789abcdef01234567',
                kind: 'pure_proxy_setup',
                // The pure proxy T1 created and destroyed on Testnet: its real creation point.
                data: {
                    multisigAddress: MULTISIG,
                    pureAddress: '5FVZEiUuLZaLDDqzSnF3EAYVEkEGwk6uzcDVVGVPNpKdZHg6',
                    meta: {
                        spawner: '5Dcdnzwe316d2tnReWmta1PuiQMeyDJUvrRYnZoMCVtNUbr6',
                        proxyType: 'Any',
                        spawnerIndex: 0,
                        creationHeight: 8224697,
                        creationExtrinsicIndex: 6,
                    },
                    proxyType: 'Any',
                    delay: 0,
                    controllerAddress: MULTISIG,
                },
            },
        ],
        multisigCallDataCache: {
            [`${encodeAddress(new Uint8Array(32).fill(9), 0)}:${HASH}`]: CALL,
        },
    };

    it('keeps every id and field through import, export and import again', async () => {
        const first = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [],
            networks: { [GENESIS]: extensionData },
        });
        await keepInRecoveryPackage(first);
        // The proxy records travel beside the package, from their own store.
        const exported = buildExportNetworkData(await loadRecoveryPackage(), {
            [GENESIS]: extensionData.proxyRelationships,
        });
        for (const field of ['proxyRelationships', 'pendingAnnouncements', 'pendingOperations']) {
            expect(exported[GENESIS][field]).toEqual(
                extensionData[field as keyof typeof extensionData]
            );
        }
        // Call data from another ss58 spelling is kept under this package's spelling, and found.
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBe(CALL);

        const again = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [],
            networks: exported,
        });
        const merged = await keepInRecoveryPackage(again);
        expect(merged.networks[GENESIS].blob.pendingAnnouncements).toEqual(
            extensionData.pendingAnnouncements
        );
        expect(merged.networks[GENESIS].blob.proxyRelationships).toBeUndefined();
        expect(merged.quarantine).toEqual([]);
    });
});

describe('marks of what this phone wrote cannot be brought in from outside', () => {
    const foreign = '0x00006868';
    const foreignHash = callHashOf(foreign);
    const foreignRef = { kind: 'multisig', multisig: MULTISIG, callHash: foreignHash } as const;
    const file = {
        multisigCallDataCache: { [`${MULTISIG}:${foreignHash}`]: foreign },
        taoappOwnPreimages: [`m:${MULTISIG}:${foreignHash}`],
    };

    it("ignores marks a file carries, so the file's call data can never be removed", async () => {
        await keepInRecoveryPackage(
            validateUntrustedDefinitions({
                source: 'backup',
                accounts: [],
                networks: { [GENESIS]: file },
            })
        );
        expect(await forgetOwnPreimages(scope(), [foreignRef])).toBe(0);
        expect(await readPreimage(durableTokenOf(GENESIS), foreignRef)).toBe(foreign);
    });

    it('ignores marks even in a package merged straight from a file', async () => {
        await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: {},
                    multisigPreimages: { [`${MULTISIG}:${foreignHash}`]: foreign },
                    announcementPreimages: {},
                    blob: { taoappOwnPreimages: [`m:${MULTISIG}:${foreignHash}`] },
                },
            },
        });
        expect(await forgetOwnPreimages(scope(), [foreignRef])).toBe(0);
    });

    it('takes no foreign list from a file: it could only shield bytes from nothing', async () => {
        await keepInRecoveryPackage(
            validateUntrustedDefinitions({
                source: 'backup',
                accounts: [],
                networks: { [GENESIS]: { ...file, taoappForeignPreimages: [foreignHash] } },
            })
        );
        const slice = (await loadRecoveryPackage()).networks[GENESIS];
        expect(slice.multisigPreimages[`${MULTISIG}:${foreignHash}`]).toBe(foreign);
        expect(slice.blob.taoappForeignPreimages).toBeUndefined();
    });

    it('never writes the marks into a backup', async () => {
        await keepOwnPreimage(scope(), ref, CALL);
        const exported = buildExportNetworkData(await loadRecoveryPackage(), {});
        expect(exported[GENESIS]).not.toHaveProperty('taoappOwnPreimages');
        expect(exported[GENESIS].multisigCallDataCache).toEqual({ [`${MULTISIG}:${HASH}`]: CALL });
    });
});

describe('what the gate keeps in quarantine', () => {
    it('names a call too large as such, without its bytes', async () => {
        const over = `0x${'00'.repeat(MAX_PREIMAGE_BYTES + 1)}`;
        const kept = await keepInRecoveryPackage({
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: {},
                    multisigPreimages: { [`${MULTISIG}:${callHashOf(over)}`]: over },
                    announcementPreimages: {},
                    blob: {},
                },
            },
        });
        expect(kept.quarantine).toEqual([
            expect.objectContaining({
                issue: 'too-large',
                raw: { key: expect.any(String), size: over.length },
            }),
        ]);
    });

    it('keeps a local record and a too-large issue through a backup file', () => {
        const record = {
            source: 'local',
            genesis: GENESIS,
            path: 'x',
            issue: 'too-large',
            raw: { size: 3 },
        };
        const read = validateUntrustedDefinitions({
            source: 'backup',
            accounts: [],
            networks: {},
            quarantine: [record],
        });
        expect(read.quarantine).toEqual([record]);
    });
});

describe('reading kept call data back', () => {
    it('never returns bytes changed on disk', async () => {
        await keepOwnPreimage(scope(), ref, CALL);
        const pkg = JSON.parse(mockStorage[WALLET_RECOVERY_KEY]);
        pkg.networks[GENESIS].multisigPreimages[`${MULTISIG}:${HASH}`] = '0x00006868';
        mockStorage[WALLET_RECOVERY_KEY] = JSON.stringify(pkg);
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBeNull();
    });
});

describe("the package's shape", () => {
    it("holds this app's new records only in the blob and the maps that already existed", async () => {
        await keepOwnPreimage(scope(), ref, CALL);
        await keepOwnPreimage(scope(), { kind: 'announcement', callHash: HASH }, CALL);
        await recordIntent(scope(), {
            id: 'int_0123456789abcdef01234567',
            kind: 'create_pure',
            state: 'settled',
            createdAt: '2026-10-15T00:00:00.000Z',
        });
        const pkg = await loadRecoveryPackage();
        expect(Object.keys(pkg).sort()).toEqual(['accounts', 'networks', 'quarantine', 'schema']);
        expect(Object.keys(pkg.networks[GENESIS]).sort()).toEqual([
            'announcementPreimages',
            'blob',
            'multisigPreimages',
            'pureMetas',
        ]);
    });

    it('does not count settled steps and own marks as data a backup must announce', async () => {
        const { hasCarriedData } = jest.requireActual('../wallet-recovery');
        const pkg = {
            ...emptyRecoveryPackage(),
            networks: {
                [GENESIS]: {
                    pureMetas: {},
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: {
                        taoappOwnPreimages: ['a:0x00'],
                        taoappIntents: [{ id: 'int_0', kind: 'create_pure', state: 'settled' }],
                    },
                },
            },
        };
        expect(hasCarriedData(pkg)).toBe(false);
        pkg.networks[GENESIS].blob.taoappIntents[0].state = 'submitted';
        expect(hasCarriedData(pkg)).toBe(true);
    });
});

describe('forgetting an account the person removed', () => {
    const KEEP = encodeAddress(new Uint8Array(32).fill(7), 42);
    const OUTSIDER = encodeAddress(new Uint8Array(32).fill(5), 42);
    const given = '0x00006868';
    const def = (address: string, label: string) => ({
        address,
        id: label,
        label,
        createdAt: '2026-10-19T00:00:00.000Z',
        signer: { kind: 'watch_only' as const },
    });
    const intent = (id: string, spawner: string, state: string) => ({
        id: `int_${id.repeat(24)}`,
        kind: 'create-pure',
        state,
        createdAt: '2026-10-19T00:00:00.000Z',
        spawner,
    });

    afterEach(() => jest.restoreAllMocks());

    /** A package as the extension and this phone leave it, the multisig and another beside it. */
    async function seed() {
        await keepOwnPreimage(scope(), ref, CALL);
        await keepSharedCall(
            scope(),
            { kind: 'multisig', multisig: MULTISIG, callHash: callHashOf(given) },
            given
        );
        const pkg = await loadRecoveryPackage();
        const slice = pkg.networks[GENESIS];
        const meta = (address: string) => ({
            address,
            spawner: OUTSIDER,
            proxyType: 'Any',
            index: 0,
            height: 1,
            extIndex: 1,
            status: 'unverified' as const,
        });
        const seeded: RecoveryPackage = {
            ...pkg,
            accounts: { [MULTISIG]: def(MULTISIG, 'Vault'), [KEEP]: def(KEEP, 'Kept') },
            networks: {
                [GENESIS]: {
                    ...slice,
                    pureMetas: { [MULTISIG]: meta(MULTISIG), [KEEP]: meta(KEEP) },
                    blob: {
                        ...slice.blob,
                        proxyRelationships: [
                            { realAddress: MULTISIG, delegateAddress: OUTSIDER },
                            { realAddress: OUTSIDER, delegateAddress: MULTISIG },
                            { realAddress: KEEP, delegateAddress: OUTSIDER },
                        ],
                        pendingAnnouncements: [
                            { realAddress: OUTSIDER, delegateAddress: MULTISIG },
                        ],
                        pendingOperations: [
                            { kind: 'pure_proxy_setup', data: { controllerAddress: MULTISIG } },
                            { kind: 'pure_proxy_setup', data: { pureAddress: MULTISIG } },
                            { kind: 'transfer', data: { controllerAddress: MULTISIG } },
                        ],
                        regularProxySyncCheckedAt: { [MULTISIG]: 1, [KEEP]: 2 },
                        taoappIntents: [
                            intent('a', MULTISIG, 'opened'),
                            intent('b', MULTISIG, 'settled'),
                            intent('c', KEEP, 'opened'),
                        ],
                    },
                },
                [OTHER]: {
                    pureMetas: { [MULTISIG]: meta(MULTISIG) },
                    multisigPreimages: {},
                    announcementPreimages: {},
                    blob: {},
                },
            },
            permissions: {
                'https://only.example': { accountIds: ['m1'] },
                'https://both.example': { accountIds: ['m1', 'k1'], scopes: ['sign'] },
            },
            permissionAccounts: { m1: MULTISIG, k1: KEEP },
        };
        mockStorage[WALLET_RECOVERY_KEY] = JSON.stringify(seeded);
    }

    it('removes it in one write with everything only it gave meaning to', async () => {
        await seed();
        jest.spyOn(Date, 'now').mockReturnValue(Date.now() + PREIMAGE_FRESH_MS);
        // Spelled in another ss58 format: the same account.
        const spelled = encodeAddress(new Uint8Array(32).fill(9), 0);
        await expect(forgetAccountRecords(spelled, 'durable')).resolves.toBe(true);
        const pkg = await loadRecoveryPackage();
        expect(Object.keys(pkg.accounts)).toEqual([KEEP]);
        expect(Object.keys(pkg.networks[GENESIS].pureMetas)).toEqual([KEEP]);
        expect(pkg.networks[OTHER].pureMetas).toEqual({});
        // Its own call data goes; call data it was given stays, and comes back with it.
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBeNull();
        expect(
            await readPreimage(durableTokenOf(GENESIS), { ...ref, callHash: callHashOf(given) })
        ).toBe(given);
        const blob = pkg.networks[GENESIS].blob;
        expect(blob.pendingAnnouncements).toEqual([]);
        expect(blob.pendingOperations).toEqual([
            { kind: 'transfer', data: { controllerAddress: MULTISIG } },
        ]);
        expect(blob.regularProxySyncCheckedAt).toEqual({ [KEEP]: 2 });
        expect((blob.taoappIntents as { id: string }[]).map(entry => entry.id)).toEqual([
            intent('b', MULTISIG, 'settled').id,
            intent('c', KEEP, 'opened').id,
        ]);
        // As the extension prunes them: an origin left with no account goes.
        expect(pkg.permissions).toEqual({
            'https://both.example': { accountIds: ['k1'], scopes: ['sign'] },
        });
        expect(pkg.permissionAccounts).toEqual({ k1: KEEP });
    });

    it('leaves the call data this run kept a moment ago', async () => {
        await seed();
        await forgetAccountRecords(MULTISIG, 'durable');
        expect(await readPreimage(durableTokenOf(GENESIS), ref)).toBe(CALL);
        expect((await loadRecoveryPackage()).accounts[MULTISIG]).toBeUndefined();
    });

    it('clears what names an address it keeps no definition of, as the extension does', async () => {
        await seed();
        const before = JSON.parse(mockStorage[WALLET_RECOVERY_KEY]) as RecoveryPackage;
        await expect(forgetAccountRecords(OUTSIDER, 'durable')).resolves.toBe(false);
        const pkg = await loadRecoveryPackage();
        expect(pkg.accounts).toEqual(before.accounts);
        expect(pkg.networks[GENESIS].blob.pendingAnnouncements).toEqual([]);
        expect(pkg.networks[GENESIS].pureMetas).toEqual(before.networks[GENESIS].pureMetas);
        // Nothing of its own was written there: the call data marks stay exactly as they were.
        expect(pkg.networks[GENESIS].blob.taoappOwnPreimages).toEqual(
            before.networks[GENESIS].blob.taoappOwnPreimages
        );
        expect('taoappOwnPreimages' in pkg.networks[GENESIS].blob).toBe(
            'taoappOwnPreimages' in before.networks[GENESIS].blob
        );
    });

    it('changes nothing for what is not an address', async () => {
        await seed();
        const before = mockStorage[WALLET_RECOVERY_KEY];
        await expect(forgetAccountRecords('not an address', 'durable')).resolves.toBe(false);
        expect(JSON.parse(mockStorage[WALLET_RECOVERY_KEY])).toEqual(JSON.parse(before));
    });

    it('removes nothing and says so while the file does not read', async () => {
        mockStorage[WALLET_RECOVERY_KEY] = '{not json';
        await expect(forgetAccountRecords(MULTISIG, 'durable')).resolves.toBe(false);
        expect(mockStorage[WALLET_RECOVERY_KEY]).toBe('{not json');
    });

    it('writes the name shown into the definition, so a backup carries it', async () => {
        await seed();
        await expect(renameDefinition(MULTISIG, '  Team vault ')).resolves.toBe(true);
        expect((await loadRecoveryPackage()).accounts[MULTISIG].label).toBe('Team vault');
        await expect(renameDefinition(MULTISIG, '   ')).resolves.toBe(false);
        await expect(renameDefinition(OUTSIDER, 'Nobody')).resolves.toBe(false);
        expect((await loadRecoveryPackage()).accounts[OUTSIDER]).toBeUndefined();
    });
});
