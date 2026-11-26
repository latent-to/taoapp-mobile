import { TypeRegistry } from '@polkadot/types';
import { SubtensorWSClient } from '@/src/lib/subtensor-ws-client';
import { u8aConcat, u8aToHex } from '@polkadot/util';
import { blake2AsU8a, decodeAddress, encodeAddress, xxhashAsU8a } from '@polkadot/util-crypto';
import {
    buildLockStakeMethod,
    buildMoveLockMethod,
    buildSetPerpetualLockMethod,
    COLDKEY_LOCK_RUNTIME_METHOD,
    collateralForPair,
    composeLockBatch,
    decodeColdkeyLock,
    decodeStakeAvailability,
    DEFAULT_UNLOCK_RATE_BLOCKS,
    estimateDecayDaysToHalf,
    fetchStakeLockSnapshot,
    isStakeLockSnapshot,
    lockActionKind,
    lockHasWork,
    lockFormAsks,
    subnetHeldParts,
    lockModeBadge,
    lockModeStillHolds,
    lockNothingToDoWord,
    lockMoveNeeded,
    lockOwnedHotkeys,
    lockTargetOwnership,
    lockTurnsPerpetual,
    lockSlideWords,
    nominatorMinRaoFor,
    positionEffectiveAvailableRao,
    resolveLockMode,
    STAKE_AVAILABILITY_RUNTIME_METHOD,
    STAKE_INFO_API_ID,
    stakeLockKeys,
    type StakeLockSnapshot,
    type StakeLocksChainReader,
} from '@/src/lib/stake-locks';

const registry = new TypeRegistry();
const COLD = encodeAddress(new Uint8Array(32).fill(1), 42);
const HOT = encodeAddress(new Uint8Array(32).fill(2), 42);
const OTHER = encodeAddress(new Uint8Array(32).fill(3), 42);
const HUGE = 9_007_199_254_740_993n;
const AVAILABILITY_TYPE =
    'Vec<(AccountId32, Vec<(u16, (Compact<u64>, Compact<u64>, Compact<u64>))>)>';
const AVAILABILITY_HEX =
    '0x040101010101010101010101010101010101010101010101010101010101010101040700a10fb104290a';
const LOCK_HEX = '0x01010000000000200000000000000000802a000000000000007b00000000000000';
const availabilityHex = (rows: [number, [bigint, bigint, bigint]][]) =>
    registry
        .createType(AVAILABILITY_TYPE, [
            [
                COLD,
                rows.map(([netuid, amounts]) => [netuid, amounts.map(value => value.toString())]),
            ],
        ])
        .toHex();
const u64 = (value: bigint) => u8aToHex(registry.createType('u64', value.toString()).toU8a());
const lockKey = (netuid: number, hotkey = HOT) =>
    stakeLockKeys.lockPrefix(decodeAddress(COLD), netuid) +
    u8aToHex(u8aConcat(blake2AsU8a(decodeAddress(hotkey), 128), decodeAddress(hotkey))).slice(2);

function reader(): StakeLocksChainReader {
    return {
        getRuntimeApis: jest.fn(async () => [[STAKE_INFO_API_ID, 1] as const]),
        hasCall: jest.fn(async () => true),
        callRuntime: jest.fn(async method =>
            method === STAKE_AVAILABILITY_RUNTIME_METHOD ? availabilityHex([]) : LOCK_HEX
        ),
        getStorageRaw: jest.fn(async () => null),
        getStorageBatch: jest.fn(async keys => new Map(keys.map(key => [key, null]))),
        getKeysPaged: jest.fn(async () => [lockKey(7)]),
        getBlockNumber: jest.fn(async () => 1_000_000n),
    };
}

describe('strict SCALE lock reads', () => {
    it('pins the spec-487 availability layout and decodes only the requested coldkey', () => {
        expect(availabilityHex([[7, [1000n, 300n, 650n]]])).toBe(AVAILABILITY_HEX);
        expect(decodeStakeAvailability(AVAILABILITY_HEX, COLD)).toEqual(
            new Map([
                [
                    7,
                    {
                        totalRao: 1000n,
                        lockedRao: 300n,
                        availableRao: 650n,
                    },
                ],
            ])
        );
        expect(decodeStakeAvailability(AVAILABILITY_HEX, OTHER).size).toBe(0);
        expect(decodeStakeAvailability('0x00', COLD).size).toBe(0);
    });

    it('keeps compact u64 values above 2^53 exact', () => {
        expect(
            decodeStakeAvailability(availabilityHex([[65535, [HUGE, HUGE - 1n, 1n]]]), COLD).get(
                65535
            )
        ).toEqual({
            totalRao: HUGE,
            lockedRao: HUGE - 1n,
            availableRao: 1n,
        });
    });

    it('pins Option<LockState>, floors U64F64 conviction in rao, and reads None', () => {
        expect(
            u8aToHex(
                registry
                    .createType('Option<(u64, u128, u64)>', [
                        HUGE.toString(),
                        ((42n << 64n) + (1n << 63n)).toString(),
                        123,
                    ])
                    .toU8a()
            )
        ).toBe(LOCK_HEX);
        expect(decodeColdkeyLock(LOCK_HEX)).toEqual({
            lockedMassRao: HUGE,
            convictionRao: 42n,
        });
        expect(decodeColdkeyLock('0x00')).toBeNull();
    });

    it.each([
        AVAILABILITY_HEX + '00',
        AVAILABILITY_HEX.slice(0, -2),
        '0x0500' + AVAILABILITY_HEX.slice(4),
        '0x0g',
        '0x0',
    ])('refuses malformed or non-canonical availability: %s', hex => {
        expect(() => decodeStakeAvailability(hex, COLD)).toThrow();
    });

    it.each([LOCK_HEX + '00', LOCK_HEX.slice(0, -2), '0x02' + LOCK_HEX.slice(4), '0x0000', '0x'])(
        'refuses malformed lock options: %s',
        hex => {
            expect(() => decodeColdkeyLock(hex)).toThrow();
        }
    );
});

