import {
    decodeThemePreference,
    getNextThemePreference,
    resolveThemePreference,
    selectStoredThemePreference,
} from '../theme-preference';

describe('Theme preference', () => {
    it.each(['system', 'light', 'dark'] as const)('accepts %s', value => {
        expect(decodeThemePreference(value)).toBe(value);
    });

    it('defaults missing or invalid values to Dark', () => {
        expect(decodeThemePreference(null)).toBe('dark');
        expect(decodeThemePreference('other')).toBe('dark');
    });

    it('cycles System to Dark to Light and back to System', () => {
        expect(getNextThemePreference('system')).toBe('dark');
        expect(getNextThemePreference('dark')).toBe('light');
        expect(getNextThemePreference('light')).toBe('system');
    });

    it('uses app_theme as the single source and migrates the legacy Lite value once', () => {
        expect(selectStoredThemePreference('dark', 'light')).toEqual({
            preference: 'dark',
            shouldMigrateLegacy: false,
        });
        expect(selectStoredThemePreference(null, 'light')).toEqual({
            preference: 'light',
            shouldMigrateLegacy: true,
        });
        expect(selectStoredThemePreference(null, null)).toEqual({
            preference: 'dark',
            shouldMigrateLegacy: false,
        });
    });

    it('resolves explicit themes independently from the OS', () => {
        expect(resolveThemePreference('light', 'dark')).toBe('light');
        expect(resolveThemePreference('dark', 'light')).toBe('dark');
    });

    it('resolves System and falls back to Dark when the OS is unknown', () => {
        expect(resolveThemePreference('system', 'light')).toBe('light');
        expect(resolveThemePreference('system', 'dark')).toBe('dark');
        expect(resolveThemePreference('system', null)).toBe('dark');
    });
});
