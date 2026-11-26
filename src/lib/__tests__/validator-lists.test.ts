import {
    apyRowName,
    buildRootValidators,
    buildSubnetValidatorChoices,
    buildSubnetValidators,
    currentObservations,
    latestRunRows,
    rootValidatorChoices,
    DEFAULT_VALIDATOR_SORT,
    findValidatorByName,
    knownValidator,
    nextValidatorSort,
    sortValidatorRows,
    validatorListRows,
    validatorApyText,
    validatorColumnWidths,
    validatorRowLabel,
    STALE_BEHIND_NEWEST_MS,
} from '../validator-lists';
import { TAO_APP_VALIDATOR } from '../swap/validators';
import { NO_FIGURE } from '../format-utils';
import type { MetagraphItem, ValidatorApyObservation, ValidatorIdentity } from '@/src/types/api';

const apyRow = (
    hotkey: string,
    timestamp: string,
    overrides: Partial<ValidatorApyObservation> = {}
): ValidatorApyObservation => ({
    timestamp,
    netuid: 0,
    hotkey,
    validator_name: hotkey,
    alpha_apy: 5,
    vtrust: 0,
    alpha_dividends_per_hotkey: 2,
    alpha_stake: 100,
    nominated_stake: 100,
    ...overrides,
});

const metagraphRow = (hotkey: string, alpha_stake: number): MetagraphItem => ({
    block_number: 9118405,
    netuid: 0,
    uid: 0,
    hotkey,
    alpha_stake,
});

const identity = (hotkey: string, name: string, image?: string): ValidatorIdentity => ({
    hotkey,
    name,
    ...(image === undefined ? {} : { image }),
});

describe('latestRunRows', () => {
    // The shape production served on 27.09: one run of the job, plus a validator whose
    // last row was two days old because every run since skipped it.
    it('keeps the newest run and drops a row left behind by it', () => {
        const rows = [
            apyRow('fresh-a', '2026-09-27T09:07:26'),
            apyRow('fresh-b', '2026-09-27T09:07:26'),
            apyRow('left-behind', '2026-09-25T12:07:21'),
        ];
        expect(latestRunRows(rows).map(row => row.hotkey)).toEqual(['fresh-a', 'fresh-b']);
    });

    it('has nothing to say about an empty feed', () => {
        expect(latestRunRows([])).toEqual([]);
    });
});

describe('currentObservations', () => {
    const newest = '2026-09-27T09:00:00';

    it('keeps a row exactly a day behind the freshest one', () => {
        const rows = [apyRow('a', newest), apyRow('b', '2026-09-26T09:00:00')];
        expect(currentObservations(rows).map(row => row.hotkey)).toEqual(['a', 'b']);
    });

    it('drops a row further behind than a day', () => {
        const rows = [apyRow('a', newest), apyRow('stale', '2026-09-26T08:59:59')];
        expect(currentObservations(rows).map(row => row.hotkey)).toEqual(['a']);
    });

    it('measures against the subnet, not the clock, so a daily epoch survives', () => {
        // Both rows are days old; the subnet simply steps once a day.
        const rows = [apyRow('a', '2026-09-26T21:06:36'), apyRow('b', '2026-09-26T21:06:36')];
        expect(currentObservations(rows)).toHaveLength(2);
    });

    it('is not switched off by a single unreadable stamp', () => {
        const rows = [
            apyRow('a', newest),
            apyRow('broken', 'not-a-time'),
            apyRow('stale', '2026-09-25T09:00:00'),
        ];
        // The unreadable row is kept — it cannot be judged — but the stale one still goes.
        expect(currentObservations(rows).map(row => row.hotkey)).toEqual(['a', 'broken']);
    });

    it('reads times without a zone as UTC', () => {
        // A phone on a +02:00 zone would otherwise shift both stamps and could move a row
        // across the threshold; the gap here is exactly the threshold.
        const rows = [apyRow('a', '2026-09-27T09:00:00'), apyRow('b', '2026-09-26T09:00:00')];
        const gap = Date.parse('2026-09-27T09:00:00Z') - Date.parse('2026-09-26T09:00:00Z');
        expect(gap).toBe(STALE_BEHIND_NEWEST_MS);
        expect(currentObservations(rows)).toHaveLength(2);
    });
});

