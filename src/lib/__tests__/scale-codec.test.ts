/**
 * Unit tests for SCALE codec encoding utilities
 */
import { encodeCompact, RAO_PER_TAO } from '../subtensor-ws-client';

describe('encodeCompact', () => {
    it('encodes zero correctly', () => {
        const encoded = encodeCompact(0);
        expect(encoded).toEqual(new Uint8Array([0]));
    });

    it('encodes small single-byte values', () => {
        // Values 0-63 fit in one byte (mode 00)
        expect(encodeCompact(0)).toEqual(new Uint8Array([0]));
        expect(encodeCompact(1)).toEqual(new Uint8Array([4])); // 1 << 2
        expect(encodeCompact(63)).toEqual(new Uint8Array([252])); // 63 << 2
    });

    it('encodes two-byte values', () => {
        // Values 64-16383 use two bytes (mode 01)
        const encoded64 = encodeCompact(64);
        expect(encoded64.length).toBe(2);

        const encodedMax = encodeCompact(16383);
        expect(encodedMax.length).toBe(2);
    });

    it('encodes four-byte values', () => {
        // Values 16384-1073741823 use four bytes (mode 10)
        const encoded = encodeCompact(100000);
        expect(encoded.length).toBe(4);
    });

    it('encodes BigInt values for large RAO amounts', () => {
        // 1 TAO = 1e9 RAO
        const oneTao = BigInt(1_000_000_000);
        const encoded = encodeCompact(oneTao);
        expect(encoded.length).toBeGreaterThan(0);
        expect(encoded.length).toBeLessThanOrEqual(16); // u128 max
    });

    it('encodes very large TAO amounts', () => {
        // 1000 TAO
        const thousandTao = BigInt(1_000) * BigInt(RAO_PER_TAO);
        const encoded = encodeCompact(thousandTao);
        expect(encoded.length).toBeGreaterThan(0);
        expect(encoded.length).toBeLessThanOrEqual(16);
    });

    it('handles number and bigint inputs', () => {
        const numEncoded = encodeCompact(100);
        const bigintEncoded = encodeCompact(BigInt(100));
        expect(numEncoded).toEqual(bigintEncoded);
    });

    it('encodes big-integer mode values (> 1.07 TAO in RAO) with correct header and LE bytes', () => {
        // 2 TAO = 2_000_000_000 RAO — triggers big-integer mode (> 1073741823)
        const twoTao = BigInt(2_000_000_000);
        const encoded = encodeCompact(twoTao);

        // Header byte: low 2 bits = 0x03 (big-int mode)
        expect(encoded[0] & 0x03).toBe(0x03);

        // Value bytes should be little-endian: 2_000_000_000 = 0x77359400
        // LE order: 0x00, 0x94, 0x35, 0x77
        expect(encoded[1]).toBe(0x00);
        expect(encoded[2]).toBe(0x94);
        expect(encoded[3]).toBe(0x35);
        expect(encoded[4]).toBe(0x77);
    });

    it('encodes max u64 value', () => {
        const maxU64 = BigInt('18446744073709551615');
        const encoded = encodeCompact(maxU64);
        // 1 header + 8 value bytes
        expect(encoded.length).toBe(9);
        // Header: (8 - 4) << 2 | 3 = 19
        expect(encoded[0]).toBe(19);
        // LE: all 0xff bytes
        for (let i = 1; i <= 8; i++) {
            expect(encoded[i]).toBe(0xff);
        }
    });

    it('encodes max u128 value', () => {
        const maxU128 = BigInt('340282366920938463463374607431768211455');
        const encoded = encodeCompact(maxU128);
        // 1 header + 16 value bytes = 17 total
        expect(encoded.length).toBe(17);
        // Header: (16 - 4) << 2 | 3 = 51
        expect(encoded[0]).toBe(51);
        // All value bytes should be 0xff
        for (let i = 1; i <= 16; i++) {
            expect(encoded[i]).toBe(0xff);
        }
    });

    it('produces consistent output for same input', () => {
        const value = BigInt(1_000_000);
        const encoded1 = encodeCompact(value);
        const encoded2 = encodeCompact(value);
        expect(encoded1).toEqual(encoded2);
    });
});

describe('RAO_PER_TAO constant', () => {
    it('equals 1e9', () => {
        expect(RAO_PER_TAO).toBe(1_000_000_000);
    });

    it('converts TAO to RAO correctly', () => {
        const taoAmount = 0.5;
        const raoAmount = BigInt(Math.round(taoAmount * RAO_PER_TAO));
        expect(raoAmount).toBe(BigInt(500_000_000));
    });

    it('converts integer TAO to RAO correctly', () => {
        const taoAmount = 1;
        const raoAmount = BigInt(Math.round(taoAmount * RAO_PER_TAO));
        expect(raoAmount).toBe(BigInt(1_000_000_000));
    });
});
