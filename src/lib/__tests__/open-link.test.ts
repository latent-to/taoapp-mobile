import { Linking } from 'react-native';
import type { ColorPalette } from '@/src/theme';
import { openLink } from '../open-link';

const mockOpenBrowser = jest.fn();
const mockNativeAvailable = jest.fn();
jest.mock('expo-modules-core', () => ({
    requireOptionalNativeModule: (...args: unknown[]) => mockNativeAvailable(...args),
}));
jest.mock('react-native', () => ({ Linking: { openURL: jest.fn() } }));

// Distinct palettes pin that the caller's current colors reach the browser unchanged.
const palettes = [
    { accent: { primary: '#b39aff' }, background: { primary: '#101014' } },
    { accent: { primary: '#6545af' }, background: { primary: '#fafafa' } },
] as ColorPalette[];

beforeEach(() => {
    jest.resetAllMocks();
    jest.resetModules();
    mockNativeAvailable.mockReturnValue({});
    jest.doMock('expo-web-browser', () => ({
        openBrowserAsync: mockOpenBrowser,
        WebBrowserPresentationStyle: { PAGE_SHEET: 'pageSheet' },
        WebBrowserResultType: { LOCKED: 'locked' },
    }));
    mockOpenBrowser.mockResolvedValue({ type: 'dismiss' });
    jest.mocked(Linking.openURL).mockResolvedValue(undefined);
});

describe.each(palettes)('with palette %j', colors => {
    it.each([
        'https://tao.app/subnets/1?active_tab=holders',
        'https://www.tao.app',
        'https://wallet.tao.app/tos',
        'https://wallet.tao.app/privacy',
        'https://TAO.APP/path#section',
    ])('opens our page in-app: %s', async url => {
        await openLink(url, colors);
        expect(mockOpenBrowser).toHaveBeenCalledWith(new URL(url).href, {
            controlsColor: colors.accent.primary,
            toolbarColor: colors.background.primary,
            presentationStyle: 'pageSheet',
        });
        expect(Linking.openURL).not.toHaveBeenCalled();
    });
});

it.each([
    'https://tao.app.evil.com',
    'https://eviltao.app',
    'http://tao.app',
    'http://www.tao.app',
    'https://other.tao.app',
    'https://tao.app@evil.com',
    'https://user@tao.app',
    'https://user:password@wallet.tao.app',
    'https://x.com/latentholdings',
    'https://discord.gg/WJuZU5jbRH',
    'https://subnet.example/about',
    'mailto:hello@tao.app',
    'discord://channel/123',
    'taoapp://wallet',
    'not a URL',
])('keeps the system handler for %s', async url => {
    await openLink(url, palettes[0]);
    expect(Linking.openURL).toHaveBeenCalledTimes(1);
    expect(Linking.openURL).toHaveBeenCalledWith(url);
    expect(mockOpenBrowser).not.toHaveBeenCalled();
});

it('falls back once when opening the in-app browser rejects', async () => {
    mockOpenBrowser.mockRejectedValue(new Error('Browser unavailable'));
    await openLink('https://tao.app', palettes[0]);
    expect(Linking.openURL).toHaveBeenCalledTimes(1);
    expect(Linking.openURL).toHaveBeenCalledWith('https://tao.app');
});

it('does not load the browser package when the native module is absent', async () => {
    mockNativeAvailable.mockReturnValue(null);
    const loaded = jest.fn();
    jest.resetModules();
    jest.doMock('expo-web-browser', () => {
        loaded();
        throw new Error('Cannot find native module ExpoWebBrowser');
    });
    try {
        const { openLink: openWithoutNativeModule } = require('../open-link');
        const { Linking: nativeLinking } = require('react-native');
        await openWithoutNativeModule('https://wallet.tao.app/tos', palettes[0]);
        expect(nativeLinking.openURL).toHaveBeenCalledWith('https://wallet.tao.app/tos');
        expect(loaded).not.toHaveBeenCalled();
    } finally {
        jest.dontMock('expo-web-browser');
        jest.resetModules();
    }
});

it.each(['locked', 'cancel', 'dismiss', 'opened'])('does not fall back after %s', async type => {
    mockOpenBrowser.mockResolvedValue({ type });
    await openLink('https://tao.app', palettes[0]);
    expect(Linking.openURL).not.toHaveBeenCalled();
});

it.each(['https://tao.app', 'https://x.com/latentholdings'])(
    'leaves final errors to the caller for %s',
    async url => {
        mockOpenBrowser.mockRejectedValue(new Error('Browser unavailable'));
        const error = new Error('System handler failed');
        jest.mocked(Linking.openURL).mockRejectedValue(error);
        await expect(openLink(url, palettes[0])).rejects.toBe(error);
        expect(Linking.openURL).toHaveBeenCalledTimes(1);
    }
);

it('passes the canonical URL to the native parser', async () => {
    const url = 'https://tao.app\\@evil.com';
    await openLink(url, palettes[0]);
    expect(mockOpenBrowser.mock.calls[0][0]).toBe(new URL(url).href);
    expect(new URL(mockOpenBrowser.mock.calls[0][0]).hostname).toBe('tao.app');
});
