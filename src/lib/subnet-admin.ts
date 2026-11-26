/**
 * Subnet Admin: the identities a coldkey can write on chain — its subnets' and its own.
 *
 * Reads are hand-built storage keys, like `my-validators`: which subnets the account
 * owns comes from one batched `SubnetOwner` probe, and an identity is one targeted read.
 * Writes go through the app's ordinary signing path as `TransactionMethod`s built here;
 * the `additional` field is never edited on this screen and travels back byte-for-byte —
 * it is the web About page's payload, not ours to rewrite.
 */
import { blake2AsU8a, decodeAddress, xxhashAsU8a } from '@polkadot/util-crypto';
import { u8aConcat, u8aToHex } from '@polkadot/util';
import type { TransactionMethod } from '@/src/types/wallet';
import {
    hexToBytes,
    readCompactLength,
    decodeVecAccountId32,
    myValidatorsKeys,
    type MyValidatorsChainReader,
} from '@/src/lib/my-validators';

const palletPrefix = () => xxhashAsU8a('SubtensorModule', 128);
const itemPrefix = (item: string) => u8aConcat(palletPrefix(), xxhashAsU8a(item, 128));
const identityU16 = (value: number) => new Uint8Array([value & 0xff, (value >> 8) & 0xff]);
const blake2Concat = (bytes: Uint8Array) => u8aConcat(blake2AsU8a(bytes, 128), bytes);

export const subnetAdminKeys = {
    /** IsNetworkMember: DoubleMap<Blake2_128Concat hotkey, Identity netuid> -> bool. */
    networkMemberPrefix: (hotkey: Uint8Array) =>
        u8aToHex(u8aConcat(itemPrefix('IsNetworkMember'), blake2Concat(hotkey))),
    /** SubnetOwner: Map<Identity NetUid> -> AccountId32 (ValueQuery). */
    subnetOwner: (netuid: number) =>
        u8aToHex(u8aConcat(itemPrefix('SubnetOwner'), identityU16(netuid))),
    /** SubnetIdentitiesV3: Map<Blake2_128Concat NetUid> -> SubnetIdentityOfV3 (Option). */
    subnetIdentitiesV3: (netuid: number) =>
        u8aToHex(u8aConcat(itemPrefix('SubnetIdentitiesV3'), blake2Concat(identityU16(netuid)))),
    /** IdentitiesV2: Map<Blake2_128Concat AccountId> -> ChainIdentityV2 (Option). */
    identitiesV2: (coldkey: Uint8Array) =>
        u8aToHex(u8aConcat(itemPrefix('IdentitiesV2'), blake2Concat(coldkey))),
};

/** The exact set_identity prerequisite: one owned hotkey with a true membership, root included. */
export async function fetchColdkeyIdentityEligibility(
    reader: Pick<
        MyValidatorsChainReader,
        'getStorageRaw' | 'getStorageKeysPaged' | 'getStorageBatch'
    >,
    coldkey: string
): Promise<boolean> {
    const raw = await reader.getStorageRaw(myValidatorsKeys.ownedHotkeys(decodeAddress(coldkey)));
    if (raw === null) return false;
    const bytes = hexToBytes(raw);
    const [length, offset] = readCompactLength(bytes, 0);
    if (bytes.length !== offset + length * 32) throw new Error('Invalid owned hotkeys response');
    for (const hotkey of decodeVecAccountId32(bytes)) {
        const prefix = subnetAdminKeys.networkMemberPrefix(hotkey);
        let start: string | undefined;
        for (;;) {
            const keys = await reader.getStorageKeysPaged(prefix, 256, start);
            if (keys.length === 0) break;
            const values = await reader.getStorageBatch(keys);
            for (const key of keys) {
                const value = values.get(key);
                if (value === '0x01') return true;
                if (value !== '0x00') throw new Error('Could not read hotkey registration');
            }
            if (keys.length < 256) break;
            start = keys[keys.length - 1];
        }
    }
    return false;
}

// ---------------------------------------------------------------------------
// Field shapes. Text fields are UTF-8 strings on screen; `additional` stays hex.
// ---------------------------------------------------------------------------

