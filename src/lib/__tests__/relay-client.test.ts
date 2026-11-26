import { parseIncludedInBlock } from '../relay-client';

describe('the block a relay receipt names', () => {
    it('accepts a number and a numeric string alike', () => {
        expect(parseIncludedInBlock(6_123_456)).toBe(6_123_456);
        expect(parseIncludedInBlock('6123456')).toBe(6_123_456);
        expect(parseIncludedInBlock(' 42 ')).toBe(42);
    });

    it('treats anything else as not stated, so the hash is used instead', () => {
        expect(parseIncludedInBlock(undefined)).toBeUndefined();
        expect(parseIncludedInBlock(null)).toBeUndefined();
        expect(parseIncludedInBlock('0xabc')).toBeUndefined();
        expect(parseIncludedInBlock(-1)).toBeUndefined();
        expect(parseIncludedInBlock(1.5)).toBeUndefined();
    });
});
