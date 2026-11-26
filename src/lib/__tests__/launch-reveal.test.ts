import { appScale, LAUNCH_TIMELINE_MS } from '../welcome/launch-timeline';
import { hasLaunchRevealEnded, markLaunchRevealDone } from '../launch-reveal';

describe('the launch reveal', () => {
    it('is pending until it is done, and done for the rest of the session', () => {
        expect(hasLaunchRevealEnded()).toBe(false);
        markLaunchRevealDone();
        expect(hasLaunchRevealEnded()).toBe(true);
        markLaunchRevealDone();
        expect(hasLaunchRevealEnded()).toBe(true);
    });
});

/** Every shared value the reveal makes at load; the first is the app root's scale. */
const mockMutables: { value: number }[] = [];
jest.mock('react-native-reanimated', () => ({
    __esModule: true,
    default: { View: 'Animated' },
    Easing: { bezier: () => 'curve', out: () => 'curve', inOut: () => 'curve', cubic: 'cubic' },
    ReduceMotion: { Never: 'never' },
    interpolateColor: () => 'colour',
    makeMutable: (value: number) => {
        const mutable = { value };
        mockMutables.push(mutable);
        return mutable;
    },
    // The updater itself: what the root publishes on each frame is what it returns.
    useAnimatedStyle: (updater: () => unknown) => updater,
    useAnimatedReaction: () => undefined,
    useDerivedValue: (derive: () => unknown) => ({ value: derive() }),
    useReducedMotion: () => false,
    useSharedValue: (value: unknown) => ({ value }),
    withTiming: (value: unknown) => value,
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: () => undefined }));
jest.mock('@shopify/react-native-skia', () => ({
    BlurMask: 'BlurMask',
    Canvas: 'Canvas',
    FillType: {},
    Path: 'Path',
    usePathValue: () => null,
}));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    View: 'View',
    useWindowDimensions: () => ({ width: 390, height: 844 }),
}));
jest.mock('@/src/contexts/AppLockContext', () => ({ useAppLock: () => ({}) }));
jest.mock('@/src/lib/app-lock', () => ({ isAppLockCovered: () => false }));
jest.mock('@/src/components/welcome/LaunchNetwork', () => ({
    LaunchNetwork: 'LaunchNetwork',
    useLaunchNetwork: () => null,
}));
jest.mock('@/src/theme', () => ({ cinematicColors: {} }));

const { useLaunchAppScaleStyle } =
    require('@/src/components/LaunchReveal') as typeof import('@/src/components/LaunchReveal');

/** The app root's scale and the style updater the root draws with, as the app runs them. */
function rootStyleUpdater(): {
    scale: { value: number };
    update: () => { transform?: { scale: number }[] };
} {
    const scale = mockMutables[0];
    scale.value = 1;
    return { scale, update: useLaunchAppScaleStyle() as unknown as () => any };
}

describe('launch root transform reset', () => {
    it('publishes identity even when the reveal is skipped', () => {
        expect(rootStyleUpdater().update()).toEqual({ transform: [{ scale: 1 }] });
    });

    it.each([
        ['full reveal', [0, 720, 900, 1099, LAUNCH_TIMELINE_MS.end]],
        ['skipped frames', [0, 1000, LAUNCH_TIMELINE_MS.end]],
        ['early finish', [0]],
    ] as const)('replaces a retained 107%% transform after %s', (_name, frames) => {
        const { scale, update } = rootStyleUpdater();
        // Native properties are patches; omitting transform does not remove its old value.
        let retained = { transform: [{ scale: 1.07 }] };
        for (const time of frames) {
            scale.value = appScale(time);
            expect(update().transform?.[0].scale).toBe(scale.value);
            retained = { ...retained, ...update() };
        }
        scale.value = 1;
        retained = { ...retained, ...update() };
        expect(retained.transform).toEqual([{ scale: 1 }]);
        // A subsequent update must also publish identity, rather than omit transform.
        retained = { ...retained, ...update() };
        expect(retained.transform).toEqual([{ scale: 1 }]);
    });
});
