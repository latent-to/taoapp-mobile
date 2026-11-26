import { encodeAddress } from '@polkadot/util-crypto';
import type { StoredWallet } from '@/src/types/wallet';
import {
    actsHere,
    DELAY_PRESETS,
    delayWords,
    grantOf,
    guardsLastController,
    killRouteAllowed,
    operationMethod,
    operationRecord,
    refusalSentence,
    relationNote,
    isRetiredType,
    repeatIntent,
    addProxyCheck,
    announcingDelegates,
    announcingLink,
    endProxyBlocks,
    END_PROXY_BLOCK_WORDS,
    handOverBlocks,
    handOverBlockWords,
    handOverFormBlocked,
    HAND_OVER_BLOCK_WORDS,
    pageSubject,
    subjectIssue,
    giveUpRefusal,
    giveUpRelations,
    addAccountEnding,
    pairRoutes,
    announcementVerb,
    announcingWords,
    ledgersNotConnected,
    refusedForGood,
    removalReach,
    type AccountOperation,
} from '../account-operation';
import type { DenyReason } from '../proxy-filter-evaluator';
import type { FoldEdge, FoldNode } from '../route-fold';
import type { HopMode, ResolvedRoute, RouteBlock } from '../route-resolver';
import { announcementItemKey, pendingItemKey } from '../pending-center';
import { judgeDispatch } from '../proxy-filter-evaluator';
import type { RoutedPlanResult, RoutedRefusal } from '../routed-signing';
import { deriveMultisigAddress } from '../wallet-recovery';
import { contextOf, encode, hashOf, key, read, relation } from './fixtures/proxy-test-kit';

const DELEGATE = key('operation delegate');
const SPAWNER = key('operation spawner');
const labelOf = (account: string) => (account === DELEGATE ? 'Ops key' : 'someone');

const OPERATIONS: AccountOperation[] = [
    { op: 'add-proxy', delegate: DELEGATE, proxyType: 'Staking', delay: 7_200 },
    { op: 'remove-proxy', delegate: DELEGATE, proxyType: 'Staking', delay: 0 },
    { op: 'create-pure', label: 'Vault' },
    { op: 'hand-over', from: SPAWNER, fromDelay: 0, to: DELEGATE },
    { op: 'kill-pure', spawner: SPAWNER, index: 0, height: 100, extIndex: 2 },
    { op: 'fee-consent', delegate: DELEGATE, on: true },
];

describe('one operation on the account in view', () => {
    it('each signs a call the 479 runtime reads back', () => {
        const calls = OPERATIONS.map(operation => {
            const method = operationMethod(operation);
            expect(encode(method)).toMatch(/^0x[0-9a-f]+$/);
            const call = read(method);
            return `${call.pallet}.${call.call}`;
        });
        expect(calls).toEqual([
            'Proxy.add_proxy',
            'Proxy.remove_proxy',
            'Proxy.create_pure',
            'Utility.batch_all',
            'Proxy.kill_pure',
            'Proxy.set_real_pays_fee',
        ]);
        // The consent names the delegate and says which way it is set.
        const paysFee = (on: boolean) =>
            read(operationMethod({ op: 'fee-consent', delegate: DELEGATE, on })).args.find(
                arg => arg.name === 'pays_fee'
            )?.value;
        expect(paysFee(true)).toEqual({ kind: 'bool', value: true });
        expect(paysFee(false)).toEqual({ kind: 'bool', value: false });
        // A day and a week, in blocks of 12 s.
        expect(DELAY_PRESETS.map(preset => preset.value)).toEqual([0, 7_200, 50_400]);
    });

    it('is journalled under identity with its own name, and told as such', () => {
        const { journal, story } = operationRecord(OPERATIONS[0], 'Treasury', labelOf);
        expect(journal).toEqual({
            kind: 'identity',
            accountChange: 'add-proxy',
            summary: {
                operation: 'add-proxy',
                sourceLabel: 'Treasury',
                destLabel: 'Staking proxy Ops key',
                amountRao: null,
                outputRao: null,
            },
        });
        expect(story).toEqual({
            kind: 'identity',
            amount: null,
            from: 'Treasury',
            to: 'Staking proxy Ops key',
            change: 'add-proxy',
        });
        expect(
            OPERATIONS.map(
                operation => operationRecord(operation, 'Treasury', labelOf).journal.accountChange
            )
        ).toEqual([
            'add-proxy',
            'remove-proxy',
            'create-pure',
            'hand-over',
            'kill-pure',
            'fee-consent',
        ]);
    });

    it('says why a route refuses it, for every refusal there is', () => {
        const refusals: RoutedRefusal[] = [
            { kind: 'direct' },
            { kind: 'resolve', refusal: 'no-route' },
            { kind: 'resolve', refusal: 'filters-unavailable' },
            { kind: 'resolve', refusal: 'search-truncated' },
            { kind: 'chosen-gone' },
            { kind: 'no-signable-route' },
            { kind: 'blocked', block: { kind: 'unbuildable' } },
            {
                kind: 'blocked',
                block: {
                    kind: 'refused',
                    stage: 0,
                    verdict: { allowed: false, reason: 'filtered', at: 'x' },
                },
            },
            { kind: 'guard', guard: { kind: 'safe-mode', untilBlock: 120, atBlock: 100 } },
            { kind: 'leaf-missing' },
            { kind: 'fee-unknown', stage: 0 },
            { kind: 'costs', blocks: [{ kind: 'shortfall', account: DELEGATE, rao: 5n }] },
            { kind: 'costs', blocks: [{ kind: 'balance-unknown', account: DELEGATE }] },
            { kind: 'already-pending', multisig: DELEGATE },
            { kind: 'conditions-changed' },
            { kind: 'in-flight' },
        ];
        const sentences = refusals.map(refusal => refusalSentence(refusal, labelOf));
        for (const sentence of sentences) expect(sentence).toMatch(/\S.*[.]$/);
        expect(sentences[11]).toBe('Not enough TAO on Ops key to pay for this.');
        expect(new Set(sentences).size).toBeGreaterThan(10);
    });
});