describe('apyRowName', () => {
    it('reads a name equal to the hotkey as no name at all', () => {
        expect(apyRowName(apyRow('5abc', '2026-09-27T09:00:00'))).toBe('');
    });

    it('passes a real name through', () => {
        expect(
            apyRowName(apyRow('5abc', '2026-09-27T09:00:00', { validator_name: 'Taostats' }))
        ).toBe('Taostats');
    });
});

describe('buildRootValidators', () => {
    const newest = '2026-09-27T09:07:26';

    it('takes membership and stake from the metagraph alone', () => {
        // The APY row's own stake excludes the fund's root slot; the column shows one
        // definition, the chain's.
        const validators = buildRootValidators(
            [metagraphRow('5a', 2907.9)],
            [apyRow('5a', newest, { nominated_stake: 2900.1 })],
            []
        );
        expect(validators).toHaveLength(1);
        expect(validators[0].stakeTao).toBe(2907.9);
    });

    it('leaves APY and dividends null for a validator with no row in the newest run', () => {
        const validators = buildRootValidators(
            [metagraphRow('5a', 10), metagraphRow('5dust', 900)],
            [apyRow('5a', newest), apyRow('5dust', '2026-09-25T12:07:21')],
            []
        );
        const dust = validators.find(validator => validator.hotkey === '5dust');
        expect(dust).toMatchObject({ apy: null, dividendsPerDay: null, stakeTao: 900 });
    });

    it('names and illustrates a validator from its identity', () => {
        const validators = buildRootValidators(
            [metagraphRow('5a', 10)],
            [apyRow('5a', newest)],
            [identity('5a', 'Taostats', 'https://example.com/logo.png')]
        );
        expect(validators[0]).toMatchObject({
            name: 'Taostats',
            logoUrl: 'https://example.com/logo.png',
        });
    });

    it('falls back to the name the APY row carries when identities are missing', () => {
        const validators = buildRootValidators(
            [metagraphRow('5a', 10)],
            [apyRow('5a', newest, { validator_name: 'Taostats' })],
            []
        );
        expect(validators[0]).toMatchObject({ name: 'Taostats', logoUrl: '' });
    });

    it('leaves the name empty when nobody has one', () => {
        const validators = buildRootValidators(
            [metagraphRow('5a', 10)],
            [apyRow('5a', newest)],
            []
        );
        expect(validators[0].name).toBe('');
    });

    it('holds no validator the metagraph does not', () => {
        const validators = buildRootValidators([], [apyRow('5gone', newest)], []);
        expect(validators).toEqual([]);
    });
});

describe('buildSubnetValidatorChoices', () => {
    const newest = '2026-09-27T09:00:00';

    it('shows what stakers hold on the validator, on this subnet', () => {
        const choices = buildSubnetValidatorChoices(
            [apyRow('5a', newest, { netuid: 8, nominated_stake: 1234, alpha_stake: 9999 })],
            [],
            TAO_APP_VALIDATOR
        );
        expect(choices.find(choice => choice.hotkey === '5a')?.totalStake).toBe(1234);
    });

    it('drops a validator that stopped paying more than a day ago', () => {
        const choices = buildSubnetValidatorChoices(
            [apyRow('5a', newest), apyRow('5stopped', '2026-09-25T09:00:00')],
            [],
            TAO_APP_VALIDATOR
        );
        expect(choices.map(choice => choice.hotkey)).not.toContain('5stopped');
    });

    it('pins TAO.app first even on a subnet that pays it nothing', () => {
        const choices = buildSubnetValidatorChoices([apyRow('5a', newest)], [], TAO_APP_VALIDATOR);
        expect(choices[0]).toMatchObject({ hotkey: TAO_APP_VALIDATOR, totalStake: null });
    });

    it('keeps the row TAO.app has of its own when the subnet pays it', () => {
        const choices = buildSubnetValidatorChoices(
            [apyRow(TAO_APP_VALIDATOR, newest, { nominated_stake: 42 }), apyRow('5a', newest)],
            [],
            TAO_APP_VALIDATOR
        );
        expect(choices[0]).toMatchObject({ hotkey: TAO_APP_VALIDATOR, totalStake: 42 });
        expect(choices.filter(choice => choice.hotkey === TAO_APP_VALIDATOR)).toHaveLength(1);
    });
});

