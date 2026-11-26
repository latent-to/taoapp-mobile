import {
    destinationValidatorRequired,
    resolveSwapHotkeys,
    shownValidators,
    type ResolveSwapHotkeysInput,
} from '../swap/hotkeys';
import { TAO_APP_VALIDATOR } from '../swap/validators';

const OTHER = '5Other';
const THIRD = '5Third';

const base: ResolveSwapHotkeysInput = {
    operation: 'swap',
    selectedNetuid: 5,
    destinationNetuid: 9,
    sourceHotkey: '',
    useAllPositions: false,
    destHotkey: '',
    useRecommendedValidator: true,
    eligibleSourceHotkeys: [OTHER],
    recommendedHotkey: TAO_APP_VALIDATOR,
};

describe('resolveSwapHotkeys', () => {
    it('lands a cross-subnet swap on the recommended validator, so the route can say moveStake', () => {
        const resolved = resolveSwapHotkeys(base);
        expect(resolved.sourceHotkey).toBe(OTHER);
        expect(resolved.destHotkey).toBe(TAO_APP_VALIDATOR);
        expect(resolved.sameSubnetMove).toBe(false);
    });

    it('starts on the first position that is not on TAOApp, by hotkey', () => {
        const source = (eligibleSourceHotkeys: string[]) =>
            resolveSwapHotkeys({ ...base, eligibleSourceHotkeys }).sourceHotkey;
        expect(source([THIRD])).toBe(THIRD);
        expect(source([THIRD, OTHER])).toBe(THIRD);
        expect(source([TAO_APP_VALIDATOR, OTHER, THIRD])).toBe(OTHER);
        // Only TAOApp to draw from: that is the source.
        expect(source([TAO_APP_VALIDATOR])).toBe(TAO_APP_VALIDATOR);
        expect(source([])).toBe('');
    });

    it('keeps a hand-picked position while the account still holds it', () => {
        const picked = (sourceHotkey: string) =>
            resolveSwapHotkeys({
                ...base,
                eligibleSourceHotkeys: [TAO_APP_VALIDATOR, OTHER],
                sourceHotkey,
            }).sourceHotkey;
        expect(picked(TAO_APP_VALIDATOR)).toBe(TAO_APP_VALIDATOR);
        // Gone from this account (a switch kept the form): back to the default.
        expect(picked(THIRD)).toBe(OTHER);
    });

    it('names no single source when the sale draws from every position', () => {
        const all = (eligibleSourceHotkeys: string[]) =>
            resolveSwapHotkeys({
                ...base,
                useAllPositions: true,
                eligibleSourceHotkeys,
                sourceHotkey: OTHER,
            }).sourceHotkey;
        expect(all([THIRD, OTHER])).toBe('');
        // One position is all of them.
        expect(all([THIRD])).toBe(THIRD);
    });

    it('lets a same-subnet move leave its default source for TAOApp', () => {
        const resolved = resolveSwapHotkeys({
            ...base,
            destinationNetuid: 5,
            eligibleSourceHotkeys: [TAO_APP_VALIDATOR, OTHER],
        });
        expect(resolved.sourceHotkey).toBe(OTHER);
        expect(resolved.destHotkey).toBe(TAO_APP_VALIDATOR);
    });

    it('never names a source position for a stake', () => {
        const resolved = resolveSwapHotkeys({
            ...base,
            operation: 'stake',
            destinationNetuid: null,
            sourceHotkey: OTHER,
        });
        expect(resolved.sourceHotkey).toBe('');
        expect(resolved.destHotkey).toBe(TAO_APP_VALIDATOR);
    });

    it('leaves the destination to the user when a same-subnet move leaves TAOApp', () => {
        // A lone TAO.app position, tapped or not: the recommendation cannot be TAO.app
        // again, and no other validator is chosen on the user's behalf.
        const resolved = resolveSwapHotkeys({
            ...base,
            destinationNetuid: 5,
            eligibleSourceHotkeys: [TAO_APP_VALIDATOR],
        });
        expect(resolved.sameSubnetMove).toBe(true);
        expect(resolved.sourceHotkey).toBe(TAO_APP_VALIDATOR);
        expect(resolved.recommended).toEqual({
            status: 'unavailable',
            reason: 'source_is_recommended',
        });
        expect(resolved.destHotkey).toBe('');
        expect(destinationValidatorRequired('swap', true, resolved.destHotkey)).toBe(true);
    });

    it('uses the hand-picked destination when the recommendation is off', () => {
        const resolved = resolveSwapHotkeys({
            ...base,
            useRecommendedValidator: false,
            destHotkey: THIRD,
        });
        expect(resolved.recommended.status).toBe('not_required');
        expect(resolved.destHotkey).toBe(THIRD);
    });

    it('starts on TAOApp when the recommendation is off and nothing is picked', () => {
        const resolved = resolveSwapHotkeys({ ...base, useRecommendedValidator: false });
        expect(resolved.recommended.status).toBe('not_required');
        expect(resolved.destHotkey).toBe(TAO_APP_VALIDATOR);
    });

    it('still leaves the destination open when a same-subnet move leaves TAOApp', () => {
        const resolved = resolveSwapHotkeys({
            ...base,
            useRecommendedValidator: false,
            destinationNetuid: 5,
            eligibleSourceHotkeys: [TAO_APP_VALIDATOR],
        });
        expect(resolved.destHotkey).toBe('');
    });

    it('names no destination for a sale', () => {
        const resolved = resolveSwapHotkeys({
            ...base,
            operation: 'unstake',
            destinationNetuid: null,
        });
        expect(resolved.destHotkey).toBe('');
        expect(resolved.recommended.status).toBe('not_required');
    });
});

