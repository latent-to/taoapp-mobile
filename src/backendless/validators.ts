/**
 * The validator data the backend serves, read straight from the chain where there is no
 * backend (Testnet, a custom RPC). Each reader answers in the backend's own shape, so a
 * hook can take either source and the screens never know which one it was.
 *
 * Only what the chain gives in a few batched storage reads is here — the same sources the
 * backend's own jobs read:
 * - Root's validators and their stake: `Uids(0, *)` and `TotalHotkeyAlpha(hotkey, 0)`.
 *   On Root the metagraph's `alpha_stake` is exactly that: the chain refuses child keys
 *   on Root, so no stake is inherited there.
 * - A validator's name and logo: `IdentitiesV2(Owner(hotkey))`, as the backend's identity
 *   job builds them — name and image only, the image kept only as a plain http(s) URL.
 *
 * - A subnet's validators and their stake, as the browser extension lists them:
 *   `SubnetInfoRuntimeApi.get_selective_mechagraph` (hotkeys and the validator uids) and
 *   `TotalHotkeyAlpha(hotkey, netuid)` — the stake the backend lists as `nominated_stake`.
 *
 * Root APY and dividends are not here: the backend computes them over a day of chain
 * history, which a phone cannot read cheaply. Without a backend they are not shown.
 */
import { blake2AsU8a, decodeAddress, encodeAddress, xxhashAsU8a } from '@polkadot/util-crypto';
import { u8aConcat, u8aToHex } from '@polkadot/util';
import { basketBuyKeys, hotkeyFromUidsKey } from '@/src/lib/basket-buy';
import { decodeU64Le, hexToBytes, myValidatorsKeys } from '@/src/lib/my-validators';
import { decodeChainIdentityV2, subnetAdminKeys } from '@/src/lib/subnet-admin';
import type { MetagraphItem, ValidatorIdentity } from '@/src/types/api';
import { orderValidatorChoices, type ValidatorChoice } from '@/src/lib/swap/validators';

export interface BackendlessChainReader {
    getStorageKeysPaged(prefixHex: string, count: number, startKeyHex?: string): Promise<string[]>;
    /** state_call of a runtime API method with SCALE-encoded arguments. */
    callRuntime(method: string, argsHex: string): Promise<string>;
    /** state_queryStorageAt over many keys; missing keys come back as null. */
    getStorageBatch(keysHex: string[]): Promise<Map<string, string | null>>;
    getBlockNumber(): Promise<number | null>;
}

const itemPrefix = (item: string) =>
    u8aConcat(xxhashAsU8a('SubtensorModule', 128), xxhashAsU8a(item, 128));
const blake2Concat = (bytes: Uint8Array) => u8aConcat(blake2AsU8a(bytes, 128), bytes);

export const backendlessKeys = {
    /** Owner: Map<Blake2_128Concat hotkey> -> coldkey (ValueQuery: absent when unset). */
    owner: (hotkey: Uint8Array) => u8aToHex(u8aConcat(itemPrefix('Owner'), blake2Concat(hotkey))),
};

const KEYS_PAGE = 1000;
const ROOT_NETUID = 0;
const RAO_PER_TAO = 1_000_000_000n;
/** The backend's own bound on a logo URL (`MAX_IMAGE_URL_LEN`). */
const MAX_IMAGE_URL_LENGTH = 512;

/**
 * An identity's image as the backend keeps it: a plain http(s) URL of bounded length, or
 * ''. Mirrors `sanitize_image_url` in the backend's identity job, so a logo shows on a
 * backendless network exactly when it would show with the backend.
 */
export function sanitizeIdentityImage(value: string): string {
    const url = value.trim();
    if (url === '' || url.length > MAX_IMAGE_URL_LENGTH) return '';
    if (!url.startsWith('https://') && !url.startsWith('http://')) return '';
    return /\s/.test(url) ? '' : url;
}

/** TAO from rao, for a figure that is only shown — never sized or signed from. */
const raoToTaoFigure = (rao: bigint) =>
    Number(rao / RAO_PER_TAO) + Number(rao % RAO_PER_TAO) / Number(RAO_PER_TAO);

async function allKeys(reader: BackendlessChainReader, prefix: string): Promise<string[]> {
    const out: string[] = [];
    let start: string | undefined;
    for (;;) {
        const page = await reader.getStorageKeysPaged(prefix, KEYS_PAGE, start);
        out.push(...page);
        if (page.length < KEYS_PAGE) return out;
        start = page[page.length - 1];
    }
}

