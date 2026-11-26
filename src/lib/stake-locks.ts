import { TypeRegistry } from '@polkadot/types';
import { hexToU8a, u8aConcat, u8aToHex } from '@polkadot/util';
import {
    blake2AsHex,
    blake2AsU8a,
    decodeAddress,
    encodeAddress,
    xxhashAsU8a,
} from '@polkadot/util-crypto';
import { decodeU64Le } from '@/src/lib/my-validators';
import type { HelpTopicId } from '@/src/lib/help-topics';
import type { IssueLine, SliderRemedy } from '@/src/lib/signing-slider';
import type { TransactionMethod } from '@/src/types/wallet';

export interface LockEntry {
    netuid: number;
    hotkey: string;
    lockedMassRao: bigint;
    convictionRao: bigint;
    perpetual: boolean;
}

export interface SubnetLockAvailability {
    totalRao: bigint;
    lockedRao: bigint;
    availableRao: bigint;
}

export interface CollateralEntry {
    netuid: number;
    hotkey: string;
    lockedRao: bigint;
}

export type StakeLockSnapshot =
    | { kind: 'unsupported' }
    | {
          kind: 'data';
          locks: LockEntry[];
          /**
           * The mode the chain keeps for this account on each subnet it holds a position or a
           * lock on: true is Perpetual. The flag lives apart from the lock — it outlasts it —
           * so a subnet with no lock still has an answer, and a lock made there inherits it.
           */
          perpetualFlags: Map<number, boolean>;
          availability: Map<number, SubnetLockAvailability>;
          collateral: CollateralEntry[];
          unlockRateBlocks: bigint;
          /**
           * `NominatorMinRequiredStake`: the factor, per million, of the chain's minimum stake
           * under which a nominator's position is swept after an unstake (`helpers.rs`
           * `clear_small_nomination_if_required`). Zero switches the sweep off.
           */
          nominatorMinFactor: bigint;
          rootHold: {
              intervalBlocks: bigint;
              lastStakeBlockByHotkey: Map<string, bigint>;
              /** The pinned block the hold window is measured against. */
              atBlock: bigint;
          } | null;
          fetchedAtBlock?: number;
      };

export interface StakeLocksChainReader {
    getRuntimeApis(): Promise<ReadonlyArray<readonly [string, number]>>;
    hasCall(name: string): Promise<boolean>;
    callRuntime(method: string, paramsHex: string): Promise<string>;
    getStorageRaw(keyHex: string): Promise<string | null>;
    getStorageBatch(keysHex: string[]): Promise<Map<string, string | null>>;
    getKeysPaged(prefixHex: string): Promise<string[]>;
    /** Height of the block every read in this reader is pinned to. */
    getBlockNumber(): Promise<bigint>;
}

export const STAKE_INFO_API_ID = blake2AsHex('StakeInfoRuntimeApi', 64);
export const STAKE_AVAILABILITY_RUNTIME_METHOD =
    'StakeInfoRuntimeApi_get_stake_availability_for_coldkeys';
export const COLDKEY_LOCK_RUNTIME_METHOD = 'StakeInfoRuntimeApi_get_coldkey_lock';
export const DEFAULT_UNLOCK_RATE_BLOCKS = 934_866n;

const itemPrefix = (item: string) =>
    u8aConcat(xxhashAsU8a('SubtensorModule', 128), xxhashAsU8a(item, 128));
const blake2Concat = (bytes: Uint8Array) => u8aConcat(blake2AsU8a(bytes, 128), bytes);
const twox64Concat = (bytes: Uint8Array) => u8aConcat(xxhashAsU8a(bytes, 64), bytes);
const identityU16 = (netuid: number) => new Uint8Array([netuid & 0xff, (netuid >> 8) & 0xff]);

