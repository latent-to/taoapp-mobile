/**
 * A field in a page's scroll with its controls below it. The system keeps only the field clear of
 * the keyboard, which leaves the controls behind it; this takes the page as far as the controls.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { Keyboard, type ScrollViewInstance, type ViewInstance } from 'react-native';
import { spacing } from '@/src/theme';

/** Where to scroll so what ends at `bottom` of the content stands at the end of the viewport. */
export function offsetToShowAbove(bottom: number, viewportHeight: number): number {
    return Math.max(0, bottom + spacing.md - viewportHeight);
}

export function useKeepAboveKeyboard(scrollRef: RefObject<ScrollViewInstance | null>) {
    const lastRef = useRef<ViewInstance>(null);
    const focused = useRef(false);
    const viewportHeight = useRef(0);

    const reveal = useCallback(() => {
        if (!focused.current || !Keyboard.isVisible()) return;
        const scroll = scrollRef.current;
        // The content view, measured against.
        const content = scroll?.getInnerViewRef();
        if (!scroll || !content) return;
        lastRef.current?.measureLayout(
            content,
            (_x, y, _width, height) =>
                scroll.scrollTo({
                    y: offsetToShowAbove(y + height, viewportHeight.current),
                    animated: true,
                }),
            () => undefined
        );
    }, [scrollRef]);

    useEffect(() => {
        const shown = Keyboard.addListener('keyboardDidShow', reveal);
        return () => shown.remove();
    }, [reveal]);

    return {
        /** On the last of the controls. */
        lastRef,
        /** Its own layout: an error appearing above it moves it. */
        onLastLayout: reveal,
        /** The scroll's: the keyboard coming up shortens it. */
        onScrollLayout: (height: number) => {
            viewportHeight.current = height;
            reveal();
        },
        fieldProps: {
            onFocus: () => {
                focused.current = true;
                reveal();
            },
            onBlur: () => {
                focused.current = false;
            },
        },
    };
}
