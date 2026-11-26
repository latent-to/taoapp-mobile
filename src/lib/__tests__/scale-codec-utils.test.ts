/**
 * Unit tests for SCALE Codec Utilities
 *
 * Tests SCALE decoding of SubnetInfoV2 structures from Subtensor blockchain.
 * Uses a hand-crafted hex fixture with known field values.
 * @polkadot/util-crypto and @polkadot/util run natively in Node — no mocks needed.
 */

import { cryptoWaitReady, encodeAddress } from '@polkadot/util-crypto';
import { decodeSubnetInfoV2 } from '../scale-codec-utils';

// ─── Test Fixtures ───────────────────────────────────────────

/**
 * Hand-crafted SCALE-encoded SubnetInfoV2 hex string.
 *
 * Field layout (SCALE compact encoding):
 *   netuid=1, rho=10, kappa=32767, difficulty=1000000,
 *   immunityPeriod=7200, maxAllowedValidators=64,
 *   minAllowedWeights=1024, maxWeightsLimit=65535,
 *   scalingLawPower=50, subnetworkN=256, maxAllowedUids=4096,
 *   blocksSinceLastStep=100, tempo=360, networkModality=0,
 *   networkConnect=[], emissionValue=1000000000, burn=500000000,
 *   owner=32×0x01, identity=Some(TestSubnet, ...)
 */
const VALID_HEX =
    '0x' +
    '04' + // netuid=1
    '28' + // rho=10
    'feff0100' + // kappa=32767
    '02093d00' + // difficulty=1000000
    '8170' + // immunityPeriod=7200
    '0101' + // maxAllowedValidators=64
    '0110' + // minAllowedWeights=1024
    'feff0300' + // maxWeightsLimit=65535
    'c8' + // scalingLawPower=50
    '0104' + // subnetworkN=256
    '0140' + // maxAllowedUids=4096
    '9101' + // blocksSinceLastStep=100
    'a105' + // tempo=360
    '00' + // networkModality=0
    '00' + // networkConnect=[] (empty vec)
    '02286bee' + // emissionValue=1000000000
    '02943577' + // burn=500000000
    '0101010101010101010101010101010101010101010101010101010101010101' + // owner (32×0x01)
    '01' + // identity = Some
    '28' +
    '546573745375626e6574' + // subnetName="TestSubnet" (len=10)
    '5c' +
    '68747470733a2f2f6769746875622e636f6d2f74657374' + // githubRepo (len=23)
    '40' +
    '636f6e7461637440746573742e636f6d' + // subnetContact (len=16)
    '40' +
    '68747470733a2f2f746573742e636f6d' + // subnetUrl (len=16)
    '24' +
    '746573742331323334' + // discord="test#1234" (len=9)
    '34' +
    '412074657374207375626e6574' + // description="A test subnet" (len=13)
    '64' +
    '68747470733a2f2f746573742e636f6d2f6c6f676f2e706e67' + // logoUrl (len=25)
    '28' +
    '657874726120696e666f'; // additional="extra info" (len=10)

/**
 * Expected SS58 address for 32 bytes of 0x01 with prefix 42.
 * Computed once in beforeAll via encodeAddress.
 */
let EXPECTED_OWNER: string;

// ─── Test Setup ──────────────────────────────────────────────

beforeAll(async () => {
    await cryptoWaitReady();
    EXPECTED_OWNER = encodeAddress(new Uint8Array(32).fill(1), 42);
}, 30_000);

// ─── decodeSubnetInfoV2 — valid data ─────────────────────────