export const stakeLockKeys = {
    lockPrefix: (coldkey: Uint8Array, netuid: number) =>
        u8aToHex(u8aConcat(itemPrefix('Lock'), blake2Concat(coldkey), identityU16(netuid))),
    decayingLock: (coldkey: Uint8Array, netuid: number) =>
        u8aToHex(u8aConcat(itemPrefix('DecayingLock'), blake2Concat(coldkey), identityU16(netuid))),
    minerCollateral: (netuid: number, hotkey: Uint8Array, coldkey: Uint8Array) =>
        u8aToHex(
            u8aConcat(
                itemPrefix('MinerCollateral'),
                identityU16(netuid),
                blake2Concat(hotkey),
                blake2Concat(coldkey)
            )
        ),
    unlockRate: () => u8aToHex(itemPrefix('UnlockRate')),
    nominatorMinRequiredStake: () => u8aToHex(itemPrefix('NominatorMinRequiredStake')),
    rootStakeUnlockInterval: () => u8aToHex(itemPrefix('RootStakeUnlockInterval')),
    lastColdkeyHotkeyStakeBlock: (coldkey: Uint8Array, hotkey: Uint8Array) =>
        u8aToHex(
            u8aConcat(
                itemPrefix('LastColdkeyHotkeyStakeBlock'),
                twox64Concat(coldkey),
                twox64Concat(hotkey)
            )
        ),
};

const registry = new TypeRegistry();
const AVAILABILITY_TYPE =
    'Vec<(AccountId32, Vec<(u16, (Compact<u64>, Compact<u64>, Compact<u64>))>)>';

function decodeStrict(type: string, hex: string) {
    if (!/^0x(?:[0-9a-f]{2})*$/i.test(hex)) throw new Error('stake-locks: malformed SCALE hex');
    const bytes = hexToU8a(hex);
    const value = registry.createTypeUnsafe(type, [bytes], { isPedantic: true });
    if (value.encodedLength !== bytes.length || u8aToHex(value.toU8a()) !== u8aToHex(bytes)) {
        throw new Error('stake-locks: non-canonical SCALE result');
    }
    return value;
}

export function decodeStakeAvailability(
    hex: string,
    coldkey: string
): Map<number, SubnetLockAvailability> {
    const rows = decodeStrict(AVAILABILITY_TYPE, hex).toJSON() as [
        string,
        [number, [number | string, number | string, number | string]][],
    ][];
    const account = u8aToHex(decodeAddress(coldkey));
    const subnets =
        rows.find(([address]) => u8aToHex(decodeAddress(address)) === account)?.[1] ?? [];
    return new Map(
        subnets.map(([netuid, [total, locked, available]]) => [
            netuid,
            {
                totalRao: BigInt(total),
                lockedRao: BigInt(locked),
                availableRao: BigInt(available),
            },
        ])
    );
}

export function decodeColdkeyLock(
    hex: string
): Pick<LockEntry, 'lockedMassRao' | 'convictionRao'> | null {
    // `last_update` is the read's own block (the runtime rolls the lock forward): not kept.
    const lock = decodeStrict('Option<(u64, u128, u64)>', hex).toJSON() as
        [number | string, number | string, number | string] | null;
    if (lock === null) return null;
    return {
        lockedMassRao: BigInt(lock[0]),
        convictionRao: BigInt(lock[1]) >> 64n,
    };
}

function storageU64(hex: string | null, fallback: bigint): bigint {
    if (hex === null) return fallback;
    decodeStrict('u64', hex);
    return decodeU64Le(hexToU8a(hex), 0);
}

