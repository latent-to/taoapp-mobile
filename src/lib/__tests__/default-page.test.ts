import { decodeDefaultPage, resolveStartTab } from '../default-page';

describe('where the app opens', () => {
    it('keeps a choice made against tabs that have since been renamed', () => {
        // Both were real choices once; neither may quietly become the default.
        expect(decodeDefaultPage('Market')).toBe('Metrics');
        expect(decodeDefaultPage('Portfolio')).toBe('Wallet');
    });

    it('reads every page that can still be chosen', () => {
        expect(decodeDefaultPage('Auto')).toBe('Auto');
        expect(decodeDefaultPage('Metrics')).toBe('Metrics');
        expect(decodeDefaultPage('Subnets')).toBe('Subnets');
        expect(decodeDefaultPage('Swap')).toBe('Swap');
        expect(decodeDefaultPage('Wallet')).toBe('Wallet');
    });

    it('hands a page that is no longer a tab back to Auto', () => {
        // Savant opens from its question box now; there is no tab left to open on.
        expect(decodeDefaultPage('Savant')).toBe('Auto');
    });

    it('falls back to letting the accounts decide when the disk says nothing usable', () => {
        expect(decodeDefaultPage(null)).toBe('Auto');
        expect(decodeDefaultPage(undefined)).toBe('Auto');
        expect(decodeDefaultPage('Discover')).toBe('Auto');
        expect(decodeDefaultPage(42)).toBe('Auto');
    });

    it('opens on the wallet only when there is an account to show', () => {
        expect(resolveStartTab('Auto', true)).toBe('Wallet');
        expect(resolveStartTab('Auto', false)).toBe('Metrics');
    });

    it('never overrides a page that was chosen on purpose', () => {
        // Including the case where the choice and the rule would disagree: someone
        // who picked Metrics keeps Metrics after adding their first account.
        expect(resolveStartTab('Metrics', true)).toBe('Metrics');
        expect(resolveStartTab('Wallet', false)).toBe('Wallet');
        expect(resolveStartTab('Swap', true)).toBe('Swap');
        expect(resolveStartTab('Subnets', false)).toBe('Subnets');
    });
});