describe('decodeSubnetInfoV2', () => {
    describe('with a valid hex fixture', () => {
        let result: ReturnType<typeof decodeSubnetInfoV2>;

        beforeAll(() => {
            result = decodeSubnetInfoV2(VALID_HEX);
        });

        it('returns a non-null object', () => {
            expect(result).not.toBeNull();
        });

        it('decodes netuid correctly', () => {
            expect(result!.netuid).toBe(1);
        });

        it('decodes rho correctly', () => {
            expect(result!.rho).toBe(10);
        });

        it('decodes kappa correctly', () => {
            expect(result!.kappa).toBe(32767);
        });

        it('decodes difficulty correctly', () => {
            expect(result!.difficulty).toBe(1000000);
        });

        it('decodes immunityPeriod correctly', () => {
            expect(result!.immunityPeriod).toBe(7200);
        });

        it('decodes maxAllowedValidators correctly', () => {
            expect(result!.maxAllowedValidators).toBe(64);
        });

        it('decodes minAllowedWeights correctly', () => {
            expect(result!.minAllowedWeights).toBe(1024);
        });

        it('decodes maxWeightsLimit correctly', () => {
            expect(result!.maxWeightsLimit).toBe(65535);
        });

        it('decodes scalingLawPower correctly', () => {
            expect(result!.scalingLawPower).toBe(50);
        });

        it('decodes subnetworkN correctly', () => {
            expect(result!.subnetworkN).toBe(256);
        });

        it('decodes maxAllowedUids correctly', () => {
            expect(result!.maxAllowedUids).toBe(4096);
        });

        it('decodes blocksSinceLastStep correctly', () => {
            expect(result!.blocksSinceLastStep).toBe(100);
        });

        it('decodes tempo correctly', () => {
            expect(result!.tempo).toBe(360);
        });

        it('decodes networkModality correctly', () => {
            expect(result!.networkModality).toBe(0);
        });

        it('decodes networkConnect as empty array', () => {
            expect(result!.networkConnect).toEqual([]);
        });

        it('decodes emissionValue correctly', () => {
            expect(result!.emissionValue).toBe(1000000000);
        });

        it('decodes burn correctly', () => {
            expect(result!.burn).toBe(500000000);
        });

        it('decodes owner to correct SS58 address', () => {
            expect(result!.owner).toBe(EXPECTED_OWNER);
        });

        it('decodes identity as non-null', () => {
            expect(result!.identity).not.toBeNull();
        });

        it('decodes identity.subnetName', () => {
            expect(result!.identity.subnetName).toBe('TestSubnet');
        });

        it('decodes identity.githubRepo', () => {
            expect(result!.identity.githubRepo).toBe('https://github.com/test');
        });

        it('decodes identity.subnetContact', () => {
            expect(result!.identity.subnetContact).toBe('contact@test.com');
        });

        it('decodes identity.subnetUrl', () => {
            expect(result!.identity.subnetUrl).toBe('https://test.com');
        });

        it('decodes identity.discord', () => {
            expect(result!.identity.discord).toBe('test#1234');
        });

        it('decodes identity.description', () => {
            expect(result!.identity.description).toBe('A test subnet');
        });

        it('decodes identity.logoUrl', () => {
            expect(result!.identity.logoUrl).toBe('https://test.com/logo.png');
        });

        it('decodes identity.additional', () => {
            expect(result!.identity.additional).toBe('extra info');
        });
    });

    // ─── decodeSubnetInfoV2 — identity=None ──────────────────

    describe('with identity=None', () => {
        // Same fixture but with identity flag = 0x00 and no identity fields
        const hexNoIdentity =
            '0x' +
            '04' +
            '28' +
            'feff0100' +
            '02093d00' +
            '8170' +
            '0101' +
            '0110' +
            'feff0300' +
            'c8' +
            '0104' +
            '0140' +
            '9101' +
            'a105' +
            '00' +
            '00' +
            '02286bee' +
            '02943577' +
            '0101010101010101010101010101010101010101010101010101010101010101' +
            '00'; // identity = None

        it('decodes identity as null', () => {
            const result = decodeSubnetInfoV2(hexNoIdentity);
            expect(result).not.toBeNull();
            expect(result!.identity).toBeNull();
            expect(result!.netuid).toBe(1);
        });
    });

    // ─── decodeSubnetInfoV2 — error / edge cases ───────────────
    //
    // The decoder is fault-tolerant: reading past the end of a
    // Uint8Array returns `undefined` which coerces to 0, so
    // truncated/garbage input produces an object with zeroed-out
    // fields rather than null. These tests verify the decoder
    // doesn't crash and that the partial output is degraded.

    describe('error / edge cases', () => {
        it('does not crash on truncated hex (returns degraded object)', () => {
            const result = decodeSubnetInfoV2('0x0428feff');
            expect(result).not.toBeNull();
            // First fields are partially decoded; owner will be a hex fallback
            expect(result!.netuid).toBe(1);
            expect(result!.rho).toBe(10);
        });

        it('does not crash on empty string (returns zeroed object)', () => {
            const result = decodeSubnetInfoV2('');
            expect(result).not.toBeNull();
            expect(result!.netuid).toBe(0);
        });

        it('does not crash on garbage hex (returns zeroed object)', () => {
            const result = decodeSubnetInfoV2('0xZZZZZZ');
            expect(result).not.toBeNull();
            expect(result!.netuid).toBe(0);
        });

        it('does not crash on a single byte', () => {
            const result = decodeSubnetInfoV2('0x00');
            expect(result).not.toBeNull();
            expect(result!.netuid).toBe(0);
        });
    });
});
