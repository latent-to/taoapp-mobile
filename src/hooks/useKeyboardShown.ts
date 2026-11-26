/**
 * Whether the keyboard is up: from when it starts to show on iOS (when it has shown on Android)
 * to when it starts to hide. While it is up it covers the home indicator, so what sits above it
 * needs only its plain step. One listener for every screen and sheet that asks.
 */
import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

export function useKeyboardShown(): boolean {
    const [keyboardShown, setKeyboardShown] = useState(false);
    useEffect(() => {
        const show = Keyboard.addListener(
            Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
            () => setKeyboardShown(true)
        );
        const hide = Keyboard.addListener(
            Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
            () => setKeyboardShown(false)
        );
        return () => {
            show.remove();
            hide.remove();
        };
    }, []);
    return keyboardShown;
}
