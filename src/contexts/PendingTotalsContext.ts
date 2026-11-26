/**
 * What waits on chain for the accounts on this phone, as the tabs last read it (`TAB_READS`):
 * every item once, and those that are this phone's move. The tab bar badges More with the second;
 * the More hub draws its Pending door from the first, and is pulled to read it now. One read for
 * both, made by the tabs.
 */
import { createContext, useContext } from 'react';

export interface PendingTotals {
    readonly total: number;
    readonly yours: number;
    /** Reads now, or joins the read under way; null while there is nothing to read. */
    readonly pull: (() => void) | null;
    readonly pulling: boolean;
}

export const PendingTotalsContext = createContext<PendingTotals>({
    total: 0,
    yours: 0,
    pull: null,
    pulling: false,
});

export function usePendingTotals(): PendingTotals {
    return useContext(PendingTotalsContext);
}
