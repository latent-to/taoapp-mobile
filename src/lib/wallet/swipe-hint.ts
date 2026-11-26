/**
 * The Wallet's first-visit hint for its swipe actions: the first position peeks its Buy
 * action once, and is never shown again after it has been seen to the end, or after the
 * person has opened a row by hand. A device preference — not per account or network.
 */
import { createPreferenceStore } from '@/src/lib/preference-store';
import { getData, storeData } from '@/src/lib/storage';

const STORAGE_KEY = 'wallet_swipe_hint_seen_v1';

export const walletSwipeHintSeenStore = createPreferenceStore<boolean>({
    read: async () => {
        const stored = await getData<boolean>(STORAGE_KEY);
        return stored === null ? null : stored === true;
    },
    write: seen => storeData(STORAGE_KEY, seen),
    fallback: false,
});

/** Everything that has to hold, and keep holding, before the hint plays. */
export interface SwipeHintGates {
    /** The stored answer has been read, and says it was not seen yet. */
    unseen: boolean;
    focused: boolean;
    appActive: boolean;
    /** The launch reveal or App Lock's cover is over the app. */
    covered: boolean;
    assetsTab: boolean;
    pageBlocked: boolean;
    refreshing: boolean;
    /** A sheet of this screen is up (the position sheet, the sort sheet). */
    sheetOpen: boolean;
    /** Not yet known counts as on: nothing peeks at someone it cannot be shown to. */
    screenReader: boolean | null;
    /** The first position's swipe actions are offered on this account and network. */
    actionsOffered: boolean;
    /** The first position is wholly on screen, with nothing pinned over it. */
    rowInView: boolean;
    /** It already played, or was cut short, during this visit. */
    spentThisVisit: boolean;
    /** The list is moving: under a finger, or still coasting after one let it go. */
    listMoving: boolean;
}

export function swipeHintReady(gates: SwipeHintGates): boolean {
    return (
        gates.unseen &&
        gates.focused &&
        gates.appActive &&
        !gates.covered &&
        gates.assetsTab &&
        !gates.pageBlocked &&
        !gates.refreshing &&
        !gates.sheetOpen &&
        gates.screenReader === false &&
        gates.actionsOffered &&
        gates.rowInView &&
        !gates.spentThisVisit &&
        !gates.listMoving
    );
}