describe('buildSubnetValidators', () => {
    const newest = '2026-09-27T09:00:00';

    it('lists everyone the subnet pays, largest stake first, and never pins TAO.app', () => {
        const validators = buildSubnetValidators(
            [
                apyRow('5small', newest, { nominated_stake: 10 }),
                apyRow('5big', newest, { nominated_stake: 900 }),
                apyRow('5mid', newest, { nominated_stake: 300 }),
            ],
            []
        );
        expect(validators.map(validator => validator.hotkey)).toEqual(['5big', '5mid', '5small']);
        expect(validators.map(validator => validator.hotkey)).not.toContain(TAO_APP_VALIDATOR);
    });

    it('settles equal stakes by hotkey, so two reads never shuffle the rows', () => {
        const rows = [
            apyRow('5b', newest, { nominated_stake: 5 }),
            apyRow('5a', newest, { nominated_stake: 5 }),
        ];
        expect(buildSubnetValidators(rows, []).map(validator => validator.hotkey)).toEqual([
            '5a',
            '5b',
        ]);
        expect(
            buildSubnetValidators([...rows].reverse(), []).map(validator => validator.hotkey)
        ).toEqual(['5a', '5b']);
    });

    it("takes the identity's name and logo, and the row's alpha rate and subnet stake", () => {
        const [validator] = buildSubnetValidators(
            [
                apyRow('5a', newest, {
                    netuid: 8,
                    alpha_apy: 12.5,
                    nominated_stake: 1234,
                    alpha_stake: 9999,
                }),
            ],
            [identity('5a', 'Kraken', 'https://logo.example/k.png')]
        );
        expect(validator).toEqual({
            hotkey: '5a',
            name: 'Kraken',
            logoUrl: 'https://logo.example/k.png',
            apy: 12.5,
            stake: 1234,
        });
    });

    it('keeps a rate that was not computed as missing, and a validator with no name nameless', () => {
        const [validator] = buildSubnetValidators([apyRow('5a', newest, { alpha_apy: null })], []);
        expect(validator).toMatchObject({ name: '', logoUrl: '', apy: null });
    });

    it('lists a validator once and drops one that stopped paying', () => {
        const validators = buildSubnetValidators(
            [apyRow('5a', newest), apyRow('5a', newest), apyRow('5stopped', '2026-09-25T09:00:00')],
            []
        );
        expect(validators.map(validator => validator.hotkey)).toEqual(['5a']);
    });

    it('is the list the swap picker offers, the pin aside', () => {
        const rows = [
            apyRow('5a', newest, { nominated_stake: 7 }),
            apyRow('5b', newest, { nominated_stake: 70 }),
        ];
        const choices = buildSubnetValidatorChoices(rows, [identity('5a', 'A')], null);
        expect(choices).toEqual(
            buildSubnetValidators(rows, [identity('5a', 'A')]).map(validator => ({
                hotkey: validator.hotkey,
                name: validator.name,
                totalStake: validator.stake,
            }))
        );
    });
});

