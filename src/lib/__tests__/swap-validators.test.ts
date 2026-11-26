import {
    TAO_APP_VALIDATOR,
    TAO_APP_VALIDATOR_LABEL,
    filterValidatorChoices,
    pickerChoices,
    pinRecommended,
    resolveRecommendedValidator,
    manualHotkeyReason,
    orderValidatorChoices,
    sortValidatorChoices,
    validatorDisplayName,
    type ValidatorChoice,
} from '../swap/validators';

const choice = (hotkey: string, totalStake: number, name = ''): ValidatorChoice => ({
    hotkey,
    name,
    totalStake,
});

describe('resolveRecommendedValidator', () => {
    const base = {
        enabled: true,
        operation: 'stake' as const,
        destinationNetuid: 5,
        recommendedHotkey: TAO_APP_VALIDATOR as string | null,
    };

    it('picks the TAOApp validator by default', () => {
        expect(resolveRecommendedValidator(base)).toEqual({
            status: 'resolved',
            hotkey: TAO_APP_VALIDATOR,
            label: TAO_APP_VALIDATOR_LABEL,
        });
    });

    it('needs no destination validator when the preference is off', () => {
        expect(resolveRecommendedValidator({ ...base, enabled: false }).status).toBe(
            'not_required'
        );
    });

    it('needs no destination validator when selling', () => {
        expect(resolveRecommendedValidator({ ...base, operation: 'unstake' }).status).toBe(
            'not_required'
        );
    });

    it('needs no destination validator without a destination subnet', () => {
        expect(resolveRecommendedValidator({ ...base, destinationNetuid: null }).status).toBe(
            'not_required'
        );
    });

    it('still recommends TAOApp when the source is a different validator', () => {
        const resolved = resolveRecommendedValidator({ ...base, excludeHotkey: 'someone-else' });
        expect(resolved).toEqual({
            status: 'resolved',
            hotkey: TAO_APP_VALIDATOR,
            label: TAO_APP_VALIDATOR_LABEL,
        });
    });

    it('names no one else when the stake already sits on TAOApp — the user chooses', () => {
        expect(
            resolveRecommendedValidator({
                ...base,
                operation: 'swap',
                excludeHotkey: TAO_APP_VALIDATOR,
            })
        ).toEqual({ status: 'unavailable', reason: 'source_is_recommended' });
    });
});

describe('sortValidatorChoices', () => {
    it('puts TAOApp first regardless of stake', () => {
        const sorted = sortValidatorChoices(
            [choice('big', 900), choice(TAO_APP_VALIDATOR, 1), choice('mid', 500)],
            TAO_APP_VALIDATOR
        );
        expect(sorted.map(c => c.hotkey)).toEqual([TAO_APP_VALIDATOR, 'big', 'mid']);
    });

    it('orders the rest by stake, descending', () => {
        expect(
            sortValidatorChoices(
                [choice('a', 1), choice('b', 3), choice('c', 2)],
                TAO_APP_VALIDATOR
            ).map(c => c.hotkey)
        ).toEqual(['b', 'c', 'a']);
    });

    it('does not mutate the input', () => {
        const input = [choice('a', 1), choice('b', 3)];
        sortValidatorChoices(input, TAO_APP_VALIDATOR);
        expect(input.map(c => c.hotkey)).toEqual(['a', 'b']);
    });

    it('puts an unknown amount last: it claims no size', () => {
        const sorted = sortValidatorChoices(
            [{ hotkey: 'unknown', name: '', totalStake: null }, choice('a', 1)],
            TAO_APP_VALIDATOR
        );
        expect(sorted.map(c => c.hotkey)).toEqual(['a', 'unknown']);
    });
});

describe('orderValidatorChoices', () => {
    it('puts the recommendation in, first, and the rest by stake — for every list alike', () => {
        expect(
            orderValidatorChoices([choice('small', 1), choice('big', 9)], TAO_APP_VALIDATOR)
        ).toEqual([
            { hotkey: TAO_APP_VALIDATOR, name: '', totalStake: null },
            choice('big', 9),
            choice('small', 1),
        ]);
        // Listed already: moved first with its own stake, not repeated.
        expect(
            orderValidatorChoices(
                [choice('big', 9), choice(TAO_APP_VALIDATOR, 2)],
                TAO_APP_VALIDATOR
            ).map(entry => [entry.hotkey, entry.totalStake])
        ).toEqual([
            [TAO_APP_VALIDATOR, 2],
            ['big', 9],
        ]);
        expect(orderValidatorChoices([choice('small', 1), choice('big', 9)], null)).toEqual([
            choice('big', 9),
            choice('small', 1),
        ]);
    });
});

describe('pickerChoices', () => {
    it('lists its own validators the list left out, once, after the list, less the excluded', () => {
        expect(
            pickerChoices(
                [choice('a', 9), choice('b', 1)],
                [choice('b', 0, 'Bee'), choice('own', 0, 'Own'), choice('gone', 0)],
                'gone'
            )
        ).toEqual([choice('a', 9), choice('b', 1), choice('own', 0, 'Own')]);
        expect(pickerChoices([choice('a', 9)], [], 'a')).toEqual([]);
    });
});

