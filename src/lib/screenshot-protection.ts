/**
 * Keeps screens that show a secret out of captured images.
 *
 * Android sets FLAG_SECURE: screenshots, screen recording and the app-switcher
 * thumbnail black out in one move. iOS reparents the window under a secure
 * layer, so a screenshot or recording of the protected screen comes out blank.
 *
 * The preference lives in a shared store: the Settings door, the Security
 * screen and every protected screen render the same truth in the same frame.
 * On by default; the toggle exists for the person who consciously wants to
 * capture their own phrase.
 */
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { optionalNativeModule } from '@/src/lib/native-module';
import { createPreferenceStore, usePreference } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

const PREFERENCE_KEY = 'screenshot_protection_v1';

export const screenshotProtectionStore = createPreferenceStore<boolean>({
    read: async () => {
        const stored = await getData<boolean>(PREFERENCE_KEY);
        return stored === null ? null : stored !== false;
    },
    write: enabled => storeData(PREFERENCE_KEY, enabled),
    fallback: true,
});

/** Live preference for rendering — door, screen and protection hook all share it. */
export function useScreenshotProtectionPreference(): boolean {
    return usePreference(screenshotProtectionStore);
}

function loadScreenCaptureModule(): typeof import('expo-screen-capture') | null {
    if (!optionalNativeModule('ExpoScreenCapture')) return null;
    try {
        return require('expo-screen-capture') as typeof import('expo-screen-capture');
    } catch {
        return null;
    }
}

/**
 * One manager, one native protection. The iOS implementation reparents the
 * window's layer into a secure UITextField, and a secure field HIDES its
 * content the moment the app resigns active (a Face ID sheet is enough) —
 * and never shows it again on its own. While at least one protected screen
 * is mounted the protection never drops to zero, so without intervention the
 * window would stay hidden forever: the all-black app after the ceremony's
 * Face ID. The manager counts mounts itself and, on every return to active
 * while protected, re-applies the protection (allow → prevent), which puts
 * the window back under a fresh, visible secure layer. Calls are chained so
 * a re-apply can never interleave with a mount or unmount's own call.
 */
let protectedCount = 0;
let callChain: Promise<void> = Promise.resolve();
let appStateSubscription: { remove(): void } | null = null;
// Set while protected and the app resigns active: only then has iOS hidden
// the secure layer's content, and only then is the (briefly capturable)
// allow→prevent re-apply worth its cost.
let hiddenByResignActive = false;
const PROTECTION_KEY = 'taoapp-secret';

function chain(step: () => Promise<unknown>): void {
    callChain = callChain.then(step, step).then(
        () => undefined,
        () => undefined
    );
}

function acquireScreenshotProtection(): void {
    protectedCount += 1;
    if (protectedCount > 1) return;
    const screenCapture = loadScreenCaptureModule();
    if (!screenCapture) return;
    chain(() => screenCapture.preventScreenCaptureAsync(PROTECTION_KEY));
    if (Platform.OS !== 'ios' || appStateSubscription) return;
    appStateSubscription = AppState.addEventListener('change', next => {
        if (next !== 'active') {
            if (protectedCount > 0) hiddenByResignActive = true;
            return;
        }
        if (protectedCount === 0 || !hiddenByResignActive) return;
        hiddenByResignActive = false;
        chain(async () => {
            await screenCapture.allowScreenCaptureAsync(PROTECTION_KEY);
            await screenCapture.preventScreenCaptureAsync(PROTECTION_KEY);
        });
    });
}

function releaseScreenshotProtection(): void {
    if (protectedCount === 0) {
        if (__DEV__) console.warn('[screenshot-protection] unbalanced release ignored');
        return;
    }
    protectedCount -= 1;
    if (protectedCount > 0) return;
    hiddenByResignActive = false;
    appStateSubscription?.remove();
    appStateSubscription = null;
    const screenCapture = loadScreenCaptureModule();
    if (!screenCapture) return;
    chain(() => screenCapture.allowScreenCaptureAsync(PROTECTION_KEY));
}

/**
 * Mount on any screen that renders a secret. Applies the protection for the
 * screen's lifetime, following the live preference.
 */
export function useScreenshotProtection(): void {
    const enabled = useScreenshotProtectionPreference();
    useScreenshotProtectionTag(enabled);
}

/**
 * Unconditional variant for PIN surfaces: the pad must never be recordable,
 * whatever the person chose for their seed-phrase screens — the preference
 * exists so one can capture one's own phrase, not one's own PIN entry.
 */
export function useAlwaysOnScreenshotProtection(active: boolean): void {
    useScreenshotProtectionTag(active);
}

function useScreenshotProtectionTag(enabled: boolean): void {
    useEffect(() => {
        if (!enabled) return;
        acquireScreenshotProtection();
        return () => releaseScreenshotProtection();
    }, [enabled]);
}
