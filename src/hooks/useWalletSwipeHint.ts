/**
 * When the Wallet's first position peeks its swipe action (see `src/lib/wallet/swipe-hint.ts`).
 *
 * It waits for every gate to hold and the list to have been still for a moment, then names
 * the row that peeks. Anything that moves the list, or any gate that drops, takes it back —
 * the row closes, and a hint cut short is not counted as seen: it plays on the next visit.
 * With a screen reader on there is nothing to watch, and the row's own actions are what the
 * reader announces, so the hint counts as seen without playing.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useLiveAccessibility } from '@/src/hooks/useLiveAccessibility';
import { isLaunchRevealShowing, subscribeLaunchRevealShowing } from '@/src/lib/launch-reveal';
import { usePreference, usePreferenceLoaded } from '@/src/lib/preference-store';
import { swipeHintReady, walletSwipeHintSeenStore } from '@/src/lib/wallet/swipe-hint';

/** How long the list has to be still, with every gate holding, before the row peeks. */
const HINT_DELAY_MS = 1700;
/**
 * The longest the list counts as moving without word that it stopped. A coast's end can go
 * missing — Android drops it when a tap lands in the coast's last frames — and the hint must
 * not be held off for good by an end that never comes.
 */
export const LIST_MOVING_TIMEOUT_MS = 5000;

function subscribeAppState(listener: () => void) {
    const subscription = AppState.addEventListener('change', listener);
    return () => subscription.remove();
}
const appIsActive = () => AppState.currentState === 'active';

export function useWalletSwipeHint({
    firstNetuid,
    assetsTab,
    pageBlocked,
    refreshing,
    sheetOpen,
    actionsOffered,
    rowInView,
}: {
    /** The first position in the list; null when there is none. */
    firstNetuid: number | null;
    assetsTab: boolean;
    pageBlocked: boolean;
    refreshing: boolean;
    sheetOpen: boolean;
    actionsOffered: boolean;
    rowInView: boolean;
}) {
    const seen = usePreference(walletSwipeHintSeenStore);
    const loaded = usePreferenceLoaded(walletSwipeHintSeenStore);
    const focused = useIsFocused();
    const appActive = useSyncExternalStore(subscribeAppState, appIsActive);
    const covered = useSyncExternalStore(subscribeLaunchRevealShowing, isLaunchRevealShowing);
    const { screenReader } = useLiveAccessibility();
    const [spentThisVisit, setSpentThisVisit] = useState(false);
    const [stillSince, setStillSince] = useState(0);
    const [listMoving, setListMoving] = useState(false);
    const [peekNetuid, setPeekNetuid] = useState<number | null>(null);
    const unseen = loaded && !seen;

    // Every visit to the tab is a new chance for a hint that was cut short, and starts with a
    // list at rest: no movement from an earlier visit is still under way.
    useEffect(() => {
        if (!focused) return;
        setSpentThisVisit(false);
        setListMoving(false);
    }, [focused]);

    useEffect(() => {
        if (unseen && screenReader === true) void walletSwipeHintSeenStore.set(true);
    }, [unseen, screenReader]);

    const ready =
        firstNetuid !== null &&
        swipeHintReady({
            unseen,
            focused,
            appActive,
            covered,
            assetsTab,
            pageBlocked,
            refreshing,
            sheetOpen,
            screenReader,
            actionsOffered,
            rowInView,
            spentThisVisit,
            listMoving,
        });

    useEffect(() => {
        if (!listMoving) return undefined;
        const timer = setTimeout(() => {
            setListMoving(false);
            setStillSince(count => count + 1);
        }, LIST_MOVING_TIMEOUT_MS);
        return () => clearTimeout(timer);
    }, [listMoving, stillSince]);

    useEffect(() => {
        if (!ready) {
            setPeekNetuid(null);
            return undefined;
        }
        const timer = setTimeout(() => setPeekNetuid(firstNetuid), HINT_DELAY_MS);
        return () => clearTimeout(timer);
    }, [ready, firstNetuid, stillSince]);

    /**
     * The list started moving — a finger took it, or it coasts on after one let go: stop,
     * and wait until it is still again.
     */
    const onListMoving = useCallback(() => {
        setListMoving(true);
        setPeekNetuid(null);
        setStillSince(count => count + 1);
    }, []);
    /**
     * The list was let go of, or its coast came to rest: wait again from here. A release that
     * a coast follows is moving again at once (`onListMoving` from the momentum's start).
     */
    const onListSettled = useCallback(() => {
        setListMoving(false);
        setStillSince(count => count + 1);
    }, []);

    const onPeekDone = useCallback((completed: boolean) => {
        setPeekNetuid(null);
        setSpentThisVisit(true);
        if (completed) void walletSwipeHintSeenStore.set(true);
    }, []);

    /** Someone opened a row by hand: they know the gesture. */
    const onManualOpen = useCallback(() => {
        if (walletSwipeHintSeenStore.getCached() !== true) void walletSwipeHintSeenStore.set(true);
    }, []);

    return { peekNetuid, onPeekDone, onManualOpen, onListMoving, onListSettled };
}
