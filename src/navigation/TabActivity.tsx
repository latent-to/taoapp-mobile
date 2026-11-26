/**
 * How a visited tab waits while another is in front: mounted, its state kept, paused by
 * React's `<Activity>` instead of react-freeze.
 *
 * Freezing suspended a blurred tab on a promise that never settles, and with two tabs frozen
 * React 19 retried them without end (react-freeze#44) — a thousand empty commits a second that
 * stopped every JS timer on iOS. `<Activity mode="hidden">` instead keeps the tab's tree and
 * defers its updates at offscreen priority: no retry loop, and the portfolio, price and
 * swap-quote ticks stop repainting tabs nobody sees.
 *
 * The pause is keyed on the tab the navigator stands on, not on `useIsFocused`: under a page
 * pushed over the whole tab bar every tab is blurred, and the one the user left on must come
 * back instantly, not thaw. And it waits half a second, so everything a leave sets off — the
 * swap's visit reset, the Savant field's blur, a search reset, the keyboard going down — has
 * landed before the tab stops listening; coming back cancels the wait. The half second is
 * counted from the tabs coming to rest (`tab-switch.ts`), not from the tap: the tab left is
 * drawn until the movement has carried it away, and what a leave resets is reset only then.
 *
 * A tab that holds a sheet is not paused. A pause stops the tab's effects, and a sheet is held
 * in the app's host by an effect of the screen that declared it: paused, the screen would take
 * its sheet off, and the sheet — one that refuses to close while something is under way, or
 * one still sliding away — would come back new, without its page, scroll or what was typed.
 * The pause waits for the sheet to leave, then the usual half second.
 *
 * Hiding wraps the tab in one extra host view. React hides an Activity subtree by redrawing
 * its top host views with `display: 'none'` and restores their own style on return, so the
 * wrapper's own display is `'contents'`: not a layout node, just the handle the pause takes.
 */
import React, { Activity, createContext, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigationState } from '@react-navigation/native';
import { subscribeHostedSheets, tabHoldsSheet } from '@/src/lib/sheet-stack';
import { watchTabSwitch } from './tab-switch';

/** How long a left tab keeps rendering, for the leave's own effects to land. */
export const TAB_HIDE_DELAY_MS = 500;

/** The tab a screen belongs to, for the sheets it declares; none outside the tabs. */
export const SheetTabContext = createContext<string | undefined>(undefined);

export function TabActivity({
    routeKey,
    children,
}: {
    routeKey: string;
    children: React.ReactNode;
}) {
    const isCurrent = useNavigationState(state => state.routes[state.index].key === routeKey);
    const [holdsSheet, setHoldsSheet] = useState(() => tabHoldsSheet(routeKey));
    useEffect(() => {
        setHoldsSheet(tabHoldsSheet(routeKey));
        return subscribeHostedSheets(() => setHoldsSheet(tabHoldsSheet(routeKey)));
    }, [routeKey]);
    const [hidden, setHidden] = useState(false);
    useEffect(() => {
        if (isCurrent || holdsSheet) {
            setHidden(false);
            return undefined;
        }
        // Counted from the tabs at rest: a switch's movement — under way as the leave is seen, or
        // started after it — puts the wait off to its end. A leave with no movement — the sheet
        // that held the tab going — waits from now. The watcher is told where the tabs stand as
        // it starts to watch, so nothing here assumes they are at rest.
        let wait: ReturnType<typeof setTimeout> | undefined;
        const settle = (moving: boolean) => {
            clearTimeout(wait);
            wait = moving ? undefined : setTimeout(() => setHidden(true), TAB_HIDE_DELAY_MS);
        };
        const unwatch = watchTabSwitch(settle);
        return () => {
            unwatch();
            clearTimeout(wait);
        };
    }, [isCurrent, holdsSheet]);
    return (
        <Activity mode={hidden ? 'hidden' : 'visible'}>
            <View style={styles.handle}>
                <SheetTabContext.Provider value={routeKey}>{children}</SheetTabContext.Provider>
            </View>
        </Activity>
    );
}

const styles = StyleSheet.create({
    // Not a corner, not a box: the pause's handle, absent from layout.
    handle: { display: 'contents' },
});
