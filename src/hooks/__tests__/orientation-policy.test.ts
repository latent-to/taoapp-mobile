import { ReactHookHarness } from '@/src/lib/__tests__/react-hook-harness';

let mockHarness: ReactHookHarness<unknown>;
let mockWindow = { width: 402, height: 874, fontScale: 1 };
const mockLock = jest.fn(() => Promise.resolve());
const mockUnlock = jest.fn(() => Promise.resolve());

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (value: unknown) => mockHarness.useState(value),
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) =>
        mockHarness.useEffect(effect, deps),
    useSyncExternalStore: (
        subscribe: (listener: () => void) => () => void,
        snapshot: () => unknown
    ) => mockHarness.useSyncExternalStore(subscribe, snapshot),
}));
jest.mock('react-native', () => ({ useWindowDimensions: () => mockWindow }));
jest.mock('expo-screen-orientation', () => ({
    OrientationLock: { PORTRAIT_UP: 'portrait-up' },
    lockAsync: (...args: unknown[]) => mockLock(...(args as [])),
    unlockAsync: () => mockUnlock(),
}));

import { useOrientationPolicy } from '@/src/hooks/useOrientationPolicy';
import { useWantsRotation } from '@/src/hooks/useWindowLayout';

const lastCall = () => {
    const lock = mockLock.mock.invocationCallOrder.at(-1) ?? 0;
    const unlock = mockUnlock.mock.invocationCallOrder.at(-1) ?? 0;
    return lock > unlock ? 'lock' : 'unlock';
};

describe('one owner of the orientation lock', () => {
    let wantsRotation = false;
    beforeEach(() => {
        mockWindow = { width: 402, height: 874, fontScale: 1 };
        wantsRotation = false;
        mockLock.mockClear();
        mockUnlock.mockClear();
        mockHarness = new ReactHookHarness();
        mockHarness.render(() => {
            useOrientationPolicy();
            useWantsRotation(wantsRotation);
        });
    });
    afterEach(() => mockHarness.unmount());

    it('locks portrait on a phone', async () => {
        await mockHarness.flush();
        expect(lastCall()).toBe('lock');
        expect(mockLock).toHaveBeenCalledWith('portrait-up');
    });

    it('frees an unfolded foldable, and locks again on the cover screen', async () => {
        mockWindow = { width: 852, height: 883, fontScale: 1 };
        mockHarness.render();
        await mockHarness.flush();
        expect(lastCall()).toBe('unlock');
        mockWindow = { width: 443, height: 994, fontScale: 1 };
        mockHarness.render();
        await mockHarness.flush();
        expect(lastCall()).toBe('lock');
    });

    it('lets a phone turn while a screen asks, and locks when it stops asking', async () => {
        wantsRotation = true;
        mockHarness.render();
        await mockHarness.flush();
        expect(lastCall()).toBe('unlock');
        wantsRotation = false;
        mockHarness.render();
        await mockHarness.flush();
        expect(lastCall()).toBe('lock');
    });
});