export async function fetchStakeLockSnapshot(
    reader: StakeLocksChainReader,
    coldkey: string,
    stakedPairs: { netuid: number; hotkey: string }[]
): Promise<StakeLockSnapshot> {
    const [apis, hasLock] = await Promise.all([
        reader.getRuntimeApis(),
        reader.hasCall('SubtensorModule.lock_stake'),
    ]);
    if (!apis.some(([id]) => id.toLowerCase() === STAKE_INFO_API_ID) || !hasLock) {
        return { kind: 'unsupported' };
    }
    const cold = decodeAddress(coldkey);
    const [availabilityHex, unlockRateHex, intervalHex, nominatorMinHex] = await Promise.all([
        reader.callRuntime(
            STAKE_AVAILABILITY_RUNTIME_METHOD,
            u8aToHex(u8aConcat(new Uint8Array([4]), cold, new Uint8Array([0])))
        ),
        reader.getStorageRaw(stakeLockKeys.unlockRate()),
        reader.getStorageRaw(stakeLockKeys.rootStakeUnlockInterval()),
        reader.getStorageRaw(stakeLockKeys.nominatorMinRequiredStake()),
    ]);
    const availability = decodeStakeAvailability(availabilityHex, coldkey);
    const lockedNetuids = [...availability]
        .filter(([, value]) => value.lockedRao > 0n)
        .map(([netuid]) => netuid);
    const intervalBlocks = storageU64(intervalHex, 0n);
    const pairs = [
        ...new Map(
            stakedPairs.map(pair => [
                `${pair.netuid}:${u8aToHex(decodeAddress(pair.hotkey))}`,
                pair,
            ])
        ).values(),
    ];
    const collateralKeys = pairs.map(pair =>
        stakeLockKeys.minerCollateral(pair.netuid, decodeAddress(pair.hotkey), cold)
    );
    // The flag is read for every subnet a lock could be made on, not only where one exists.
    const flagNetuids = [...new Set([...lockedNetuids, ...pairs.map(pair => pair.netuid)])];
    const decayKeys = flagNetuids.map(netuid => stakeLockKeys.decayingLock(cold, netuid));
    const rootHotkeys =
        intervalBlocks > 0n ? pairs.filter(pair => pair.netuid === 0).map(pair => pair.hotkey) : [];
    const rootKeys = rootHotkeys.map(hotkey =>
        stakeLockKeys.lastColdkeyHotkeyStakeBlock(cold, decodeAddress(hotkey))
    );
    const keys = [...collateralKeys, ...decayKeys, ...rootKeys];
    const [values, lockRows] = await Promise.all([
        keys.length
            ? reader.getStorageBatch(keys)
            : Promise.resolve(new Map<string, string | null>()),
        Promise.all(
            lockedNetuids.map(async netuid => {
                const prefix = stakeLockKeys.lockPrefix(cold, netuid);
                const [raw, hotkeyKeys] = await Promise.all([
                    reader.callRuntime(
                        COLDKEY_LOCK_RUNTIME_METHOD,
                        u8aToHex(u8aConcat(cold, identityU16(netuid)))
                    ),
                    reader.getKeysPaged(prefix),
                ]);
                const lock = decodeColdkeyLock(raw);
                if (lock === null) return null;
                // Raw Lock values are stale at last_update; only the key names the hotkey.
                if (
                    hotkeyKeys.length !== 1 ||
                    !hotkeyKeys[0].startsWith(prefix) ||
                    hotkeyKeys[0].length !== prefix.length + 96
                ) {
                    throw new Error('stake-locks: unexpected Lock key');
                }
                return {
                    netuid,
                    hotkey: encodeAddress(hexToU8a(hotkeyKeys[0]).slice(-32), 42),
                    ...lock,
                };
            })
        ),
    ]);
    const perpetualFlags = new Map<number, boolean>();
    flagNetuids.forEach((netuid, i) => {
        const decay = values.get(decayKeys[i]) ?? null;
        if (decay !== null) decodeStrict('bool', decay);
        // Stored false means "not decaying"; no entry means the default, decaying.
        perpetualFlags.set(netuid, decay === '0x00');
    });
    const locks: LockEntry[] = [];
    lockRows.forEach(lock => {
        if (lock === null) return;
        locks.push({ ...lock, perpetual: perpetualFlags.get(lock.netuid) === true });
    });
    const collateral: CollateralEntry[] = [];
    pairs.forEach((pair, i) => {
        const raw = values.get(collateralKeys[i]) ?? null;
        if (raw === null) return;
        decodeStrict('(u64, u128, u64, u64)', raw);
        const lockedRao = decodeU64Le(hexToU8a(raw), 0);
        // A miner's floor set before any bond is a zero record: nothing is held.
        if (lockedRao > 0n) collateral.push({ ...pair, lockedRao });
    });
    return {
        kind: 'data',
        locks,
        perpetualFlags,
        availability,
        collateral,
        unlockRateBlocks: storageU64(unlockRateHex, DEFAULT_UNLOCK_RATE_BLOCKS),
        nominatorMinFactor: storageU64(nominatorMinHex, 0n),
        rootHold:
            intervalBlocks === 0n
                ? null
                : {
                      intervalBlocks,
                      lastStakeBlockByHotkey: new Map(
                          rootHotkeys.map((hotkey, i) => [
                              hotkey,
                              storageU64(values.get(rootKeys[i]) ?? null, 0n),
                          ])
                      ),
                      atBlock: await reader.getBlockNumber(),
                  },
    };
}

