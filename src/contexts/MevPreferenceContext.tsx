/**
 * The MEV Shield preference, held once for the whole app.
 *
 * Settings owns all of it; the swap's Advanced panel flips the on/off switch. Both read
 * this one value, so there are no copies to keep in step and a change is visible
 * everywhere the moment it is made. Storage is where it survives a restart, not where
 * the two screens meet.
 *
 * Thin on purpose: the decisions are in `src/lib/swap/mev-preference-state.ts`.
 */
import React, {
    useMemo,
    createContext,
    useCallback,
    useContext,
    useEffect,
    useReducer,
} from 'react';
import { getData, storeData } from '@/src/lib/storage';
import {
    INITIAL_MEV_PREFERENCE_STATE,
    mevPreferenceReducer,
} from '@/src/lib/swap/mev-preference-state';
import {
    SWAP_MEV_KEY,
    resolveStoredMevPreference,
    type SwapMevPreference,
} from '@/src/lib/swap/preferences';

interface MevPreferenceContextValue {
    /** What is stored, as stored. What Lite makes of it is the swap controller's business. */
    preference: SwapMevPreference;
    /**
     * False until storage has answered. The controls are the defaults until then, and a
     * change made against them would flip the wrong thing, so screens keep them inert.
     */
    loaded: boolean;
    setPreference: (change: (current: SwapMevPreference) => SwapMevPreference) => void;
}

const MevPreferenceContext = createContext<MevPreferenceContextValue | undefined>(undefined);

export function MevPreferenceProvider({ children }: { children: React.ReactNode }) {
    const [state, dispatch] = useReducer(mevPreferenceReducer, INITIAL_MEV_PREFERENCE_STATE);

    useEffect(() => {
        let cancelled = false;
        void getData<unknown>(SWAP_MEV_KEY).then(raw => {
            if (!cancelled)
                dispatch({ type: 'loaded', preference: resolveStoredMevPreference(raw) });
        });
        return () => {
            cancelled = true;
        };
    }, []);

    // Written after the change is on screen, never during the reducer: the value the user
    // is looking at is the one that gets saved, and saving is the only side effect here.
    useEffect(() => {
        if (!state.unsaved) return;
        const written = state.preference;
        void storeData(SWAP_MEV_KEY, written)
            .then(() => {
                // Only a write that landed clears the flag, and only for the value that
                // landed: a change made meanwhile is newer and still has to be written.
                dispatch({ type: 'saved', preference: written });
            })
            .catch(error => {
                console.error('[MevPreference] could not save the preference:', error);
            });
    }, [state.unsaved, state.preference]);

    const setPreference = useCallback(
        (change: (current: SwapMevPreference) => SwapMevPreference) => {
            dispatch({ type: 'change', change });
        },
        []
    );

    const value = useMemo(
        () => ({ preference: state.preference, loaded: state.loaded, setPreference }),
        [state.preference, state.loaded, setPreference]
    );

    return <MevPreferenceContext.Provider value={value}>{children}</MevPreferenceContext.Provider>;
}

export function useMevPreference(): MevPreferenceContextValue {
    const value = useContext(MevPreferenceContext);
    if (!value) throw new Error('useMevPreference must be used within a MevPreferenceProvider');
    return value;
}
