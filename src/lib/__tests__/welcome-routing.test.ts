import {
    createForcedWelcomeSession,
    getWalletSetupCompletionTarget,
    getWelcomeResetRoutes,
    resolveWelcomePreference,
    isForcedWelcomeEnabled,
} from '../welcome-routing';

describe('Welcome routing', () => {
    it('enters the selected app shell without creating a parallel flow', () => {
        expect(getWelcomeResetRoutes('app')).toEqual([{ name: 'Main' }]);
    });

    it('opens the AddAccount route above the app shell for wallet setup', () => {
        expect(getWelcomeResetRoutes('accounts')).toEqual([
            { name: 'Main' },
            { name: 'StartOptions' },
        ]);
    });

    it('returns a completed welcome wallet setup to the existing app shell', () => {
        expect(getWalletSetupCompletionTarget('welcome')).toBe('Main');
    });

    it('preserves the existing completion behavior outside welcome', () => {
        expect(getWalletSetupCompletionTarget(undefined)).toBeNull();
    });

    it('is deterministic for repeated exits', () => {
        expect(getWelcomeResetRoutes('accounts')).toEqual(getWelcomeResetRoutes('accounts'));
    });

    it('forces Welcome once per app session, not again after an app-mode remount', () => {
        const session = createForcedWelcomeSession();

        expect(session.consume(true)).toBe(true);
        expect(session.consume(true)).toBe(false);
        expect(session.consume(false)).toBe(false);
    });

    it('forces Welcome on an explicit flag in any build but a production one', () => {
        expect(isForcedWelcomeEnabled('true', false)).toBe(true);
        expect(isForcedWelcomeEnabled('false', false)).toBe(false);
        expect(isForcedWelcomeEnabled(undefined, false)).toBe(false);
        expect(isForcedWelcomeEnabled('true', true)).toBe(false);
    });

    it('never shows Welcome over a device that already holds accounts', () => {
        expect(resolveWelcomePreference('unseen', true)).toBe('completed');
        expect(resolveWelcomePreference('completed', true)).toBe('completed');
        expect(resolveWelcomePreference('unseen', false)).toBe('unseen');
        expect(resolveWelcomePreference('completed', false)).toBe('completed');
    });
});