describe('what the operation screen decides', () => {
    const address = (byte: number) => encodeAddress(new Uint8Array(32).fill(byte), 42);
    const row = (extra: Partial<StoredWallet>): StoredWallet => ({
        id: 'row',
        label: 'Row',
        source: 'viewonly',
        address: address(9),
        createdAt: '2026-10-15T00:00:00.000Z',
        ...extra,
    });

    it('keeps the only full-control proxy of an account it cannot sign for by key', () => {
        // A pure, a row reached by a route, a plain watched row: no key here, kept.
        expect(guardsLastController(row({ signer: { v: 1, kind: 'pure_proxy' } }))).toBe(true);
        expect(guardsLastController(row({ signer: { v: 1, kind: 'delegated' } }))).toBe(true);
        expect(guardsLastController(row({}))).toBe(true);
        // A multisig its address proves still signs through its signatories.
        const signatories = [address(1), address(2)];
        expect(
            guardsLastController(
                row({
                    address: deriveMultisigAddress(signatories, 2),
                    signer: { v: 1, kind: 'multisig', signatories, threshold: 2 },
                })
            )
        ).toBe(false);
        // A key on this phone, in the app or on a Ledger, signs for itself.
        expect(guardsLastController(row({ source: 'created' }))).toBe(false);
        expect(guardsLastController(row({ source: 'imported' }))).toBe(false);
        expect(guardsLastController(row({ source: 'ledger' }))).toBe(false);
    });

    it('a hand-over grants full control, as an added proxy grants its type', () => {
        expect(grantOf(OPERATIONS[0])).toEqual({ delegate: DELEGATE, proxyType: 'Staking' });
        expect(grantOf(OPERATIONS[3])).toEqual({ delegate: DELEGATE, proxyType: 'Any' });
        expect([OPERATIONS[1], OPERATIONS[2], OPERATIONS[4], OPERATIONS[5]].map(grantOf)).toEqual([
            null,
            null,
            null,
            null,
        ]);
    });

    it('destroys a pure at once or through its controller’s announcement, never a multisig (§9)', () => {
        expect(killRouteAllowed({ modes: ['immediate'] })).toBe(true);
        expect(killRouteAllowed({ modes: ['announce', 'immediate'] })).toBe(true);
        expect(killRouteAllowed({ modes: ['immediate', 'collect'] })).toBe(false);
        // Judged on its steps: a route that could not be built is judged all the same.
        expect(killRouteAllowed({ modes: [] })).toBe(true);
    });
});

