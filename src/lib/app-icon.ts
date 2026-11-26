/**
 * The home-screen icon, switched the way each platform needs.
 *
 * iOS: expo-alternate-app-icons, Apple's own `setAlternateIconName` (the system says the
 * icon changed; the app stays). Android: modules/android-shell, which toggles launcher
 * aliases that never root a task of the app — Android closes the task of any component
 * turned off, and the library's switch turns off the running activity itself. A binary
 * built before that module reads as no switching.
 */
import { Platform } from 'react-native';
import {
    getAppIconName,
    setAlternateAppIcon,
    supportsAlternateIcons,
} from 'expo-alternate-app-icons';
import { optionalNativeModule } from '@/src/lib/native-module';

interface AndroidAppIconModule {
    getIconName(): string | null;
    setIconName(name: string | null): Promise<void>;
}

export interface AppIconSwitch {
    /** The alternate icon in use, or null for the default one. */
    current(): string | null;
    set(name: string | null): Promise<void>;
}

function androidSwitch(): AppIconSwitch | null {
    const native = optionalNativeModule<AndroidAppIconModule>('AndroidShell');
    if (native === null) return null;
    return {
        current: () => native.getIconName(),
        set: name => native.setIconName(name),
    };
}

function iosSwitch(): AppIconSwitch | null {
    if (!supportsAlternateIcons) return null;
    return {
        current: () => getAppIconName(),
        set: async name => {
            await setAlternateAppIcon(name);
        },
    };
}

/** How this platform switches the icon; null where it cannot. */
export function appIconSwitch(): AppIconSwitch | null {
    if (Platform.OS === 'android') return androidSwitch();
    if (Platform.OS === 'ios') return iosSwitch();
    return null;
}
