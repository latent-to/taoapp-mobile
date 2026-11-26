/**
 * How the one MEV Shield preference moves between storage and the screens that change it.
 *
 * Two screens change it — Settings owns all of it, the swap's Advanced panel flips the
 * on/off switch — so there is one value, not a copy per screen: copies written back whole
 * let whichever wrote last win, undoing a switch flipped in one place with an unrelated
 * tap in the other. This is the whole of how it changes: a load from storage, and changes
 * applied to whatever is currently held.
 *
 * Nothing may be changed before the load has landed. The changes the screens make are
 * relative — "flip the shield", "cycle the relay" — so composing one onto the defaults
 * and replaying it onto the stored value would flip the wrong thing: a tap that turned
 * the shield off would turn a stored "off" back on. The screens wait instead, which is a
 * few milliseconds at launch and cannot be reached from the swap at all.
 *
 * Kept here rather than inside the provider because it is a decision, and there is no
 * React renderer in the test setup.
 */
import { DEFAULT_SWAP_MEV_PREFERENCE, type SwapMevPreference } from './preferences';

export type MevPreferenceChange = (current: SwapMevPreference) => SwapMevPreference;

export interface MevPreferenceState {
    readonly preference: SwapMevPreference;
    /** True once what is held has come from storage. Until then it is the defaults. */
    readonly loaded: boolean;
    /** The held value has not been written yet. The provider writes it and nothing else. */
    readonly unsaved: boolean;
}

export type MevPreferenceAction =
    | { type: 'loaded'; preference: SwapMevPreference }
    | { type: 'change'; change: MevPreferenceChange }
    /** The value that reached storage, so a newer one still on screen is not called saved. */
    | { type: 'saved'; preference: SwapMevPreference };

export const INITIAL_MEV_PREFERENCE_STATE: MevPreferenceState = {
    preference: DEFAULT_SWAP_MEV_PREFERENCE,
    loaded: false,
    unsaved: false,
};

export function mevPreferenceReducer(
    state: MevPreferenceState,
    action: MevPreferenceAction
): MevPreferenceState {
    switch (action.type) {
        case 'loaded':
            // Whatever is held is only ever the defaults at this point: nothing can be
            // changed before this lands, and a second load has nothing to add.
            if (state.loaded) return state;
            return { preference: action.preference, loaded: true, unsaved: false };
        case 'change':
            // Refused rather than queued: see the note at the top of this file.
            if (!state.loaded) return state;
            // Applied to what is held, so two taps in the same tick compose instead of the
            // second discarding the first.
            return { preference: action.change(state.preference), loaded: true, unsaved: true };
        case 'saved':
            // Only the value that was actually written stops being outstanding. A change
            // made while the write was in flight is newer and still has to be saved.
            return state.unsaved && state.preference === action.preference
                ? { ...state, unsaved: false }
                : state;
    }
}