describe('a relation in words', () => {
    it('a preset delay by its name, any other in grouped blocks, none at all left out', () => {
        expect(relationNote('Staking', 0)).toBe('Staking');
        expect(relationNote('Any', 7_200)).toBe('Any · 1 day to wait');
        // A retired type allows nothing: it is said so, whatever its delay (§7.9.5).
        expect(relationNote('NonCritical', 7_200, true)).toBe(
            'NonCritical · 1 day to wait · Retired, remove only'
        );
        expect(relationNote('NonCritical', 0, true)).toBe('NonCritical · Retired, remove only');
        const table = {
            genesisHash: '0x',
            specVersion: 479,
            blockHash: '0x',
            types: [
                { index: 0, name: 'Any', deprecated: false, mode: { kind: 'allow-all' } },
                { index: 1, name: 'Old', deprecated: true, mode: { kind: 'allow-all' } },
            ],
        } as unknown as Parameters<typeof isRetiredType>[0];
        expect(isRetiredType(table, 'Old')).toBe(true);
        expect(isRetiredType(table, 'Any')).toBe(false);
        expect(isRetiredType(null, 'Old')).toBe(false);
        expect(relationNote('Any', 50_400)).toBe('Any · 1 week to wait');
        expect(relationNote('Any', 12_345)).toBe('Any · 12,345 blocks to wait');
        expect(delayWords(100)).toBe('100 blocks');
    });
});

describe('the same call again while one waits', () => {
    it('opens a second operation: another hash, the call itself unchanged inside', () => {
        const call = operationMethod(OPERATIONS[0]);
        const first = repeatIntent(call, '0x01');
        const second = repeatIntent(call, '0x02');
        expect(hashOf(first)).not.toBe(hashOf(call));
        expect(hashOf(first)).not.toBe(hashOf(second));
        const read1 = read(first);
        expect(`${read1.pallet}.${read1.call}`).toBe('Utility.batch_all');
        const items = read1.args.find(arg => arg.name === 'calls')!.value;
        expect(items.kind === 'list' ? items.items.length : 0).toBe(2);
        expect(() => repeatIntent(call, 'mark')).toThrow();
    });
});

