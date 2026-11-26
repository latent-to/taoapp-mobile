import {
    isSavantCommandsHelp,
    resolveSavantCommand,
    type SavantCommandCatalog,
} from '@/src/lib/savant-commands';
import { helpTopic } from '@/src/lib/help-topics';
import { parseSubnetReference } from '@/src/lib/subnet-reference';

type Target = { route: string };

const catalog: SavantCommandCatalog<Target> = {
    moreRows: [
        { title: 'Manage accounts', target: { route: 'Accounts' } },
        { title: 'Ledger devices', target: { route: 'Ledger' } },
        { title: 'My validators', target: { route: 'MyValidators' } },
        { title: 'Settings', target: { route: 'Settings' } },
    ],
    settingsPages: [
        { id: 'Ledger', title: 'Ledger devices' },
        { id: 'AppLock', title: 'App Lock' },
        { id: 'FiatCurrency', title: 'Fiat currency' },
        { id: 'Savant', title: 'Savant' },
    ],
    subnets: [
        { netuid: 1, name: 'Apex' },
        { netuid: 14, name: 'Taoshi' },
        { netuid: 35, name: 'Unknown' },
        { netuid: 42, name: 'unknown' },
        { netuid: 64, name: 'Chutes' },
        { netuid: 77, name: 'Wallet' },
        { netuid: 88, name: 'Validators' },
        { netuid: 99, name: 'Root' },
        { netuid: 113, name: '' },
        { netuid: 120, name: 'Night Validators' },
        { netuid: 62, name: 'Ridges' },
        { netuid: 30, name: 'Bet to Win' },
        { netuid: 31, name: 'Win' },
    ],
    currencies: [
        { code: 'eur', name: 'Euro' },
        { code: 'pln', name: 'Polish Złoty' },
        { code: 'try', name: 'Turkish Lira' },
        { code: 'usd', name: 'US Dollar' },
        { code: 'aud', name: 'Australian Dollar' },
    ],
};

const resolve = (text: string) => resolveSavantCommand(text, catalog);

describe('subnet reference', () => {
    it('reads the spellings the chat links, as the whole phrase only', () => {
        for (const phrase of ['SN 14', 'sn14', 'Subnet 14', 'subnet14', '  SN  14 ']) {
            expect(parseSubnetReference(phrase)).toBe(14);
        }
        for (const phrase of ['SN 14 price', 'the SN 14', 'SN', 'subnet', 'SN 12345']) {
            expect(parseSubnetReference(phrase)).toBeNull();
        }
    });
});

