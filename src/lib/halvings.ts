/**
 * Halvings: how much TAO has been issued against the 21M cap, what a block mints now,
 * and where the next halving falls.
 *
 * The chain halves the block reward each time issuance crosses `21M × (1 − 2^−k)` —
 * 10.5M, 15.75M, 18.375M… (`block_emission.rs`, `get_block_emission_for_issuance`).
 * The thresholds and the reward are exact in rao, so everything here is bigint; the
 * only estimate is the date, because burns and recycling take TAO back out of issuance
 * and push the next threshold later than blocks × reward would say.
 */
import { u8aConcat, u8aToHex } from '@polkadot/util';
import { xxhashAsU8a } from '@polkadot/util-crypto';
import { decodeU64Le, hexToBytes } from '@/src/lib/my-validators';

/** `TotalSupply` (subtensor lib.rs): the cap issuance never crosses. */
export const TOTAL_SUPPLY_RAO = 21_000_000_000_000_000n;
/** `DefaultBlockEmission`: one TAO a block before the first halving. */
export const BASE_BLOCK_EMISSION_RAO = 1_000_000_000n;
/** `MILLISECS_PER_BLOCK` on mainnet. */
export const BLOCK_TIME_MS = 12_000;

/** Runtime API that answers the reward a block mints now (added June 2026). */
export const BLOCK_EMISSION_RUNTIME_METHOD = 'SubnetInfoRuntimeApi_get_block_emission';

/** `SubtensorModule::TotalIssuance` — a plain StorageValue, so the key has no hasher. */
export const totalIssuanceKey = (): string =>
    u8aToHex(u8aConcat(xxhashAsU8a('SubtensorModule', 128), xxhashAsU8a('TotalIssuance', 128)));

/** Issuance at which halving `k` starts: `21M − 21M / 2^k` (k = 0 is genesis). */
export function halvingThreshold(k: number): bigint {
    return TOTAL_SUPPLY_RAO - TOTAL_SUPPLY_RAO / (1n << BigInt(k));
}

/** How many halvings issuance has passed — the chain's floored `log2(1 / (1 − I/S))`. */
export function halvingEra(issuanceRao: bigint): number {
    let k = 0;
    while (k < 64 && issuanceRao >= halvingThreshold(k + 1)) k++;
    return k;
}

/** The reward the chain's formula gives for this issuance; zero once the cap is reached. */
export function formulaEmissionRao(issuanceRao: bigint): bigint {
    if (issuanceRao >= TOTAL_SUPPLY_RAO) return 0n;
    return BASE_BLOCK_EMISSION_RAO >> BigInt(halvingEra(issuanceRao));
}

export type EmissionSource = 'runtime' | 'formula';

/**
 * The reward to show. The runtime's own answer wins when it has one; its API returns
 * zero when its own calculation fails, and below the cap zero is that failure, not "no
 * more halvings" — so zero, like a missing API, falls back to the formula.
 */
export function resolveEmission(
    runtimeRao: bigint | null,
    issuanceRao: bigint
): { emissionRao: bigint; source: EmissionSource } {
    if (runtimeRao !== null && runtimeRao > 0n)
        return { emissionRao: runtimeRao, source: 'runtime' };
    return { emissionRao: formulaEmissionRao(issuanceRao), source: 'formula' };
}

export interface HalvingSnapshot {
    /** Best block when issuance was read. */
    readonly blockNumber: number;
    /** `TotalIssuance`, rao as a decimal string. */
    readonly issuanceRao: string;
    /** The reward a block mints now, rao as a decimal string. */
    readonly emissionRao: string;
    readonly emissionSource: EmissionSource;
}

export interface NextHalving {
    /** The halving this is: 2 for the second, and so on. */
    readonly number: number;
    readonly thresholdRao: bigint;
    readonly remainingRao: bigint;
    /** Blocks until issuance reaches the threshold at the current reward. */
    readonly blocks: bigint;
    /** Milliseconds until then at one block every 12 s — an estimate. */
    readonly etaMs: number;
    /** The reward after it. */
    readonly nextEmissionRao: bigint;
}