describe('a proxy added, and one given up', () => {
    const REAL = key('give-up real');
    const PHONE_KEY = key('give-up phone key');
    const LEDGER = key('give-up ledger');
    const MULTISIG = key('give-up multisig');
    const OTHER = key('give-up other');
    const ss58 = (hex: string) => encodeAddress(hex, 42);

    it('says when the relation is already there, and when another one of its delegate is', () => {
        const relations = [relation(DELEGATE, 'Staking', 0), relation(SPAWNER, 'Any', 7_200)];
        expect(addProxyCheck(relations, relation(DELEGATE, 'Staking', 0))).toBe('exists');
        expect(addProxyCheck(relations, relation(DELEGATE, 'Staking', 7_200))).toBe(
            'same-delegate'
        );
        expect(addProxyCheck(relations, relation(DELEGATE, 'Transfer', 0))).toBe('same-delegate');
        expect(addProxyCheck(relations, relation(PHONE_KEY, 'Staking', 0))).toBeNull();
        expect(addProxyCheck([], relation(DELEGATE, 'Staking', 0))).toBeNull();
    });

    it("ends only the relations of the phone's own keys, each named exactly", () => {
        const relations = [
            relation(PHONE_KEY, 'Staking', 0),
            relation(MULTISIG, 'Any', 0),
            relation(LEDGER, 'Any', 7_200),
            relation(PHONE_KEY, 'Transfer', 50_400),
        ];
        const keysHere = new Set([PHONE_KEY, LEDGER]);
        expect(giveUpRelations(relations, delegate => keysHere.has(delegate))).toEqual([
            { delegate: PHONE_KEY, proxyType: 'Staking', delay: 0 },
            { delegate: LEDGER, proxyType: 'Any', delay: 7_200 },
            { delegate: PHONE_KEY, proxyType: 'Transfer', delay: 50_400 },
        ]);
        expect(giveUpRelations(relations, () => false)).toEqual([]);
    });

    it('signs one removal alone and several in one batch_all, the runtime reading them back', () => {
        const one = read(
            operationMethod({
                op: 'give-up-proxy',
                relations: [relation(PHONE_KEY, 'Staking', 0)],
            })
        );
        expect(`${one.pallet}.${one.call}`).toBe('Proxy.remove_proxy');
        const several = read(
            operationMethod({
                op: 'give-up-proxy',
                relations: [relation(PHONE_KEY, 'Staking', 0), relation(LEDGER, 'Any', 7_200)],
            })
        );
        expect(`${several.pallet}.${several.call}`).toBe('Utility.batch_all');
        const items = several.args.find(arg => arg.name === 'calls')!.value;
        expect(
            items.kind === 'list'
                ? items.items.map(item =>
                      item.kind === 'call' ? `${item.call.pallet}.${item.call.call}` : null
                  )
                : []
        ).toEqual(['Proxy.remove_proxy', 'Proxy.remove_proxy']);
        expect(() => operationMethod({ op: 'give-up-proxy', relations: [] })).toThrow();
    });

    it('is told by what it ends and journalled under its own name', () => {
        const single = { op: 'give-up-proxy', relations: [relation(DELEGATE, 'Staking', 0)] };
        const many = {
            op: 'give-up-proxy',
            relations: [relation(DELEGATE, 'Staking', 0), relation(SPAWNER, 'Any', 0)],
        };
        expect(
            operationRecord(single as AccountOperation, 'Treasury', labelOf).journal
        ).toMatchObject({
            accountChange: 'give-up-proxy',
            summary: { destLabel: 'Staking proxy Ops key' },
        });
        expect(operationRecord(many as AccountOperation, 'Treasury', labelOf).story.to).toBe(
            '2 proxies'
        );
    });

    const through = (proxyType: string) => {
        const giveUp = operationMethod({
            op: 'give-up-proxy',
            relations: [relation(PHONE_KEY, proxyType, 0)],
        });
        return judgeDispatch(
            read({
                moduleName: 'Proxy',
                callName: 'proxy',
                args: { real: REAL, force_proxy_type: null, call: giveUp },
            }),
            PHONE_KEY,
            contextOf({ [REAL]: [relation(PHONE_KEY, proxyType, 0)] })
        );
    };

    it('is judged as the whole call the route carries: a Staking delegate cannot end itself', () => {
        expect(through('Staking')).toMatchObject({ allowed: false });
        expect(through('Any')).toEqual({ allowed: true });
        expect(through('NonTransfer')).toEqual({ allowed: true });
    });

    it('names the delegates with an announcement still open against the real', () => {
        const openBy = new Map([
            [PHONE_KEY, 2],
            [MULTISIG, 0],
        ]);
        expect(
            announcingDelegates(openBy, [
                relation(PHONE_KEY, 'Staking', 0),
                relation(PHONE_KEY, 'Transfer', 0),
                relation(MULTISIG, 'Any', 0),
                relation(LEDGER, 'Any', 0),
            ])
        ).toEqual([PHONE_KEY]);
        expect(announcingDelegates(new Map(), [relation(PHONE_KEY, 'Any', 0)])).toEqual([]);
    });

    it('links the one open announcement of the removed delegates, and Pending for more', () => {
        const REAL = key('operation real');
        const open = (delegate: string, hash: string) => ({
            delegate,
            callHash: `0x${hash.repeat(64)}`,
            height: 7,
        });
        const removed = [relation(PHONE_KEY, 'Any', 0)];
        expect(announcingLink([], REAL, removed)).toBeNull();
        // Another delegate's announcement is not this removal's.
        expect(announcingLink([open(MULTISIG, 'a')], REAL, removed)).toBeNull();
        const one = announcingLink([open(PHONE_KEY, 'b'), open(MULTISIG, 'a')], REAL, removed);
        expect(one).toEqual({
            kind: 'item',
            key: announcementItemKey({ real: REAL, ...open(PHONE_KEY, 'b') }),
        });
        // The key is the one Pending lists the item under.
        expect(one?.kind === 'item' && one.key).toBe(
            pendingItemKey({
                kind: 'announcement',
                real: REAL,
                delegate: PHONE_KEY,
                callHash: `0x${'b'.repeat(64)}`,
                height: 7,
            } as never)
        );
        expect(announcingLink([open(PHONE_KEY, 'b'), open(PHONE_KEY, 'c')], REAL, removed)).toEqual(
            { kind: 'list' }
        );
    });

    // A route as the plan returns it: its block, and how each step signs.
    const route = (block: RouteBlock | null, modes: HopMode[] = ['immediate']) =>
        ({ block, modes, stages: [], hops: [] }) as unknown as ResolvedRoute;
    const edge = (kind: FoldEdge['kind'], account = OTHER) =>
        ({ kind, account, node: null }) as unknown as FoldEdge;
    const tree = (edges: FoldEdge[] = []) =>
        ({ account: REAL, signsAtOnce: false, signsAlone: false, edges }) as FoldNode;
    const refused = (routes: ResolvedRoute[], fold: FoldNode | undefined = tree()) =>
        ({ ok: false, refusal: { kind: 'no-signable-route' }, routes, fold }) as Extract<
            RoutedPlanResult,
            { ok: false }
        >;
    const signed = (taken: ResolvedRoute, routes: ResolvedRoute[] = [taken]) =>
        ({ ok: true, plan: { route: taken, routes, fold: tree() } }) as unknown as RoutedPlanResult;
    const deny = (reason: DenyReason): RouteBlock => ({
        kind: 'refused',
        stage: 0,
        verdict: { allowed: false, reason, at: '' },
    });
    const none = () => false;

    it('tells every refusal nothing here can change from one of the moment, by its kind', () => {
        const forGood: DenyReason[] = [
            'filtered',
            'superset',
            'any-only',
            'deprecated-type',
            'not-a-proxy',
            'nested-batch',
            'root-only',
            'too-deep',
            'unknown-call',
            'unknown-argument',
            'unknown-type',
        ];
        const moment: DenyReason[] = [
            'unannounced',
            'safe-mode',
            'coldkey-swap',
            'state-unknown',
            'invalid-call',
        ];
        for (const reason of forGood) expect(refusedForGood(deny(reason))).toBe(true);
        for (const reason of moment) expect(refusedForGood(deny(reason))).toBe(false);
        for (const kind of [
            'collect-in-collect',
            'announce-outside-collect',
            'announce-twice',
            'veto-would-wait',
            'shield-under-route',
            'unbuildable',
        ] as const) {
            expect(refusedForGood({ kind })).toBe(true);
        }
        expect(refusedForGood({ kind: 'payer-unknown', stage: 0 })).toBe(false);
        expect(refusedForGood({ kind: 'already-announced', delegate: OTHER })).toBe(false);
        expect(refusedForGood({ kind: 'too-many-announcements', delegate: OTHER })).toBe(false);
    });

    it('reaches a removal by a route it may take, signing or blocked only for the moment', () => {
        expect(removalReach(signed(route(null)), none)).toBe('route');
        expect(removalReach(refused([route(deny('safe-mode'))]), none)).toBe('route');
        expect(
            removalReach(refused([route({ kind: 'already-announced', delegate: OTHER })]), none)
        ).toBe('route');
        // Its plan took a multisig route while one it may take waits on something of the moment.
        const multisig = route(null, ['collect']);
        expect(removalReach(signed(multisig, [multisig, route(deny('coldkey-swap'))]), none)).toBe(
            'route'
        );
    });

    it('says only a multisig reaches it, or none does, only where every branch was read', () => {
        expect(removalReach(signed(route(null, ['collect'])), none)).toBe('multisig-only');
        expect(removalReach(refused([route(deny('filtered'))]), none)).toBe('none');
        expect(removalReach(refused([route({ kind: 'unbuildable' })]), none)).toBe('none');
        // No route at all, every account behind it read: none.
        expect(removalReach(refused([], tree([edge('dead-end')])), none)).toBe('none');
        // Not read, or cut at the depth cap: a route may still be there.
        expect(removalReach(refused([], tree([edge('unread')])), none)).toBe('unknown');
        expect(
            removalReach(refused([route(deny('filtered'))], tree([edge('depth-capped')])), none)
        ).toBe('unknown');
        // A dead end at a Ledger here whose device is not connected: one once it is.
        expect(
            removalReach(refused([], tree([edge('dead-end', LEDGER)])), key => key === LEDGER)
        ).toBe('unknown');
        // A search refused before any route: nothing is known.
        expect(
            removalReach(
                { ok: false, refusal: { kind: 'resolve', refusal: 'filters-unavailable' } },
                none
            )
        ).toBe('unknown');
    });

    it("says a refused give-up as the owner's to end, the multisig's, or leaves it to the page", () => {
        expect(giveUpRefusal(refused([route(deny('superset'))]), 'Treasury', none)).toBe(
            'Only Treasury’s owner can end this proxy.'
        );
        expect(giveUpRefusal(refused([route(null, ['collect'])]), 'Treasury', none)).toBe(
            'Only a multisig waiting for approvals reaches it.'
        );
        expect(giveUpRefusal(refused([route(deny('state-unknown'))]), 'Treasury', none)).toBeNull();
        expect(giveUpRefusal(refused([], tree([edge('unread')])), 'Treasury', none)).toBeNull();
    });

    it('counts a Ledger here as not connected only without its device', () => {
        const ledger = {
            id: 'l',
            label: 'L',
            source: 'ledger',
            address: ss58(LEDGER),
        } as StoredWallet;
        const keyHere = {
            id: 'k',
            label: 'K',
            source: 'imported',
            address: ss58(PHONE_KEY),
        } as StoredWallet;
        const notConnected = ledgersNotConnected([ledger, keyHere]);
        expect(notConnected(LEDGER)).toBe(true);
        expect(notConnected(PHONE_KEY)).toBe(false);
    });
});