describe('validatorApyText', () => {
    it('states a rate to two places, and a rate that was not computed as missing', () => {
        expect(validatorApyText(12.5)).toBe('12.50%');
        expect(validatorApyText(0)).toBe('0.00%');
        expect(validatorApyText(null)).toBe(NO_FIGURE);
    });
});

describe('validatorRowLabel', () => {
    it('calls TAO.app by the name the app shows everywhere', () => {
        expect(validatorRowLabel(TAO_APP_VALIDATOR, '')).toEqual({ label: 'TAOApp', named: true });
    });

    it('leads with the address when the validator has no name, and says so', () => {
        const { label, named } = validatorRowLabel(
            '5FbhxeEbXa7ZusYUas2dmE7112ZevekcDQMWMnbX6eUG5Ue',
            ''
        );
        expect(named).toBe(false);
        expect(label).toContain('…');
        expect(label).not.toBe('5FbhxeEbXa7ZusYUas2dmE7112ZevekcDQMWMnbX6eUG5Ue');
    });

    it('uses the name when there is one', () => {
        expect(validatorRowLabel('5a', 'Taostats')).toEqual({ label: 'Taostats', named: true });
    });
});

describe('rootValidatorChoices off Finney', () => {
    it('lists only Root’s members, by stake, with no recommendation pinned', () => {
        const validators = buildRootValidators(
            [metagraphRow('5small', 10), metagraphRow('5big', 900)],
            [],
            []
        );
        expect(rootValidatorChoices(validators, null).map(choice => choice.hotkey)).toEqual([
            '5big',
            '5small',
        ]);
    });
});

describe('rootValidatorChoices', () => {
    it('orders the Root list as the picker wants it', () => {
        const validators = buildRootValidators(
            [
                metagraphRow('5small', 10),
                metagraphRow('5big', 900),
                metagraphRow(TAO_APP_VALIDATOR, 5),
            ],
            [],
            []
        );
        expect(
            rootValidatorChoices(validators, TAO_APP_VALIDATOR).map(choice => choice.hotkey)
        ).toEqual([TAO_APP_VALIDATOR, '5big', '5small']);
    });
});

