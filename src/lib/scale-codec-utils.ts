/**
 * SCALE Codec Utilities
 *
 * Utilities for decoding SCALE-encoded SubnetInfo data from Subtensor blockchain.
 * SCALE (Simple Concatenated Aggregate Little-Endian) is the encoding format
 * used by Substrate-based blockchains.
 */

import { encodeAddress } from '@polkadot/util-crypto';
import { u8aToHex, hexToU8a } from '@polkadot/util';

/**
 * Decode compact integer (SCALE encoding)
 * Compact encoding uses 1-4+ bytes depending on the value
 * Supports u16, u32, u64
 */
function decodeCompact(bytes: Uint8Array, offset: number): { value: number; offset: number } {
    const byte = bytes[offset];
    const mode = byte & 0x03;

    if (mode === 0) {
        // Single byte: 0b00xxxxxx
        return { value: byte >> 2, offset: offset + 1 };
    } else if (mode === 1) {
        // Two bytes: 0b01xxxxxx yyyyyyyy
        const value = ((byte >> 2) | (bytes[offset + 1] << 6)) & 0x3fff;
        return { value, offset: offset + 2 };
    } else if (mode === 2) {
        // Four bytes: 0b10xxxxxx yyyyyyyy zzzzzzzz wwwwwwww
        const value =
            (byte >> 2) |
            (bytes[offset + 1] << 6) |
            (bytes[offset + 2] << 14) |
            (bytes[offset + 3] << 22);
        return { value, offset: offset + 4 };
    } else {
        // Mode 3: Big integer (0b11xxxxxx followed by (xx+4) bytes)
        const numBytes = (byte >> 2) + 4;
        let value = 0;
        for (let i = 0; i < numBytes && i < 8; i++) {
            value += bytes[offset + 1 + i] * Math.pow(256, i);
        }
        return { value, offset: offset + 1 + numBytes };
    }
}

/**
 * Decode u8 (single byte)
 */
function decodeU8(bytes: Uint8Array, offset: number): number {
    return bytes[offset];
}

/**
 * Decode u16 (little-endian, 2 bytes)
 */
function decodeU16(bytes: Uint8Array, offset: number): number {
    return bytes[offset] | (bytes[offset + 1] << 8);
}

/**
 * Decode u32 (little-endian, 4 bytes)
 */
function decodeU32(bytes: Uint8Array, offset: number): number {
    return (
        bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)
    );
}

/**
 * Decode u64 (little-endian, 8 bytes)
 */
function decodeU64(bytes: Uint8Array, offset: number): number {
    const low = decodeU32(bytes, offset);
    const high = decodeU32(bytes, offset + 4);
    return low + high * 0x100000000;
}

/**
 * Decode AccountId32 to SS58 address
 */
function decodeAccountId32(bytes: Uint8Array): string {
    try {
        // Subtensor uses SS58 prefix 42
        return encodeAddress(bytes, 42);
    } catch (error) {
        console.error('[SCALE] Failed to decode AccountId32:', error);
        return u8aToHex(bytes);
    }
}

/**
 * Decode Vec<u8> (SCALE encoding)
 * Returns the decoded string value
 */
function decodeVecU8(bytes: Uint8Array, offset: number): { value: string; offset: number } {
    const vecLength = decodeCompact(bytes, offset);
    offset = vecLength.offset;

    // Decode bytes as UTF-8 string
    const textBytes = bytes.slice(offset, offset + vecLength.value);
    let value = '';

    try {
        value = new TextDecoder('utf-8', { fatal: false }).decode(textBytes);
        if (value.startsWith('0x')) {
            // Try to decode hex to string
            try {
                const hexStr = value.slice(2);
                const hexBytes = hexStr.match(/.{1,2}/g)?.map(byte => parseInt(byte, 16)) || [];
                const decoded = new TextDecoder('utf-8', { fatal: false }).decode(
                    new Uint8Array(hexBytes)
                );
                if (decoded && decoded.length > 0) {
                    value = decoded;
                }
            } catch (e) {
                // Keep original value
            }
        }

        // Remove null bytes
        value = value.replace(/\0/g, '');
    } catch (e) {
        value = '';
    }

    offset += vecLength.value;
    return { value, offset };
}

/**
 * Decode Vec<[u16; 2]> (vector of u16 pairs)
 */
function decodeVecU16Pairs(
    bytes: Uint8Array,
    offset: number
): { value: [number, number][]; offset: number } {
    const vecLength = decodeCompact(bytes, offset);
    offset = vecLength.offset;
    const values: [number, number][] = [];
    for (let i = 0; i < vecLength.value; i++) {
        const first = decodeU16(bytes, offset);
        offset += 2;
        const second = decodeU16(bytes, offset);
        offset += 2;
        values.push([first, second]);
    }
    return { value: values, offset };
}

/**
 * Decode SubnetIdentityV3 struct
 * Structure matches Rust SubnetIdentityV3 struct with all Vec<u8> fields
 */
function decodeIdentity(bytes: Uint8Array, offset: number): { value: any; offset: number } {
    const identity: any = {};

    // subnet_name: Vec<u8>
    const subnetName = decodeVecU8(bytes, offset);
    identity.subnetName = subnetName.value;
    offset = subnetName.offset;

    // github_repo: Vec<u8>
    const githubRepo = decodeVecU8(bytes, offset);
    identity.githubRepo = githubRepo.value;
    offset = githubRepo.offset;

    // subnet_contact: Vec<u8>
    const subnetContact = decodeVecU8(bytes, offset);
    identity.subnetContact = subnetContact.value;
    offset = subnetContact.offset;

    // subnet_url: Vec<u8>
    const subnetUrl = decodeVecU8(bytes, offset);
    identity.subnetUrl = subnetUrl.value;
    offset = subnetUrl.offset;

    // discord: Vec<u8>
    const discord = decodeVecU8(bytes, offset);
    identity.discord = discord.value;
    offset = discord.offset;

    // description: Vec<u8>
    const description = decodeVecU8(bytes, offset);
    identity.description = description.value;
    offset = description.offset;

    // logo_url: Vec<u8>
    const logoUrl = decodeVecU8(bytes, offset);
    identity.logoUrl = logoUrl.value;
    offset = logoUrl.offset;

    // additional: Vec<u8>
    const additional = decodeVecU8(bytes, offset);
    identity.additional = additional.value;
    offset = additional.offset;

    return { value: identity, offset };
}

