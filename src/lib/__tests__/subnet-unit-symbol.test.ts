import { ALPHA_SYMBOL, subnetUnitSymbol } from '@/src/lib/format-utils';

describe('the sign a subnet stake is written in', () => {
    it('is the subnet’s own token sign where it has one', () => {
        expect(subnetUnitSymbol('γ')).toBe('γ');
        expect(subnetUnitSymbol('  γ ')).toBe('γ');
    });

    it('is the generic alpha when the subnet has none or is not known', () => {
        expect(subnetUnitSymbol(undefined)).toBe(ALPHA_SYMBOL);
        expect(subnetUnitSymbol('')).toBe(ALPHA_SYMBOL);
        expect(subnetUnitSymbol('   ')).toBe(ALPHA_SYMBOL);
    });

    it('writes the alpha as the Greek letter, not a Latin look-alike', () => {
        expect(ALPHA_SYMBOL.codePointAt(0)).toBe(0x3b1);
    });
});
