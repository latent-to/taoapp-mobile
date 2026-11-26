/**
 * My Validators: the hotkeys a coldkey owns, and where each one is registered.
 *
 * Everything here is read straight from chain storage with hand-built keys — the probe
 * for a registration is one `Uids` key per (subnet, hotkey), asked in batches, and the
 * per-subnet vectors are read only for subnets that answered. That keeps a refresh at
 * kilobytes where the web page's `get_neurons_lite` sweep moves megabytes.
 *
 * Amounts are decoded to bigint rao and carried in the snapshot as decimal strings, so
 * the snapshot can be cached as JSON without a figure ever passing through a float.
 */
import { blake2AsU8a, decodeAddress, encodeAddress, xxhashAsU8a } from '@polkadot/util-crypto';
import { u8aConcat, u8aToHex } from '@polkadot/util';

/** How a registration row reads on chain, one per (hotkey, subnet). */
export interface MyValidatorRegistration {
    readonly netuid: number;
    readonly uid: number;
    /** Raw PerU16 trust, 0..65535; presentation divides by 65535. */
    readonly vTrustU16: number;
    /** Alpha rao per epoch, as a decimal string. */
    readonly emissionRaoPerEpoch: string;
    /** Block number of the last weight update, as a decimal string. */
    readonly lastUpdateBlock: string;
    readonly validatorPermit: boolean;
    /** The hotkey's total alpha on this subnet, rao as a decimal string. */
    readonly stakeAlphaRao: string;
}

export interface MyValidatorHotkey {
    readonly hotkey: string;
    readonly registrations: readonly MyValidatorRegistration[];
}

export interface MyValidatorsSnapshot {
    readonly coldkey: string;
    /** Best block at the time of the read; null when the header read failed. */
    readonly blockNumber: number | null;
    readonly hotkeys: readonly MyValidatorHotkey[];
}

/** The few chain reads the snapshot is assembled from; the WS client provides them. */
export interface MyValidatorsChainReader {
    getStorageKeysPaged(prefixHex: string, count: number, startKeyHex?: string): Promise<string[]>;
    getStorageRaw(keyHex: string): Promise<string | null>;
    /** state_queryStorageAt over many keys; missing keys come back as null. */
    getStorageBatch(keysHex: string[]): Promise<Map<string, string | null>>;
    getBlockNumber(): Promise<number | null>;
}

// ---------------------------------------------------------------------------
// Storage keys. Hashers match the pallet declarations (subtensor lib.rs):
// OwnedHotkeys: Map<Blake2_128Concat coldkey> -> Vec<AccountId32>
// Uids: DoubleMap<Identity netuid, Blake2_128Concat hotkey> -> u16
// NetworksAdded: Map<Identity netuid> -> bool
// Emission/LastUpdate: Map<Identity netuid> -> Vec<u64>
// ValidatorTrust: Map<Identity netuid> -> Vec<u16>; ValidatorPermit -> Vec<bool>
// TotalHotkeyAlpha: DoubleMap<Blake2_128Concat hotkey, Identity netuid> -> u64
// ---------------------------------------------------------------------------

const palletPrefix = () => xxhashAsU8a('SubtensorModule', 128);
const itemPrefix = (item: string) => u8aConcat(palletPrefix(), xxhashAsU8a(item, 128));
const identityU16 = (value: number) => new Uint8Array([value & 0xff, (value >> 8) & 0xff]);
const blake2Concat = (bytes: Uint8Array) => u8aConcat(blake2AsU8a(bytes, 128), bytes);

export const myValidatorsKeys = {
    ownedHotkeys: (coldkey: Uint8Array) =>
        u8aToHex(u8aConcat(itemPrefix('OwnedHotkeys'), blake2Concat(coldkey))),
    networksAddedPrefix: () => u8aToHex(itemPrefix('NetworksAdded')),
    uids: (netuid: number, hotkey: Uint8Array) =>
        u8aToHex(u8aConcat(itemPrefix('Uids'), identityU16(netuid), blake2Concat(hotkey))),
    validatorTrust: (netuid: number) =>
        u8aToHex(u8aConcat(itemPrefix('ValidatorTrust'), identityU16(netuid))),
    emission: (netuid: number) => u8aToHex(u8aConcat(itemPrefix('Emission'), identityU16(netuid))),
    lastUpdate: (netuid: number) =>
        u8aToHex(u8aConcat(itemPrefix('LastUpdate'), identityU16(netuid))),
    validatorPermit: (netuid: number) =>
        u8aToHex(u8aConcat(itemPrefix('ValidatorPermit'), identityU16(netuid))),
    totalHotkeyAlpha: (hotkey: Uint8Array, netuid: number) =>
        u8aToHex(
            u8aConcat(itemPrefix('TotalHotkeyAlpha'), blake2Concat(hotkey), identityU16(netuid))
        ),
};

