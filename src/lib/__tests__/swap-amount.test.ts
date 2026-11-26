import {
    RAO_PER_TAO,
    filterAmountInput,
    formatSwapAmount,
    raoToExactTaoString,
    raoToTaoString,
    taoStringToRao,
} from '../swap/amount';

describe('taoStringToRao', () => {
    it('converts a whole number exactly', () => {
        expect(taoStringToRao('1')).toBe(1_000_000_000n);
        expect(taoStringToRao('123')).toBe(123_000_000_000n);
    });

    it('converts a fractional value exactly', () => {
        expect(taoStringToRao('0.5')).toBe(500_000_000n);
        expect(taoStringToRao('1.000000001')).toBe(1_000_000_001n);
    });

    it('truncates past nine decimals rather than rounding up', () => {
        // Rounding could produce more than the user holds; truncation never can.
        expect(taoStringToRao('0.1234567891')).toBe(123_456_789n);
        expect(taoStringToRao('0.1234567899')).toBe(123_456_789n);
    });

    it('survives values far beyond float precision', () => {
        // 10 million TAO is 1e16 rao, past Number.MAX_SAFE_INTEGER.
        const rao = taoStringToRao('10000000.000000001');
        expect(rao).toBe(10_000_000_000_000_001n);
        expect(rao > BigInt(Number.MAX_SAFE_INTEGER)).toBe(true);
    });

    it('rejects anything that is not a plain decimal', () => {
        expect(taoStringToRao('1e9')).toBe(0n);
        expect(taoStringToRao('--1')).toBe(0n);
        expect(taoStringToRao('-1')).toBe(0n);
        expect(taoStringToRao('1.2.3')).toBe(0n);
        expect(taoStringToRao('abc')).toBe(0n);
        expect(taoStringToRao('0x10')).toBe(0n);
    });

    it('treats in-progress input as zero rather than throwing', () => {
        expect(taoStringToRao('')).toBe(0n);
        expect(taoStringToRao('   ')).toBe(0n);
        expect(taoStringToRao('.')).toBe(0n);
    });

    it('accepts input that is still being typed', () => {
        expect(taoStringToRao('0.')).toBe(0n);
        expect(taoStringToRao('.5')).toBe(500_000_000n);
    });
});

describe('filterAmountInput', () => {
    it('strips characters that cannot appear in an amount', () => {
        expect(filterAmountInput('12a3')).toBe('123');
        expect(filterAmountInput('-1')).toBe('1');
        expect(filterAmountInput('1 000')).toBe('1000');
    });

    it('reads a comma as the decimal point, as comma-locale keypads type it', () => {
        expect(filterAmountInput('0,5')).toBe('0.5');
        expect(filterAmountInput('1,5')).toBe('1.5');
        expect(filterAmountInput('1,2,3')).toBe('1.23');
    });

    it('keeps only the first decimal point instead of rejecting the value', () => {
        expect(filterAmountInput('1.2.3')).toBe('1.23');
        // A point typed first reads as the start of a fraction.
        expect(filterAmountInput('..')).toBe('0.');
    });

    it('leaves a valid amount untouched', () => {
        expect(filterAmountInput('12.345')).toBe('12.345');
    });
});

describe('raoToTaoString', () => {
    it('round-trips with taoStringToRao', () => {
        for (const value of ['1', '0.5', '123.456789', '0.000000001']) {
            expect(raoToTaoString(taoStringToRao(value))).toBe(value);
        }
    });

    it('trims trailing zeros', () => {
        expect(raoToTaoString(1_500_000_000n)).toBe('1.5');
        expect(raoToTaoString(RAO_PER_TAO)).toBe('1');
    });

    it('clamps to the requested decimals', () => {
        expect(raoToTaoString(1_234_567_891n, 4)).toBe('1.2345');
        expect(raoToTaoString(1_234_567_891n, 0)).toBe('1');
    });

    it('handles zero and negatives', () => {
        expect(raoToTaoString(0n)).toBe('0');
        expect(raoToTaoString(-1_500_000_000n)).toBe('-1.5');
    });
});

describe('formatSwapAmount', () => {
    it('renders zero plainly', () => {
        expect(formatSwapAmount(0)).toBe('0');
    });

    it('falls back to exponent notation below the sixth decimal', () => {
        expect(formatSwapAmount(0.0000001)).toBe('1.00e-7');
    });

    it('trims trailing zeros', () => {
        expect(formatSwapAmount(1.5)).toBe('1.5');
        expect(formatSwapAmount(2)).toBe('2');
    });

    it('does not crash on a non-finite value', () => {
        expect(formatSwapAmount(Number.NaN)).toBe('0');
        expect(formatSwapAmount(Number.POSITIVE_INFINITY)).toBe('0');
    });
});

describe('raoToExactTaoString', () => {
    it('shows all nine places, trailing zeros kept', () => {
        expect(raoToExactTaoString(22_254_022_000n)).toBe('22.254022000');
        expect(raoToExactTaoString(1n)).toBe('0.000000001');
        expect(raoToExactTaoString(5_000_000_000n)).toBe('5.000000000');
        expect(raoToExactTaoString(-1_500_000_000n)).toBe('-1.500000000');
    });
});
