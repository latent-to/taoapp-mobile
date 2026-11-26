/**
 * The clipboard side of a secret: the auto-clear setting refuses values the
 * options list does not know; a copy is natively marked when the module is
 * there, plain only when the binary predates it, and refused — never
 * downgraded — when the module is there but fails.
 */
const mockGetData = jest.fn<Promise<unknown>, [string]>();
const mockStoreData = jest.fn(async (_key: string, _value: unknown) => {});
const mockOptionalNativeModule = jest.fn<unknown, [string]>();
const mockSetStringAsync = jest.fn(async (_text: string) => true);

jest.mock('@/src/lib/storage', () => ({
    getData: (key: string) => mockGetData(key),
    storeData: (key: string, value: unknown) => mockStoreData(key, value),
}));
jest.mock('@/src/lib/native-module', () => ({
    optionalNativeModule: (name: string) => mockOptionalNativeModule(name),
}));
jest.mock('expo-clipboard', () => ({
    setStringAsync: (text: string) => mockSetStringAsync(text),
}));

// The store caches its one disk read, so every case gets a fresh module copy.
function loadLib() {
    let lib!: typeof import('../secret-clipboard');
    jest.isolateModules(() => {
        lib = require('../secret-clipboard');
    });
    return lib;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockSetStringAsync.mockReset();
    mockSetStringAsync.mockResolvedValue(true);
    mockGetData.mockResolvedValue(null);
    mockOptionalNativeModule.mockReturnValue(null);
});

describe('clipboard auto-clear setting', () => {
    it('loads a stored duration the options list knows', async () => {
        mockGetData.mockResolvedValue(60);
        const lib = loadLib();
        await expect(lib.clipboardAutoClearStore.load()).resolves.toBe(60);
    });

    it('saves a chosen duration under its own key', async () => {
        const lib = loadLib();
        await expect(lib.clipboardAutoClearStore.set(60)).resolves.toBe(true);
        expect(mockStoreData).toHaveBeenCalledWith('clipboard_autoclear_v1', 60);
    });

    it('refuses a stored value the options list does not know', async () => {
        // A number written by a version with different options must not
        // become a duration this version never offered.
        mockGetData.mockResolvedValue(42);
        const lib = loadLib();
        await expect(lib.clipboardAutoClearStore.load()).resolves.toBe(300);
    });
});

describe('copying a secret', () => {
    it('hands the native module the secret and the auto-clear duration', async () => {
        mockGetData.mockResolvedValue(60);
        const setSensitiveString = jest.fn();
        mockOptionalNativeModule.mockReturnValue({ setSensitiveString });
        const lib = loadLib();

        await expect(lib.copySecretToClipboard('the secret')).resolves.toBe(true);

        expect(setSensitiveString).toHaveBeenCalledWith('the secret', 60);
        expect(mockSetStringAsync).not.toHaveBeenCalled();
    });

    it('falls back to a plain copy when the binary predates the module', async () => {
        const lib = loadLib();

        await expect(lib.copySecretToClipboard('the secret')).resolves.toBe(true);

        expect(mockSetStringAsync).toHaveBeenCalledWith('the secret');
    });

    it('refuses to downgrade to a plain copy when the native write throws', async () => {
        mockOptionalNativeModule.mockReturnValue({
            setSensitiveString: () => {
                throw new Error('native path broken');
            },
        });
        const lib = loadLib();

        await expect(lib.copySecretToClipboard('the secret')).resolves.toBe(false);

        expect(mockSetStringAsync).not.toHaveBeenCalled();
    });

    it('resolves false when the plain copy of an older binary failed', async () => {
        mockSetStringAsync.mockRejectedValue(new Error('clipboard unavailable'));
        const lib = loadLib();

        await expect(lib.copySecretToClipboard('the secret')).resolves.toBe(false);
    });

    it('never reads the auto-clear setting on Android, which has no expiry', async () => {
        const setSensitiveString = jest.fn();
        mockOptionalNativeModule.mockReturnValue({ setSensitiveString });
        let lib!: typeof import('../secret-clipboard');
        try {
            jest.isolateModules(() => {
                jest.doMock('react-native', () => ({
                    ...jest.requireActual('../__mocks__/react-native'),
                    Platform: { OS: 'android' },
                }));
                lib = require('../secret-clipboard');
            });

            await expect(lib.copySecretToClipboard('the secret')).resolves.toBe(true);

            expect(setSensitiveString).toHaveBeenCalledWith('the secret', 0);
            expect(mockGetData).not.toHaveBeenCalled();
        } finally {
            // Never leak the Android platform into the next isolated case.
            jest.dontMock('react-native');
        }
    });

    it('still copies on iOS when the auto-clear setting cannot be read', async () => {
        mockGetData.mockRejectedValue(new Error('storage unavailable'));
        const setSensitiveString = jest.fn();
        mockOptionalNativeModule.mockReturnValue({ setSensitiveString });
        const lib = loadLib();

        await expect(lib.copySecretToClipboard('the secret')).resolves.toBe(true);
        expect(setSensitiveString).toHaveBeenCalledWith('the secret', 300);
    });
});

describe('the warning after a copy', () => {
    it('offers a clear that empties the clipboard, and cannot be dismissed silently', () => {
        // The lib and its Alert must come from one module registry.
        let lib!: typeof import('../secret-clipboard');
        let Alert!: { alert: jest.Mock };
        jest.isolateModules(() => {
            lib = require('../secret-clipboard');
            ({ Alert } = require('react-native'));
        });

        lib.showSecretClipboardWarning('phrase');

        const [title, , buttons, options] = Alert.alert.mock.calls[0];
        expect(title).toBe('Clear your clipboard');
        expect(options).toEqual({ cancelable: false });
        buttons.find((button: { text: string }) => button.text === 'Clear now').onPress();
        expect(mockSetStringAsync).toHaveBeenCalledWith('');
    });
});