describe('fetchStakeLockSnapshot', () => {
    it.each(['api', 'call'])('returns unsupported when the %s probe is absent', async missing => {
        const r = reader();
        if (missing === 'api') r.getRuntimeApis = jest.fn(async () => []);
        else r.hasCall = jest.fn(async () => false);
        await expect(fetchStakeLockSnapshot(r, COLD, [])).resolves.toEqual({ kind: 'unsupported' });
        expect(r.callRuntime).not.toHaveBeenCalled();
        expect(r.hasCall).toHaveBeenCalledWith('SubtensorModule.lock_stake');
    });

    it('propagates metadata failures even when the API is absent', async () => {
        const r = reader();
        r.getRuntimeApis = async () => [];
        r.hasCall = async () => {
            throw new Error('metadata load failed');
        };
        await expect(fetchStakeLockSnapshot(r, COLD, [])).rejects.toThrow('metadata load failed');
    });

    it('propagates runtime read failures instead of publishing unsupported', async () => {
        const r = reader();
        r.callRuntime = async () => {
            throw new Error('read failed');
        };
        await expect(fetchStakeLockSnapshot(r, COLD, [])).rejects.toThrow('read failed');
    });

    it.each([null, '0x01', '0x00'])(
        'uses rolled lock amounts, the actual key hotkey, and decay flag %s',
        async decay => {
            const r = reader();
            r.callRuntime = jest.fn(async method =>
                method === STAKE_AVAILABILITY_RUNTIME_METHOD ? AVAILABILITY_HEX : LOCK_HEX
            );
            const cold = decodeAddress(COLD);
            const collateralKey = stakeLockKeys.minerCollateral(7, decodeAddress(OTHER), cold);
            const collateralHex = registry
                .createType('(u64, u128, u64, u64)', [HUGE.toString(), '123', '99', '777'])
                .toHex();
            r.getStorageBatch = jest.fn(
                async keys =>
                    new Map(keys.map(key => [key, key === collateralKey ? collateralHex : decay]))
            );
            const snapshot = await fetchStakeLockSnapshot(r, COLD, [{ netuid: 7, hotkey: OTHER }]);
            expect(snapshot).toEqual({
                kind: 'data',
                locks: [
                    {
                        netuid: 7,
                        hotkey: HOT,
                        lockedMassRao: HUGE,
                        convictionRao: 42n,
                        perpetual: decay === '0x00',
                    },
                ],
                perpetualFlags: new Map([[7, decay === '0x00']]),
                availability: new Map([
                    [7, { totalRao: 1000n, lockedRao: 300n, availableRao: 650n }],
                ]),
                collateral: [{ netuid: 7, hotkey: OTHER, lockedRao: HUGE }],
                unlockRateBlocks: DEFAULT_UNLOCK_RATE_BLOCKS,
                nominatorMinFactor: 0n,
                rootHold: null,
            });
            expect(isStakeLockSnapshot(snapshot)).toBe(true);
            expect(r.callRuntime).toHaveBeenCalledWith(
                STAKE_AVAILABILITY_RUNTIME_METHOD,
                registry.createType('(Vec<AccountId32>, Option<Vec<u16>>)', [[COLD], null]).toHex()
            );
            expect(r.callRuntime).toHaveBeenCalledWith(
                COLDKEY_LOCK_RUNTIME_METHOD,
                registry.createType('(AccountId32, u16)', [COLD, 7]).toHex()
            );
            expect(r.getStorageRaw).toHaveBeenCalledTimes(3);
            expect(r.getStorageBatch).toHaveBeenCalledWith([
                collateralKey,
                stakeLockKeys.decayingLock(cold, 7),
            ]);
        }
    );

    it('reads the mode flag for a subnet with a position and no lock — it outlasts the lock', async () => {
        const r = reader();
        // Nothing locked anywhere: the availability read is empty, no lock is read.
        const cold = decodeAddress(COLD);
        const perpetualKey = stakeLockKeys.decayingLock(cold, 9);
        r.getStorageBatch = jest.fn(
            async keys =>
                new Map(keys.map(key => [key, key === perpetualKey ? '0x00' : null] as const))
        );
        const snapshot = await fetchStakeLockSnapshot(r, COLD, [
            { netuid: 9, hotkey: HOT },
            { netuid: 9, hotkey: OTHER },
            { netuid: 11, hotkey: HOT },
        ]);
        if (snapshot.kind !== 'data') throw new Error('expected data');
        expect(snapshot.locks).toEqual([]);
        // One flag per subnet, however many positions it holds; absent means decaying.
        expect(snapshot.perpetualFlags).toEqual(
            new Map([
                [9, true],
                [11, false],
            ])
        );
        const keys = (r.getStorageBatch as jest.Mock).mock.calls[0][0] as string[];
        expect(keys.filter(key => key === perpetualKey)).toHaveLength(1);
        expect(keys).toContain(stakeLockKeys.decayingLock(cold, 11));
        expect(isStakeLockSnapshot(snapshot)).toBe(true);
    });

    it('leaves out a collateral record that holds nothing (a floor set before any bond)', async () => {
        const r = reader();
        const cold = decodeAddress(COLD);
        const zeroKey = stakeLockKeys.minerCollateral(7, decodeAddress(HOT), cold);
        const zero = registry.createType('(u64, u128, u64, u64)', ['0', '0', '0', '777']).toHex();
        r.getStorageBatch = jest.fn(
            async keys => new Map(keys.map(key => [key, key === zeroKey ? zero : null] as const))
        );
        const snapshot = await fetchStakeLockSnapshot(r, COLD, [{ netuid: 7, hotkey: HOT }]);
        expect(snapshot.kind === 'data' && snapshot.collateral).toEqual([]);
    });

    it('reads the nominator minimum factor, and zero when the chain stores none', async () => {
        const r = reader();
        const none = await fetchStakeLockSnapshot(r, COLD, []);
        expect(none.kind === 'data' && none.nominatorMinFactor).toBe(0n);
        r.getStorageRaw = jest.fn(async key =>
            key === stakeLockKeys.nominatorMinRequiredStake() ? u64(10_000_000n) : null
        );
        const live = await fetchStakeLockSnapshot(r, COLD, []);
        // The factor Finney and Testnet store (read live, spec 490).
        expect(live.kind === 'data' && live.nominatorMinFactor).toBe(10_000_000n);
        expect(r.getStorageRaw).toHaveBeenCalledWith(stakeLockKeys.nominatorMinRequiredStake());
    });

    it('refuses a stored flag that is not a bool', async () => {
        const r = reader();
        const cold = decodeAddress(COLD);
        r.getStorageBatch = jest.fn(
            async keys =>
                new Map(
                    keys.map(
                        key =>
                            [
                                key,
                                key === stakeLockKeys.decayingLock(cold, 9) ? '0x02' : null,
                            ] as const
                    )
                )
        );
        await expect(
            fetchStakeLockSnapshot(r, COLD, [{ netuid: 9, hotkey: HOT }])
        ).rejects.toThrow();
    });

    it('skips a rolled-away lock and never guesses its hotkey', async () => {
        const r = reader();
        r.callRuntime = async method =>
            method === STAKE_AVAILABILITY_RUNTIME_METHOD ? AVAILABILITY_HEX : '0x00';
        r.getKeysPaged = async () => [];
        expect(await fetchStakeLockSnapshot(r, COLD, [])).toMatchObject({
            kind: 'data',
            locks: [],
        });
    });

    it.each(
        [[], ['0x1234'], [lockKey(7), lockKey(7, OTHER)], [lockKey(8)]].map(keys => ({ keys }))
    )('refuses inconsistent lock keys: %j', async ({ keys }) => {
        const r = reader();
        r.callRuntime = async method =>
            method === STAKE_AVAILABILITY_RUNTIME_METHOD ? AVAILABILITY_HEX : LOCK_HEX;
        r.getKeysPaged = async () => keys;
        await expect(fetchStakeLockSnapshot(r, COLD, [])).rejects.toThrow(/Lock key/);
    });

    it('refreshes the global parameters and reads each root timestamp only while enabled', async () => {
        const r = reader();
        let interval = 0n;
        r.getStorageRaw = jest.fn(async key =>
            key === stakeLockKeys.unlockRate() ? u64(123n) : u64(interval)
        );
        r.getStorageBatch = jest.fn(
            async keys =>
                new Map(
                    keys.map(key => [
                        key,
                        key ===
                        stakeLockKeys.lastColdkeyHotkeyStakeBlock(
                            decodeAddress(COLD),
                            decodeAddress(HOT)
                        )
                            ? u64(HUGE)
                            : null,
                    ])
                )
        );
        const pairs = [
            { netuid: 0, hotkey: HOT },
            { netuid: 0, hotkey: OTHER },
            { netuid: 0, hotkey: HOT },
            { netuid: 7, hotkey: HOT },
        ];
        expect(await fetchStakeLockSnapshot(r, COLD, pairs)).toMatchObject({
            unlockRateBlocks: 123n,
            rootHold: null,
        });
        interval = 500n;
        expect(await fetchStakeLockSnapshot(r, COLD, pairs)).toMatchObject({
            rootHold: {
                intervalBlocks: 500n,
                lastStakeBlockByHotkey: new Map([
                    [HOT, HUGE],
                    [OTHER, 0n],
                ]),
            },
        });
        expect(r.getStorageRaw).toHaveBeenCalledTimes(6);
        // Three positions' collateral and one mode flag per subnet (0 and 7); the second read
        // adds the two root timestamps.
        expect(jest.mocked(r.getStorageBatch).mock.calls[0][0]).toHaveLength(5);
        expect(jest.mocked(r.getStorageBatch).mock.calls[1][0]).toHaveLength(7);
        expect(r.getKeysPaged).not.toHaveBeenCalled();
    });

    it('does not read root timestamps without a root position', async () => {
        const r = reader();
        r.getStorageRaw = async key =>
            key === stakeLockKeys.rootStakeUnlockInterval() ? u64(500n) : null;
        const result = await fetchStakeLockSnapshot(r, COLD, []);
        expect(result).toMatchObject({
            rootHold: { intervalBlocks: 500n, lastStakeBlockByHotkey: new Map() },
        });
        expect(r.getStorageBatch).not.toHaveBeenCalled();
    });

    it.each(['u64', 'collateral', 'decay'])('refuses a malformed %s storage value', async kind => {
        const r = reader();
        r.callRuntime = async method =>
            method === STAKE_AVAILABILITY_RUNTIME_METHOD ? AVAILABILITY_HEX : LOCK_HEX;
        if (kind === 'u64') r.getStorageRaw = async () => '0x01';
        r.getStorageBatch = async keys =>
            new Map(
                keys.map(key => [
                    key,
                    kind === 'decay'
                        ? key === stakeLockKeys.decayingLock(decodeAddress(COLD), 7)
                            ? '0x02'
                            : null
                        : '0x01',
                ])
            );
        await expect(
            fetchStakeLockSnapshot(r, COLD, [{ netuid: 7, hotkey: HOT }])
        ).rejects.toThrow();
    });
});