describe('the accounts this phone acts as (2026-10-30)', () => {
    const ss58 = (hex: string) => encodeAddress(hex, 42);
    const KEY = key('acts key');
    const WATCHED = key('acts watched');
    const wallets = [
        { id: 'k', label: 'Key', source: 'imported', address: ss58(KEY) },
        { id: 'w', label: 'Watched', source: 'viewonly', address: ss58(WATCHED) },
    ] as StoredWallet[];

    it('acts as a key here, never as an account it only watches', () => {
        expect(actsHere(wallets, ss58(KEY))).toBe(true);
        expect(actsHere(wallets, KEY)).toBe(true);
        expect(actsHere(wallets, ss58(WATCHED))).toBe(false);
        expect(actsHere(wallets, ss58(key('acts absent')))).toBe(false);
    });
});

describe('what stops ending relations from here: one rule for the removal view and the page', () => {
    const PHONE_KEY = key('end phone key');
    const OTHER = key('end other delegate');
    const none = new Map<string, number>();

    it('keeps the only full-control proxy of an account guarded here, and says why', () => {
        const relations = [relation(PHONE_KEY, 'Any', 0), relation(OTHER, 'Staking', 0)];
        const removed = [relation(PHONE_KEY, 'Any', 0)];
        expect(
            endProxyBlocks({
                relations,
                removed,
                guarded: true,
                openAnnouncementsBy: none,
            })
        ).toEqual(['last-controller']);
        expect(END_PROXY_BLOCK_WORDS['last-controller']).toEqual({
            text: 'It would be left with no full-control proxy.',
            topic: 'remove-last-controller',
        });
    });

    it('lets it go where the account is not guarded, or another full-control proxy stays', () => {
        const removed = [relation(PHONE_KEY, 'Any', 0)];
        expect(
            endProxyBlocks({
                relations: [relation(PHONE_KEY, 'Any', 0)],
                removed,
                guarded: false,
                openAnnouncementsBy: none,
            })
        ).toEqual([]);
        expect(
            endProxyBlocks({
                relations: [relation(PHONE_KEY, 'Any', 0), relation(OTHER, 'Any', 0)],
                removed,
                guarded: true,
                openAnnouncementsBy: none,
            })
        ).toEqual([]);
        // A proxy that is not full control is never the last one.
        expect(
            endProxyBlocks({
                relations: [relation(PHONE_KEY, 'Staking', 0)],
                removed: [relation(PHONE_KEY, 'Staking', 0)],
                guarded: true,
                openAnnouncementsBy: none,
            })
        ).toEqual([]);
    });

    it('names what clears an open announcement from here, as Pending offers it: the veto first', () => {
        const REAL = key('operation real');
        const open = [{ delegate: PHONE_KEY, callHash: `0x${'a'.repeat(64)}`, height: 7 }];
        const removed = [relation(PHONE_KEY, 'Any', 0)];
        const at =
            (...accounts: string[]) =>
            (account: string) =>
                accounts.includes(account);
        expect(announcementVerb(open, REAL, removed, at(REAL, PHONE_KEY))).toBe('reject');
        expect(announcementVerb(open, REAL, removed, at(PHONE_KEY))).toBe('withdraw');
        expect(announcementVerb(open, REAL, removed, at())).toBeNull();
        // Two announcements cleared by different hands: no one verb.
        const both = [...open, { delegate: OTHER, callHash: `0x${'b'.repeat(64)}`, height: 8 }];
        expect(
            announcementVerb(both, REAL, [...removed, relation(OTHER, 'Any', 0)], at(PHONE_KEY))
        ).toBeNull();
        expect(announcingWords('reject')).toBe(
            'An announcement through it is still open. Reject it first.'
        );
        expect(announcingWords('withdraw')).toBe(
            'An announcement through it is still open. Withdraw it first.'
        );
        expect(announcingWords(null)).toBe(END_PROXY_BLOCK_WORDS.announcing.text);
        expect(END_PROXY_BLOCK_WORDS.announcing.text).toBe(
            'An announcement through it is still open.'
        );
    });

    it('waits for an announcement of a removed delegate, after the last-controller block', () => {
        const relations = [relation(PHONE_KEY, 'Any', 0)];
        const removed = [relation(PHONE_KEY, 'Any', 0)];
        expect(
            endProxyBlocks({
                relations,
                removed,
                guarded: true,
                openAnnouncementsBy: new Map([[PHONE_KEY, 1]]),
            })
        ).toEqual(['last-controller', 'announcing']);
        expect(
            endProxyBlocks({
                relations: [relation(PHONE_KEY, 'Staking', 0)],
                removed: [relation(PHONE_KEY, 'Staking', 0)],
                guarded: true,
                // Another delegate's announcement is not this removal's.
                openAnnouncementsBy: new Map([[OTHER, 2]]),
            })
        ).toEqual([]);
    });
});

