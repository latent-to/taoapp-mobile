import { matchesQuery, normalizeForMatch } from '@/src/lib/text-search';

describe('matchesQuery', () => {
    it('finds a part of a name or an address, in any case', () => {
        expect(matchesQuery('tao', 'TAO.app', '5Hx…')).toBe(true);
        expect(matchesQuery('5HIF', 'Validator', '5HiFDVNX4ivC')).toBe(true);
        expect(matchesQuery('  app ', 'TAO.app')).toBe(true);
    });

    it('finds everything for a blank query and nothing a field does not hold', () => {
        expect(matchesQuery('', 'anything')).toBe(true);
        expect(matchesQuery('   ')).toBe(true);
        expect(matchesQuery('zzz', 'TAO.app', '5Hx')).toBe(false);
    });

    it('skips a field that is missing', () => {
        expect(matchesQuery('5hx', undefined, null, '5Hx')).toBe(true);
        expect(matchesQuery('name', undefined)).toBe(false);
    });
});

describe('normalizeForMatch', () => {
    it('folds case and marks and collapses whitespace, the same for both sides', () => {
        expect(normalizeForMatch('  Polish   Złoty ')).toBe('polish zloty');
        expect(normalizeForMatch('Río')).toBe(normalizeForMatch('RIO'));
    });

    it('leaves Greek whole: a τ-spelled name never becomes "t"', () => {
        expect(normalizeForMatch('τ')).toBe('τ');
        expect(normalizeForMatch('Alpha α')).toBe('alpha α');
    });
});