describe('storage key hashers', () => {
    it('uses pallet/item Twox128, identity netuid, and the declared account hashers', () => {
        const prefix = (item: string) =>
            u8aConcat(xxhashAsU8a('SubtensorModule', 128), xxhashAsU8a(item, 128));
        const cold = decodeAddress(COLD),
            hot = decodeAddress(HOT);
        const blake = (account: Uint8Array) => u8aConcat(blake2AsU8a(account, 128), account);
        const twox = (account: Uint8Array) => u8aConcat(xxhashAsU8a(account, 64), account);
        expect(stakeLockKeys.lockPrefix(cold, 258)).toBe(
            u8aToHex(u8aConcat(prefix('Lock'), blake(cold), new Uint8Array([2, 1])))
        );
        expect(stakeLockKeys.decayingLock(cold, 258)).toBe(
            u8aToHex(u8aConcat(prefix('DecayingLock'), blake(cold), new Uint8Array([2, 1])))
        );
        expect(stakeLockKeys.minerCollateral(258, hot, cold)).toBe(
            u8aToHex(
                u8aConcat(
                    prefix('MinerCollateral'),
                    new Uint8Array([2, 1]),
                    blake(hot),
                    blake(cold)
                )
            )
        );
        expect(stakeLockKeys.lastColdkeyHotkeyStakeBlock(cold, hot)).toBe(
            u8aToHex(u8aConcat(prefix('LastColdkeyHotkeyStakeBlock'), twox(cold), twox(hot)))
        );
        expect(stakeLockKeys.unlockRate()).toBe(u8aToHex(prefix('UnlockRate')));
        expect(stakeLockKeys.rootStakeUnlockInterval()).toBe(
            u8aToHex(prefix('RootStakeUnlockInterval'))
        );
    });
});

describe('positionEffectiveAvailableRao', () => {
    it.each([
        ['lock only', HUGE, 0n, HUGE - 7n],
        ['collateral only', HUGE, 9n, HUGE],
        ['both', HUGE, 9n, HUGE - 7n],
        ['lock exceeds total', HUGE, 0n, 0n],
        ['collateral exceeds stake', 10n, 11n, 100n],
        ['negative availability saturates', 10n, 0n, -1n],
        ['empty position', 0n, 0n, HUGE],
    ] as const)(
        '%s matches a bigint oracle',
        (_, stakeRao, collateralLockedRao, subnetAvailableRao) => {
            const candidates = [stakeRao - collateralLockedRao, subnetAvailableRao];
            const minimum = candidates.reduce((a, b) => (a < b ? a : b));
            const oracle = minimum > 0n ? minimum : 0n;
            expect(
                positionEffectiveAvailableRao({ stakeRao, collateralLockedRao, subnetAvailableRao })
            ).toBe(oracle);
        }
    );

    it('applies collateral only to its subnet and hotkey, including equivalent ss58 addresses', () => {
        const collateral = [{ netuid: 7, hotkey: OTHER, lockedRao: 999n }];
        expect(collateralForPair(collateral, 7, HOT)).toBe(0n);
        expect(collateralForPair(collateral, 8, OTHER)).toBe(0n);
        expect(collateralForPair(collateral, 7, encodeAddress(decodeAddress(OTHER), 0))).toBe(999n);
        expect(
            positionEffectiveAvailableRao({
                stakeRao: HUGE,
                collateralLockedRao: collateralForPair(collateral, 7, HOT),
                subnetAvailableRao: HUGE,
            })
        ).toBe(HUGE);
    });
});

