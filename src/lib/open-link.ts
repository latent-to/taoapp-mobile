import { Linking } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { ColorPalette } from '@/src/theme';

const IN_APP_HOSTS = new Set(['tao.app', 'www.tao.app', 'wallet.tao.app']);

/** Route our HTTPS pages in-app; leave final errors to the caller's existing UI. */
export async function openLink(url: string, colors: ColorPalette): Promise<void> {
    let ownPage: URL | undefined;
    try {
        const parsed = new URL(url);
        if (
            parsed.protocol === 'https:' &&
            IN_APP_HOSTS.has(parsed.hostname) &&
            !parsed.username &&
            !parsed.password
        )
            ownPage = parsed;
    } catch {
        // Keep Linking's existing handling of non-URL strings and other schemes.
    }

    if (ownPage && requireOptionalNativeModule('ExpoWebBrowser')) {
        try {
            // Only load the package after checking the installed binary.
            const WebBrowser: typeof import('expo-web-browser') = require('expo-web-browser');
            await WebBrowser.openBrowserAsync(ownPage.href, {
                controlsColor: colors.accent.primary,
                toolbarColor: colors.background.primary,
                presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
            });
            return;
        } catch {
            // Unavailable module, browser or presentation: use the system handler below.
        }
    }

    await Linking.openURL(url);
}
