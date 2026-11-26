import { decodeAppMode, getAppModeChangeAction } from '../app-mode';

describe('decodeAppMode', () => {
    it.each(['lite', 'pro'] as const)('accepts %s', value => {
        expect(decodeAppMode(value)).toBe(value);
    });

    it.each([null, undefined, '', 'other', 1, {}])('defaults invalid %p to Lite', value => {
        expect(decodeAppMode(value)).toBe('lite');
    });
});

describe('app mode pending authority', () => {
    it('keeps same current or pending mode a no-op and rejects competing writes', () => {
        expect(getAppModeChangeAction('lite', null, 'lite')).toBe('noop');
        expect(getAppModeChangeAction('lite', 'pro', 'pro')).toBe('noop');
        expect(getAppModeChangeAction('lite', 'pro', 'lite')).toBe('noop');
    });
});