/** One validator's alpha on one subnet, straight from `TotalHotkeyAlpha`. */
export interface HotkeyAlphaRow {
    readonly netuid: number;
    /** The hotkey's total alpha on this subnet, rao as a decimal string. */
    readonly stakeAlphaRao: string;
}

/** Every `TotalHotkeyAlpha` key of one hotkey: the double map's first key fixed. */
export const hotkeyAlphaPrefix = (hotkey: Uint8Array) =>
    u8aToHex(u8aConcat(itemPrefix('TotalHotkeyAlpha'), blake2Concat(hotkey)));

/**
 * One validator's alpha across every subnet: a prefix scan over its
 * `TotalHotkeyAlpha` keys plus one batched read. Two round trips for any
 * validator — named or not, which is the point: the backend's stake table only
 * knows validators with an identity, the chain knows them all.
 */
export async function fetchHotkeyAlphaByNetuid(
    reader: Pick<MyValidatorsChainReader, 'getStorageKeysPaged' | 'getStorageBatch'>,
    hotkey: string
): Promise<HotkeyAlphaRow[]> {
    const prefix = hotkeyAlphaPrefix(decodeAddress(hotkey));
    const keys: string[] = [];
    let start: string | undefined;
    for (;;) {
        const page = await reader.getStorageKeysPaged(prefix, 256, start);
        keys.push(...page);
        if (page.length < 256) break;
        start = page[page.length - 1];
    }
    if (keys.length === 0) return [];
    const values = await reader.getStorageBatch(keys);
    const rows: HotkeyAlphaRow[] = [];
    for (const key of keys) {
        const raw = values.get(key);
        if (!raw) continue;
        const rao = decodeU64Le(hexToBytes(raw));
        if (rao <= 0n) continue;
        // The key ends in the Identity-hashed netuid, two LE bytes — the same
        // tail shape `netuidFromNetworksAddedKey` reads.
        rows.push({ netuid: netuidFromNetworksAddedKey(key), stakeAlphaRao: rao.toString() });
    }
    rows.sort((a, b) => a.netuid - b.netuid);
    return rows;
}

/** The netuid an enumerated `NetworksAdded` key names: its last two bytes, LE. */
export function netuidFromNetworksAddedKey(keyHex: string): number {
    const bytes = hexToBytes(keyHex);
    return bytes[bytes.length - 2] | (bytes[bytes.length - 1] << 8);
}

// ---------------------------------------------------------------------------
// SCALE decoding. Lengths are small integers; amounts are bigint, never number.
// ---------------------------------------------------------------------------

export function hexToBytes(hex: string): Uint8Array {
    const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    return out;
}

/** Compact length prefix of a Vec. Mode 3 never happens for on-chain vector lengths. */
export function readCompactLength(bytes: Uint8Array, offset: number): [number, number] {
    const flag = bytes[offset] & 3;
    if (flag === 0) return [bytes[offset] >> 2, offset + 1];
    if (flag === 1) return [(bytes[offset] | (bytes[offset + 1] << 8)) >> 2, offset + 2];
    if (flag === 2)
        return [
            (bytes[offset] |
                (bytes[offset + 1] << 8) |
                (bytes[offset + 2] << 16) |
                (bytes[offset + 3] << 24)) >>>
                2,
            offset + 4,
        ];
    throw new Error('my-validators: unexpected big-integer compact length');
}

export function decodeU16Le(bytes: Uint8Array, offset = 0): number {
    return bytes[offset] | (bytes[offset + 1] << 8);
}

export function decodeU64Le(bytes: Uint8Array, offset = 0): bigint {
    let value = 0n;
    for (let i = 7; i >= 0; i--) value = (value << 8n) | BigInt(bytes[offset + i]);
    return value;
}

export function decodeVecU64(bytes: Uint8Array): bigint[] {
    const [length, offset] = readCompactLength(bytes, 0);
    const out: bigint[] = [];
    for (let i = 0; i < length; i++) out.push(decodeU64Le(bytes, offset + i * 8));
    return out;
}

export function decodeVecU16(bytes: Uint8Array): number[] {
    const [length, offset] = readCompactLength(bytes, 0);
    const out: number[] = [];
    for (let i = 0; i < length; i++) out.push(decodeU16Le(bytes, offset + i * 2));
    return out;
}

export function decodeVecBool(bytes: Uint8Array): boolean[] {
    const [length, offset] = readCompactLength(bytes, 0);
    const out: boolean[] = [];
    for (let i = 0; i < length; i++) out.push(bytes[offset + i] === 1);
    return out;
}