export function positionEffectiveAvailableRao({
    stakeRao,
    collateralLockedRao,
    subnetAvailableRao,
}: {
    stakeRao: bigint;
    collateralLockedRao: bigint;
    subnetAvailableRao: bigint;
}): bigint {
    const position = stakeRao > collateralLockedRao ? stakeRao - collateralLockedRao : 0n;
    if (subnetAvailableRao <= 0n) return 0n;
    return position < subnetAvailableRao ? position : subnetAvailableRao;
}

/**
 * Whether the root-stake hold window still blocks unstaking from this hotkey.
 * The hold is a cooldown since the coldkey last touched root stake through the
 * hotkey; an unknown hotkey counts from block 0 (chain semantics).
 */
export function rootHoldActiveFor(
    rootHold: {
        intervalBlocks: bigint;
        lastStakeBlockByHotkey: Map<string, bigint>;
        atBlock: bigint;
    } | null,
    hotkey: string
): boolean {
    if (rootHold === null || rootHold.intervalBlocks === 0n) return false;
    const last = rootHold.lastStakeBlockByHotkey.get(hotkey) ?? 0n;
    return rootHold.atBlock - last < rootHold.intervalBlocks;
}

export function collateralForPair(
    collateral: readonly CollateralEntry[],
    netuid: number,
    hotkey: string
): bigint {
    const account = u8aToHex(decodeAddress(hotkey));
    return (
        collateral.find(
            entry => entry.netuid === netuid && u8aToHex(decodeAddress(entry.hotkey)) === account
        )?.lockedRao ?? 0n
    );
}

/** Display only: this estimate never sizes or rolls forward a lock. */
export function estimateDecayDaysToHalf(unlockRateBlocks: bigint, blockTimeSec = 12): number {
    return (Math.log(2) * Number(unlockRateBlocks) * blockTimeSec) / 86_400;
}

export function buildLockStakeMethod(
    hotkey: string,
    netuid: number,
    amountRao: bigint
): TransactionMethod {
    return {
        moduleName: 'SubtensorModule',
        callName: 'lock_stake',
        args: { hotkey, netuid, amount: amountRao.toString() },
    };
}

export function buildMoveLockMethod(destinationHotkey: string, netuid: number): TransactionMethod {
    return {
        moduleName: 'SubtensorModule',
        callName: 'move_lock',
        args: { destination_hotkey: destinationHotkey, netuid },
    };
}

export function buildSetPerpetualLockMethod(netuid: number, enabled: boolean): TransactionMethod {
    return {
        moduleName: 'SubtensorModule',
        callName: 'set_perpetual_lock',
        args: { netuid, enabled },
    };
}

export type LockMode = 'decaying' | 'perpetual';

/**
 * The mode a lock form stands on, from the one flag the chain keeps for the subnet. The
 * flag is the same whether or not a lock exists — a lock made on a subnet inherits it — so
 * a fresh lock opens on the mode it would really get, and choosing the other one is a
 * `set_perpetual_lock` riding with it, never a silent default.
 */
export function resolveLockMode(input: {
    /** The chain's flag for the subnet (true: Perpetual); undefined while it is not read. */
    flag: boolean | undefined;
    /** What the person picked, if they did. */
    picked: LockMode | null;
}): { currentMode: LockMode | null; chosenMode: LockMode; setPerpetual: boolean | undefined } {
    const currentMode: LockMode | null =
        input.flag === undefined ? null : input.flag ? 'perpetual' : 'decaying';
    const chosenMode: LockMode = input.picked ?? currentMode ?? 'decaying';
    return {
        currentMode,
        chosenMode,
        // Unread flag: nothing is composed from a guess.
        setPerpetual:
            currentMode !== null && chosenMode !== currentMode
                ? chosenMode === 'perpetual'
                : undefined,
    };
}

/**
 * Whether the form describes anything to sign. A mode or a move changes a lock that
 * exists; with none, only an amount makes one — a lone `set_perpetual_lock` would cost a
 * fee and lock nothing.
 */