export interface SubnetIdentityFields {
    readonly subnetName: string;
    readonly githubRepo: string;
    readonly subnetContact: string;
    readonly subnetUrl: string;
    readonly discord: string;
    readonly description: string;
    readonly logoUrl: string;
}

export interface ColdkeyIdentityFields {
    readonly name: string;
    readonly url: string;
    readonly githubRepo: string;
    readonly image: string;
    readonly discord: string;
    readonly description: string;
}

export interface DecodedSubnetIdentity extends SubnetIdentityFields {
    /** The About-page payload, byte-for-byte; never edited here. */
    readonly additionalHex: string;
}

export interface DecodedColdkeyIdentity extends ColdkeyIdentityFields {
    readonly additionalHex: string;
}

/** Byte limits the pallet enforces; the form refuses to build an oversized call. */
export const SUBNET_IDENTITY_LIMITS: Record<keyof SubnetIdentityFields, number> = {
    subnetName: 256,
    githubRepo: 1024,
    subnetContact: 1024,
    subnetUrl: 1024,
    discord: 256,
    description: 1024,
    logoUrl: 1024,
};

export const COLDKEY_IDENTITY_LIMITS: Record<keyof ColdkeyIdentityFields, number> = {
    name: 256,
    url: 256,
    githubRepo: 256,
    image: 1024,
    discord: 256,
    description: 1024,
};

export function utf8ByteLength(value: string): number {
    return new TextEncoder().encode(value).length;
}

export function utf8ToHex(value: string): string {
    return u8aToHex(new TextEncoder().encode(value));
}

// ---------------------------------------------------------------------------
// Decoding. Both identities are structs of consecutive SCALE Vec<u8> fields.
// ---------------------------------------------------------------------------

function readVecU8(bytes: Uint8Array, offset: number): [Uint8Array, number] {
    const [length, start] = readCompactLength(bytes, offset);
    return [bytes.slice(start, start + length), start + length];
}

function decodeVecU8Struct(valueHex: string, fieldCount: number): [string[], string] {
    const bytes = hexToBytes(valueHex);
    const texts: string[] = [];
    let offset = 0;
    for (let i = 0; i < fieldCount; i++) {
        const [field, next] = readVecU8(bytes, offset);
        texts.push(new TextDecoder().decode(field).trim());
        offset = next;
    }
    const [additional] = readVecU8(bytes, offset);
    return [texts, u8aToHex(additional)];
}

/** SubnetIdentityV3: 8 Vec<u8> fields in declaration order; the last is `additional`. */
export function decodeSubnetIdentityV3(valueHex: string): DecodedSubnetIdentity {
    const [t, additionalHex] = decodeVecU8Struct(valueHex, 7);
    return {
        subnetName: t[0],
        githubRepo: t[1],
        subnetContact: t[2],
        subnetUrl: t[3],
        discord: t[4],
        description: t[5],
        logoUrl: t[6],
        additionalHex,
    };
}

/** ChainIdentityV2: 7 Vec<u8> fields; the last is `additional`. */
export function decodeChainIdentityV2(valueHex: string): DecodedColdkeyIdentity {
    const [t, additionalHex] = decodeVecU8Struct(valueHex, 6);
    return {
        name: t[0],
        url: t[1],
        githubRepo: t[2],
        image: t[3],
        discord: t[4],
        description: t[5],
        additionalHex,
    };
}

export const EMPTY_SUBNET_IDENTITY: DecodedSubnetIdentity = {
    subnetName: '',
    githubRepo: '',
    subnetContact: '',
    subnetUrl: '',
    discord: '',
    description: '',
    logoUrl: '',
    additionalHex: '0x',
};

export const EMPTY_COLDKEY_IDENTITY: DecodedColdkeyIdentity = {
    name: '',
    url: '',
    githubRepo: '',
    image: '',
    discord: '',
    description: '',
    additionalHex: '0x',
};

// ---------------------------------------------------------------------------
// Owned subnets.
// ---------------------------------------------------------------------------

export interface SubnetAdminChainReader {
    getStorageBatch(keysHex: string[]): Promise<Map<string, string | null>>;
}

