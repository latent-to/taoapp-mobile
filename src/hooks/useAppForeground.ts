import { useEffect, useRef } from 'react';
import { AppState, AppStateStatus } from 'react-native';

const DEFAULT_MIN_BACKGROUND_MS = 300_000;

/**
 * Calls `callback` when the app returns to the foreground after being
 * backgrounded for at least `minBackgroundMs` (default 60 s).
 */
export function useAppForeground(
    callback: () => void,
    minBackgroundMs = DEFAULT_MIN_BACKGROUND_MS
) {
    const lastBackgroundedAt = useRef<number>(0);
    const callbackRef = useRef(callback);
    callbackRef.current = callback;

    useEffect(() => {
        const handleChange = (nextState: AppStateStatus) => {
            if (
                nextState === 'active' &&
                Date.now() - lastBackgroundedAt.current >= minBackgroundMs
            ) {
                callbackRef.current();
            }
            if (nextState === 'background' || nextState === 'inactive') {
                lastBackgroundedAt.current = Date.now();
            }
        };

        const subscription = AppState.addEventListener('change', handleChange);
        return () => subscription.remove();
    }, [minBackgroundMs]);
}