describe('lock methods', () => {
    it('uses the exact metadata argument names and decimal rao', () => {
        expect(buildLockStakeMethod(HOT, 7, HUGE)).toEqual({
            moduleName: 'SubtensorModule',
            callName: 'lock_stake',
            args: { hotkey: HOT, netuid: 7, amount: HUGE.toString() },
        });
        expect(buildMoveLockMethod(OTHER, 7)).toEqual({
            moduleName: 'SubtensorModule',
            callName: 'move_lock',
            args: { destination_hotkey: OTHER, netuid: 7 },
        });
        expect(buildSetPerpetualLockMethod(7, false)).toEqual({
            moduleName: 'SubtensorModule',
            callName: 'set_perpetual_lock',
            args: { netuid: 7, enabled: false },
        });
    });

    it.each([
        ['new lock', null, 10n, undefined, ['lock_stake']],
        ['lock more', HOT, 10n, undefined, ['lock_stake']],
        ['move', OTHER, 0n, undefined, ['move_lock']],
        ['move and lock', OTHER, 10n, true, ['move_lock', 'lock_stake', 'set_perpetual_lock']],
        ['toggle only', HOT, 0n, false, ['set_perpetual_lock']],
        ['new perpetual lock', null, 10n, true, ['lock_stake', 'set_perpetual_lock']],
        ['no change', HOT, 0n, undefined, []],
    ] as const)(
        '%s has the required ordering',
        (_, existingLockHotkey, amountRao, setPerpetual, names) => {
            expect(
                composeLockBatch({
                    existingLockHotkey,
                    targetHotkey: HOT,
                    netuid: 7,
                    amountRao,
                    setPerpetual,
                }).map(method => method.callName)
            ).toEqual(names);
        }
    );

    it('signs nothing for a mode or a move alone while no lock exists', () => {
        for (const setPerpetual of [true, false, undefined] as const)
            expect(
                composeLockBatch({
                    existingLockHotkey: null,
                    targetHotkey: HOT,
                    netuid: 7,
                    amountRao: 0n,
                    setPerpetual,
                })
            ).toEqual([]);
    });

    it('rides a Decaying choice over a flag left Perpetual with the new lock', () => {
        expect(
            composeLockBatch({
                existingLockHotkey: null,
                targetHotkey: HOT,
                netuid: 7,
                amountRao: 10n,
                setPerpetual: false,
            }).map(method => [method.callName, method.args])
        ).toEqual([
            ['lock_stake', { hotkey: HOT, netuid: 7, amount: '10' }],
            ['set_perpetual_lock', { netuid: 7, enabled: false }],
        ]);
    });

    it('does not move an equivalent address with another ss58 prefix', () => {
        expect(
            composeLockBatch({
                existingLockHotkey: encodeAddress(decodeAddress(HOT), 0),
                targetHotkey: HOT,
                netuid: 7,
                amountRao: 0n,
            })
        ).toEqual([]);
    });
});

describe('what the chain keeps back on a subnet', () => {
    const snap = (locked: bigint, collateral: bigint): StakeLockSnapshot => ({
        kind: 'data',
        locks: [],
        perpetualFlags: new Map(),
        availability: new Map([
            [7, { totalRao: 20n, lockedRao: locked, availableRao: 20n - locked - collateral }],
        ]),
        collateral: collateral ? [{ netuid: 7, hotkey: HOT, lockedRao: collateral }] : [],
        unlockRateBlocks: 1n,
        nominatorMinFactor: 0n,
        rootHold: null,
    });
    it('names the cause it has, with the chain’s own amount', () => {
        expect(subnetHeldParts(snap(5n, 0n), 7)).toMatchObject({
            heldRao: 5n,
            label: 'Locked',
            cause: 'Stake is locked',
            topic: 'locked-stake',
        });
        expect(subnetHeldParts(snap(0n, 3n), 7)).toMatchObject({
            heldRao: 3n,
            label: 'Collateral',
            cause: 'Stake is held as collateral',
            topic: 'miner-collateral',
        });
        expect(subnetHeldParts(snap(5n, 3n), 7)).toMatchObject({
            heldRao: 8n,
            label: 'Locked & collateral',
            cause: 'Stake is locked or held as collateral',
        });
    });
    it('never holds more than is staked, however lock and bond overlap', () => {
        const overlapping: StakeLockSnapshot = {
            ...(snap(15n, 0n) as Extract<StakeLockSnapshot, { kind: 'data' }>),
            availability: new Map([[7, { totalRao: 20n, lockedRao: 15n, availableRao: 0n }]]),
            collateral: [{ netuid: 7, hotkey: HOT, lockedRao: 10n }],
        };
        expect(subnetHeldParts(overlapping, 7).heldRao).toBe(20n);
    });
    it('calls what is held beyond the lock collateral, as the chain’s own figure says', () => {
        // The bonds read has no entry, yet the chain holds 3 with no lock: that is collateral.
        const unlisted: StakeLockSnapshot = {
            ...(snap(0n, 3n) as Extract<StakeLockSnapshot, { kind: 'data' }>),
            collateral: [],
        };
        expect(subnetHeldParts(unlisted, 7)).toMatchObject({ heldRao: 3n, label: 'Collateral' });
        // Locked 5 with 3 more held and no entry read: both, never the lock alone.
        const beyond: StakeLockSnapshot = {
            ...(snap(5n, 3n) as Extract<StakeLockSnapshot, { kind: 'data' }>),
            collateral: [],
        };
        expect(subnetHeldParts(beyond, 7).label).toBe('Locked & collateral');
    });
    it('holds nothing where nothing is read', () => {
        expect(subnetHeldParts(null, 7).heldRao).toBe(0n);
        expect(subnetHeldParts({ kind: 'unsupported' }, 7).heldRao).toBe(0n);
    });
});

describe('what the lock form asks for, by what it was opened to do', () => {
    it('asks for an amount only to lock stake', () => {
        expect(
            lockFormAsks({ intent: 'lock', amountRao: 0n, setPerpetual: undefined }).amount
        ).toBe(true);
        expect(
            lockFormAsks({ intent: 'move', amountRao: 0n, setPerpetual: undefined }).amount
        ).toBe(false);
        expect(lockFormAsks({ intent: 'mode', amountRao: 0n, setPerpetual: false }).amount).toBe(
            false
        );
    });
    it('requires the understanding only where the lock grows or turns perpetual', () => {
        const u = (intent: 'lock' | 'move' | 'mode', amountRao: bigint, setPerpetual?: boolean) =>
            lockFormAsks({ intent, amountRao, setPerpetual }).understanding;
        expect(u('lock', 1n)).toBe(true);
        expect(u('mode', 0n, true)).toBe(true);
        expect(u('lock', 0n)).toBe(false); // a move or decaying switch from "Lock more"
        expect(u('move', 0n)).toBe(false);
        expect(u('mode', 0n, false)).toBe(false);
    });
    it('names the missing choice by intent', () => {
        expect(lockNothingToDoWord('lock')).toBe('Enter an amount');
        expect(lockNothingToDoWord('move')).toBe('Choose a validator');
        expect(lockNothingToDoWord('mode')).toBe('Choose the other mode');
    });
});

describe('a lock that must move first', () => {
    it('moves only to another hotkey, whatever ss58 prefix writes either', () => {
        expect(lockMoveNeeded(HOT, OTHER)).toBe(true);
        expect(lockMoveNeeded(HOT, HOT)).toBe(false);
        expect(lockMoveNeeded(encodeAddress(decodeAddress(HOT), 0), HOT)).toBe(false);
        expect(lockMoveNeeded(null, HOT)).toBe(false);
    });
});