describe('a pure handed over: one rule for its menu and its page', () => {
    const here = (account: string) => account === SPAWNER;
    const blocks = (
        relations: ReturnType<typeof relation>[],
        openBy: [string, number][] = [],
        waitingThrough?: number
    ) =>
        handOverBlocks({
            relations,
            actsHere: here,
            openAnnouncementsBy: new Map(openBy),
            ...(waitingThrough !== undefined ? { waitingThrough } : {}),
        });

    it('has nothing to hand over from without a full-control proxy, whatever its delay', () => {
        expect(blocks([])).toEqual(['no-controller']);
        expect(blocks([relation(DELEGATE, 'Staking', 0)])).toEqual(['no-controller']);
        expect(blocks([relation(SPAWNER, 'Any', 0)])).toEqual([]);
        expect(blocks([relation(DELEGATE, 'Staking', 0), relation(SPAWNER, 'Any', 7_200)])).toEqual(
            []
        );
        expect(handOverBlockWords('no-controller').text).toBe(HAND_OVER_BLOCK_WORDS);
        expect(HAND_OVER_BLOCK_WORDS).toBe(
            'It has no full-control proxy to transfer ownership from.'
        );
    });

    it('needs a full-control proxy this phone acts for: one held elsewhere signs nothing here', () => {
        expect(blocks([relation(DELEGATE, 'Any', 0)])).toEqual(['not-here']);
        expect(handOverBlockWords('not-here').text).toBe('No full-control route reaches it.');
    });

    it('is closed while every full-control proxy announces against it, or items wait through it', () => {
        expect(blocks([relation(SPAWNER, 'Any', 0)], [[SPAWNER, 1]])).toEqual(['announcing']);
        // One of two still free: the transfer goes through it.
        expect(
            blocks([relation(SPAWNER, 'Any', 0), relation(DELEGATE, 'Any', 0)], [[SPAWNER, 1]])
        ).toEqual([]);
        expect(blocks([relation(SPAWNER, 'Any', 0)], [], 2)).toEqual(['waiting']);
        expect(blocks([relation(SPAWNER, 'Any', 0)], [], 0)).toEqual([]);
        expect(handOverBlockWords('waiting', 2).text).toBe('2 items wait through it in Pending.');
        expect(handOverBlockWords('waiting', 1).text).toBe('1 item waits through it in Pending.');
        expect(handOverBlockWords('announcing').text).toBe(
            'An announcement through it is still open.'
        );
    });

    it('refuses the form only where the controller it removes still announces against it', () => {
        const openBy = new Map([[SPAWNER, 1]]);
        expect(
            handOverFormBlocked({ openAnnouncementsBy: openBy, replaced: { delegate: SPAWNER } })
        ).toBe(true);
        expect(
            handOverFormBlocked({ openAnnouncementsBy: openBy, replaced: { delegate: DELEGATE } })
        ).toBe(false);
        // The old controller kept: nothing it announces is stranded.
        expect(handOverFormBlocked({ openAnnouncementsBy: openBy, replaced: null })).toBe(false);
    });
});