describe('destinationValidatorRequired', () => {
    it('requires one for a stake and for a move within one subnet', () => {
        expect(destinationValidatorRequired('stake', false, '')).toBe(true);
        expect(destinationValidatorRequired('swap', true, '')).toBe(true);
    });

    it('lets a cross-subnet swap keep each position on its own validator', () => {
        expect(destinationValidatorRequired('swap', false, '')).toBe(false);
    });

    it('is satisfied once a validator is named', () => {
        expect(destinationValidatorRequired('stake', false, OTHER)).toBe(false);
        expect(destinationValidatorRequired('swap', true, OTHER)).toBe(false);
    });

    it('never applies to a sale', () => {
        expect(destinationValidatorRequired('unstake', false, '')).toBe(false);
    });
});

describe('resolveSwapHotkeys off Finney: no recommended validator', () => {
    const offFinney = { ...base, recommendedHotkey: null };

    it('leaves the destination to the user, so the stake cannot be signed until named', () => {
        const resolved = resolveSwapHotkeys(offFinney);
        expect(resolved.destHotkey).toBe('');
        expect(resolved.recommended).toEqual({
            status: 'unavailable',
            reason: 'no_recommendation',
        });
        expect(destinationValidatorRequired('stake', false, resolved.destHotkey)).toBe(true);
        expect(resolveSwapHotkeys({ ...offFinney, destHotkey: 'picked' }).destHotkey).toBe(
            'picked'
        );
    });

    it('does not fall back to TAO.app with the preference off either', () => {
        expect(
            resolveSwapHotkeys({ ...offFinney, useRecommendedValidator: false }).destHotkey
        ).toBe('');
    });

    it('treats a TAO.app position like any other source', () => {
        const resolved = resolveSwapHotkeys({
            ...offFinney,
            operation: 'swap',
            eligibleSourceHotkeys: [TAO_APP_VALIDATOR, 'other'],
        });
        expect(resolved.sourceHotkey).toBe(TAO_APP_VALIDATOR);
    });
});

describe('a destination put back on the form', () => {
    // A restored flight writes the hotkey it signed whatever the form held before: this
    // is what makes that safe, and what makes it necessary.
    it('is not read where the recommendation names one, and is the destination where it names none', () => {
        expect(resolveSwapHotkeys({ ...base, destHotkey: THIRD }).destHotkey).toBe(
            TAO_APP_VALIDATOR
        );
        // A move within one subnet off TAOApp: no recommendation, the restored one lands.
        expect(
            resolveSwapHotkeys({
                ...base,
                destinationNetuid: 5,
                eligibleSourceHotkeys: [TAO_APP_VALIDATOR],
                destHotkey: THIRD,
            }).destHotkey
        ).toBe(THIRD);
        // Off Finney: none at all.
        expect(
            resolveSwapHotkeys({ ...base, recommendedHotkey: null, destHotkey: THIRD }).destHotkey
        ).toBe(THIRD);
    });
});

describe('shownValidators', () => {
    const live = {
        sourceHotkey: OTHER,
        destHotkey: TAO_APP_VALIDATOR,
        sourceOffered: true,
        destOffered: false,
    };

    it('names the form’s own validators when no flight holds it', () => {
        expect(shownValidators({ ...live, signed: null })).toEqual({
            sourceHotkey: OTHER,
            destHotkey: TAO_APP_VALIDATOR,
            sourceShown: true,
            destShown: false,
        });
    });

    it('names the signed trade over a flight, even where the gear has turned the recommendation on since', () => {
        // Signed in Advanced onto THIRD; the form now resolves to TAO.app and asks nothing.
        expect(shownValidators({ ...live, signed: { hotkey: OTHER, destHotkey: THIRD } })).toEqual({
            sourceHotkey: OTHER,
            destHotkey: THIRD,
            sourceShown: true,
            destShown: true,
        });
    });

    it('keeps each row as the form would have it when the signed trade matches the form', () => {
        expect(
            shownValidators({ ...live, signed: { hotkey: OTHER, destHotkey: TAO_APP_VALIDATOR } })
        ).toMatchObject({ sourceShown: true, destShown: false });
    });

    it('says no validator over a trade that named none — never a blank row or "choose"', () => {
        // All positions: no single source. Each position kept its own validator: no
        // destination, even where the form would ask for one now.
        expect(
            shownValidators({
                ...live,
                destOffered: true,
                signed: { hotkey: '', destHotkey: '' },
            })
        ).toMatchObject({ sourceShown: false, destShown: false });
    });

    it('says the signed source even where the form now draws from all positions', () => {
        expect(
            shownValidators({
                ...live,
                sourceHotkey: '',
                sourceOffered: false,
                signed: { hotkey: THIRD, destHotkey: TAO_APP_VALIDATOR },
            })
        ).toMatchObject({ sourceHotkey: THIRD, sourceShown: true });
    });
});

// The form over a flight reads the flight's own snapshot, names its validators and receives its
// output by the rule above: drawn in swap-form.test.ts ("the form over a trade in flight").