/**
 * Where the next halving falls; null when no block mints anything — at the cap, or when
 * the halved reward has rounded down to zero rao just short of it. The screen tells the
 * two apart by issuance.
 */
export function nextHalving(snapshot: HalvingSnapshot): NextHalving | null {
    const issuance = BigInt(snapshot.issuanceRao);
    const emission = BigInt(snapshot.emissionRao);
    if (issuance >= TOTAL_SUPPLY_RAO || emission <= 0n) return null;
    const era = halvingEra(issuance);
    const thresholdRao = halvingThreshold(era + 1);
    const remainingRao = thresholdRao - issuance;
    const blocks = (remainingRao + emission - 1n) / emission;
    return {
        number: era + 1,
        thresholdRao,
        remainingRao,
        blocks,
        etaMs: Number(blocks) * BLOCK_TIME_MS,
        nextEmissionRao: BASE_BLOCK_EMISSION_RAO >> BigInt(era + 1),
    };
}

/** Issuance as a share of the cap in basis points, rounded down (a bar never overstates). */
export function issuanceProgressBps(issuanceRao: bigint): number {
    if (issuanceRao <= 0n) return 0;
    if (issuanceRao >= TOTAL_SUPPLY_RAO) return 10_000;
    return Number((issuanceRao * 10_000n) / TOTAL_SUPPLY_RAO);
}

/** The two chain reads the snapshot is built from; the WS client provides them. */
export interface HalvingChainReader {
    getStorageRaw(keyHex: string): Promise<string | null>;
    /** `state_call` with no arguments; null or a throw when the method is unavailable. */
    callRuntime(method: string): Promise<string | null>;
    getBlockNumber(): Promise<number>;
}

function decodeU64Hex(hex: string): bigint {
    const bytes = hexToBytes(hex);
    if (bytes.length < 8) throw new Error('halvings: expected 8 bytes');
    return decodeU64Le(bytes);
}

/**
 * Issuance is the spine: without it there is nothing to show, so its failure throws.
 * The runtime reward is optional — a node without the API, or an answer that does not
 * decode, falls back to the formula.
 */
export async function fetchHalvingSnapshot(reader: HalvingChainReader): Promise<HalvingSnapshot> {
    const [issuanceHex, blockNumber, runtimeHex] = await Promise.all([
        reader.getStorageRaw(totalIssuanceKey()),
        reader.getBlockNumber(),
        reader.callRuntime(BLOCK_EMISSION_RUNTIME_METHOD).catch(() => null),
    ]);
    // Every live chain has issued TAO: an absent value means the key or the node is wrong,
    // and a page of zeros cached as good would be worse than the failed state.
    if (issuanceHex === null) throw new Error('halvings: TotalIssuance not found');
    const issuance = decodeU64Hex(issuanceHex);
    let runtimeRao: bigint | null = null;
    try {
        runtimeRao = runtimeHex ? decodeU64Hex(runtimeHex) : null;
    } catch {
        runtimeRao = null;
    }
    const { emissionRao, source } = resolveEmission(runtimeRao, issuance);
    return {
        blockNumber,
        issuanceRao: issuance.toString(),
        emissionRao: emissionRao.toString(),
        emissionSource: source,
    };
}

const isDecimal = (value: unknown): value is string =>
    typeof value === 'string' && /^\d+$/.test(value);

export function isHalvingSnapshot(value: unknown): value is HalvingSnapshot {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as Record<string, unknown>;
    return (
        typeof v.blockNumber === 'number' &&
        Number.isInteger(v.blockNumber) &&
        isDecimal(v.issuanceRao) &&
        isDecimal(v.emissionRao) &&
        (v.emissionSource === 'runtime' || v.emissionSource === 'formula')
    );
}
