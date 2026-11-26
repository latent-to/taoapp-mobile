/**
 * How a tab switch moves (`tab-motion.ts`), read through a progress that hands back the curves
 * it is asked for: the tab further right is on top and fades, the one underneath stays opaque,
 * and the fade takes only the first stretch of the movement, arriving or leaving.
 */
jest.mock('react-native', () => ({
    Easing: { bezier: () => 'curve', linear: 'linear' },
    I18nManager: { isRTL: false },
    StyleSheet: { create: (styles: unknown) => styles },
    View: 'View',
}));
jest.mock('@react-navigation/native', () => ({ useNavigationState: () => undefined }));

import { TAB_HIDE_DELAY_MS } from '../TabActivity';
import { TAB_MOTION, tabSceneMotion } from '../tab-motion';

type Curve = { inputRange: number[]; outputRange: number[] };

function sceneOf(
    width: number,
    reduceMotion: boolean,
    rtl = false,
    role: 'arriving' | 'leaving' = 'arriving'
) {
    const motion = tabSceneMotion(width, reduceMotion, rtl);
    const progress = { interpolate: (curve: Curve) => curve };
    const { sceneStyle } = motion[role]({
        current: { progress: progress as never },
    }) as unknown as { sceneStyle: { opacity: Curve; transform?: { translateX: Curve }[] } };
    return { motion, sceneStyle };
}

/** A curve read at one point, as Animated interpolates it (linear between the stops). */
function at(curve: Curve, x: number): number {
    const { inputRange: xs, outputRange: ys } = curve;
    for (let i = 1; i < xs.length; i++) {
        if (x <= xs[i])
            return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
    }
    return ys[ys.length - 1];
}

it.each(['arriving', 'leaving'] as const)(
    'fades only the tab on top, the one to the right, when %s',
    role => {
        const { opacity } = sceneOf(400, false, false, role).sceneStyle;
        // Underneath (left of focus): whole all the way, to its very end — a movement a heavy
        // tab swallows lands at its end at once, and the tab underneath must still be there.
        expect([-1, -0.5, 0].map(x => at(opacity, x))).toEqual([1, 1, 1]);
        // On top: whole in focus, gone at the far end.
        expect(at(opacity, 0)).toBe(1);
        expect(at(opacity, 1)).toBe(0);
    }
);

it('lets the two pages overlap only over the first stretch of the movement', () => {
    // Arriving from the far end (progress 1 to 0), the tab on top is whole once it has come
    // `fadeSpan` of its way; leaving (0 to 1), it is gone by the same moment.
    const arriving = sceneOf(400, false, false, 'arriving').sceneStyle.opacity;
    const leaving = sceneOf(400, false, false, 'leaving').sceneStyle.opacity;
    expect(at(arriving, 1 - TAB_MOTION.fadeSpan)).toBe(1);
    expect(at(leaving, TAB_MOTION.fadeSpan)).toBe(0);
    expect(TAB_MOTION.fadeSpan).toBeLessThanOrEqual(0.25);
});

it('slides the tab on top by the shift and the one underneath half as far', () => {
    const [{ translateX }] = sceneOf(400, false).sceneStyle.transform!;
    expect(at(translateX, 1)).toBe(400 * TAB_MOTION.shift);
    expect(at(translateX, -1)).toBe(-400 * TAB_MOTION.shift * TAB_MOTION.drift);
    expect(at(translateX, 0)).toBe(0);
});

it('mirrors the slide in a right-to-left layout, where a later tab lies to the left', () => {
    const [{ translateX }] = sceneOf(400, false, true).sceneStyle.transform!;
    expect(at(translateX, 1)).toBe(-400 * TAB_MOTION.shift);
    expect(at(translateX, -1)).toBe(400 * TAB_MOTION.shift * TAB_MOTION.drift);
});

it('only fades under Reduce Motion, faster', () => {
    const { motion, sceneStyle } = sceneOf(400, true);
    expect(sceneStyle.transform).toBeUndefined();
    expect(at(sceneStyle.opacity, 1)).toBe(0);
    expect(motion.transitionSpec).toMatchObject({
        config: { duration: TAB_MOTION.reducedDuration },
    });
});

it('ends before the tab left is paused, so it is drawn until it is gone', () => {
    // A left tab keeps rendering for TAB_HIDE_DELAY_MS (`TabActivity`); hidden mid-switch, the
    // page sliding away would vanish under the one arriving.
    expect(TAB_MOTION.duration).toBeLessThan(TAB_HIDE_DELAY_MS);
    expect(TAB_MOTION.reducedDuration).toBeLessThan(TAB_HIDE_DELAY_MS);
});