describe('validator list sorting', () => {
    const rows = validatorListRows([
        { hotkey: '5c', name: 'Charlie', logoUrl: '', apy: 12, stake: 50 },
        { hotkey: '5a', name: 'alpha', logoUrl: '', apy: null, stake: 900 },
        { hotkey: '5b', name: '', logoUrl: '', apy: 30, stake: 50 },
    ]);
    const order = (sort: Parameters<typeof sortValidatorRows>[1]) =>
        sortValidatorRows(rows, sort).map(row => row.hotkey);

    it('labels each row as the list shows it, the address for a validator without a name', () => {
        expect(rows.map(row => [row.name, row.named])).toEqual([
            ['Charlie', true],
            ['alpha', true],
            [rows[2].name, false],
        ]);
        expect(rows[2].name).not.toBe('');
    });

    it('opens on the largest stake, equal stakes settled by hotkey', () => {
        expect(DEFAULT_VALIDATOR_SORT).toEqual({ key: 'stake', direction: 'desc' });
        expect(order(DEFAULT_VALIDATOR_SORT)).toEqual(['5a', '5b', '5c']);
        expect(order({ key: 'stake', direction: 'asc' })).toEqual(['5b', '5c', '5a']);
    });

    it('counts a rate that was not computed as the lowest', () => {
        expect(order({ key: 'apy', direction: 'desc' })).toEqual(['5b', '5c', '5a']);
        expect(order({ key: 'apy', direction: 'asc' })).toEqual(['5a', '5c', '5b']);
    });

    it('orders names as they read', () => {
        // The unnamed row is labelled by its address, which reads before any name.
        expect(order({ key: 'name', direction: 'asc' })).toEqual(['5b', '5a', '5c']);
        expect(order({ key: 'name', direction: 'desc' })).toEqual(['5c', '5a', '5b']);
    });

    it('settles equal names and equal or missing rates by hotkey, both ways', () => {
        const ties = validatorListRows([
            { hotkey: '5z', name: 'Same', logoUrl: '', apy: null, stake: 1 },
            { hotkey: '5y', name: 'Same', logoUrl: '', apy: null, stake: 1 },
        ]);
        for (const sort of [
            { key: 'name', direction: 'asc' },
            { key: 'name', direction: 'desc' },
            { key: 'apy', direction: 'asc' },
            { key: 'apy', direction: 'desc' },
        ] as const) {
            expect(sortValidatorRows(ties, sort).map(row => row.hotkey)).toEqual(['5y', '5z']);
        }
    });

    it('leaves the rows it was given as they were', () => {
        const before = rows.map(row => row.hotkey);
        sortValidatorRows(rows, { key: 'apy', direction: 'asc' });
        expect(rows.map(row => row.hotkey)).toEqual(before);
    });

    it("opens a subnet's tab in the order the subnet list is built in", () => {
        const newest = '2026-09-27T09:00:00';
        const built = buildSubnetValidators(
            [
                apyRow('5b', newest, { nominated_stake: 5 }),
                apyRow('5a', newest, { nominated_stake: 5 }),
                apyRow('5c', newest, { nominated_stake: 70 }),
            ],
            []
        );
        expect(
            sortValidatorRows(validatorListRows(built), DEFAULT_VALIDATOR_SORT).map(
                row => row.hotkey
            )
        ).toEqual(built.map(validator => validator.hotkey));
    });

    it('turns a column around on a second tap, and starts another where it reads best', () => {
        expect(nextValidatorSort({ key: 'stake', direction: 'asc' }, 'stake')).toEqual({
            key: 'stake',
            direction: 'desc',
        });
        expect(nextValidatorSort({ key: 'apy', direction: 'desc' }, 'apy')).toEqual({
            key: 'apy',
            direction: 'asc',
        });
        expect(nextValidatorSort(DEFAULT_VALIDATOR_SORT, 'stake')).toEqual({
            key: 'stake',
            direction: 'asc',
        });
        expect(nextValidatorSort(DEFAULT_VALIDATOR_SORT, 'name')).toEqual({
            key: 'name',
            direction: 'asc',
        });
        expect(nextValidatorSort({ key: 'name', direction: 'asc' }, 'apy')).toEqual({
            key: 'apy',
            direction: 'desc',
        });
    });
});

describe('validatorColumnWidths', () => {
    // dataListMark.slot 36 + spacing.sm 8; componentSizes.touchTarget 44; screenPadding 12.
    const geometry = { screenPadding: 12, markSlot: 44, touchTarget: 44 };

    it('keeps the natural widths while they fit', () => {
        expect(validatorColumnWidths({ windowWidth: 375, fontScale: 1, ...geometry })).toEqual({
            apy: 84,
            stake: 100,
        });
    });

    it('shares the budget at large fonts and never surrenders the name strip', () => {
        const budget = 375 - 12 * 2 - 44 - 44 * 2;
        const { apy, stake } = validatorColumnWidths({
            windowWidth: 375,
            fontScale: 2,
            ...geometry,
        });
        expect(apy).toBe(Math.round(budget / 2));
        expect(stake).toBe(budget - apy);
        // What is left of the row is the logo slot plus two touch targets of name.
        expect(375 - 12 * 2 - apy - stake).toBe(44 + 44 * 2);
    });

    it('floors both columns at a touch target on a window with no budget', () => {
        expect(validatorColumnWidths({ windowWidth: 200, fontScale: 2, ...geometry })).toEqual({
            apy: 44,
            stake: 44,
        });
    });
});

