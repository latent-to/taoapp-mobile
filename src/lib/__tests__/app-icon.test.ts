const mockIos = {
    supportsAlternateIcons: true,
    getAppIconName: jest.fn(() => 'Dev'),
    setAlternateAppIcon: jest.fn(async (name: string | null) => name),
};
const mockAndroid = {
    getIconName: jest.fn(() => null),
    setIconName: jest.fn(async () => undefined),
};
let mockOs = 'ios';
let mockNative: typeof mockAndroid | null = mockAndroid;

jest.mock('react-native', () => ({
    Platform: {
        get OS() {
            return mockOs;
        },
    },
}));
jest.mock('expo-alternate-app-icons', () => mockIos);
jest.mock('@/src/lib/native-module', () => ({
    optionalNativeModule: (name: string) => (name === 'AndroidShell' ? mockNative : null),
}));

const { appIconSwitch } = require('@/src/lib/app-icon') as typeof import('@/src/lib/app-icon');

describe('the icon switch per platform', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockNative = mockAndroid;
        mockIos.supportsAlternateIcons = true;
    });

    it('switches on iOS through Apple’s alternate icons, never the Android module', async () => {
        mockOs = 'ios';
        const icons = appIconSwitch();
        expect(icons?.current()).toBe('Dev');
        await icons?.set(null);
        expect(mockIos.setAlternateAppIcon).toHaveBeenCalledWith(null);
        expect(mockAndroid.setIconName).not.toHaveBeenCalled();
    });

    it('does not switch on an iOS device without alternate icons', () => {
        mockOs = 'ios';
        mockIos.supportsAlternateIcons = false;
        expect(appIconSwitch()).toBeNull();
    });

    it('switches on Android through its own module, never the library', async () => {
        mockOs = 'android';
        const icons = appIconSwitch();
        expect(icons?.current()).toBeNull();
        await icons?.set('Dev');
        expect(mockAndroid.setIconName).toHaveBeenCalledWith('Dev');
        expect(mockIos.setAlternateAppIcon).not.toHaveBeenCalled();
    });

    it('does not switch on an Android binary built before the module, nor on the web', () => {
        mockOs = 'android';
        mockNative = null;
        expect(appIconSwitch()).toBeNull();
        mockOs = 'web';
        mockNative = mockAndroid;
        expect(appIconSwitch()).toBeNull();
    });
});
