/**
 * When the tabs are moving, and what waits for them to come to rest.
 *
 * A tab is told it was left while it is still drawn: the switch's movement has yet to carry it
 * away. What a leave resets — the swap's trade, a tab page's search, an open swipe row — would
 * be reset on the page going away, in plain sight, and its render would hold the movement's
 * start. So a leave's reset is handed over here: left for another tab, it runs as the tabs next
 * come to rest; left under a page pushed over the tabs, which moves no tab, it runs at once.
 *
 * Which of the two a leave is, the tabs' own state says: it stands on the other tab before
 * anything is told of the leave. Whether a movement was told of by then says nothing — the
 * navigator promises no order between a leave and its movement's start — so a reset handed
 * over before the start waits for the end like one handed over after it.
 *
 * The navigator tells of a movement's start and end only to the tab arriving, never to the
 * one left, so both are read once, from the tab navigator's `screenListeners`. A switch cut
 * short by the next is told as ended only after the next has started: movements are counted,
 * and every end lets go of what waits — by then the tab that queued it is out of sight or
 * arriving again.
 */

type TabsState = { index: number; routes: readonly { key: string }[] };

/** The key of the tab a navigator's state has in focus. */
export function focusedTabKey(state: TabsState): string {
    return state.routes[state.index]?.key ?? '';
}

let moving = 0;
let held: (() => void)[] = [];
const watchers = new Set<(moving: boolean) => void>();

function release() {
    const runs = held;
    held = [];
    runs.forEach(run => run());
}

/** What a tab left for another resets: runs as the tabs next come to rest. */
export function afterTabSwitch(run: () => void): void {
    held.push(run);
}

/**
 * What leaving `tab` resets, handed over by a page of that tab as it loses the focus: at once
 * while the tabs still stand on it (a page was pushed over them) or are gone, else as
 * `afterTabSwitch`.
 */
export function afterTabLeave(
    tabs: { getState(): TabsState | undefined },
    tab: string,
    run: () => void
): void {
    const state = tabs.getState();
    if (!state || focusedTabKey(state) === tab) run();
    else afterTabSwitch(run);
}

/**
 * Told `true` as a switch's movement starts and `false` as the tabs come to rest — and at once,
 * as it starts to watch, which of the two they are in: a movement may be under way by then.
 */
export function watchTabSwitch(watcher: (moving: boolean) => void): () => void {
    watchers.add(watcher);
    watcher(moving > 0);
    return () => {
        watchers.delete(watcher);
    };
}

/** The tab navigator's `screenListeners`. */
export const tabSwitchListeners = {
    transitionStart: () => {
        moving += 1;
        watchers.forEach(watcher => watcher(true));
    },
    transitionEnd: () => {
        // Never below none, whatever is told after `forgetTabSwitches`.
        moving = Math.max(0, moving - 1);
        // What waited runs before the watchers hear of the rest: the pause of a left tab counts
        // from here, after the leave's resets were set off.
        release();
        watchers.forEach(watcher => watcher(moving > 0));
    },
};

/** The tab navigator is gone: nothing moves, and nothing waits any longer. */
export function forgetTabSwitches(): void {
    moving = 0;
    release();
    watchers.forEach(watcher => watcher(false));
}
