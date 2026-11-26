/**
 * Unit tests for SS58 address validation
 */
import { isValidSubstrateAddress } from '../subtensor-ws-client';

describe('isValidSubstrateAddress', () => {
    it('validates correct SS58 addresses', () => {
        expect(isValidSubstrateAddress('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty')).toBe(
            true
        );
        expect(isValidSubstrateAddress('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY')).toBe(
            true
        );
        expect(isValidSubstrateAddress('5C62Ck4UrFPiBtoCmeSrgF7x9yv9mn38446dhCpsi2mLHiFT')).toBe(
            true
        );
    });

    it('rejects an address whose checksum fails, however right its shape', () => {
        // One character changed: still '5' and 47 base58 characters.
        expect(isValidSubstrateAddress('5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQZ')).toBe(
            false
        );
    });

    it('rejects empty strings', () => {
        expect(isValidSubstrateAddress('')).toBe(false);
    });

    it('rejects non-SS58 strings', () => {
        expect(isValidSubstrateAddress('not-an-address')).toBe(false);
        expect(isValidSubstrateAddress('0x1234')).toBe(false);
        expect(isValidSubstrateAddress('ethereum-address')).toBe(false);
    });

    it('rejects addresses with invalid length', () => {
        // Too short
        expect(isValidSubstrateAddress('5FHneW46')).toBe(false);
        // One char too short (47 chars instead of 48)
        expect(isValidSubstrateAddress('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694t')).toBe(
            false
        );
    });

    it('rejects addresses with invalid characters', () => {
        // '0' (zero) is excluded from Base58 alphabet
        expect(isValidSubstrateAddress('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694t0')).toBe(
            false
        );
        // 'O' (uppercase letter O) is excluded from Base58 to avoid confusion with 0
        expect(isValidSubstrateAddress('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694tO')).toBe(
            false
        );
        // 'I' (uppercase letter I) is excluded from Base58 to avoid confusion with l
        expect(isValidSubstrateAddress('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694tI')).toBe(
            false
        );
        // 'l' (lowercase letter L) is excluded from Base58 to avoid confusion with I
        expect(isValidSubstrateAddress('5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694tl')).toBe(
            false
        );
    });

    it('rejects addresses starting with wrong prefix', () => {
        // Should start with '5' for standard Substrate
        expect(isValidSubstrateAddress('4FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty')).toBe(
            false
        );
    });

    it('handles null and undefined gracefully', () => {
        expect(isValidSubstrateAddress(null as any)).toBe(false);
        expect(isValidSubstrateAddress(undefined as any)).toBe(false);
    });

    it('accepts addresses with different valid lengths', () => {
        // 42-char address (some chains use this)
        expect(isValidSubstrateAddress('5C62Ck4UrFPiBtoCmeSrgF7x9yv9mn38446dhCpsi2mLHiFT')).toBe(
            true
        );
    });
});
