/**
 * Whether the user asked for less motion, and whether a screen reader is on — read live.
 * Reanimated's `useReducedMotion` only knows the setting the app launched with; this follows
 * the system's change events and reads both again whenever the app comes back to the front.
 * Null until the system has first answered (after that, the last answer stands while nobody
 * listens, and is read again as soon as someone does); a read that fails counts as on — less
 * motion and a screen reader are the safe assumptions for anything that would otherwise
 * animate at someone.
 *
 * One store for the whole app: however many components ask (every swipe row of a long list),
 * the system is listened to once, from the first reader until the last one leaves. It is the
 * app's only `AccessibilityInfo` reader of these two settings. (Reanimated's launch-time
 * `useReducedMotion` is a different, older source, still used by components that only need
 * the setting the app started with.)
 */
import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';

export interface LiveAccessibility {
    reduceMotion: boolean | null;
    screenReader: boolean | null;
}

let snapshot: LiveAccessibility = { reduceMotion: null, screenReader: null };
const listeners = new Set<() => void>();
let stopListening: (() => void) | null = null;

function update(next: Partial<LiveAccessibility>) {
    const merged = { ...snapshot, ...next };
    if (
        merged.reduceMotion === snapshot.reduceMotion &&
        merged.screenReader === snapshot.screenReader
    ) {
        return;
    }
    snapshot = merged;
    listeners.forEach(listener => listener());
}

function read() {
    void AccessibilityInfo.isReduceMotionEnabled()
        .then(reduceMotion => update({ reduceMotion }))
        .catch(() => update({ reduceMotion: true }));
    void AccessibilityInfo.isScreenReaderEnabled()
        .then(screenReader => update({ screenReader }))
        .catch(() => update({ screenReader: true }));
}

function startListening(): () => void {
    read();
    const app = AppState.addEventListener('change', state => {
        if (state === 'active') read();
    });
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', reduceMotion =>
        update({ reduceMotion })
    );
    const reader = AccessibilityInfo.addEventListener('screenReaderChanged', screenReader =>
        update({ screenReader })
    );
    return () => {
        app.remove();
        motion.remove();
        reader.remove();
    };
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (stopListening === null) stopListening = startListening();
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && stopListening !== null) {
            stopListening();
            stopListening = null;
        }
    };
}

const getSnapshot = () => snapshot;

export function useLiveAccessibility(): LiveAccessibility {
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
