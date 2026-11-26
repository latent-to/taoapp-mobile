export const THEME_STORAGE_KEY = 'app_theme';
export const LEGACY_LITE_THEME_STORAGE_KEY = 'lite_theme';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export function isThemePreference(value: unknown): value is ThemePreference {
    return value === 'light' || value === 'dark' || value === 'system';
}

export function decodeThemePreference(value: unknown): ThemePreference {
    return isThemePreference(value) ? value : 'dark';
}

export function getNextThemePreference(preference: ThemePreference): ThemePreference {
    if (preference === 'system') return 'dark';
    if (preference === 'dark') return 'light';
    return 'system';
}

export function selectStoredThemePreference(
    savedTheme: unknown,
    legacyLiteTheme: unknown
): { preference: ThemePreference; shouldMigrateLegacy: boolean } {
    if (isThemePreference(savedTheme)) {
        return { preference: savedTheme, shouldMigrateLegacy: false };
    }
    if (isThemePreference(legacyLiteTheme)) {
        return { preference: legacyLiteTheme, shouldMigrateLegacy: true };
    }
    return { preference: 'dark', shouldMigrateLegacy: false };
}

export function resolveThemePreference(
    preference: ThemePreference,
    systemScheme: 'light' | 'dark' | 'unspecified' | null | undefined
): ResolvedTheme {
    if (preference === 'light' || preference === 'dark') {
        return preference;
    }
    return systemScheme === 'light' ? 'light' : 'dark';
}