describe('findValidatorByName', () => {
    const noRoot = new Set<string>();
    const directory = [
        identity('5kraken', 'Kraken'),
        identity('5labs', '  Crucible   Labs '),
        identity('5dup1', 'Twin'),
        identity('5dup2', 'twin'),
        identity('5empty', ''),
        identity('5fake', 'TAOApp'),
    ];

    it('finds a validator by the name the directory gives it, in any case', () => {
        expect(findValidatorByName(directory, 'kraken', noRoot)).toEqual({
            hotkey: '5kraken',
            name: 'Kraken',
        });
        expect(findValidatorByName(directory, ' crucible labs ', noRoot)).toEqual({
            hotkey: '5labs',
            name: 'Crucible   Labs',
        });
    });

    it('finds TAOApp by our own label, never an entry that only calls itself that', () => {
        expect(findValidatorByName(directory, 'taoapp', noRoot)).toEqual({
            hotkey: TAO_APP_VALIDATOR,
            name: 'TAOApp',
        });
        expect(findValidatorByName([identity('5fake', 'TAOApp')], 'TAOApp', noRoot)?.hotkey).toBe(
            TAO_APP_VALIDATOR
        );
    });

    it('takes the hotkey registered on Root when a validator runs several under one name', () => {
        const many = [
            identity('5k-sn1', 'Kraken'),
            identity('5k-root', 'Kraken'),
            identity('5k-sn64', 'Kraken'),
        ];
        expect(findValidatorByName(many, 'kraken', new Set(['5k-root', '5other']))).toEqual({
            hotkey: '5k-root',
            name: 'Kraken',
        });
        // Without one on Root, or with two there, no hotkey is it.
        expect(findValidatorByName(many, 'kraken', noRoot)).toBeNull();
        expect(findValidatorByName(many, 'kraken', new Set(['5k-sn1', '5k-root']))).toBeNull();
    });

    it('folds marks: a plain keyboard finds a name written with them', () => {
        expect(findValidatorByName([identity('5rio', 'Río')], 'rio', noRoot)).toEqual({
            hotkey: '5rio',
            name: 'Río',
        });
        // Names that fold together are one shared name: the Root rule decides.
        const twins = [identity('5a', 'Río'), identity('5b', 'Rio')];
        expect(findValidatorByName(twins, 'rio', noRoot)).toBeNull();
        expect(findValidatorByName(twins, 'río', new Set(['5b']))?.hotkey).toBe('5b');
        // Our own label folds by the same rule, and an impostor still never takes it.
        expect(findValidatorByName(directory, 'tãoapp', noRoot)?.hotkey).toBe(TAO_APP_VALIDATOR);
    });

    it('finds nobody for a name two validators share, an empty name, or no match', () => {
        expect(findValidatorByName(directory, 'twin', noRoot)).toBeNull();
        // Two validators sharing a name: the one on Root is the one people mean by it.
        expect(findValidatorByName(directory, 'twin', new Set(['5dup2']))?.hotkey).toBe('5dup2');
        expect(findValidatorByName(directory, '', noRoot)).toBeNull();
        expect(findValidatorByName(directory, 'nobody', noRoot)).toBeNull();
        expect(findValidatorByName([], 'kraken', noRoot)).toBeNull();
    });
});

describe('knownValidator', () => {
    const directory = [identity('5named', 'Kraken'), identity('5blank', '')];

    it('opens a hotkey the app knows as a validator, named when the directory names it', () => {
        expect(knownValidator(directory, new Set(), '5named')).toEqual({
            hotkey: '5named',
            name: 'Kraken',
        });
        expect(knownValidator(directory, new Set(), '5blank')).toEqual({ hotkey: '5blank' });
        expect(knownValidator([], new Set(['5root']), '5root')).toEqual({ hotkey: '5root' });
        expect(knownValidator([], new Set(), TAO_APP_VALIDATOR)).toEqual({
            hotkey: TAO_APP_VALIDATOR,
            name: 'TAOApp',
        });
    });

    it('does not take any other address for a validator', () => {
        expect(knownValidator(directory, new Set(['5root']), '5wallet')).toBeNull();
    });
});