describe('who owns the hotkeys a lock points at', () => {
    const key = (hotkey: string) => u8aToHex(decodeAddress(hotkey));
    const owners = (entries: [string, string | null][]) =>
        new Map(entries.map(([hotkey, owner]) => [key(hotkey), owner]));

    it('refuses a hotkey no one owns, before asking about the move', () => {
        const map = owners([[OTHER, null]]);
        expect(lockTargetOwnership({ existing: null, to: OTHER, owners: map })).toBe(
            'unregistered'
        );
        expect(lockTargetOwnership({ existing: HOT, to: OTHER, owners: map })).toBe('unregistered');
    });

    it('resets only across owners, a source without one counting as another', () => {
        expect(
            lockTargetOwnership({
                existing: HOT,
                to: OTHER,
                owners: owners([
                    [HOT, '0xa'],
                    [OTHER, '0xa'],
                ]),
            })
        ).toBe('keeps');
        expect(
            lockTargetOwnership({
                existing: HOT,
                to: OTHER,
                owners: owners([
                    [HOT, '0xa'],
                    [OTHER, '0xb'],
                ]),
            })
        ).toBe('resets');
        expect(
            lockTargetOwnership({
                existing: HOT,
                to: OTHER,
                owners: owners([
                    [HOT, null],
                    [OTHER, '0xb'],
                ]),
            })
        ).toBe('resets');
        // Any ss58 prefix names the same key.
        const prefixed = encodeAddress(decodeAddress(OTHER), 0);
        expect(
            lockTargetOwnership({ existing: null, to: prefixed, owners: owners([[OTHER, '0xb']]) })
        ).toBe('keeps');
    });

    it('asks nothing of a lock that stays on its hotkey', () => {
        expect(lockOwnedHotkeys(HOT, HOT)).toEqual([]);
        expect(lockOwnedHotkeys(HOT, OTHER)).toEqual([HOT, OTHER]);
        expect(lockOwnedHotkeys(null, OTHER)).toEqual([OTHER]);
        expect(lockTargetOwnership({ existing: HOT, to: HOT, owners: null })).toBe('keeps');
    });

    it('says nothing until each hotkey asked about is read', () => {
        expect(lockTargetOwnership({ existing: HOT, to: OTHER, owners: null })).toBe('unread');
        expect(
            lockTargetOwnership({ existing: HOT, to: OTHER, owners: owners([[OTHER, '0xb']]) })
        ).toBe('unread');
    });
});

describe('a slide that leaves stake perpetual', () => {
    const at = (chosenMode: 'perpetual' | 'decaying', amountRao: bigint, setPerpetual?: boolean) =>
        lockTurnsPerpetual({ chosenMode, amountRao, setPerpetual });
    it('warns for more stake into a perpetual lock, a new perpetual lock and the switch itself', () => {
        expect(at('perpetual', 1n)).toBe(true);
        expect(at('perpetual', 0n, true)).toBe(true);
        expect(at('perpetual', 5n, true)).toBe(true);
    });
    it('stays quiet when nothing new turns perpetual, or the lock ends decaying', () => {
        expect(at('perpetual', 0n)).toBe(false);
        expect(at('decaying', 5n)).toBe(false);
        expect(at('decaying', 0n, false)).toBe(false);
    });
});

describe('a lock mode as lists and sheets name it', () => {
    it('is one label and colour per mode', () => {
        expect(lockModeBadge(true)).toEqual({ label: 'Perpetual', variant: 'warning' });
        expect(lockModeBadge(false)).toEqual({ label: 'Decaying', variant: 'accent' });
    });
});

describe('the nominator minimum', () => {
    it('is the minimum stake times the factor per million, rounded down as the chain does', () => {
        // Live: InitialMinStake 0.002 TAO, factor 10_000_000 -> 0.02 TAO.
        expect(nominatorMinRaoFor(2_000_000n, 10_000_000n)).toBe(20_000_000n);
        expect(nominatorMinRaoFor(2_000_000n, 0n)).toBe(0n);
        expect(nominatorMinRaoFor(3n, 333_333n)).toBe(0n);
        expect(nominatorMinRaoFor(2_000_001n, 500_000n)).toBe(1_000_000n);
    });
});

describe('the mode a lock form stands on', () => {
    it('opens on the chain flag, with or without a lock', () => {
        expect(resolveLockMode({ flag: true, picked: null })).toEqual({
            currentMode: 'perpetual',
            chosenMode: 'perpetual',
            setPerpetual: undefined,
        });
        expect(resolveLockMode({ flag: false, picked: null })).toEqual({
            currentMode: 'decaying',
            chosenMode: 'decaying',
            setPerpetual: undefined,
        });
    });
    it('a pick other than the flag is a set_perpetual_lock; the same pick is nothing', () => {
        expect(resolveLockMode({ flag: true, picked: 'decaying' }).setPerpetual).toBe(false);
        expect(resolveLockMode({ flag: false, picked: 'perpetual' }).setPerpetual).toBe(true);
        expect(resolveLockMode({ flag: true, picked: 'perpetual' }).setPerpetual).toBeUndefined();
        expect(resolveLockMode({ flag: false, picked: 'decaying' }).setPerpetual).toBeUndefined();
    });
    it('composes nothing from a flag that is not read', () => {
        for (const picked of [null, 'decaying', 'perpetual'] as const) {
            const mode = resolveLockMode({ flag: undefined, picked });
            expect(mode.currentMode).toBeNull();
            expect(mode.setPerpetual).toBeUndefined();
        }
    });
    it('has work for an amount anywhere, and for a move or a mode only on a lock', () => {
        const base = { amountRao: 0n, moveNeeded: false, setPerpetual: undefined };
        expect(lockHasWork({ ...base, hasLock: false, amountRao: 1n })).toBe(true);
        expect(lockHasWork({ ...base, hasLock: false })).toBe(false);
        expect(lockHasWork({ ...base, hasLock: false, setPerpetual: true })).toBe(false);
        expect(lockHasWork({ ...base, hasLock: false, setPerpetual: false })).toBe(false);
        expect(lockHasWork({ ...base, hasLock: true })).toBe(false);
        expect(lockHasWork({ ...base, hasLock: true, moveNeeded: true })).toBe(true);
        expect(lockHasWork({ ...base, hasLock: true, setPerpetual: false })).toBe(true);
    });
    it('holds at signing only while the flag reads what the person reviewed', () => {
        const flags = new Map([[7, true]]);
        expect(lockModeStillHolds({ perpetualFlags: flags }, 7, true)).toBe(true);
        expect(lockModeStillHolds({ perpetualFlags: flags }, 7, false)).toBe(false);
        expect(lockModeStillHolds({ perpetualFlags: flags }, 8, false)).toBe(false);
    });
});

