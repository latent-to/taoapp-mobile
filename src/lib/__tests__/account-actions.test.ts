import {
    accountActions,
    isLastStoredAccount,
    removalKindOf,
    removalPlan,
    removalWarning,
    signingRowBlock,
} from '../account-actions';
import { ledgerActionOf } from '../ledger-action';
import { PURE_GONE_WORDS } from '../pure-flows';

const context = {};

describe('an account’s actions', () => {
    it('lists them in the extension’s order, after the account’s own page', () => {
        expect(accountActions({ source: 'created' }, context)).toEqual([
            'details',
            'copy',
            'rename',
            'reveal',
            'portfolio',
            'remove',
        ]);
    });

    it('shows a seed phrase only for keys that live on this device', () => {
        for (const source of ['created', 'imported'] as const) {
            expect(accountActions({ source }, context)).toContain('reveal');
        }
        for (const source of ['ledger', 'viewonly'] as const) {
            expect(accountActions({ source }, context)).not.toContain('reveal');
        }
    });

    it('never offers to switch: the Accounts sheet owns the active account', () => {
        expect(accountActions({ source: 'created' }, context)).not.toContain('use');
        expect(accountActions({ source: 'dev' }, context)).not.toContain('use');
    });

    it('offers its Ledger row where the one Ledger rule asks for an action, before the portfolio', () => {
        const ledger = { source: 'ledger' as const };
        for (const action of ['connect', 'link', 'reconnect'] as const) {
            expect(accountActions(ledger, { ledger: action })).toEqual([
                'details',
                'copy',
                'rename',
                'reconnect',
                'portfolio',
                'remove',
            ]);
        }
        expect(accountActions(ledger, { ledger: null })).not.toContain('reconnect');
        expect(accountActions({ source: 'created' }, context)).not.toContain('reconnect');
    });

    it('always lets an account be copied, renamed, shown or hidden, and removed', () => {
        for (const source of ['created', 'imported', 'ledger', 'viewonly'] as const) {
            const actions = accountActions({ source }, context);
            for (const always of ['copy', 'rename', 'portfolio', 'remove'] as const) {
                expect(actions).toContain(always);
            }
        }
    });

    it('lets a dev account be copied and disabled, never renamed, revealed or removed', () => {
        for (const routes of [false, true]) {
            expect(accountActions({ source: 'dev' }, { routes })).toEqual([
                'details',
                'copy',
                'disable',
            ]);
        }
    });
});

describe('what removing an account warns of', () => {
    it('names the seed phrase for keys that live here, and the last account as such', () => {
        const created = removalWarning('created', false);
        const createdLast = removalWarning('created', true);
        const watched = removalWarning('viewonly', false);
        const watchedLast = removalWarning('viewonly', true);
        expect(created).toContain('seed phrase');
        expect(createdLast).toContain('seed phrase');
        expect(createdLast).toContain('last account');
        expect(watched).not.toContain('seed phrase');
        expect(watchedLast).toContain('last account');
        expect(new Set([created, createdLast, watched, watchedLast]).size).toBe(4);
        expect(removalWarning('imported', false)).toBe(created);
        expect(removalWarning('ledger', true)).toBe(watchedLast);
    });
});