export function lockHasWork(input: {
    hasLock: boolean;
    amountRao: bigint;
    moveNeeded: boolean;
    setPerpetual: boolean | undefined;
}): boolean {
    if (input.amountRao > 0n) return true;
    return input.hasLock && (input.moveNeeded || input.setPerpetual !== undefined);
}

/**
 * The mode the form was reviewed against still stands on chain. A flag that moved since
 * would turn a chosen Decaying into Perpetual (or the reverse) without the person's word;
 * a subnet the re-read no longer answers for is as unchecked as a changed one.
 */
export function lockModeStillHolds(
    snapshot: { perpetualFlags: ReadonlyMap<number, boolean> },
    netuid: number,
    reviewedPerpetual: boolean
): boolean {
    return snapshot.perpetualFlags.get(netuid) === reviewedPerpetual;
}

/**
 * The stake, in TAO rao, under which the chain sweeps a nominator's position after an
 * unstake: the chain's minimum stake times the factor, per million, rounded down as the
 * chain rounds it (`get_nominator_min_required_stake`).
 */
export function nominatorMinRaoFor(minStakeRao: bigint, factor: bigint): bigint {
    return (minStakeRao * factor) / 1_000_000n;
}

/**
 * Whether this slide leaves stake that can never be freed until switched back: the lock ends
 * perpetual and something goes into it — an amount added to a perpetual lock, a new lock that
 * inherits the flag, or the switch itself.
 */
export function lockTurnsPerpetual(input: {
    chosenMode: LockMode;
    amountRao: bigint;
    setPerpetual: boolean | undefined;
}): boolean {
    return (
        input.chosenMode === 'perpetual' && (input.amountRao > 0n || input.setPerpetual === true)
    );
}

/**
 * What the lock form asks for, by what it was opened to do. A move or a mode switch adds no
 * stake: no amount. The understanding is required only where the lock grows or turns
 * perpetual — never for moving or loosening it.
 */
export function lockFormAsks(input: {
    intent: LockActionKind;
    amountRao: bigint;
    setPerpetual: boolean | undefined;
}): { amount: boolean; understanding: boolean } {
    return {
        amount: input.intent === 'lock',
        understanding: input.amountRao > 0n || input.setPerpetual === true,
    };
}

/** The slider's word while the form still has nothing to sign, by what it was opened to do. */
export function lockNothingToDoWord(intent: LockActionKind): string {
    switch (intent) {
        case 'move':
            return 'Choose a validator';
        case 'mode':
            return 'Choose the other mode';
        default:
            return 'Enter an amount';
    }
}

/**
 * What the chain keeps back on one subnet and why — the one answer the position sheet and the
 * swap both read. The amount is the chain's own (`total − available`, never more than staked);
 * the words name the cause the subnet actually has.
 */
export function subnetHeldParts(
    snapshot: StakeLockSnapshot | null,
    netuid: number
): {
    heldRao: bigint;
    label: 'Locked' | 'Collateral' | 'Locked & collateral';
    cause: string;
    topic: HelpTopicId;
} {
    const data = snapshot !== null && snapshot.kind === 'data' ? snapshot : null;
    const availability = data?.availability.get(netuid);
    const lockedRao = availability?.lockedRao ?? 0n;
    const heldRao = availability ? availability.totalRao - availability.availableRao : 0n;
    // The chain holds back the lock and the coldkey's collateral (available = total − locked −
    // collateral): what it holds beyond the lock is collateral. A bond the lock overlaps
    // entirely is still one, as the bonds read says.
    const locked = lockedRao > 0n;
    const bonded =
        heldRao > lockedRao ||
        (data?.collateral ?? []).some(entry => entry.netuid === netuid && entry.lockedRao > 0n);
    const both = locked && bonded;
    return {
        heldRao,
        label: both ? 'Locked & collateral' : locked ? 'Locked' : 'Collateral',
        cause: both
            ? 'Stake is locked or held as collateral'
            : locked
              ? 'Stake is locked'
              : 'Stake is held as collateral',
        topic: locked ? 'locked-stake' : 'miner-collateral',
    };
}