describe('the slide said for what it does', () => {
    it('is a lock whenever an amount deepens it, whatever rides along', () => {
        for (const moveNeeded of [false, true])
            for (const setPerpetual of [undefined, true, false] as const) {
                expect(lockActionKind({ amountRao: 1n, moveNeeded, setPerpetual })).toBe('lock');
            }
    });
    it('is a move or a mode switch only with nothing to deepen', () => {
        expect(lockActionKind({ amountRao: 0n, moveNeeded: true, setPerpetual: undefined })).toBe(
            'move'
        );
        expect(lockActionKind({ amountRao: 0n, moveNeeded: true, setPerpetual: true })).toBe(
            'move'
        );
        expect(lockActionKind({ amountRao: 0n, moveNeeded: false, setPerpetual: false })).toBe(
            'mode'
        );
        expect(lockActionKind({ amountRao: 0n, moveNeeded: false, setPerpetual: undefined })).toBe(
            'lock'
        );
    });
    it('words each kind in the slide/release pair of every slider', () => {
        expect(lockSlideWords('lock')).toEqual({
            slide: 'Slide to lock',
            release: 'Release to lock',
        });
        expect(lockSlideWords('move')).toEqual({
            slide: 'Slide to move the lock',
            release: 'Release to move the lock',
        });
        expect(lockSlideWords('mode')).toEqual({
            slide: 'Slide to switch the mode',
            release: 'Release to switch the mode',
        });
    });
});

describe('display estimate and memory snapshot guard', () => {
    it('estimates the default half life at about 90 days', () => {
        expect(estimateDecayDaysToHalf(DEFAULT_UNLOCK_RATE_BLOCKS)).toBeCloseTo(90, 3);
        expect(estimateDecayDaysToHalf(DEFAULT_UNLOCK_RATE_BLOCKS, 6)).toBeCloseTo(45, 3);
    });

    it('accepts the memory shape and refuses JSON amounts/maps or invalid fields', async () => {
        const snapshot = await fetchStakeLockSnapshot(reader(), COLD, []);
        expect(isStakeLockSnapshot(snapshot)).toBe(true);
        expect(isStakeLockSnapshot({ kind: 'unsupported' })).toBe(true);
        for (const value of [
            null,
            {},
            { ...snapshot, availability: {} },
            { ...snapshot, perpetualFlags: {} },
            { ...snapshot, perpetualFlags: new Map([[7, 'yes']]) },
            { ...snapshot, perpetualFlags: new Map([[70000, true]]) },
            { ...snapshot, perpetualFlags: undefined },
            { ...snapshot, unlockRateBlocks: '123' },
            { ...snapshot, fetchedAtBlock: -1 },
            { ...snapshot, collateral: [null] },
            {
                ...snapshot,
                rootHold: { intervalBlocks: 1n, lastStakeBlockByHotkey: new Map([[HOT, '123']]) },
            },
        ]) {
            expect(isStakeLockSnapshot(value)).toBe(false);
        }
    });
});

describe('WS stake locks reader', () => {
    const blockHash = `0x${'11'.repeat(32)}`;

    it('pins runtime calls, storage and key scans to the same block', async () => {
        const client = new SubtensorWSClient();
        const internal = client as any;
        internal.getCallIndices = jest.fn(
            async () => new Map([['SubtensorModule.lock_stake', {}]])
        );
        internal.call = jest.fn(async (method: string, params: unknown[]) => {
            if (method === 'chain_getBlockHash') return blockHash;
            expect(params[params.length - 1]).toBe(blockHash);
            if (method === 'state_getRuntimeVersion') return { apis: [[STAKE_INFO_API_ID, 1]] };
            if (method === 'state_getStorage') return null;
            if (method === 'state_call')
                return params[0] === STAKE_AVAILABILITY_RUNTIME_METHOD
                    ? AVAILABILITY_HEX
                    : LOCK_HEX;
            if (method === 'state_getKeysPaged') return [lockKey(7)];
            if (method === 'state_queryStorageAt')
                return [{ changes: (params[0] as string[]).map(key => [key, null]) }];
            throw new Error(`Unexpected RPC: ${method}`);
        });
        await expect(
            client.getStakeLockSnapshot(COLD, [{ netuid: 7, hotkey: HOT }])
        ).resolves.toMatchObject({ kind: 'data', locks: [{ hotkey: HOT, lockedMassRao: HUGE }] });
        expect(internal.getCallIndices).toHaveBeenCalledTimes(1);
        expect(internal.call).toHaveBeenCalledWith('state_getKeysPaged', [
            stakeLockKeys.lockPrefix(decodeAddress(COLD), 7),
            256,
            stakeLockKeys.lockPrefix(decodeAddress(COLD), 7),
            blockHash,
        ]);
    });

    it('propagates the real reader metadata failure', async () => {
        const client = new SubtensorWSClient();
        const internal = client as any;
        internal.getCallIndices = async () => {
            throw new Error('metadata unavailable');
        };
        internal.call = async (method: string) =>
            method === 'chain_getBlockHash' ? blockHash : { apis: [[STAKE_INFO_API_ID, 1]] };
        await expect(client.getStakeLockSnapshot(COLD, [])).rejects.toThrow('metadata unavailable');
    });

    it('pages until exhaustion and rejects a stalled cursor', async () => {
        const client = new SubtensorWSClient();
        const internal = client as any;
        const prefix = '0x11';
        const keys = Array.from(
            { length: 257 },
            (_, index) => `${prefix}${index.toString(16).padStart(8, '0')}`
        );
        internal.call = jest
            .fn()
            .mockResolvedValueOnce(keys.slice(0, 256))
            .mockResolvedValueOnce(keys.slice(256));
        const r: StakeLocksChainReader = internal.stakeLocksReader(blockHash);
        await expect(r.getKeysPaged(prefix)).resolves.toEqual(keys);
        expect(internal.call).toHaveBeenLastCalledWith('state_getKeysPaged', [
            prefix,
            256,
            keys[255],
            blockHash,
        ]);
        internal.call = jest.fn().mockResolvedValue([prefix]);
        await expect(r.getKeysPaged(prefix)).rejects.toThrow(/storage key/);
    });
});