/** Root's validators as the backend's metagraph lists them: uid, hotkey, TAO stake. */
export async function readRootMetagraph(reader: BackendlessChainReader): Promise<MetagraphItem[]> {
    const uidKeys = await allKeys(reader, basketBuyKeys.rootUidsPrefix());
    if (uidKeys.length === 0) return [];
    const hotkeys = uidKeys.map(hotkeyFromUidsKey);
    const stakeKeys = hotkeys.map(hotkey =>
        myValidatorsKeys.totalHotkeyAlpha(decodeAddress(hotkey), ROOT_NETUID)
    );
    const [values, blockNumber] = await Promise.all([
        reader.getStorageBatch([...uidKeys, ...stakeKeys]),
        reader.getBlockNumber(),
    ]);
    return hotkeys.map((hotkey, index) => {
        const uid = values.get(uidKeys[index]);
        if (uid == null) throw new Error('backendless: a Root uid could not be read');
        const uidBytes = hexToBytes(uid);
        const stake = values.get(stakeKeys[index]);
        return {
            block_number: blockNumber ?? 0,
            netuid: ROOT_NETUID,
            uid: uidBytes[0] | (uidBytes[1] << 8),
            hotkey,
            alpha_stake: stake == null ? 0 : raoToTaoFigure(decodeU64Le(hexToBytes(stake))),
        };
    });
}

/**
 * The names and logos of these hotkeys, as the backend's identity directory holds them:
 * one row per hotkey whose owner set an identity.
 */
export async function readValidatorIdentities(
    reader: BackendlessChainReader,
    hotkeys: readonly string[]
): Promise<ValidatorIdentity[]> {
    const unique = [...new Set(hotkeys)];
    if (unique.length === 0) return [];
    const ownerKeys = unique.map(hotkey => backendlessKeys.owner(decodeAddress(hotkey)));
    const owners = await reader.getStorageBatch(ownerKeys);
    const coldkeyOf = new Map<string, string>();
    for (let i = 0; i < unique.length; i++) {
        const raw = owners.get(ownerKeys[i]);
        if (raw != null) coldkeyOf.set(unique[i], encodeAddress(hexToBytes(raw), 42));
    }
    const byColdkey = await readColdkeyIdentities(reader, [...new Set(coldkeyOf.values())]);
    const out: ValidatorIdentity[] = [];
    for (const hotkey of unique) {
        const identity = byColdkey.get(coldkeyOf.get(hotkey) ?? '');
        if (identity) out.push({ hotkey, ...identity });
    }
    return out;
}

/**
 * Coldkeys' on-chain identities (`IdentitiesV2`), by coldkey — a validator's through its owner, a
 * signatory's itself. One the decoder cannot read leaves that account unnamed, not all.
 */
export async function readColdkeyIdentities(
    reader: BackendlessChainReader,
    coldkeys: readonly string[]
): Promise<Map<string, { name: string; image: string }>> {
    const byColdkey = new Map<string, { name: string; image: string }>();
    const unique = [...new Set(coldkeys)];
    if (unique.length === 0) return byColdkey;
    const identityKeys = unique.map(coldkey =>
        subnetAdminKeys.identitiesV2(decodeAddress(coldkey))
    );
    const identities = await reader.getStorageBatch(identityKeys);
    unique.forEach((coldkey, index) => {
        const raw = identities.get(identityKeys[index]);
        if (raw == null) return;
        try {
            const identity = decodeChainIdentityV2(raw);
            byColdkey.set(coldkey, {
                name: identity.name,
                image: sanitizeIdentityImage(identity.image),
            });
        } catch {
            // One identity the decoder cannot read leaves that account unnamed, not all.
        }
    });
    return byColdkey;
}

/**
 * The owner of a cached read of these hotkeys' identities: the set itself, sorted and
 * comma-joined, so the same set always names the same read and the read can recover the
 * hotkeys from its own owner (`hotkeysOfSetOwner`).
 */
export function hotkeySetOwner(hotkeys: readonly string[]): string {
    return [...new Set(hotkeys)].sort().join(',');
}

export function hotkeysOfSetOwner(owner: string): string[] {
    return owner === '' ? [] : owner.split(',');
}

// ---------------------------------------------------------------------------
// A subnet's validators.
// ---------------------------------------------------------------------------

export const SELECTIVE_MECHAGRAPH_METHOD = 'SubnetInfoRuntimeApi_get_selective_mechagraph';
/** `SelectiveMetagraphIndex::Hotkeys` and `::Validators` (subtensor rpc_info/metagraph.rs). */
const METAGRAPH_INDEX_HOTKEYS = 52;
const METAGRAPH_INDEX_VALIDATORS = 72;
/** The mechanism a subnet's stakers stake into: the first one. */
const MAIN_MECHANISM = 0;

/** One validator of a subnet: its hotkey and what is staked on it there. */
export interface SubnetValidator {
    readonly hotkey: string;
    /** Alpha staked on the hotkey on this subnet; a figure that is only shown. */
    readonly stakeAlpha: number;
}

/** `(netuid: u16, mecid: u8, metagraph_indexes: Vec<u16>)`, SCALE-encoded. */
export function encodeSelectiveMechagraphArgs(netuid: number): string {
    const index = (value: number) => [value & 0xff, (value >> 8) & 0xff];
    return u8aToHex(
        new Uint8Array([
            ...index(netuid),
            MAIN_MECHANISM,
            2 << 2,
            ...index(METAGRAPH_INDEX_HOTKEYS),
            ...index(METAGRAPH_INDEX_VALIDATORS),
        ])
    );
}

