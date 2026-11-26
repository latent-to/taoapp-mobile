export type WelcomeDestination = 'app' | 'accounts';
export type WelcomeEntry = 'welcome' | undefined;

/**
 * Whether `EXPO_PUBLIC_FORCE_WELCOME_IN_DEV` opens Welcome on every launch: in any build —
 * a local Release one too — except a production build, where it never does.
 */
export function isForcedWelcomeEnabled(value: string | undefined, isProduction: boolean): boolean {
    return !isProduction && value === 'true';
}

/**
 * The device's accounts outrank the stored marker: Welcome exists to bring
 * someone to their first account, so a device that already holds one never
 * shows it — even when the flow that created the account was abandoned
 * before the screen that writes 'completed' (quit from the seed screen, a
 * crash, a refused write). The caller persists the healed value.
 */
export function resolveWelcomePreference(
    stored: 'unseen' | 'completed',
    hasAccounts: boolean
): 'unseen' | 'completed' {
    return hasAccounts ? 'completed' : stored;
}

export function createForcedWelcomeSession() {
    let consumed = false;

    return {
        consume(enabled: boolean): boolean {
            if (!enabled || consumed) return false;
            consumed = true;
            return true;
        },
    };
}

export function getWelcomeResetRoutes(
    destination: WelcomeDestination
): Array<{ name: 'Main' } | { name: 'StartOptions' }> {
    return destination === 'accounts'
        ? [{ name: 'Main' }, { name: 'StartOptions' }]
        : [{ name: 'Main' }];
}

export function getWalletSetupCompletionTarget(entry: WelcomeEntry): 'Main' | null {
    return entry === 'welcome' ? 'Main' : null;
}