/**
 * Decode single SubnetInfoV2 structure
 * Returns a single SubnetInfo object matching Rust SubnetInfov2 struct
 */
export function decodeSubnetInfoV2(hexString: string): any | null {
    try {
        const bytes = hexToU8a(hexString);
        let offset = 0;

        // Decode netuid: Compact<u16>
        const netuidResult = decodeCompact(bytes, offset);
        const netuid = netuidResult.value;
        offset = netuidResult.offset;

        // Decode rho: Compact<u16>
        const rhoResult = decodeCompact(bytes, offset);
        const rho = rhoResult.value;
        offset = rhoResult.offset;

        // Decode kappa: Compact<u16>
        const kappaResult = decodeCompact(bytes, offset);
        const kappa = kappaResult.value;
        offset = kappaResult.offset;

        // Decode difficulty: Compact<u64>
        const difficultyResult = decodeCompact(bytes, offset);
        const difficulty = difficultyResult.value;
        offset = difficultyResult.offset;

        // Decode immunity_period: Compact<u16>
        const immunityPeriodResult = decodeCompact(bytes, offset);
        const immunityPeriod = immunityPeriodResult.value;
        offset = immunityPeriodResult.offset;

        // Decode max_allowed_validators: Compact<u16>
        const maxAllowedValidatorsResult = decodeCompact(bytes, offset);
        const maxAllowedValidators = maxAllowedValidatorsResult.value;
        offset = maxAllowedValidatorsResult.offset;

        // Decode min_allowed_weights: Compact<u16>
        const minAllowedWeightsResult = decodeCompact(bytes, offset);
        const minAllowedWeights = minAllowedWeightsResult.value;
        offset = minAllowedWeightsResult.offset;

        // Decode max_weights_limit: Compact<u16>
        const maxWeightsLimitResult = decodeCompact(bytes, offset);
        const maxWeightsLimit = maxWeightsLimitResult.value;
        offset = maxWeightsLimitResult.offset;

        // Decode scaling_law_power: Compact<u16>
        const scalingLawPowerResult = decodeCompact(bytes, offset);
        const scalingLawPower = scalingLawPowerResult.value;
        offset = scalingLawPowerResult.offset;

        // Decode subnetwork_n: Compact<u16>
        const subnetworkNResult = decodeCompact(bytes, offset);
        const subnetworkN = subnetworkNResult.value;
        offset = subnetworkNResult.offset;

        // Decode max_allowed_uids: Compact<u16>
        const maxAllowedUidsResult = decodeCompact(bytes, offset);
        const maxAllowedUids = maxAllowedUidsResult.value;
        offset = maxAllowedUidsResult.offset;

        // Decode blocks_since_last_step: Compact<u64>
        const blocksSinceLastStepResult = decodeCompact(bytes, offset);
        const blocksSinceLastStep = blocksSinceLastStepResult.value;
        offset = blocksSinceLastStepResult.offset;

        // Decode tempo: Compact<u16>
        const tempoResult = decodeCompact(bytes, offset);
        const tempo = tempoResult.value;
        offset = tempoResult.offset;

        // Decode network_modality: Compact<u16>
        const networkModalityResult = decodeCompact(bytes, offset);
        const networkModality = networkModalityResult.value;
        offset = networkModalityResult.offset;

        // Decode network_connect: Vec<[u16; 2]>
        const networkConnectResult = decodeVecU16Pairs(bytes, offset);
        const networkConnect = networkConnectResult.value;
        offset = networkConnectResult.offset;

        // Decode emission_value: Compact<u64>
        const emissionValueResult = decodeCompact(bytes, offset);
        const emissionValue = emissionValueResult.value;
        offset = emissionValueResult.offset;

        // Decode burn: Compact<TaoCurrency> (u64)
        const burnResult = decodeCompact(bytes, offset);
        const burn = burnResult.value;
        offset = burnResult.offset;

        // Decode owner: AccountId (32 bytes)
        const ownerBytes = bytes.slice(offset, offset + 32);
        const owner = decodeAccountId32(ownerBytes);
        offset += 32;

        // Decode identity: Option<SubnetIdentityV3>
        const identityFlag = bytes[offset];
        offset += 1;

        let identity: any = null;
        if (identityFlag === 1) {
            // Some(SubnetIdentityV3) - decode Identity
            const identityResult = decodeIdentity(bytes, offset);
            offset = identityResult.offset;
            identity = identityResult.value;
        }

        return {
            netuid,
            rho,
            kappa,
            difficulty,
            immunityPeriod,
            maxAllowedValidators,
            minAllowedWeights,
            maxWeightsLimit,
            scalingLawPower,
            subnetworkN,
            maxAllowedUids,
            blocksSinceLastStep,
            tempo,
            networkModality,
            networkConnect,
            emissionValue,
            burn,
            owner,
            identity,
        };
    } catch (error) {
        console.error('[SCALE] Failed to decode subnet info v2:', error);
        console.error('[SCALE] Error details:', error);
        return null;
    }
}
