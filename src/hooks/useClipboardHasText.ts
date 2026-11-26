/**
 * Whether the clipboard holds text, asked of its description only — never its content: reading
 * the content would have iOS ask "Allow Paste" and Android announce the read, every time a field
 * opens. Asked again when the clipboard changes and when the app comes back to the front.
 */
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Clipboard from 'expo-clipboard';

export function useClipboardHasText(): boolean {
    const [hasText, setHasText] = useState(false);
    useEffect(() => {
        let alive = true;
        const ask = () =>
            void Clipboard.hasStringAsync().then(
                has => alive && setHasText(has),
                () => alive && setHasText(false)
            );
        ask();
        const changed = Clipboard.addClipboardListener(ask);
        const front = AppState.addEventListener('change', state => {
            if (state === 'active') ask();
        });
        return () => {
            alive = false;
            changed.remove();
            front.remove();
        };
    }, []);
    return hasText;
}