describe('what removing a row says, by what it is', () => {
    const base = { isLastAccount: false, network: 'Finney' };
    const texts = (plan: { lines: readonly { text: string }[] }) =>
        plan.lines.map(line => line.text);

    it('tells each kind of row apart', () => {
        expect(removalKindOf('created', null)).toBe('key');
        expect(removalKindOf('ledger', null)).toBe('key');
        // Its own key wins over any descriptor a row carries.
        expect(removalKindOf('imported', { kind: 'multisig' })).toBe('key');
        expect(removalKindOf('viewonly', null)).toBe('watched');
        expect(removalKindOf('viewonly', { kind: 'delegated' })).toBe('proxy');
        expect(removalKindOf('viewonly', { kind: 'pure_proxy' })).toBe('pure');
        expect(removalKindOf('viewonly', { kind: 'multisig' })).toBe('multisig');
    });

    it('offers the chain only for a proxy and a pure, and never refuses', () => {
        expect(removalPlan('viewonly', 'proxy', base).chainStep).toBe('give-up-proxy');
        expect(removalPlan('viewonly', 'pure', base).chainStep).toBe('kill-pure');
        expect(removalPlan('viewonly', 'multisig', base).chainStep).toBeNull();
        expect(removalPlan('viewonly', 'watched', base).chainStep).toBeNull();
        expect(removalPlan('created', 'key', base).chainStep).toBeNull();
        // It names no network.
        expect(texts(removalPlan('viewonly', 'proxy', base))).toEqual([
            'Its proxy stays on the chain, and the account it acts for keeps it.',
        ]);
        // No key here is its proxy any more: nothing of this phone's stays there to say so.
        expect(
            texts(removalPlan('viewonly', 'proxy', { ...base, chainBlocks: ['nothing-to-end'] }))
        ).toEqual([]);
        expect(texts(removalPlan('viewonly', 'watched', { ...base, isLastAccount: true }))).toEqual(
            [removalWarning('viewonly', true)]
        );
    });

    it('says what a pure leaves behind, each only when true', () => {
        expect(texts(removalPlan('viewonly', 'pure', base))).toEqual([
            'It stays on the chain. Without its creation point it can no longer be removed there.',
        ]);
        expect(
            texts(
                removalPlan('viewonly', 'pure', {
                    ...base,
                    network: 'Testnet',
                    controllingMultisigs: ['Team vault'],
                    waitingThrough: 1,
                    unknownCalls: 1_200,
                })
            )
        ).toEqual([
            'It stays on the chain. Without its creation point it can no longer be removed there.',
            'Team vault still controls it, and will no longer list it.',
            '1 item waiting through it stays in Pending.',
            '1,200 operations here run a call this phone does not hold.',
        ]);
        // The verb follows the count both ways.
        expect(
            texts(removalPlan('viewonly', 'pure', { ...base, waitingThrough: 2, unknownCalls: 1 }))
        ).toEqual([
            'It stays on the chain. Without its creation point it can no longer be removed there.',
            '2 items waiting through it stay in Pending.',
            '1 operation here runs a call this phone does not hold.',
        ]);
    });

    it('says a pure the chain no longer holds is gone, with nothing lost there', () => {
        const gone = removalPlan('viewonly', 'pure', { ...base, chainBlocks: ['gone'] });
        expect(gone.lines).toEqual([
            {
                text: 'The chain no longer holds any proxy for it.',
                tone: 'warning',
                help: 'pure-gone',
            },
        ]);
        expect(texts(gone).join(' ')).not.toContain('can no longer be removed');
    });

    it('says its proxy records go, one line for every kind, in place of the proxy’s own', () => {
        const records = 'Its proxy records leave this phone; the chain keeps them.';
        expect(texts(removalPlan('viewonly', 'proxy', { ...base, relationRecords: 2 }))).toEqual([
            records,
        ]);
        for (const [source, kind] of [
            ['created', 'key'],
            ['viewonly', 'watched'],
            ['viewonly', 'pure'],
            ['viewonly', 'multisig'],
        ] as const) {
            const plan = removalPlan(source, kind, { ...base, relationRecords: 1 });
            expect(texts(plan).filter(text => text === records)).toHaveLength(1);
            expect(texts(plan).at(-1)).toBe(records);
        }
        expect(texts(removalPlan('viewonly', 'watched', base))).not.toContain(records);
    });

    it('says what a multisig leaves behind', () => {
        expect(
            texts(
                removalPlan('viewonly', 'multisig', {
                    ...base,
                    depositsHeld: 2,
                    callDataOnlyHere: 1,
                    announcedOnlyHere: 1,
                    controlledPures: ['Cold pure', 'Hot pure'],
                    creatingPure: true,
                })
            )
        ).toEqual([
            'What it holds stays at its address and is back when it is added again.',
            '2 open operations keep their deposit reserved until cancelled.',
            'Only this phone holds the call of 1 operation. Share setup first.',
            '1 open operation announces a call only this phone holds. Once removed, it cannot run.',
            'Cold pure, Hot pure can no longer be used here.',
            'The pure proxy it is creating will no longer be added here.',
        ]);
    });

    it('lists what depends on a key, and then asks to remove it anyway', () => {
        expect(removalPlan('imported', 'key', base)).toEqual({
            chainStep: null,
            lines: [{ text: removalWarning('imported', false), tone: 'error' }],
            confirm: 'Remove account',
        });
        const plan = removalPlan('imported', 'key', {
            ...base,
            createdPures: ['Vault'],
            signsFor: ['Team vault'],
            viewOnlyAfter: ['Treasury'],
        });
        expect(texts(plan).slice(1)).toEqual([
            'It created Vault.',
            'It signs for Team vault.',
            'Treasury will be view only here.',
        ]);
        // One (?) for what depends on it, on the first such line only.
        expect(plan.lines.slice(1).map(line => line.help ?? null)).toEqual([
            'remove-key-dependents',
            null,
            null,
        ]);
        expect(
            removalPlan('imported', 'key', { ...base, viewOnlyAfter: ['Treasury'] }).lines[1]?.help
        ).toBe('remove-key-dependents');
        expect(plan.confirm).toBe('Remove anyway');
    });
});

describe('the last account on the device', () => {
    it('counts only stored accounts: a dev account is listed, never stored', () => {
        expect(isLastStoredAccount([{ source: 'created' }])).toBe(true);
        expect(
            isLastStoredAccount([{ source: 'created' }, { source: 'dev' }, { source: 'dev' }])
        ).toBe(true);
        expect(isLastStoredAccount([{ source: 'created' }, { source: 'viewonly' }])).toBe(false);
        expect(
            isLastStoredAccount([{ source: 'ledger' }, { source: 'imported' }, { source: 'dev' }])
        ).toBe(false);
    });
});