describe('savant commands', () => {
    it.each([
        ['open wallet', { kind: 'tab', tab: 'Wallet' }],
        ['Go to Swap.', { kind: 'tab', tab: 'Swap' }],
        ['take me to subnets please', { kind: 'tab', tab: 'Subnets' }],
        ['show metrics!', { kind: 'tab', tab: 'Metrics' }],
        ['open more', { kind: 'tab', tab: 'More' }],
        ['open settings', { kind: 'more', target: { route: 'Settings' } }],
        ['open my validators', { kind: 'more', target: { route: 'MyValidators' } }],
        ['open manage accounts', { kind: 'more', target: { route: 'Accounts' } }],
        ['open app lock', { kind: 'settings', page: 'AppLock' }],
        ['Open Fiat Currency', { kind: 'settings', page: 'FiatCurrency' }],
        ['show validators', { kind: 'screen', route: 'Validators' }],
        ['open halvings', { kind: 'screen', route: 'Halvings' }],
        ['open SN 14', { kind: 'subnet', netuid: 14, validators: false }],
        ['open subnet14', { kind: 'subnet', netuid: 14, validators: false }],
        ['open Apex', { kind: 'subnet', netuid: 1, validators: false }],
        ['open  apex ', { kind: 'subnet', netuid: 1, validators: false }],
        ['show validators of SN 14', { kind: 'subnet', netuid: 14, validators: true }],
        ['show SN 14 validators', { kind: 'subnet', netuid: 14, validators: true }],
        ['show chutes validators', { kind: 'subnet', netuid: 64, validators: true }],
        ['buy SN 14', { kind: 'trade', netuid: 14, direction: 'buy' }],
        ['sell subnet 14', { kind: 'trade', netuid: 14, direction: 'sell' }],
        ['buy Chutes', { kind: 'trade', netuid: 64, direction: 'buy' }],
    ])('"%s" is a command', (text, command) => {
        expect(resolve(text)).toEqual(command);
    });

    it.each([
        'what is swap',
        'show me how staking works',
        'show SN 14 price history',
        'open interest in SN 14',
        'buy 2 TAO of SN 13',
        'buy SN 14?',
        'open wallet?',
        'should I buy SN 14',
        'buy SN 14 now',
        'open swap and buy SN 14',
        'open the wallet',
        'show my wallet',
        'please open wallet',
        'open subnet',
        'open SN 0',
        'buy SN 0',
        'buy SN 999',
        'open unknown',
        'open root',
        'buy tao',
        'show validators for SN 14',
        'open savant',
        'open theme',
        'open walletplease',
        'buy',
        'wallet',
        'SN 14',
        '',
        '   ',
    ])('"%s" is a question', text => {
        expect(resolve(text)).toBeNull();
    });

    it("never lets a subnet's own name hide a place in the app", () => {
        // SN 77 calls itself "Wallet", SN 88 "Validators": the app's places come first.
        expect(resolve('open wallet')).toEqual({ kind: 'tab', tab: 'Wallet' });
        expect(resolve('show validators')).toEqual({ kind: 'screen', route: 'Validators' });
        // By number they are still reachable.
        expect(resolve('open SN 77')).toEqual({ kind: 'subnet', netuid: 77, validators: false });
    });

    it('opens a subnet that calls itself "… validators" by its whole name', () => {
        expect(resolve('open night validators')).toEqual({
            kind: 'subnet',
            netuid: 120,
            validators: false,
        });
        expect(resolve('show validators of night validators')).toEqual({
            kind: 'subnet',
            netuid: 120,
            validators: true,
        });
    });

    it('opens a door the hub and Settings both show by the hub', () => {
        expect(resolve('open ledger devices')).toEqual({
            kind: 'more',
            target: { route: 'Ledger' },
        });
    });

    it('names only what the network shows: a hidden page is not in the catalog', () => {
        const without = { ...catalog, settingsPages: [] };
        expect(resolveSavantCommand('open app lock', without)).toBeNull();
    });

    it('opens nothing about a subnet the app does not hold', () => {
        const empty = { ...catalog, subnets: [] };
        expect(resolveSavantCommand('open SN 14', empty)).toBeNull();
        expect(resolveSavantCommand('buy SN 14', empty)).toBeNull();
    });

    it('never carries an amount into a trade', () => {
        const command = resolve('buy SN 14');
        expect(command && Object.keys(command).sort()).toEqual(['direction', 'kind', 'netuid']);
    });

    describe('folds marks in names, as the currencies already match', () => {
        const accented = {
            ...catalog,
            subnets: [
                ...catalog.subnets,
                { netuid: 55, name: 'Złoty' },
                { netuid: 56, name: 'Ríver' },
                { netuid: 57, name: 'River' },
            ],
        };

        it('finds a subnet written with marks from a plain keyboard, and back', () => {
            expect(resolveSavantCommand('open zloty', accented)).toEqual({
                kind: 'subnet',
                netuid: 55,
                validators: false,
            });
            expect(resolveSavantCommand('buy złoty', accented)).toEqual({
                kind: 'trade',
                netuid: 55,
                direction: 'buy',
            });
        });

        it('treats names that fold together as one shared name', () => {
            expect(resolveSavantCommand('open river', accented)).toBeNull();
            expect(resolveSavantCommand('open ríver', accented)).toBeNull();
        });

        it('folds typed marks for door titles too, both ways', () => {
            const doors = {
                ...catalog,
                moreRows: [...catalog.moreRows, { title: 'Café', target: { route: 'Cafe' } }],
            };
            expect(resolveSavantCommand('open cafe', doors)).toEqual({
                kind: 'more',
                target: { route: 'Cafe' },
            });
            expect(resolveSavantCommand('open settïngs', doors)).toEqual({
                kind: 'more',
                target: { route: 'Settings' },
            });
        });

        it('folds the typed validator name for the directory', () => {
            expect(resolve('find validator Müller')).toEqual({
                kind: 'validator',
                name: 'muller',
            });
        });

        it('keeps τ the network word it is, never a name', () => {
            const tau = { ...catalog, subnets: [...catalog.subnets, { netuid: 58, name: 'τ' }] };
            expect(resolveSavantCommand('open τ', tau)).toBeNull();
        });

        it('keeps reserved words reserved with marks on them', () => {
            const reserved = {
                ...catalog,
                subnets: [...catalog.subnets, { netuid: 59, name: 'Tao' }],
            };
            expect(resolveSavantCommand('open tao', reserved)).toBeNull();
            expect(resolveSavantCommand('open táo', reserved)).toBeNull();
            expect(resolveSavantCommand('buy álpha', reserved)).toBeNull();
        });
    });
});

describe('savant commands for a currency', () => {
    it.each([
        ['set currency to EUR', 'eur'],
        ['change currency to euro', 'eur'],
        ['switch currency to Euro.', 'eur'],
        ['set the currency to eur', 'eur'],
        ['set currency eur', 'eur'],
        ['switch to EUR', 'eur'],
        ['change to euro please', 'eur'],
        ['set currency to Polish Złoty', 'pln'],
        ['set currency to polish zloty', 'pln'],
        ['switch to try', 'try'],
        ['set currency to TRY', 'try'],
        ['set currency to us dollar', 'usd'],
    ])('"%s" sets %s', (text, code) => {
        expect(resolve(text)).toEqual({ kind: 'currency', code });
    });

    it.each([
        'set currency to €',
        'set currency to $',
        'set currency to dollar',
        'set currency to zloty',
        'set currency to tao',
        'set currency to EUR?',
        'switch to swap',
        'change to wallet',
        'set currency',
        'what currency is EUR',
    ])('"%s" is a question', text => {
        expect(resolve(text)).toBeNull();
    });
});