describe('S2 operation-aware source locks and signature re-check', () => {
    const { effectiveSourceAvailableRao, sourceLockCaps, lockedBatchPlan, recheckLockFigures } =
        require('../swap/source-locks') as typeof import('../swap/source-locks');
    const { buildSwapSnapshot, planSwapCalls } =
        require('../swap/snapshot') as typeof import('../swap/snapshot');
    const { buildSwapRoute } = require('../swap/route') as typeof import('../swap/route');
    const { isFullExit } = require('../swap/positions') as typeof import('../swap/positions');
    const positions = [
        { netuid: 7, hotkey: HOT, alphaRao: 7n, taoValueRao: 7n },
        { netuid: 7, hotkey: OTHER, alphaRao: 8n, taoValueRao: 8n },
    ];
    function data(locked = 5n, collateral = 0n): import('../swap/source-locks').SourceLockData {
        return {
            kind: 'data',
            availability: new Map([
                [7, { totalRao: 15n, lockedRao: locked, availableRao: 15n - locked - collateral }],
            ]),
            collateral: collateral ? [{ netuid: 7, hotkey: HOT, lockedRao: collateral }] : [],
            locks: [],
            perpetualFlags: new Map(),
            nominatorMinFactor: 0n,
            unlockRateBlocks: 1n,
            rootHold: null,
        };
    }
    function freeze(current = data(), requestedRao = 10n) {
        const plan = lockedBatchPlan(
            { positions, netuid: 7, requestedRao, minStakeRao: null },
            current,
            false
        );
        const source = { kind: 'netuid' as const, netuid: 7 },
            dest = { kind: 'freeTao' as const };
        return buildSwapSnapshot({
            route: buildSwapRoute({ source, dest })!,
            source,
            dest,
            address: COLD,
            amountRao: requestedRao,
            actualTotalRao: plan.actualTotalRao,
            outputRao: null,
            limitPriceRao: '1',
            slippagePercent: 0,
            allowPartial: false,
            mevMode: 'off',
            hotkey: '',
            destHotkey: '',
            batchEntries: plan.entries,
            fullExit: isFullExit(requestedRao, 15n),
            sourcePriceRao: 1_000_000_000n,
            lockPlan: { positions, minStakeRao: null },
            feeRao: 0n,
            quoteKey: 'q',
        });
    }
    function reader(current = data()) {
        return {
            getStakeInfoStrict: jest.fn(async () =>
                positions.map(p => ({ ...p, stakeRao: p.alphaRao }))
            ),
            getStakeLockSnapshot: jest.fn(async () => current),
        };
    }
    it.each([
        [5n, 0n, 10n],
        [0n, 2n, 13n],
        [5n, 2n, 8n],
        [0n, 0n, 15n],
    ])('caps lock=%s collateral=%s exactly at %s', (lock, collateral, expected) => {
        const current = data(lock, collateral);
        expect(
            effectiveSourceAvailableRao(positions, sourceLockCaps(current, positions, 7, false))
        ).toBe(expected);
    });
    it('uses identical availability math for a perpetual lock', () => {
        const current = data();
        current.locks = [
            {
                netuid: 7,
                hotkey: HOT,
                lockedMassRao: 5n,
                convictionRao: 9n,
                perpetual: true,
            },
        ];
        expect(
            effectiveSourceAvailableRao(positions, sourceLockCaps(current, positions, 7, false))
        ).toBe(10n);
    });
    it('moves fully locked stake within its subnet, retaining only collateral caps', () => {
        const current = data(15n);
        expect(
            effectiveSourceAvailableRao(positions, sourceLockCaps(current, positions, 7, true))
        ).toBe(15n);
        current.collateral = [{ netuid: 7, hotkey: HOT, lockedRao: 3n }];
        expect(
            effectiveSourceAvailableRao(positions, sourceLockCaps(current, positions, 7, true))
        ).toBe(12n);
    });
    it('makes only the held Root hotkey contribute zero, and allows it at the exact boundary', () => {
        const current = data(0n);
        current.availability.set(0, { totalRao: 15n, lockedRao: 0n, availableRao: 15n });
        current.rootHold = {
            intervalBlocks: 10n,
            atBlock: 100n,
            lastStakeBlockByHotkey: new Map([
                [HOT, 91n],
                [OTHER, 90n],
            ]),
        };
        const root = positions.map(p => ({ ...p, netuid: 0 }));
        expect(effectiveSourceAvailableRao(root, sourceLockCaps(current, root, 0, false))).toBe(8n);
        current.rootHold.atBlock = 101n;
        expect(effectiveSourceAvailableRao(root, sourceLockCaps(current, root, 0, false))).toBe(
            15n
        );
    });
    it('does not let another subnet on the same hotkey overwrite a Root hold cap', () => {
        const current = data(0n);
        current.availability.set(0, { totalRao: 7n, lockedRao: 0n, availableRao: 7n });
        current.rootHold = {
            intervalBlocks: 10n,
            atBlock: 100n,
            lastStakeBlockByHotkey: new Map([[HOT, 99n]]),
        };
        const mixed = [
            { ...positions[0], netuid: 0 },
            { ...positions[0], alphaRao: 1n },
        ];
        expect(
            lockedBatchPlan(
                { positions: mixed, netuid: 0, requestedRao: 7n, minStakeRao: null },
                current,
                false
            ).actualTotalRao
        ).toBe(0n);
    });
    it('decides gross intent separately and full-limit eligibility sequentially (7+8, lock5, request10)', () => {
        const snapshot = freeze();
        expect(snapshot.fullExit).toBe(false);
        expect(snapshot.batchEntries).toEqual([
            { hotkey: HOT, amountRao: 7n, fullExit: true },
            { hotkey: OTHER, amountRao: 3n, fullExit: false },
        ]);
        expect(planSwapCalls(snapshot, snapshot.route).map(p => p.call)).toEqual([
            'removeStakeFullLimit',
            'removeStakeLimit',
        ]);
        expect(freeze(data(), 15n).fullExit).toBe(true); // CTA holds 15 against effective 10.
    });
    it('never full-exits a collateral-backed position', () => {
        const snapshot = freeze(data(0n, 2n), 13n);
        expect(snapshot.batchEntries.find(p => p.hotkey === HOT)).toMatchObject({
            amountRao: 5n,
            fullExit: false,
        });
    });
    it('matches unchanged plans, and detects collateral growth and same-total stake migration', async () => {
        const snapshot = freeze();
        expect(await recheckLockFigures(snapshot, reader())).toBe(true);
        expect(await recheckLockFigures(snapshot, reader(data(5n, 1n)))).toBe(false);
        const migrated = reader();
        migrated.getStakeInfoStrict.mockResolvedValue(
            positions.map((p, i) => ({ ...p, stakeRao: i ? 9n : 6n }))
        );
        expect(await recheckLockFigures(snapshot, migrated)).toBe(false);
        expect(migrated.getStakeLockSnapshot).toHaveBeenCalledWith(
            COLD,
            expect.arrayContaining([expect.objectContaining({ hotkey: HOT })])
        );
    });
    it('holds the amount to what the signed plan can sell, never more than available', () => {
        const { planSellableRao } =
            require('../swap/source-locks') as typeof import('../swap/source-locks');
        // The plan sells all that was typed: the chain's figure stands.
        expect(planSellableRao(10n, 10n, 15n)).toBe(15n);
        // Rounded up to close a position: still the chain's figure.
        expect(planSellableRao(12n, 10n, 15n)).toBe(15n);
        // The guard kept a remainder: the plan's total is the limit.
        expect(planSellableRao(9n, 10n, 10n)).toBe(9n);
        // Never above the chain's figure, and unknown stays unknown.
        expect(planSellableRao(9n, 20n, 8n)).toBe(8n);
        expect(planSellableRao(9n, 10n, null)).toBeNull();
    });
    it('holds the slider to the plan only once it can be judged, and offers what sells whole', () => {
        const { swapSellLimits } =
            require('../swap/source-locks') as typeof import('../swap/source-locks');
        // A plan that keeps 1 back of whatever is asked, and drops anything under 3.
        const plan = (requested: bigint) => (requested - 1n >= 3n ? requested - 1n : 0n);
        // Not judged yet (the quote with the leg's limit is on its way): the chain's figure for
        // the slider and MAX, while the review stays held to the plan.
        expect(
            swapSellLimits({ judged: false, typedRao: 10n, availableRao: 10n, planTotalFor: plan })
        ).toEqual({ strictRao: 9n, limitRao: 10n, mostRao: null, fitRao: null, maxRao: 10n });
        // Judged, and nothing ever sells whole: no offer, and MAX is never zero.
        expect(
            swapSellLimits({ judged: true, typedRao: 10n, availableRao: 10n, planTotalFor: plan })
        ).toMatchObject({ limitRao: 9n, mostRao: null, fitRao: null, maxRao: 10n });
        // A plan that only trims the top: one step down, and that amount sells whole — the most,
        // never the minimum's offer, as no call has a floor to drop a tail under.
        const capped = (requested: bigint) => (requested > 9n ? 9n : requested);
        expect(
            swapSellLimits({ judged: true, typedRao: 10n, availableRao: 10n, planTotalFor: capped })
        ).toEqual({ strictRao: 9n, limitRao: 9n, mostRao: 9n, fitRao: null, maxRao: 9n });
        // A tail dropped below the smallest call: the amount just under the typed one fits.
        const tail = (requested: bigint) => (requested === 7n ? 6n : requested);
        expect(
            swapSellLimits({
                judged: true,
                typedRao: 7n,
                smallestCallRao: 2n,
                availableRao: 10n,
                planTotalFor: tail,
            })
        ).toEqual({ strictRao: 6n, limitRao: 6n, mostRao: null, fitRao: 6n, maxRao: 10n });
        // Under the smallest call the plan sells nothing: the minimum check speaks, not a limit.
        expect(
            swapSellLimits({
                judged: true,
                typedRao: 1n,
                smallestCallRao: 7n,
                availableRao: 38n,
                planTotalFor: r => (r < 7n ? 0n : r),
            })
        ).toEqual({ strictRao: 0n, limitRao: 38n, mostRao: null, fitRao: null, maxRao: 38n });
        // Nothing trimmed: no offer, MAX is the chain's figure.
        expect(
            swapSellLimits({ judged: true, typedRao: 5n, availableRao: 10n, planTotalFor: r => r })
        ).toEqual({ strictRao: 10n, limitRao: 10n, mostRao: null, fitRao: null, maxRao: 10n });
    });
    it('sells whole every request up to the most when no tail can drop: the fit is the minimum’s alone', () => {
        const { swapSellLimits, sweepGuardFor } =
            require('../swap/source-locks') as typeof import('../swap/source-locks');
        // 7 + 8 under a lock of 5 and a sweep minimum of 6: a guard and a lock, no call floor.
        const current = { ...data(), nominatorMinFactor: 1_000_000n };
        const guard = sweepGuardFor({ minStakeRao: 6n, priceFloorRao: 1_000_000_000n }, current);
        const totalFor = (requestedRao: bigint) =>
            lockedBatchPlan(
                {
                    positions,
                    netuid: 7,
                    requestedRao,
                    minStakeRao: null,
                    caps: { sweepGuard: guard },
                },
                current,
                false
            ).actualTotalRao;
        const limits = swapSellLimits({
            judged: true,
            typedRao: 10n,
            availableRao: 10n,
            planTotalFor: totalFor,
        });
        expect(limits.mostRao).toBe(9n);
        for (let typed = 1n; typed <= 9n; typed += 1n)
            expect(totalFor(typed)).toBeGreaterThanOrEqual(typed);
    });
    it('re-judges the sweep with the factor read at signing', async () => {
        const { sweepGuardFor } =
            require('../swap/source-locks') as typeof import('../swap/source-locks');
        const sweep = { minStakeRao: 6n, priceFloorRao: 1_000_000_000n };
        // Factor 1_000_000 (x1): the minimum is 6 rao, the leftover of the existing example (5) is under it.
        const current = { ...data(), nominatorMinFactor: 1_000_000n };
        expect(sweepGuardFor(sweep, current)).toEqual({
            minRao: 6n,
            priceFloorRao: 1_000_000_000n,
        });
        expect(sweepGuardFor(sweep, data())).toBeUndefined(); // factor 0: the sweep is off
        expect(sweepGuardFor(undefined, current)).toBeUndefined();
        // An unread minimum proves nothing: no leftover is safe.
        expect(sweepGuardFor({ minStakeRao: null, priceFloorRao: 1n }, current)).toEqual({
            minRao: 1n,
            priceFloorRao: null,
        });
        const plan = (d: typeof current) =>
            lockedBatchPlan(
                {
                    positions,
                    netuid: 7,
                    requestedRao: 10n,
                    minStakeRao: null,
                    caps: { sweepGuard: sweepGuardFor(sweep, d) },
                },
                d,
                false
            );
        // 7 + 8 with lock 5 and 10 available: the 8 gives 3 and keeps 5 (under 6), so it gives 2.
        expect(plan(current).entries).toEqual([
            { hotkey: HOT, amountRao: 7n, fullExit: true },
            { hotkey: OTHER, amountRao: 2n, fullExit: false },
        ]);
        expect(plan(data()).entries).toEqual([
            { hotkey: HOT, amountRao: 7n, fullExit: true },
            { hotkey: OTHER, amountRao: 3n, fullExit: false },
        ]);
    });
    it('fails the signature re-check when the sweep factor rose after the review', async () => {
        const sweep = { minStakeRao: 6n, priceFloorRao: 1_000_000_000n };
        const plain = freeze();
        const frozen = {
            ...plain,
            lockPlan: { ...plain.lockPlan!, sweep },
        };
        // Reviewed with the sweep off (factor 0); signing finds it on at 6 rao.
        expect(await recheckLockFigures(frozen, reader())).toBe(true);
        expect(
            await recheckLockFigures(frozen, reader({ ...data(), nominatorMinFactor: 1_000_000n }))
        ).toBe(false);
    });
    it('tolerates a position the frozen selection never held (form policy exclusions)', async () => {
        // The form's eligibility filters carry policy the plan does not record (e.g. the
        // recommended-validator exclusion in Simple): a position outside the frozen
        // selection must not read as "moved", or that configuration can never sign.
        const snapshot = freeze();
        const widened = reader();
        widened.getStakeInfoStrict.mockResolvedValue([
            ...positions.map(p => ({ ...p, stakeRao: p.alphaRao })),
            { ...positions[0], hotkey: 'EXTRA_HOTKEY', stakeRao: 9n, alphaRao: 9n },
        ]);
        expect(await recheckLockFigures(snapshot, widened)).toBe(true);
    });
    it('fails closed on either read failure and never reads off/free sources', async () => {
        const snapshot = freeze();
        const failed = reader();
        failed.getStakeLockSnapshot.mockRejectedValue(new Error('offline'));
        await expect(recheckLockFigures(snapshot, failed)).rejects.toThrow('offline');
        failed.getStakeInfoStrict.mockRejectedValue(new Error('stake read failed'));
        await expect(recheckLockFigures(snapshot, failed)).rejects.toThrow('stake read failed');
        failed.getStakeInfoStrict.mockClear();
        expect(await recheckLockFigures({ ...snapshot, lockPlan: undefined }, failed)).toBe(true);
        expect(await recheckLockFigures({ ...snapshot, source: { kind: 'freeTao' } }, failed)).toBe(
            true
        );
        expect(failed.getStakeInfoStrict).not.toHaveBeenCalled();
    });
});
