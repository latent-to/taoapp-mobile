import {
    balancePartsFromRao,
    formatBalanceParts,
    splitBalanceAmount,
    splitFigure,
} from '@/src/lib/format-utils';
import { USD_META } from '@/src/lib/fiat-currencies';

describe('splitFigure', () => {
    it('takes a leading dollar sign as the unit', () => {
        expect(splitFigure('$1,234.56')).toEqual({
            digits: '1,234.56',
            symbol: '$',
            symbolFirst: true,
        });
    });

    it('takes a trailing token as the unit, Greek and subnet scripts included', () => {
        expect(splitFigure('0.094405 τ')).toEqual({
            digits: '0.094405',
            symbol: 'τ',
            symbolFirst: false,
        });
        expect(splitFigure('290.23 ش')).toEqual({
            digits: '290.23',
            symbol: 'ش',
            symbolFirst: false,
        });
    });

    it('reads a compact figure of trillions with its trailing sign', () => {
        expect(splitFigure('41.58T Rp')).toEqual({
            digits: '41.58T',
            symbol: 'Rp',
            symbolFirst: false,
        });
        expect(splitFigure('₫41.58T')).toEqual({
            digits: '41.58T',
            symbol: '₫',
            symbolFirst: true,
        });
    });

    it('gives a minus ahead of a leading sign back to the digits', () => {
        expect(splitFigure('-€1.23')).toEqual({
            digits: '-1.23',
            symbol: '€',
            symbolFirst: true,
        });
        expect(splitFigure('-1.23 kr')).toEqual({
            digits: '-1.23',
            symbol: 'kr',
            symbolFirst: false,
        });
    });

    it('leaves a bare number or a dash whole', () => {
        expect(splitFigure('35.2')).toEqual({ digits: '35.2', symbol: null, symbolFirst: false });
        expect(splitFigure('—')).toEqual({ digits: '—', symbol: null, symbolFirst: false });
        expect(splitFigure('$')).toEqual({ digits: '$', symbol: null, symbolFirst: false });
    });
});

describe('the wallet balance split for drawing', () => {
    // Hermes has no `formatToParts`: a split leaning on it would leave the sign glued inside
    // the digits, at the figure's full size, where no style can reach it.
    const formatToParts = Intl.NumberFormat.prototype.formatToParts;
    beforeEach(() => {
        delete (Intl.NumberFormat.prototype as Partial<Intl.NumberFormat>).formatToParts;
    });
    afterEach(() => {
        Intl.NumberFormat.prototype.formatToParts = formatToParts;
    });

    it('keeps the sign apart from the digits without the runtime’s parts', () => {
        const rate = { n: 400n, d: 1n };
        expect(balancePartsFromRao(12_345_678_900_000n, rate, true, USD_META)).toEqual({
            digits: '4,938,271.56',
            symbol: '$',
            symbolFirst: true,
        });
        expect(balancePartsFromRao(12_345_678_900_000n, rate, false, USD_META)).toEqual({
            digits: '12,345.6789',
            symbol: 'τ',
            symbolFirst: false,
        });
        expect(splitBalanceAmount(4800, true, USD_META)).toEqual({
            digits: '4,800.00',
            symbol: '$',
            symbolFirst: true,
        });
    });

    it('states the split figure back as one string the way it is written', () => {
        expect(formatBalanceParts({ digits: '4,800.00', symbol: '$', symbolFirst: true })).toBe(
            '$4,800.00'
        );
        expect(formatBalanceParts({ digits: '12.0000', symbol: 'τ', symbolFirst: false })).toBe(
            '12.0000 τ'
        );
        expect(formatBalanceParts(null)).toBe('—');
    });
});