/** A lock's mode as every list and sheet names and colours it: one answer for all of them. */
export function lockModeBadge(perpetual: boolean): {
    readonly label: 'Perpetual' | 'Decaying';
    readonly variant: 'warning' | 'accent';
} {
    return perpetual
        ? { label: 'Perpetual', variant: 'warning' }
        : { label: 'Decaying', variant: 'accent' };
}

/** Whether the lock must move first: its hotkey is not the target (byte-equal, any ss58 prefix). */
export function lockMoveNeeded(
    existingLockHotkey: string | null | undefined,
    targetHotkey: string
): boolean {
    return (
        Boolean(existingLockHotkey) &&
        u8aToHex(decodeAddress(existingLockHotkey!)) !== u8aToHex(decodeAddress(targetHotkey))
    );
}

/** What the chain does with a lock pointed at a validator, by who owns the hotkeys. */
export type LockTargetOwnership = 'unread' | 'unregistered' | 'resets' | 'keeps';

/**
 * The chain refuses a lock or a move onto a hotkey with no owner (`HotKeyAccountNotExists`)
 * and zeroes the conviction of a move whose two hotkeys have different owners — a source
 * with no owner reads as the default account, so it differs too (`Owner::get`).
 */
export function lockTargetOwnership(input: {
    /** The lock's hotkey on this subnet, or null with no lock. */
    existing: string | null;
    to: string;
    /** Owner by public key (`readHotkeyOwners`) of `lockOwnedHotkeys`; null while unread. */
    owners: ReadonlyMap<string, string | null> | null;
}): LockTargetOwnership {
    const { existing, owners } = input;
    // A lock that stays on its hotkey asks nothing: that hotkey took it already.
    if (existing !== null && !lockMoveNeeded(existing, input.to)) return 'keeps';
    if (owners === null) return 'unread';
    const ownerOf = (hotkey: string) => owners.get(u8aToHex(decodeAddress(hotkey)));
    const target = ownerOf(input.to);
    if (target === undefined) return 'unread';
    if (target === null) return 'unregistered';
    if (existing === null) return 'keeps';
    const source = ownerOf(existing);
    if (source === undefined) return 'unread';
    return source === target ? 'keeps' : 'resets';
}

/** The hotkeys whose owners `lockTargetOwnership` reads: none while the lock stays put. */
export function lockOwnedHotkeys(existing: string | null, to: string): string[] {
    if (existing === null) return [to];
    return lockMoveNeeded(existing, to) ? [existing, to] : [];
}

export function composeLockBatch({
    existingLockHotkey,
    targetHotkey,
    netuid,
    amountRao,
    setPerpetual,
}: {
    existingLockHotkey?: string | null;
    targetHotkey: string;
    netuid: number;
    amountRao: bigint;
    setPerpetual?: boolean;
}): TransactionMethod[] {
    const hasLock = Boolean(existingLockHotkey);
    const moveNeeded = lockMoveNeeded(existingLockHotkey, targetHotkey);
    if (!lockHasWork({ hasLock, amountRao, moveNeeded, setPerpetual })) return [];
    const methods: TransactionMethod[] = [];
    if (moveNeeded) methods.push(buildMoveLockMethod(targetHotkey, netuid));
    if (amountRao > 0n) methods.push(buildLockStakeMethod(targetHotkey, netuid, amountRao));
    if (setPerpetual !== undefined) methods.push(buildSetPerpetualLockMethod(netuid, setPerpetual));
    return methods;
}

/**
 * What the person reviewed no longer holds at the moment of signing — the available
 * stake shrank, the lock's hotkey changed, or the fee rose — or it could not be checked.
 * Nothing was signed: the form reads the chain again and asks for a new look.
 */
export class LockConditionsChangedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'LockConditionsChangedError';
    }
}

/** A fault the lock form can carry, resolved to the slider's one line in lib, never in the host. */
export interface LockIssue {
    readonly label: string;
    /** Still being read, not refused. */
    readonly pending?: boolean;
    /** The amount's own fault: the fault strip takes it while the keypad is up. */
    readonly amount?: boolean;
    readonly sentence?: string;
    readonly helpTopic?: HelpTopicId;
}

