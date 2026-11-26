/**
 * Two-pane continuity, one hook for every list-detail
 * screen: what happens to the chosen item when the window gains or loses its second pane.
 *
 * - Two panes to one, with an item chosen: once the size has settled, the detail is pushed as
 *   a page of its own (`open`), and the hook remembers what it pushed.
 * - One pane to two: only the page the hook pushed itself, or the list opened on one pane
 *   (`opened`), is taken back (`close`), with whatever was opened over it while folded. A detail
 *   opened from anywhere else is never touched, and nothing is pushed over a page that covers
 *   the screen (`open` says so).
 * - While the screen's tab is hidden (`<Activity mode="hidden">` takes its effects off) the
 *   hook does nothing; on return it reconciles once.
 * - While `enabled` is false (a mode that draws no second pane, such as the detailed table)
 *   a change of window moves nothing.
 */
import { useEffect, useRef, useState } from 'react';

/** How long a window size must hold before navigation follows it: one fold, one move. */
export const LIST_DETAIL_SETTLE_MS = 250;

/** `value`, once it has held for `ms`. */
function useSettled<T>(value: T, ms: number): T {
    const [settled, setSettled] = useState(value);
    useEffect(() => {
        if (settled === value) return;
        const timer = setTimeout(() => setSettled(value), ms);
        return () => clearTimeout(timer);
    }, [value, settled, ms]);
    return settled;
}

export function useListDetail<T>({
    twoPane,
    enabled,
    chosen,
    open,
    close,
}: {
    /** The window has room for the second pane. */
    twoPane: boolean;
    /** The screen draws two panes in this mode at all. */
    enabled: boolean;
    /** The item the detail pane shows, if any. */
    chosen: T | null;
    /**
     * Pushes the chosen item's page and returns a token that names it; `null` when the screen
     * is not in front (another page covers it) and nothing was pushed.
     */
    open: (item: T) => string | null;
    /** Takes back the page `token` names, if it is still on top. */
    close: (token: string) => void;
}): {
    /** The list opened its chosen item on one pane: the second pane takes it back like a push. */
    opened: (token: string | null) => void;
} {
    const settled = useSettled(twoPane, LIST_DETAIL_SETTLE_MS);
    // The window shape the navigation already matches.
    const matched = useRef(settled);
    const pushed = useRef<string | null>(null);
    const latest = useRef({ chosen, open, close, enabled });
    latest.current = { chosen, open, close, enabled };

    useEffect(() => {
        if (matched.current === settled) return;
        matched.current = settled;
        const now = latest.current;
        if (!now.enabled) return;
        // A detail the list already opened while the size settled is the one handed over.
        if (!settled && now.chosen !== null && pushed.current === null) {
            pushed.current = now.open(now.chosen);
        } else if (settled && pushed.current !== null) {
            now.close(pushed.current);
            pushed.current = null;
        }
    }, [settled]);
    const handle = useRef({
        opened: (token: string | null) => {
            pushed.current = token;
        },
    });
    return handle.current;
}
