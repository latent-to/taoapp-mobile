/**
 * One open swipe row per list: opening a row closes the one that was open, and the list
 * closes it whenever it moves on (a scroll, a press elsewhere, a change of what it shows).
 */
import { useCallback, useRef } from 'react';

export function useOpenSwipeRow() {
    const openRowClose = useRef<(() => void) | null>(null);

    const onRowOpen = useCallback((close: () => void) => {
        if (openRowClose.current && openRowClose.current !== close) openRowClose.current();
        openRowClose.current = close;
    }, []);

    const closeOpenRow = useCallback(() => {
        const close = openRowClose.current;
        openRowClose.current = null;
        close?.();
    }, []);

    return { onRowOpen, closeOpenRow };
}