export function decodeVecAccountId32(bytes: Uint8Array): Uint8Array[] {
    const [length, offset] = readCompactLength(bytes, 0);
    const out: Uint8Array[] = [];
    for (let i = 0; i < length; i++) out.push(bytes.slice(offset + i * 32, offset + (i + 1) * 32));
    return out;
}

// ---------------------------------------------------------------------------
// Assembly.
// ---------------------------------------------------------------------------

/** state_queryStorageAt takes keys by the hundreds; stay well inside node limits. */
const BATCH_SIZE = 400;

async function readBatched(
    reader: MyValidatorsChainReader,
    keys: string[]
): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    for (let i = 0; i < keys.length; i += BATCH_SIZE) {
        const chunk = keys.slice(i, i + BATCH_SIZE);
        const read = await reader.getStorageBatch(chunk);
        for (const key of chunk) out.set(key, read.get(key) ?? null);
    }
    return out;
}

/** Every registered netuid, paged so a chain past one page of subnets stays whole. */
export async function enumerateNetworkNetuids(
    reader: Pick<MyValidatorsChainReader, 'getStorageKeysPaged'>
): Promise<number[]> {
    const prefix = myValidatorsKeys.networksAddedPrefix();
    const PAGE = 1000;
    const netuids: number[] = [];
    let startKey: string | undefined;
    for (;;) {
        const page = await reader.getStorageKeysPaged(prefix, PAGE, startKey);
        netuids.push(...page.map(netuidFromNetworksAddedKey));
        if (page.length < PAGE) return netuids;
        startKey = page[page.length - 1];
    }
}

/**
 * One full read of the snapshot. Vectors or the block header failing leave their
 * figures at their defaults rather than failing the page; the hotkey list and the
 * registration probe are the read's spine and do throw.
 */
export async function fetchMyValidatorsSnapshot(
    reader: MyValidatorsChainReader,
    coldkey: string
): Promise<MyValidatorsSnapshot> {
    const coldkeyBytes = decodeAddress(coldkey);

    const ownedRaw = await reader.getStorageRaw(myValidatorsKeys.ownedHotkeys(coldkeyBytes));
    const hotkeyBytesList = ownedRaw === null ? [] : decodeVecAccountId32(hexToBytes(ownedRaw));
    if (hotkeyBytesList.length === 0) {
        return { coldkey, blockNumber: await reader.getBlockNumber(), hotkeys: [] };
    }

    // Root (netuid 0) is not a subnet a validator registers on; the web page skips it too.
    const netuids = (await enumerateNetworkNetuids(reader))
        .filter(netuid => netuid !== 0)
        .sort((a, b) => a - b);

    // One Uids probe per (subnet, hotkey): the key answers with the uid when registered.
    // The hotkey's blake2 half is hashed once, not once per subnet.
    const hashedHotkeys = hotkeyBytesList.map(blake2Concat);
    const uidKeyFor = new Map<string, { netuid: number; hotkeyIndex: number }>();
    for (const netuid of netuids) {
        hashedHotkeys.forEach((hashedHotkey, hotkeyIndex) => {
            const key = u8aToHex(u8aConcat(itemPrefix('Uids'), identityU16(netuid), hashedHotkey));
            uidKeyFor.set(key, { netuid, hotkeyIndex });
        });
    }
    const uidValues = await readBatched(reader, [...uidKeyFor.keys()]);

    interface FoundRegistration {
        netuid: number;
        hotkeyIndex: number;
        uid: number;
    }
    const found: FoundRegistration[] = [];
    for (const [key, where] of uidKeyFor) {
        const value = uidValues.get(key);
        if (value == null) continue;
        const uidBytes = hexToBytes(value);
        // A malformed answer is dropped rather than decoded into a NaN uid.
        if (uidBytes.length >= 2) found.push({ ...where, uid: decodeU16Le(uidBytes) });
    }

    // Per-subnet vectors and per-row stake, only where something was found.
    const involvedNetuids = [...new Set(found.map(row => row.netuid))];
    const vectorKeys = involvedNetuids.flatMap(netuid => [
        myValidatorsKeys.validatorTrust(netuid),
        myValidatorsKeys.emission(netuid),
        myValidatorsKeys.lastUpdate(netuid),
        myValidatorsKeys.validatorPermit(netuid),
    ]);
    const stakeKeys = found.map(row =>
        myValidatorsKeys.totalHotkeyAlpha(hotkeyBytesList[row.hotkeyIndex], row.netuid)
    );
    const [vectors, stakes, blockNumber] = await Promise.all([
        readBatched(reader, vectorKeys),
        readBatched(reader, stakeKeys),
        reader.getBlockNumber(),
    ]);

    const decodedVectors = new Map<
        number,
        { trust: number[]; emission: bigint[]; lastUpdate: bigint[]; permit: boolean[] }
    >();
    for (const netuid of involvedNetuids) {
        const read = (key: string) => vectors.get(key);
        const trustRaw = read(myValidatorsKeys.validatorTrust(netuid));
        const emissionRaw = read(myValidatorsKeys.emission(netuid));
        const lastRaw = read(myValidatorsKeys.lastUpdate(netuid));
        const permitRaw = read(myValidatorsKeys.validatorPermit(netuid));
        decodedVectors.set(netuid, {
            trust: trustRaw ? decodeVecU16(hexToBytes(trustRaw)) : [],
            emission: emissionRaw ? decodeVecU64(hexToBytes(emissionRaw)) : [],
            lastUpdate: lastRaw ? decodeVecU64(hexToBytes(lastRaw)) : [],
            permit: permitRaw ? decodeVecBool(hexToBytes(permitRaw)) : [],
        });
    }

    const hotkeys: MyValidatorHotkey[] = hotkeyBytesList.map((hotkeyBytes, hotkeyIndex) => {
        const registrations = found
            .filter(row => row.hotkeyIndex === hotkeyIndex)
            .sort((a, b) => a.netuid - b.netuid)
            .map(row => {
                const vec = decodedVectors.get(row.netuid);
                const stakeRaw = stakes.get(
                    myValidatorsKeys.totalHotkeyAlpha(hotkeyBytes, row.netuid)
                );
                return {
                    netuid: row.netuid,
                    uid: row.uid,
                    vTrustU16: vec?.trust[row.uid] ?? 0,
                    emissionRaoPerEpoch: (vec?.emission[row.uid] ?? 0n).toString(),
                    lastUpdateBlock: (vec?.lastUpdate[row.uid] ?? 0n).toString(),
                    validatorPermit: vec?.permit[row.uid] ?? false,
                    // ValueQuery with a zero default: an absent entry is exactly zero alpha.
                    stakeAlphaRao: (stakeRaw == null
                        ? 0n
                        : decodeU64Le(hexToBytes(stakeRaw))
                    ).toString(),
                };
            });
        return { hotkey: encodeAddress(hotkeyBytes, 42), registrations };
    });

    return { coldkey, blockNumber, hotkeys };
}

