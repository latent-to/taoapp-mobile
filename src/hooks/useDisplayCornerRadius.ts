/**
 * The display's own corner radius, where the platform tells it: Android reports it
 * (`Display.getRoundedCorner`, through modules/android-shell) — 0 on a phone with
 * square corners, the exact curve on a rounded one. iOS has no public way to ask, and a
 * build without the module cannot ask either: null, and each caller keeps its own
 * estimate. Read once per display: a foldable that moves to its other screen changes the
 * window's size, and the radius is asked again.
 */
import { useEffect, useState } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { optionalNativeModule } from '@/src/lib/native-module';

interface AndroidShellCorners {
    getDisplayCornerRadius(): Promise<number | null>;
}

// Per display, keyed by its size either way round: turning the phone asks nothing new.
const known = new Map<string, number>();
const asking = new Map<string, Promise<number | null>>();

function ask(display: string): Promise<number | null> {
    if (Platform.OS !== 'android') return Promise.resolve(null);
    const native = optionalNativeModule<AndroidShellCorners>('AndroidShell');
    if (native === null) return Promise.resolve(null);
    let answer = asking.get(display);
    if (answer === undefined) {
        answer = native
            .getDisplayCornerRadius()
            .catch(() => null)
            .then(radius => {
                // Not answered: asked again next time.
                if (radius === null) asking.delete(display);
                else known.set(display, radius);
                return radius;
            });
        asking.set(display, answer);
    }
    return answer;
}

/** The radius in points, or null where the platform does not say. */
export function useDisplayCornerRadius(): number | null {
    const { width, height } = useWindowDimensions();
    const display = `${Math.min(width, height)}x${Math.max(width, height)}`;
    const [answer, setAnswer] = useState(() => ({ display, radius: known.get(display) ?? null }));
    // What any caller already learned about this display comes first.
    const radius = known.get(display) ?? (answer.display === display ? answer.radius : null);
    useEffect(() => {
        if (radius !== null) return;
        let live = true;
        void ask(display).then(value => {
            if (live && value !== null) setAnswer({ display, radius: value });
        });
        return () => {
            live = false;
        };
    }, [display, radius]);
    return radius;
}