describe('whom an operation page works on', () => {
    const row = (id: string) => ({ id, label: id, source: 'viewonly', address: SPAWNER }) as any;
    const rows = [row('a'), row('b')];

    it('follows the active account without one given, and works on the one given only while active', () => {
        expect(pageSubject({ walletId: undefined, activeId: 'a', rows })).toEqual({
            kind: 'active',
        });
        expect(pageSubject({ walletId: 'a', activeId: 'a', rows })).toEqual({
            kind: 'here',
            row: rows[0],
        });
        expect(pageSubject({ walletId: 'b', activeId: 'a', rows })).toEqual({
            kind: 'other',
            row: rows[1],
        });
        expect(pageSubject({ walletId: 'gone', activeId: 'a', rows })).toEqual({ kind: 'gone' });
    });

    it('says whose page it is on the slider, its tap making that account active', () => {
        const use = jest.fn();
        const issue = subjectIssue('Treasury', use);
        expect(issue).toMatchObject({
            word: 'Use Treasury',
            cause: 'blocker',
            sentence: 'This page is for Treasury.',
        });
        issue.remedy!.press();
        expect(use).toHaveBeenCalled();
    });
});

describe('what a page opened from add account says as it goes back', () => {
    it('says a proxy added once done, and a pure proxy as being created', () => {
        const add: AccountOperation = {
            op: 'add-proxy',
            delegate: DELEGATE,
            proxyType: 'Any',
            delay: 0,
        };
        expect(addAccountEnding(add, 'done')).toBe('Proxy added');
        expect(addAccountEnding(add, 'waiting')).toBeNull();
        expect(addAccountEnding({ op: 'create-pure', label: ' Vault ' }, 'waiting')).toBe(
            'Creating Vault'
        );
        expect(addAccountEnding({ op: 'create-pure', label: '' }, 'done')).toBe(
            'Creating pure proxy'
        );
        expect(
            addAccountEnding(
                { op: 'remove-proxy', delegate: DELEGATE, proxyType: 'Any', delay: 0 },
                'done'
            )
        ).toBeNull();
    });
});