// ---------------------------------------------------------------------------
// Presentation. Figures only — nothing here flows back into an operation.
// ---------------------------------------------------------------------------

/** PerU16 trust as the web shows it: a share of one, four decimals. */
export function formatVTrust(vTrustU16: number): string {
    return (vTrustU16 / 65535).toFixed(4);
}

/**
 * An alpha figure rounded to nearest — emission is a rate being reported, not a balance
 * being promised. Balances (stake) go through `formatRaoFixedDown` instead.
 * `decimals` is 0..9: rao carries nine fractional digits and no more.
 */
export function formatAlphaNearest(raoDecimal: string, decimals: number): string {
    if (decimals < 0 || decimals > 9) {
        throw new Error(`formatAlphaNearest: decimals must be 0..9, got ${decimals}`);
    }
    const rao = BigInt(raoDecimal);
    const unit = 10n ** BigInt(9 - decimals);
    const rounded = (rao + unit / 2n) / unit;
    const scale = 10n ** BigInt(decimals);
    const whole = rounded / scale;
    const frac = (rounded % scale).toString().padStart(decimals, '0');
    return decimals === 0 ? whole.toString() : `${whole}.${frac}`;
}

/** How many blocks ago the row last updated; null when the header read failed. */
export function blocksSince(currentBlock: number | null, lastUpdateBlock: string): number | null {
    if (currentBlock === null) return null;
    const last = BigInt(lastUpdateBlock);
    const current = BigInt(currentBlock);
    return current > last ? Number(current - last) : 0;
}

/** Keeps a cached snapshot honest before it is trusted as data. */
export function isMyValidatorsSnapshot(value: unknown): value is MyValidatorsSnapshot {
    if (typeof value !== 'object' || value === null) return false;
    const snapshot = value as MyValidatorsSnapshot;
    return (
        typeof snapshot.coldkey === 'string' &&
        (snapshot.blockNumber === null || typeof snapshot.blockNumber === 'number') &&
        Array.isArray(snapshot.hotkeys) &&
        snapshot.hotkeys.every(
            entry =>
                typeof entry?.hotkey === 'string' &&
                Array.isArray(entry.registrations) &&
                entry.registrations.every((row: unknown) => {
                    const r = row as Partial<MyValidatorRegistration> | null;
                    return (
                        typeof r?.netuid === 'number' &&
                        typeof r.uid === 'number' &&
                        typeof r.vTrustU16 === 'number' &&
                        typeof r.emissionRaoPerEpoch === 'string' &&
                        typeof r.lastUpdateBlock === 'string' &&
                        typeof r.validatorPermit === 'boolean' &&
                        typeof r.stakeAlphaRao === 'string'
                    );
                })
        )
    );
}
