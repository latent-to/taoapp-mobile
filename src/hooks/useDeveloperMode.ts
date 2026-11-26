import { useCallback, useEffect } from 'react';
import { appIconSwitch } from '@/src/lib/app-icon';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useDeveloperNetworkSwitch } from '@/src/contexts/DeveloperNetworkSwitchContext';
import {
    developerModeStore,
    resolveDeveloperMode,
    turnOffDeveloperMode,
    type DeveloperModeOffResult,
} from '@/src/lib/developer-mode';
import { onAppSurfaceReady } from '@/src/lib/app-surface-readiness';
import { usePreference, usePreferenceLoaded } from '@/src/lib/preference-store';

export interface DeveloperMode {
    readonly enabled: boolean;
    /** The disk has answered; before that `enabled` is only the fallback. */
    readonly loaded: boolean;
    /** Resolves false when the choice could not be saved. */
    enable(): Promise<boolean>;
    disable(): Promise<DeveloperModeOffResult>;
}

export function useDeveloperMode(): DeveloperMode {
    const stored = usePreference(developerModeStore);
    const loaded = usePreferenceLoaded(developerModeStore);
    const { profile } = useNetwork();
    const { selectNetwork } = useDeveloperNetworkSwitch();

    const enable = useCallback(() => developerModeStore.set(true), []);
    const disable = useCallback(
        () =>
            turnOffDeveloperMode({
                networkId: profile.id,
                selectFinney: () => selectNetwork('finney'),
                write: enabled => developerModeStore.set(enabled),
            }),
        [profile.id, selectNetwork]
    );

    return { enabled: resolveDeveloperMode(stored, profile.id), loaded, enable, disable };
}

/** The alternate icon declared for the mode in app.config.js. */
const DEVELOPER_APP_ICON = 'Dev';

/**
 * Keeps the home-screen icon in step with the mode: the DEV plate while it is on. Mounted
 * once at the root. Waits for the stored choice, so a launch never resets the icon from the
 * fallback; and asks for a change only when the icon differs, because iOS answers every
 * change with an alert of its own.
 */
export function useDeveloperModeAppIcon(): void {
    const { enabled, loaded } = useDeveloperMode();
    const stored = usePreference(developerModeStore);
    // A dev network found at launch with the mode never saved (a build before the switch
    // existed): save it on, so leaving through the network choice does not quietly turn
    // the mode off with it.
    useEffect(() => {
        if (loaded && enabled && !stored) void developerModeStore.set(true);
    }, [enabled, loaded, stored]);
    useEffect(() => {
        const icons = appIconSwitch();
        if (!loaded || icons === null) return;
        const wanted = enabled ? DEVELOPER_APP_ICON : null;
        if (icons.current() === wanted) return;
        // iOS answers the change with an alert of its own; raised before the splash is
        // gone it would land on the splash, so it waits for the app's surface, as the
        // first-run notification prompt does.
        return onAppSurfaceReady(() => {
            icons.set(wanted).catch(error => {
                console.warn('[developer-mode] app icon not changed', error);
            });
        });
    }, [enabled, loaded]);
}
