/**
 * Whether the app's window holds the focus. On Android a native Modal (App Lock, the fresh
 * authentication) is a window of its own, and the keyboard is refused to a field while the app's
 * window has not got the focus back, a moment after the Modal has left. Sheets are drawn in the
 * app's window and never take it. iOS has no such state: always true there.
 */
import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

export function useWindowFocused(): boolean {
    const [focused, setFocused] = useState(true);
    useEffect(() => {
        if (Platform.OS !== 'android') return;
        const gained = AppState.addEventListener('focus', () => setFocused(true));
        const lost = AppState.addEventListener('blur', () => setFocused(false));
        return () => {
            gained.remove();
            lost.remove();
        };
    }, []);
    return focused;
}