describe('savant commands for a validator', () => {
    const hotkey = '5CoZxgtfhcJKX2HmkwnsN18KbaT9aih9eF3b6qVPTgAUbifj';

    it.each([
        ['find validator Kraken', 'kraken'],
        ['Find Validator  Kraken Labs.', 'kraken labs'],
        ['open validator taoapp', 'taoapp'],
        ['show validator TAO.com', 'tao.com'],
    ])('"%s" looks the name up', (text, name) => {
        expect(resolve(text)).toEqual({ kind: 'validator', name });
    });

    it('keeps a hotkey as it was typed, letter for letter', () => {
        expect(resolve(`find validator ${hotkey}`)).toEqual({ kind: 'validator', hotkey });
        expect(resolve(`Open Validator ${hotkey}.`)).toEqual({ kind: 'validator', hotkey });
    });

    it('leaves "show validators" the Root list and a subnet by its number', () => {
        expect(resolve('show validators')).toEqual({ kind: 'screen', route: 'Validators' });
        expect(resolve('show validators of SN 14')).toEqual({
            kind: 'subnet',
            netuid: 14,
            validators: true,
        });
    });

    it.each([
        'find validator',
        'find validators',
        'find validator?',
        'find a validator Kraken',
        'go to validator Kraken',
        'take me to validator Kraken',
    ])('"%s" is a question', text => {
        expect(resolve(text)).toBeNull();
    });
});

describe('savant commands for a swap', () => {
    const tao = { kind: 'freeTao' };
    const subnet = (netuid: number) => ({ kind: 'netuid', netuid });

    it.each([
        ['swap ridges to chutes', subnet(62), subnet(64)],
        ['swap TAO to SN 14', tao, subnet(14)],
        ['swap available tao for chutes', tao, subnet(64)],
        ['swap free tao into subnet 64', tao, subnet(64)],
        ['swap SN 64 to TAO', subnet(64), tao],
        ['swap chutes into root', subnet(64), subnet(0)],
        ['swap SN 0 to SN 14', subnet(0), subnet(14)],
        ['Swap Ridges to Chutes please', subnet(62), subnet(64)],
    ])('"%s" opens that pair', (text, source, dest) => {
        expect(resolve(text)).toEqual({ kind: 'swap', source, dest });
    });

    it('reads a subnet whose name holds "to" as one side', () => {
        // "Bet to Win" is one subnet; "Bet" is none, so only one reading names two sides.
        expect(resolve('swap bet to win to chutes')).toEqual({
            kind: 'swap',
            source: subnet(30),
            dest: subnet(64),
        });
    });

    it.each([
        'swap tao to tao',
        'swap chutes to SN 64',
        'swap root to root',
        'swap 2 tao to chutes',
        'swap tao to chutes 5',
        'swap chutes',
        'swap',
        'swap tao to unknown',
        'swap tao to chutes?',
        'should I swap tao to chutes',
    ])('"%s" is a question', text => {
        expect(resolve(text)).toBeNull();
    });

    it('is no swap when two readings each name two sides', () => {
        const ambiguous = {
            ...catalog,
            subnets: [
                { netuid: 40, name: 'Bet' },
                { netuid: 41, name: 'Bet to Win' },
                { netuid: 42, name: 'Win to Chutes' },
                { netuid: 64, name: 'Chutes' },
            ],
        };
        expect(resolveSavantCommand('swap bet to win to chutes', ambiguous)).toBeNull();
    });

    it('never carries an amount into a swap', () => {
        const command = resolve('swap tao to chutes');
        expect(command && Object.keys(command).sort()).toEqual(['dest', 'kind', 'source']);
    });
});

describe('the list of savant commands', () => {
    it.each(['/', '/help', ' /HELP ', '/Help'])('"%s" asks for the list', text => {
        expect(isSavantCommandsHelp(text)).toBe(true);
    });

    it.each(['help', '/helpme', 'what is /help', 'open /help', '', '//'])('"%s" does not', text => {
        expect(isSavantCommandsHelp(text)).toBe(false);
    });

    it('only shows examples that work as commands', () => {
        const topic = helpTopic('savant-commands');
        const examples = topic.body
            .flatMap(block => (typeof block === 'string' ? [] : block.list))
            .flatMap(item => item.slice(item.indexOf(': ') + 2).split(', '));
        expect(examples.length).toBeGreaterThan(15);
        const kinds = new Set<string>();
        for (const example of examples) {
            const command = resolve(example);
            expect([example, command]).not.toEqual([example, null]);
            if (command) kinds.add(command.kind);
        }
        // Every kind of command is shown by example; More doors and Settings pages are named
        // in words only, since a network may hide them.
        expect([...kinds].sort()).toEqual(
            ['currency', 'screen', 'subnet', 'swap', 'tab', 'trade', 'validator'].sort()
        );
    });
});