describe('a delay in blocks', () => {
    it('names a delay by its blocks where no preset matches', () => {
        expect(delayWords(25)).toBe('25 blocks');
        expect(delayWords(7_200)).toBe('1 day');
    });
});

describe('Import Proxy’s pair', () => {
    const real = key('real');
    const mine = key('mine');
    const middle = key('middle');
    const other = key('other');
    const direct = (delegate: string, proxyType: string, delay = 0) =>
        ({
            hops: [{ kind: 'proxy', real, delegate, proxyType, delay }],
            accounts: [real, delegate],
        }) as never;
    const twoSteps = (proxyType: string) =>
        ({
            hops: [
                { kind: 'proxy', real, delegate: middle, proxyType, delay: 0 },
                { kind: 'proxy', real: middle, delegate: mine, proxyType: 'Any', delay: 0 },
            ],
            accounts: [real, middle, mine],
        }) as never;
    const hopsOf = (routes: { hops: unknown[] }[]) => routes.map(found => found.hops);

    it('keeps the routes through that delegate, directly or further down, one per path', () => {
        const routes = [
            direct(mine, 'Any'),
            direct(mine, 'Any'),
            direct(mine, 'Staking', 10),
            twoSteps('Transfer'),
            direct(other, 'Any'),
        ];
        expect(hopsOf(pairRoutes(routes, mine) as never)).toEqual([
            [{ kind: 'proxy', real, delegate: mine, proxyType: 'Any', delay: 0 }],
            [{ kind: 'proxy', real, delegate: mine, proxyType: 'Staking', delay: 10 }],
            (twoSteps('Transfer') as { hops: unknown[] }).hops,
        ]);
    });

    it('never counts the real account itself as its delegate', () => {
        expect(pairRoutes([direct(mine, 'Any')], real)).toEqual([]);
        expect(pairRoutes([direct(mine, 'Any')], key('nobody'))).toEqual([]);
    });
});
