import {
    INITIAL_MEV_PREFERENCE_STATE,
    mevPreferenceReducer,
    type MevPreferenceState,
} from '../swap/mev-preference-state';
import { DEFAULT_SWAP_MEV_PREFERENCE, type SwapMevPreference } from '../swap/preferences';

const personal: SwapMevPreference = {
    enabled: true,
    mode: 'personal',
    personalRelayWalletId: 'w1',
};

const held: MevPreferenceState = {
    preference: { enabled: true, mode: 'external', personalRelayWalletId: null },
    loaded: true,
    unsaved: false,
};

describe('the one MEV Shield preference', () => {
    it('starts on the defaults and says it has not been read yet', () => {
        expect(INITIAL_MEV_PREFERENCE_STATE.preference).toEqual(DEFAULT_SWAP_MEV_PREFERENCE);
        expect(INITIAL_MEV_PREFERENCE_STATE.loaded).toBe(false);
        expect(INITIAL_MEV_PREFERENCE_STATE.unsaved).toBe(false);
    });

    it('takes what storage held, and does not ask for it to be written back', () => {
        const next = mevPreferenceReducer(INITIAL_MEV_PREFERENCE_STATE, {
            type: 'loaded',
            preference: personal,
        });
        expect(next).toEqual({ preference: personal, loaded: true, unsaved: false });
    });

    it('refuses a change made before storage has answered', () => {
        // The screens' changes are relative — flip the shield, cycle the relay — so one
        // made against the defaults would flip whatever storage is about to bring back.
        // The rows are inert until then; this is the invariant behind that.
        const tapped = mevPreferenceReducer(INITIAL_MEV_PREFERENCE_STATE, {
            type: 'change',
            change: current => ({ ...current, enabled: !current.enabled }),
        });
        expect(tapped).toBe(INITIAL_MEV_PREFERENCE_STATE);
        expect(tapped.unsaved).toBe(false);
    });

    it('ignores a read that lands after the value is already known', () => {
        const loaded = mevPreferenceReducer(INITIAL_MEV_PREFERENCE_STATE, {
            type: 'loaded',
            preference: personal,
        });
        expect(mevPreferenceReducer(loaded, { type: 'loaded', preference: held.preference })).toBe(
            loaded
        );
    });

    it('composes changes made in the same tick instead of losing one', () => {
        // The swap panel turns the shield off; Settings picks a relay account before the
        // first change has been written. Both must survive.
        const first = mevPreferenceReducer(held, {
            type: 'change',
            change: current => ({ ...current, enabled: false }),
        });
        const second = mevPreferenceReducer(first, {
            type: 'change',
            change: current => ({ ...current, mode: 'personal', personalRelayWalletId: 'w1' }),
        });
        expect(second.preference).toEqual({
            enabled: false,
            mode: 'personal',
            personalRelayWalletId: 'w1',
        });
        expect(second.unsaved).toBe(true);
    });

    it('stops asking to be written once that value has been written', () => {
        const changed = mevPreferenceReducer(held, { type: 'change', change: () => personal });
        expect(changed.unsaved).toBe(true);
        const saved = mevPreferenceReducer(changed, { type: 'saved', preference: personal });
        expect(saved.unsaved).toBe(false);
        expect(saved.preference).toEqual(personal);
        // A write that lands with nothing outstanding changes nothing at all.
        expect(mevPreferenceReducer(saved, { type: 'saved', preference: personal })).toBe(saved);
    });

    it('keeps asking when the value moved on while the write was in flight', () => {
        // Written: shield off. Tapped again before that write landed: relay off too. The
        // completion belongs to the older value and must not call the newer one saved.
        const first = mevPreferenceReducer(held, {
            type: 'change',
            change: current => ({ ...current, enabled: false }),
        });
        const written = first.preference;
        const second = mevPreferenceReducer(first, {
            type: 'change',
            change: current => ({ ...current, mode: 'direct' }),
        });
        const afterWrite = mevPreferenceReducer(second, { type: 'saved', preference: written });
        expect(afterWrite).toBe(second);
        expect(afterWrite.unsaved).toBe(true);
    });
});