/**
 * Which of the given subnets the coldkey owns: one batched `SubnetOwner` probe.
 * The map's ValueQuery default is the pallet's own account, so a missing entry
 * simply never matches a user's coldkey.
 */
export async function fetchOwnedSubnets(
    reader: SubnetAdminChainReader,
    coldkey: string,
    netuids: number[]
): Promise<number[]> {
    const coldkeyHex = u8aToHex(decodeAddress(coldkey));
    const keys = netuids.map(netuid => subnetAdminKeys.subnetOwner(netuid));
    const values = await reader.getStorageBatch(keys);
    return netuids.filter((netuid, index) => values.get(keys[index]) === coldkeyHex);
}

// ---------------------------------------------------------------------------
// Call builders. Field order mirrors the pallet's dispatchables exactly.
// ---------------------------------------------------------------------------

export function buildSetSubnetIdentityMethod(
    netuid: number,
    fields: SubnetIdentityFields,
    additionalHex: string
): TransactionMethod {
    return {
        moduleName: 'SubtensorModule',
        callName: 'set_subnet_identity',
        args: {
            netuid,
            subnet_name: utf8ToHex(fields.subnetName),
            github_repo: utf8ToHex(fields.githubRepo),
            subnet_contact: utf8ToHex(fields.subnetContact),
            subnet_url: utf8ToHex(fields.subnetUrl),
            discord: utf8ToHex(fields.discord),
            description: utf8ToHex(fields.description),
            logo_url: utf8ToHex(fields.logoUrl),
            additional: additionalHex,
        },
    };
}

export function buildSetIdentityMethod(
    fields: ColdkeyIdentityFields,
    additionalHex: string
): TransactionMethod {
    return {
        moduleName: 'SubtensorModule',
        callName: 'set_identity',
        args: {
            name: utf8ToHex(fields.name),
            url: utf8ToHex(fields.url),
            github_repo: utf8ToHex(fields.githubRepo),
            image: utf8ToHex(fields.image),
            discord: utf8ToHex(fields.discord),
            description: utf8ToHex(fields.description),
            additional: additionalHex,
        },
    };
}

/**
 * The block a signed payload's mortal era is born at: the payload's own `blockNumber`,
 * from which the era was computed. With a 64-block period the phase is that block mod
 * 64 and nothing is quantized away, so the call can be included in exactly
 * [birth, birth + period) — the window a watcher must cover to call it absent.
 * Null when the field cannot be read, so the caller stops before anything is signed.
 */
export function payloadEraBirth(blockNumberHex: string): number | null {
    if (!/^0x[0-9a-f]+$/i.test(blockNumberHex)) return null;
    const block = parseInt(blockNumberHex, 16);
    return Number.isSafeInteger(block) ? block : null;
}

/** Whether two identity text snapshots hold the same value in every field. */
export function identityTextsEqual(
    a: Readonly<Record<string, string>>,
    b: Readonly<Record<string, string>>
): boolean {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) if ((a[key] ?? '') !== (b[key] ?? '')) return false;
    return true;
}

/**
 * Carries the user's edits onto an identity that changed on chain since the form was
 * read: a field the user touched keeps their value, a field they left alone takes the
 * fresh one — so signing never quietly reverts someone else's change.
 */
export function rebaseIdentityEdits(
    base: Readonly<Record<string, string>>,
    edited: Readonly<Record<string, string>>,
    fresh: Readonly<Record<string, string>>
): Record<string, string> {
    const out: Record<string, string> = {};
    for (const key of Object.keys(fresh)) {
        const touched = (edited[key] ?? '') !== (base[key] ?? '');
        out[key] = touched ? (edited[key] ?? '') : fresh[key];
    }
    return out;
}

/** The first field whose UTF-8 bytes overflow its limit, or null when all fit. */
export function firstOversizedField<F extends Record<string, string>>(
    fields: F,
    limits: Record<keyof F, number>
): keyof F | null {
    for (const key of Object.keys(fields) as (keyof F)[]) {
        if (utf8ByteLength(fields[key]) > limits[key]) return key;
    }
    return null;
}
