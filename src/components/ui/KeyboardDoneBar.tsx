/**
 * The Done bar over the keyboard, for the whole app.
 *
 * Some keyboards have no key that puts them away: a decimal pad has none at all, and a
 * field that takes several lines spends its return key on a newline.
 *
 * So every field mints its own bar with `useKeyboardDone` and renders it beside itself.
 * One bar cannot serve the app: see the note on the hook.
 */
import React, { useEffect, useId, useRef } from 'react';
import {
    InputAccessoryView,
    Keyboard,
    Platform,
    StyleSheet,
    TouchableOpacity,
    View,
    type TextInputInstance,
} from 'react-native';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useWindowFocused } from '@/src/hooks/useWindowFocused';
import {
    swipeTrackHeight,
    spacing,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';
import { useFontScale } from '@/src/hooks/useFontScale';

/**
 * A bar and the id that binds it, minted together so the two cannot disagree.
 *
 * One bar for the whole app is not possible, however tempting: the accessory looks for its
 * field exactly once, when it first enters the window, takes the first match it finds and
 * never looks again (`RCTInputAccessoryComponentView.didMoveToWindow`). Mounted at the app
 * root it searches before the fields exist and binds to nothing; shared between fields it
 * binds to whichever mounted first. So the bar is per field — and this hook is what makes
 * that one line instead of three.
 */
/**
 * Silences the iOS QuickType strip for fields a dictionary cannot help: addresses,
 * hotkeys, amounts, URLs, search terms. `autoCorrect={false}` alone leaves the strip
 * mounted and empty when the system's predictive setting is on; only all three traits
 * together make iOS drop the bar. Every TextInput spreads this or the one named
 * exception below — the guard test holds the line.
 */
export const noSuggestions = {
    autoCorrect: false,
    spellCheck: false,
    textContentType: 'none',
} as const;

/**
 * Secret fields that opt into AutoFill. QuickType stays off, but the
 * content type is left unset so the iOS AutoFill strip (the functional one, from
 * the user's password manager) may still appear.
 */
export const secretKeyboard = {
    autoCorrect: false,
    spellCheck: false,
} as const;

export function useKeyboardDone() {
    const nativeID = `kbDone_${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
    return {
        /** Hand to the `TextInput`. */
        inputAccessoryViewID: nativeID,
        /** Render beside it. */
        doneBar: <KeyboardDoneBar nativeID={nativeID} />,
    };
}

function KeyboardDoneBar({ nativeID }: { nativeID: string }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const fontScale = useFontScale();
    const s = styles(colors, layout);

    // Android dismisses the keyboard with its own back gesture and draws no accessory.
    if (Platform.OS !== 'ios') return null;

    // The one dismissal key the app has: the same ✕ circle the Swap strip carries, at
    // the same size, so every keyboard in the app is put away by the same hand.
    const keySize = swipeTrackHeight(fontScale);
    return (
        <InputAccessoryView nativeID={nativeID}>
            <View style={s.bar}>
                <TouchableOpacity
                    onPress={() => Keyboard.dismiss()}
                    style={[s.done, { width: keySize, height: keySize }]}
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss the keyboard"
                    testID="keyboard-done-button"
                >
                    <Icon name="close" role="control" color={colors.text.secondary} />
                </TouchableOpacity>
            </View>
        </InputAccessoryView>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        bar: {
            flexDirection: 'row',
            justifyContent: 'flex-end',
            paddingVertical: spacing.xs,
            paddingHorizontal: layout.screenPadding,
            // Only the button shows: the strip itself stays glass, so the content
            // underneath runs right up to the keyboard instead of hitting a grey shelf.
            backgroundColor: 'transparent',
        },
        done: {
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: layout.radius.pill,
            backgroundColor: colors.background.tertiary,
        },
    })
);

/**
 * Focus for a field that appears already focused — a search that opens ready to type.
 *
 * The native `autoFocus` cannot be used next to a Done bar: the field grabs the keyboard
 * the instant it enters the window (`RCTTextInputComponentView.didMoveToWindow`), before
 * the bar one line below it has bound, and a keyboard summoned without its accessory never
 * reloads it — the bar simply never appears. An effect runs after the whole mount, bar
 * included, so focusing from one puts the keyboard up with the bar on it.
 */
export function useFocusAfterMount(active = true) {
    const ref = useRef<TextInputInstance>(null);
    const windowFocused = useWindowFocused();
    const focused = useRef(false);
    useEffect(() => {
        // Runs after the commit that mounted the field, which is what makes this safe:
        // by now the bar beside it is bound. `active` is whatever shows the field —
        // a search opening, a row entering its editing state.
        if (!active) {
            focused.current = false;
            return;
        }
        // Once each time it is shown, and only with the window's focus: asked for while a native
        // window that just closed still holds it, Android gives the field no keyboard and never
        // retries.
        if (!windowFocused || focused.current) return;
        focused.current = true;
        ref.current?.focus();
    }, [active, windowFocused]);
    return ref;
}