function readCompact(bytes: Uint8Array, offset: number): [number, number] {
    if (offset >= bytes.length) throw new Error(LAYOUT_ERROR);
    const mode = bytes[offset] & 0b11;
    const width = mode === 0 ? 1 : mode === 1 ? 2 : mode === 2 ? 4 : 0;
    if (width === 0) throw new Error(LAYOUT_ERROR);
    if (offset + width > bytes.length) throw new Error(LAYOUT_ERROR);
    if (mode === 0) return [bytes[offset] >> 2, offset + 1];
    if (mode === 1) return [(bytes[offset] | (bytes[offset + 1] << 8)) >> 2, offset + 2];
    const value =
        (bytes[offset] |
            (bytes[offset + 1] << 8) |
            (bytes[offset + 2] << 16) |
            (bytes[offset + 3] << 24)) >>>
        2;
    return [value, offset + 4];
}

const LAYOUT_ERROR = 'backendless: subnet validators do not match the expected layout';

/**
 * The validators' hotkeys out of `Option<SelectiveMetagraph>` asked for hotkeys and
 * validators only: `netuid`, then every field an `Option` in declaration order — None for
 * all but the two asked for. Anything else is a layout this decoder does not know, and it
 * throws rather than read figures out of it.
 */
export function decodeSubnetValidatorHotkeys(hex: string, netuid: number): string[] {
    const bytes = hexToBytes(hex);
    if (bytes.length === 0 || bytes[0] === 0) return [];
    if (bytes[0] !== 1) throw new Error(LAYOUT_ERROR);
    const [answeredNetuid, afterNetuid] = readCompact(bytes, 1);
    // An answer about another subnet is not this subnet's list.
    if (answeredNetuid !== netuid) throw new Error(LAYOUT_ERROR);
    let offset = afterNetuid;
    let hotkeys: string[] | null = null;
    let uids: number[] | null = null;
    for (let index = 1; index <= METAGRAPH_INDEX_VALIDATORS; index++) {
        if (offset >= bytes.length) throw new Error(LAYOUT_ERROR);
        const tag = bytes[offset++];
        if (tag === 0) continue;
        if (tag !== 1) throw new Error(LAYOUT_ERROR);
        const [count, start] = readCompact(bytes, offset);
        offset = start;
        if (index === METAGRAPH_INDEX_HOTKEYS) {
            hotkeys = [];
            for (let i = 0; i < count; i++) {
                if (offset + 32 > bytes.length) throw new Error(LAYOUT_ERROR);
                hotkeys.push(encodeAddress(bytes.slice(offset, offset + 32), 42));
                offset += 32;
            }
        } else if (index === METAGRAPH_INDEX_VALIDATORS) {
            uids = [];
            for (let i = 0; i < count; i++) {
                const [uid, next] = readCompact(bytes, offset);
                uids.push(uid);
                offset = next;
            }
        } else {
            throw new Error(LAYOUT_ERROR);
        }
    }
    for (; offset < bytes.length; offset++) {
        if (bytes[offset] !== 0) throw new Error(LAYOUT_ERROR);
    }
    if (hotkeys === null || uids === null) throw new Error(LAYOUT_ERROR);
    const list = hotkeys;
    return [...new Set(uids.filter(uid => uid < list.length).map(uid => list[uid]))];
}

/** A subnet's validators and their stake, read from the chain. */
export async function readSubnetValidators(
    reader: BackendlessChainReader,
    netuid: number
): Promise<SubnetValidator[]> {
    const hotkeys = decodeSubnetValidatorHotkeys(
        await reader.callRuntime(
            SELECTIVE_MECHAGRAPH_METHOD,
            encodeSelectiveMechagraphArgs(netuid)
        ),
        netuid
    );
    if (hotkeys.length === 0) return [];
    const stakeKeys = hotkeys.map(hotkey =>
        myValidatorsKeys.totalHotkeyAlpha(decodeAddress(hotkey), netuid)
    );
    const stakes = await reader.getStorageBatch(stakeKeys);
    return hotkeys.map((hotkey, index) => {
        const raw = stakes.get(stakeKeys[index]);
        return {
            hotkey,
            stakeAlpha: raw == null ? 0 : raoToTaoFigure(decodeU64Le(hexToBytes(raw))),
        };
    });
}

/**
 * A subnet's validators as the chain lists them, for the picker where there is no backend:
 * every validator of the subnet with its stake there, named where it set an identity, and
 * ordered as every validator list is (`orderValidatorChoices`) — a node of Finney's chain
 * recommends what Finney's own endpoints do.
 */
export function chainSubnetValidatorChoices(
    validators: readonly { readonly hotkey: string; readonly stakeAlpha: number }[],
    names: ReadonlyMap<string, { readonly name: string }>,
    /** The recommended validator (`recommendedValidatorFor`); null on another chain. */
    recommendedHotkey: string | null
): ValidatorChoice[] {
    return orderValidatorChoices(
        validators.map(validator => ({
            hotkey: validator.hotkey,
            name: names.get(validator.hotkey)?.name ?? '',
            totalStake: validator.stakeAlpha,
        })),
        recommendedHotkey
    );
}