describe("an account's proxies, managed from its own sheet", () => {
    const routes = { routes: true };

    it('are added and a pure created in Add account alone, not from its menu', () => {
        expect(accountActions({ source: 'imported' }, routes)).toEqual([
            'details',
            'copy',
            'rename',
            'reveal',
            'portfolio',
            'remove',
        ]);
        expect(accountActions({ source: 'dev' }, routes)).toEqual(['details', 'copy', 'disable']);
    });

    it('give a pure its funds, its metadata, then its ownership — the step not taken back last', () => {
        expect(
            accountActions({ source: 'viewonly' }, { ...routes, pure: true, metadata: true })
        ).toEqual([
            'details',
            'copy',
            'rename',
            'withdraw',
            'export-metadata',
            'hand-over',
            'portfolio',
            'remove',
        ]);
    });

    it('leave Export metadata out without a verified creation point, and wait for the package', () => {
        expect(
            accountActions({ source: 'viewonly' }, { ...routes, pure: true, metadata: false })
        ).toEqual(['details', 'copy', 'rename', 'withdraw', 'hand-over', 'portfolio', 'remove']);
        // Not read yet: none of its own rows, so none appears under the finger.
        expect(accountActions({ source: 'viewonly' }, { ...routes, pure: true })).toEqual([
            'details',
            'copy',
            'rename',
            'portfolio',
            'remove',
        ]);
    });

    it('give a multisig a new operation, then its setup shared or taken in', () => {
        expect(accountActions({ source: 'viewonly' }, { ...routes, multisig: true })).toEqual([
            'details',
            'copy',
            'rename',
            'new-operation',
            'share-setup',
            'import-setup',
            'portfolio',
            'remove',
        ]);
    });

    it('have no page of their own any more: no route, no screen, no door to one', () => {
        const fs = jest.requireActual<typeof import('fs')>('fs');
        const path = jest.requireActual<typeof import('path')>('path');
        const src = path.join(__dirname, '..', '..');
        const navigator = fs.readFileSync(
            path.join(src, 'navigation', 'RootNavigator.tsx'),
            'utf8'
        );
        expect(navigator).not.toMatch(/\bProxies[:\s"']/);
        expect(fs.existsSync(path.join(src, 'screens', 'ProxiesScreen.tsx'))).toBe(false);
        const doors = (dir: string): string[] =>
            fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) return entry.name === '__tests__' ? [] : doors(full);
                return /\.tsx?$/.test(entry.name) &&
                    /navigate\('Proxies'/.test(fs.readFileSync(full, 'utf8'))
                    ? [full]
                    : [];
            });
        expect(doors(src)).toEqual([]);
    });

    it('are not offered where the network cannot sign through proxies; a pure keeps its metadata', () => {
        for (const context of [{ routes: false }, {}]) {
            expect(
                accountActions({ source: 'viewonly' }, { ...context, pure: true, metadata: true })
            ).toEqual(['details', 'copy', 'rename', 'export-metadata', 'portfolio', 'remove']);
            expect(accountActions({ source: 'viewonly' }, { ...context, multisig: true })).toEqual([
                'details',
                'copy',
                'rename',
                'portfolio',
                'remove',
            ]);
        }
    });
});

describe('a row that signs as the account, inactive where its page would refuse it', () => {
    it('says a pure gone first, then no access, then its own block; nothing is a choice', () => {
        const own = { text: 'Unavailable on this network' };
        expect(signingRowBlock({ gone: true, noAccess: 'No access here', own })).toBe(
            PURE_GONE_WORDS
        );
        expect(signingRowBlock({ noAccess: 'No access here', own })).toEqual({
            text: 'No access here',
        });
        expect(signingRowBlock({ noAccess: null, own })).toBe(own);
        expect(signingRowBlock({ noAccess: null, own: null })).toBeNull();
        expect(signingRowBlock({})).toBeNull();
    });
});

describe('the one Ledger rule', () => {
    const ledger = (deviceId?: string) => ({
        source: 'ledger' as const,
        ...(deviceId ? { ledger: { deviceId } } : {}),
    });

    it('says which action, by its device and whether it is the active one', () => {
        expect(ledgerActionOf(ledger(), { active: true, connected: false })).toBe('connect');
        expect(ledgerActionOf(ledger(), { active: false, connected: false })).toBe('link');
        expect(ledgerActionOf(ledger('d1'), { active: true, connected: false })).toBe('reconnect');
        expect(ledgerActionOf(ledger('d1'), { active: true, connected: true })).toBeNull();
        expect(ledgerActionOf(ledger('d1'), { active: false, connected: false })).toBeNull();
        expect(
            ledgerActionOf({ source: 'created' }, { active: true, connected: false })
        ).toBeNull();
    });
});
