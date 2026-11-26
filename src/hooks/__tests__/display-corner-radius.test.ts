import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<number | null>;
let mockOs = 'android';
let mockNative: { getDisplayCornerRadius: jest.Mock } | null = null;
let mockWindow = { width: 412, height: 915 };

jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        __esModule: true,
        default: actual,
        useState: (initial: unknown) => mockHarness.useState(initial),
        useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
            mockHarness.useEffect(effect, deps),
    };
});
jest.mock('react-native', () => ({
    Platform: {
        get OS() {
            return mockOs;
        },
    },
    useWindowDimensions: () => mockWindow,
}));
jest.mock('@/src/lib/native-module', () => ({
    optionalNativeModule: (name: string) => (name === 'AndroidShell' ? mockNative : null),
}));

function load() {
    let hook!: typeof import('@/src/hooks/useDisplayCornerRadius').useDisplayCornerRadius;
    jest.isolateModules(() => {
        hook = require('@/src/hooks/useDisplayCornerRadius').useDisplayCornerRadius;
    });
    return hook;
}

describe('the display’s own corner radius', () => {
    beforeEach(() => {
        mockWindow = { width: 412, height: 915 };
    });
    afterEach(() => mockHarness.unmount());

    it('reads Android’s radius once per run, a square display included', async () => {
        mockOs = 'android';
        mockNative = { getDisplayCornerRadius: jest.fn(async () => 0) };
        const useDisplayCornerRadius = load();
        mockHarness = new ReactHookHarness();
        expect(mockHarness.render(() => useDisplayCornerRadius())).toBeNull();
        expect(await mockHarness.flush()).toBe(0);

        // A later screen starts from the radius already known and does not ask again.
        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        expect(mockHarness.render(() => useDisplayCornerRadius())).toBe(0);
        expect(mockNative.getDisplayCornerRadius).toHaveBeenCalledTimes(1);
    });

    it('asks again when the window was not ready to say', async () => {
        mockOs = 'android';
        const answers = [null, 18];
        mockNative = { getDisplayCornerRadius: jest.fn(async () => answers.shift() ?? null) };
        const useDisplayCornerRadius = load();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useDisplayCornerRadius());
        expect(await mockHarness.flush()).toBeNull();

        mockHarness.unmount();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useDisplayCornerRadius());
        expect(await mockHarness.flush()).toBe(18);
        expect(mockNative.getDisplayCornerRadius).toHaveBeenCalledTimes(2);
    });

    it('asks again on a foldable’s other screen, not when the phone turns', async () => {
        mockOs = 'android';
        const radii = [18, 0];
        mockNative = { getDisplayCornerRadius: jest.fn(async () => radii.shift() ?? null) };
        const useDisplayCornerRadius = load();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useDisplayCornerRadius());
        expect(await mockHarness.flush()).toBe(18);

        // Turned: the same display, the same radius, nothing asked.
        mockWindow = { width: 915, height: 412 };
        expect(mockHarness.render()).toBe(18);

        // Unfolded: another display; its own radius, not the cover screen's.
        mockWindow = { width: 841, height: 904 };
        expect(mockHarness.render()).toBeNull();
        expect(await mockHarness.flush()).toBe(0);
        expect(mockNative.getDisplayCornerRadius).toHaveBeenCalledTimes(2);
    });

    it('says nothing on iOS or on a binary without the module, so callers keep their estimate', async () => {
        mockNative = { getDisplayCornerRadius: jest.fn(async () => 18) };
        mockOs = 'ios';
        let useDisplayCornerRadius = load();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useDisplayCornerRadius());
        expect(await mockHarness.flush()).toBeNull();
        expect(mockNative.getDisplayCornerRadius).not.toHaveBeenCalled();

        mockHarness.unmount();
        mockOs = 'android';
        mockNative = null;
        useDisplayCornerRadius = load();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => useDisplayCornerRadius());
        expect(await mockHarness.flush()).toBeNull();
    });
});