describe('pinRecommended', () => {
    it('adds nothing and orders by stake alone with no recommendation', () => {
        expect(pinRecommended([choice('a', 1)], null)).toEqual([choice('a', 1)]);
        expect(
            sortValidatorChoices(
                [choice('small', 1), choice(TAO_APP_VALIDATOR, 2), choice('big', 9)],
                null
            ).map(c => c.hotkey)
        ).toEqual(['big', TAO_APP_VALIDATOR, 'small']);
    });

    it('adds TAOApp, without an amount, when the list has none', () => {
        const pinned = pinRecommended([choice('a', 1)], TAO_APP_VALIDATOR);
        expect(pinned[0]).toEqual({ hotkey: TAO_APP_VALIDATOR, name: '', totalStake: null });
    });

    it('leaves the list alone when TAOApp is already in it', () => {
        const pinned = pinRecommended(
            [choice('a', 1), choice(TAO_APP_VALIDATOR, 42)],
            TAO_APP_VALIDATOR
        );
        expect(pinned.filter(c => c.hotkey === TAO_APP_VALIDATOR)).toEqual([
            choice(TAO_APP_VALIDATOR, 42),
        ]);
    });

    it('does not mutate the input', () => {
        const input = [choice('a', 1)];
        pinRecommended(input, TAO_APP_VALIDATOR);
        expect(input).toHaveLength(1);
    });
});

describe('manualHotkeyReason', () => {
    const base = { failed: false, listed: [choice('a', 1)], available: [choice('a', 1)] };

    it('names a subnet with no validators apart from one where only the source is left', () => {
        expect(manualHotkeyReason({ ...base, listed: [], available: [] })).toBe('no_validators');
        expect(manualHotkeyReason({ ...base, available: [] })).toBe('no_other_validator');
    });

    it('recommends nothing off Finney: the user names the validator', () => {
        expect(
            resolveRecommendedValidator({
                enabled: true,
                operation: 'stake',
                destinationNetuid: 5,
                recommendedHotkey: null,
            })
        ).toEqual({ status: 'unavailable', reason: 'no_recommendation' });
    });

    it('names a failed read', () => {
        expect(manualHotkeyReason({ ...base, failed: true })).toBe('load_failed');
    });

    // A subnet nobody else currently earns on: TAOApp is pinned, and the move is off TAOApp.
    it('names the empty list when the excluded validator was the only one left', () => {
        expect(manualHotkeyReason({ ...base, available: [] })).toBe('no_other_validator');
    });

    it('waits while the list is still loading', () => {
        expect(manualHotkeyReason({ ...base, available: null })).toBeNull();
    });

    it('asks for nothing when there is a list', () => {
        expect(manualHotkeyReason(base)).toBeNull();
    });
});

describe('filterValidatorChoices', () => {
    const list = [
        { hotkey: TAO_APP_VALIDATOR, name: '', totalStake: 5_530 },
        {
            hotkey: '5Fbh5xeEbXa7ZusYUas2dmE7112ZevekcDQMWMnbX6eUG5Ue',
            name: 'Taostats',
            totalStake: 203_430,
        },
        { hotkey: '5ENsvf8JGeGtv368o12RhFdkXjCsz5WaZfMCSZrrt12oPZgv', name: '', totalStake: 12 },
    ];

    it('returns everything for an empty query', () => {
        expect(filterValidatorChoices(list, '   ')).toHaveLength(3);
    });

    it('matches the name, case-insensitively', () => {
        expect(filterValidatorChoices(list, 'taost').map(v => v.name)).toEqual(['Taostats']);
    });

    it('finds TAOApp by the name it is shown under, not the one the directory gave it', () => {
        // The directory returns no name for it; the row still says TAOApp, so search must too.
        expect(filterValidatorChoices(list, 'taoapp').map(v => v.hotkey)).toEqual([
            TAO_APP_VALIDATOR,
        ]);
    });

    it('matches a pasted hotkey', () => {
        expect(filterValidatorChoices(list, '5ENsvf8').map(v => v.totalStake)).toEqual([12]);
    });

    it('returns nothing rather than everything when nothing matches', () => {
        expect(filterValidatorChoices(list, 'zzz')).toEqual([]);
    });
});

describe('validatorDisplayName', () => {
    it('names TAOApp whatever fallback the caller offers', () => {
        // The directory returns no name for it, and the row would otherwise show an address.
        expect(validatorDisplayName(TAO_APP_VALIDATOR, '')).toBe('TAOApp');
        expect(validatorDisplayName(TAO_APP_VALIDATOR, '5CoZ…bifj')).toBe('TAOApp');
    });

    it('uses the fallback the caller chose for everyone else', () => {
        // The picker offers a directory name; a row with no directory offers an address.
        expect(validatorDisplayName('5Fbh', 'Taostats')).toBe('Taostats');
        expect(validatorDisplayName('5Fbh', '5Fbh…G5Ue')).toBe('5Fbh…G5Ue');
    });

    it('trims, so an all-blank name reads as absent rather than as a space', () => {
        expect(validatorDisplayName('5Fbh', '  ')).toBe('');
    });
});