/** The slider's word for the lock form, by the one rule every signing slider follows. */
export function lockSliderIssue(input: {
    readonly issue: LockIssue | null;
    readonly remedy?: SliderRemedy;
    readonly pendingLabel: string | null;
    /** The locks themselves are still being read. */
    readonly checking: boolean;
}): IssueLine | null {
    const { issue } = input;
    if (issue !== null) {
        return {
            word: issue.label,
            cause: issue.pending ? 'wait' : 'blocker',
            ...(issue.sentence ? { sentence: issue.sentence } : {}),
            ...(issue.helpTopic ? { helpTopic: issue.helpTopic } : {}),
            ...(input.remedy ? { remedy: input.remedy } : {}),
        };
    }
    if (input.pendingLabel === null) return null;
    return { word: input.pendingLabel, cause: input.checking ? 'wait' : 'todo' };
}

/** What one slide of the lock form does, from the very facts the batch is composed of. */
export type LockActionKind = 'lock' | 'move' | 'mode';

export function lockActionKind(input: {
    amountRao: bigint;
    moveNeeded: boolean;
    setPerpetual: boolean | undefined;
}): LockActionKind {
    // An amount deepens the lock whatever rides along: the slide is a lock.
    if (input.amountRao > 0n) return 'lock';
    if (input.moveNeeded) return 'move';
    return input.setPerpetual !== undefined ? 'mode' : 'lock';
}

/** The slider's words for it, as `routeSlideWords` words a route: one source, every host. */
export function lockSlideWords(kind: LockActionKind): { slide: string; release: string } {
    switch (kind) {
        case 'move':
            return { slide: 'Slide to move the lock', release: 'Release to move the lock' };
        case 'mode':
            return { slide: 'Slide to switch the mode', release: 'Release to switch the mode' };
        default:
            return { slide: 'Slide to lock', release: 'Release to lock' };
    }
}

export function isStakeLockSnapshot(value: unknown): value is StakeLockSnapshot {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Record<string, unknown>;
    if (v.kind === 'unsupported') return true;
    const isRao = (n: unknown) => typeof n === 'bigint' && n >= 0n;
    const isCount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
    const isPair = (entry: unknown): entry is Record<string, unknown> => {
        if (typeof entry !== 'object' || entry === null) return false;
        const pair = entry as Record<string, unknown>;
        return (
            isCount(pair.netuid) &&
            (pair.netuid as number) <= 65535 &&
            typeof pair.hotkey === 'string'
        );
    };
    if (
        v.kind !== 'data' ||
        !Array.isArray(v.locks) ||
        !Array.isArray(v.collateral) ||
        !(v.availability instanceof Map) ||
        !(v.perpetualFlags instanceof Map)
    )
        return false;
    for (const [netuid, flag] of v.perpetualFlags) {
        if (!isCount(netuid) || netuid > 65535 || typeof flag !== 'boolean') return false;
    }
    if (
        !v.locks.every(
            entry =>
                isPair(entry) &&
                isRao(entry.lockedMassRao) &&
                isRao(entry.convictionRao) &&
                typeof entry.perpetual === 'boolean'
        )
    )
        return false;
    if (!v.collateral.every(entry => isPair(entry) && isRao(entry.lockedRao))) return false;
    for (const [netuid, entry] of v.availability) {
        if (
            !isCount(netuid) ||
            netuid > 65535 ||
            typeof entry !== 'object' ||
            entry === null ||
            !isRao(entry.totalRao) ||
            !isRao(entry.lockedRao) ||
            !isRao(entry.availableRao)
        )
            return false;
    }
    if (
        !isRao(v.unlockRateBlocks) ||
        !isRao(v.nominatorMinFactor) ||
        (v.fetchedAtBlock !== undefined && !isCount(v.fetchedAtBlock))
    )
        return false;
    if (v.rootHold === null) return true;
    if (typeof v.rootHold !== 'object' || v.rootHold === null) return false;
    const hold = v.rootHold as Record<string, unknown>;
    return (
        isRao(hold.intervalBlocks) &&
        hold.lastStakeBlockByHotkey instanceof Map &&
        [...hold.lastStakeBlockByHotkey].every(
            ([hotkey, block]) => typeof hotkey === 'string' && isRao(block)
        )
    );
}
