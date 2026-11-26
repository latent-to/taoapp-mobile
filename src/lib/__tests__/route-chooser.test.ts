import type { TransactionMethod } from '@/src/types/wallet';
import { publicKeyOf, type ProxyRelation, type PublicKeyHex } from '../proxy-relations';
import {
    defaultStanding,
    admitsWithoutCall,
    draftResult,
    toggleShownFor,
    chooserOptionsOf,
    chooserRoutesOf,
    completedChain,
    firstShownLevel,
    flatRouteView,
    listRows,
    matchesDefault,
    optionNote,
    partialCaption,
    pickAt,
    prefixToKeep,
    prefixWith,
    primaryAction,
    routeOutcome,
    routeSteps,
    seedPrefix,
    stepPage,
    toggleAtOpen,
    ROUTE_DEAD_END_SENTENCE,
    ROUTE_DEPTH_CAP_SENTENCE,
    ROUTE_UNREAD_SENTENCE,
    type ChooserInput,
} from '../route-chooser';
import { foldRoutes } from '../route-fold';
import { resolveRoutes, type LeafKind, type ResolveInput } from '../route-resolver';
import type { MultisigDefinition, RouteSnapshot } from '../route-snapshot';
import { deriveMultisigAddress } from '../wallet-recovery';
import { filterTable, hashOf, key, read, relation, snapshotOf } from './fixtures/proxy-test-kit';

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined) },
}));

const t479 = filterTable('479');

const TARGET = key('target');
const PHONE = key('phone key');
const OTHER = key('other key');
const MIDDLE = key('middle');
const STRANGER = key('stranger');

const addStake: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'add_stake',
    args: { hotkey: STRANGER, netuid: '1', amount_staked: '1000' },
};
const transfer: TransactionMethod = {
    moduleName: 'Balances',
    callName: 'transfer_keep_alive',
    args: { dest: STRANGER, value: '1000' },
};

function build(input: {
    proxies?: Record<PublicKeyHex, ProxyRelation[]>;
    snapshot?: Partial<Parameters<typeof snapshotOf>[0]>;
    multisigs?: [PublicKeyHex, MultisigDefinition][];
    leaves?: [PublicKeyHex, LeafKind][];
    intent?: TransactionMethod;
    accountKindOf?: ChooserInput['accountKindOf'];
    extra?: Partial<ResolveInput>;
}): ChooserInput {
    const leaves = input.leaves ?? [[PHONE, 'in-app']];
    const known = [
        ...leaves.map(([leaf]) => leaf),
        ...(input.multisigs ?? []).flatMap(([address, definition]) => [
            address,
            ...definition.signatories,
        ]),
    ];
    const snapshot: RouteSnapshot = snapshotOf({
        target: TARGET,
        known,
        proxies: input.proxies,
        ...input.snapshot,
    });
    const multisigs = new Map(input.multisigs ?? []);
    const resolution = resolveRoutes({
        target: TARGET,
        intent: input.intent ?? addStake,
        snapshot,
        table: t479,
        constants: { maxSignatories: 100, maxPending: 75, maxProxies: 20 },
        multisigs,
        leaves: new Map(leaves),
        preference: null,
        read,
        hashOf,
        ...input.extra,
    });
    const routes = resolution.ok ? resolution.routes : [];
    const truncated = resolution.ok ? resolution.truncated : false;
    return {
        fold: foldRoutes({ routes, truncated, snapshot, multisigs }),
        routes,
        labelOf: account => account.slice(0, 6),
        thresholdOf: () => ({ threshold: 2, of: 2 }),
        ...(input.accountKindOf ? { accountKindOf: input.accountKindOf } : {}),
    };
}

function multisigOf(signatories: PublicKeyHex[], threshold: number) {
    const sorted = [...signatories].sort();
    return {
        address: publicKeyOf(deriveMultisigAddress(sorted, threshold)),
        definition: { signatories: sorted, threshold } as MultisigDefinition,
    };
}

describe('chooserOptionsOf: one question, ordered and worded', () => {
    it('own key first, then the instant delegate, then the waiting multisig (§12.3.2)', () => {
        const { address: multisig, definition } = multisigOf([PHONE, OTHER], 2);
        const input = build({
            proxies: { [TARGET]: [relation(MIDDLE, 'Any'), relation(multisig, 'Any')] },
            multisigs: [[multisig, definition]],
            leaves: [
                [PHONE, 'in-app'],
                [MIDDLE, 'in-app'],
                [TARGET, 'in-app'],
            ],
        });
        const options = chooserOptionsOf(input.fold, input);
        // Both edges here are proxy relations; the multisig's own signatories are the NEXT
        // step's question. Speed orders them: the instant delegate above the collecting one.
        expect(options.map(option => option.kind)).toEqual(['own-key', 'delegate', 'delegate']);
        expect(options[1].account).toBe(MIDDLE);
        expect(options[1].mode).toBe('immediate');
        expect(options[2].account).toBe(multisig);
        expect(options[2].mode).toBe('collect');
    });

    it('one delegate with two types is one option; the narrow live type pre-chosen (§12.3.4)', () => {
        const input = build({
            proxies: {
                [TARGET]: [relation(PHONE, 'Any'), relation(PHONE, 'Staking')],
            },
        });
        const options = chooserOptionsOf(input.fold, input);
        expect(options).toHaveLength(1);
        expect(options[0].types).toHaveLength(2);
        // The resolver ranks Staking before Any; the pre-chosen type follows it.
        expect(options[0].types[options[0].typeIndex].proxyType).toBe('Staking');
    });

    it('a blocked branch speaks its verdict; dead ends, unread and the cap their own words', () => {
        const capped = key('capped');
        const unread = key('unread');
        const input = build({
            intent: transfer,
            proxies: {
                [TARGET]: [
                    relation(PHONE, 'Staking'),
                    relation(MIDDLE, 'Any'),
                    relation(unread, 'Any'),
                ],
                [MIDDLE]: [],
            },
            snapshot: { unread: [unread, capped], reachedOnly: [capped] },
        });
        const withCap = {
            ...input,
            fold: foldRoutes({
                routes: input.routes,
                truncated: false,
                snapshot: snapshotOf({
                    target: TARGET,
                    known: [PHONE],
                    proxies: {
                        [TARGET]: [
                            relation(PHONE, 'Staking'),
                            relation(MIDDLE, 'Any'),
                            relation(unread, 'Any'),
                            relation(capped, 'Any'),
                        ],
                        [MIDDLE]: [],
                    },
                    unread: [unread, capped],
                    reachedOnly: [capped],
                }),
                multisigs: new Map(),
            }),
        };
        const options = chooserOptionsOf(withCap.fold, withCap);
        const byAccount = new Map(options.map(option => [option.account, option]));
        expect(byAccount.get(PHONE)?.reason).toContain('does not allow');
        expect(byAccount.get(MIDDLE)?.reason).toBe(ROUTE_DEAD_END_SENTENCE);
        expect(byAccount.get(unread)?.reason).toBe(ROUTE_UNREAD_SENTENCE);
        expect(byAccount.get(unread)?.retry).toBe(true);
        expect(byAccount.get(capped)?.reason).toBe(ROUTE_DEPTH_CAP_SENTENCE);
    });
});

describe('routeSteps: the walk, the silence and the completion', () => {
    it('a single live way is walked silently down to the key', () => {
        const input = build({
            proxies: { [TARGET]: [relation(MIDDLE, 'Any')], [MIDDLE]: [relation(PHONE, 'Any')] },
        });
        const steps = routeSteps(input, []);
        expect(steps.every(step => step.single)).toBe(true);
        expect(steps.map(step => step.takenKey)).toEqual([MIDDLE, PHONE]);
        expect(completedChain(input.routes, [])).not.toBeNull();
    });

    it('a real choice shows the best completion chosen; a prefix walks through it', () => {
        const input = build({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any'), relation(PHONE, 'Any')],
                [MIDDLE]: [relation(OTHER, 'Any')],
            },
            leaves: [
                [PHONE, 'in-app'],
                [OTHER, 'in-app'],
            ],
        });
        const best = routeSteps(input, []);
        expect(best[0].single).toBe(false);
        expect(best[0].takenKey).toBe(PHONE);
        const viaMiddle = input.routes.find(
            route => route.block === null && route.hops.length === 2
        )!;
        const walked = routeSteps(input, [viaMiddle.hops[0]]);
        expect(walked.map(step => step.takenKey)).toEqual([MIDDLE, OTHER]);
        const at = completedChain(input.routes, [viaMiddle.hops[0]]);
        expect(at !== null && input.routes[at].hops).toEqual(viaMiddle.hops);
    });

    it('a key mid-walk is an own-key stop, never hidden by a deeper branch', () => {
        // M holds a key AND delegates to P: chains [M] and [M, P] are both live.
        const input = build({
            proxies: { [TARGET]: [relation(MIDDLE, 'Any')], [MIDDLE]: [relation(PHONE, 'Any')] },
            leaves: [
                [MIDDLE, 'in-app'],
                [PHONE, 'in-app'],
            ],
        });
        const steps = routeSteps(input, []);
        expect(steps[0].single).toBe(true);
        const atMiddle = steps[1];
        expect(atMiddle.options.map(option => option.kind)).toEqual(
            expect.arrayContaining(['own-key', 'delegate'])
        );
        // The shorter stop chain is the completion: M's own key is the one taken there.
        expect(atMiddle.takenKey).toBe('');
        const stop = atMiddle.options.find(option => option.kind === 'own-key')!;
        expect(prefixWith([], stop)).toEqual([
            input.routes[completedChain(input.routes, [])!].hops[0],
        ]);
    });

    it('a pick after a silent level keeps the silent hop in the prefix', () => {
        const input = build({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any')],
                [MIDDLE]: [relation(PHONE, 'Any'), relation(OTHER, 'Any')],
            },
            leaves: [
                [PHONE, 'in-app'],
                [OTHER, 'in-app'],
            ],
        });
        const steps = routeSteps(input, []);
        // The one the completion did not take: a real pick.
        const option = steps[1].options.find(entry => entry.key !== steps[1].takenKey)!;
        const picked = pickAt(steps, 1, option)!;
        expect(picked).toHaveLength(2);
        const at = completedChain(input.routes, picked);
        expect(at !== null && input.routes[at].leaf).toBe(option.account);
    });

    it('a walked level keeps the exact type chosen', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(PHONE, 'Staking')] },
        });
        const [option] = chooserOptionsOf(input.fold, input);
        const anyAt = option.types.findIndex(type => type.proxyType === 'Any');
        const steps = routeSteps(input, prefixWith([], option, anyAt));
        expect(steps[0].takenType).toBe(anyAt);
    });

    it("a flow's refusal disables a live branch with its words, and the completion skips it", () => {
        const input = {
            ...build({
                proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(MIDDLE, 'Any')] },
                leaves: [
                    [PHONE, 'in-app'],
                    [MIDDLE, 'in-app'],
                ],
            }),
        };
        // The flow takes nothing through MIDDLE.
        const refuse = (route: (typeof input.routes)[number]) =>
            route.hops.some(hop => hop.kind === 'proxy' && hop.delegate === MIDDLE)
                ? 'The flow does not take this route.'
                : null;
        const withRefuse = { ...input, refuse };
        const options = chooserOptionsOf(withRefuse.fold, withRefuse);
        const refused = options.find(option => option.account === MIDDLE);
        expect(refused?.selectable).toBe(false);
        expect(refused?.reason).toBe('The flow does not take this route.');
        const kept = options.find(option => option.account === PHONE);
        expect(kept?.selectable).toBe(true);
        // The empty prefix completes to a chain the flow takes, never a refused one.
        const completed = completedChain(withRefuse.routes, [], refuse);
        expect(completed).not.toBeNull();
        expect(
            withRefuse.routes[completed!].hops.some(
                hop => hop.kind === 'proxy' && hop.delegate === MIDDLE
            )
        ).toBe(false);
    });

    it('a branch with both a refused and an allowed chain stays live on the allowed one', () => {
        const other = key('other leaf');
        const input = build({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any')],
                [MIDDLE]: [relation(PHONE, 'Staking'), relation(other, 'Any')],
            },
            leaves: [
                [PHONE, 'in-app'],
                [other, 'in-app'],
            ],
        });
        // The flow refuses only the chain ending at PHONE.
        const refuse = (route: (typeof input.routes)[number]) =>
            route.leaf === PHONE ? 'Not this one.' : null;
        const withRefuse = { ...input, refuse };
        const [option] = chooserOptionsOf(withRefuse.fold, withRefuse);
        expect(option.selectable).toBe(true);
        const best = option.types[option.typeIndex].bestLive;
        expect(best).not.toBeNull();
        expect(withRefuse.routes[best!].leaf).toBe(other);
    });

    it('prefixWith extends by the chosen type, and completedChain ignores delay (§12.3.4)', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(PHONE, 'Staking')] },
        });
        const [option] = chooserOptionsOf(input.fold, input);
        const anyAt = option.types.findIndex(type => type.proxyType === 'Any');
        const prefix = prefixWith([], option, anyAt);
        expect(prefix).toHaveLength(1);
        const drifted = prefix.map(hop => (hop.kind === 'proxy' ? { ...hop, delay: 99 } : hop));
        expect(completedChain(input.routes, drifted)).not.toBeNull();
    });
});

describe('flatRouteView: the List face', () => {
    it('orders the available by speed then the resolver’s rank, folds the rest with reasons', () => {
        // An announcing way ranks above a collecting one in the resolver (fewer hops first is
        // moot here), but the list orders by speed: collect before announce (§6).
        const signatories = [PHONE, OTHER].sort();
        const multisig = publicKeyOf(deriveMultisigAddress(signatories, 2));
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Staking', 10), relation(multisig, 'Any')] },
            multisigs: [[multisig, { signatories, threshold: 2 }]],
            leaves: [
                [PHONE, 'in-app'],
                [OTHER, 'in-app'],
            ],
        });
        const view = flatRouteView(input, []);
        expect(view.available.length).toBeGreaterThanOrEqual(2);
        const modes = view.available.map(row => row.mode);
        // Speed order holds: no announce before a collect.
        expect(modes.indexOf('announce')).toBeGreaterThan(modes.indexOf('collect'));
        expect(view.unavailable).toEqual([]);
        expect(view.openUnavailable).toBe(false);
        // Same-speed rows keep the resolver's own rank.
        const sameSpeed = view.available.filter(row => row.mode === modes[0]);
        expect([...sameSpeed].map(row => row.at)).toEqual(
            [...sameSpeed].map(row => row.at).sort((a, b) => a - b)
        );
    });

    it('a blocked chain carries its block’s words; a flow-refused one the flow’s words', () => {
        const input = build({
            intent: transfer,
            proxies: {
                [TARGET]: [relation(PHONE, 'Staking'), relation(OTHER, 'Any')],
            },
            leaves: [
                [PHONE, 'in-app'],
                [OTHER, 'in-app'],
            ],
        });
        const refuse = (route: (typeof input.routes)[number]) =>
            route.leaf === OTHER ? 'The flow says no.' : null;
        const view = flatRouteView({ ...input, refuse }, []);
        expect(view.available).toEqual([]);
        expect(view.openUnavailable).toBe(true);
        const reasons = view.unavailable.map(row => row.reason);
        expect(reasons).toContain('The flow says no.');
        expect(reasons.some(reason => reason !== 'The flow says no.')).toBe(true);
    });

    it('the flat list keeps the signatory pinned below its floor', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(OTHER, 'Any')] },
            leaves: [
                [PHONE, 'in-app'],
                [OTHER, 'in-app'],
            ],
        });
        const pinned = input.routes.find(route => route.leaf === PHONE)!.hops;
        const view = flatRouteView(input, pinned, 1);
        expect(view.available).toHaveLength(1);
        expect(
            [...view.available, ...view.unavailable].every(row => row.hops[0] === pinned[0])
        ).toBe(true);
    });

    it('selects the one row the wizard’s prefix completes to: one state for both faces', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(PHONE, 'Staking')] },
        });
        const none = flatRouteView(input, []);
        // An empty prefix completes to the best chain: that row and no other is selected.
        expect(none.available.filter(row => row.selected)).toHaveLength(1);
        const picked = input.routes[1].hops;
        const view = flatRouteView(input, picked);
        const selected = view.available.find(row => row.selected);
        expect(selected?.hops).toEqual(picked);
    });
});

describe('the stepped face: a page per level, along the completed chain', () => {
    const twoWays = () =>
        build({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any'), relation(PHONE, 'Any')],
                [MIDDLE]: [relation(OTHER, 'Any')],
            },
            leaves: [
                [PHONE, 'in-app'],
                [OTHER, 'in-app'],
            ],
        });

    it('walks the chain the prefix completes to, every level chosen', () => {
        const input = twoWays();
        const best = routeSteps(input, []);
        expect(best.map(step => step.takenKey)).toEqual([PHONE]);
        const viaMiddle = routeSteps(
            input,
            prefixWith(
                [],
                best[0].options.find(o => o.account === MIDDLE)!
            )
        );
        expect(viaMiddle.map(step => [step.account, step.takenKey, step.single])).toEqual([
            [TARGET, MIDDLE, false],
            [MIDDLE, OTHER, true],
        ]);
        expect(firstShownLevel(viaMiddle)).toBe(0);
    });

    it('a page asks its question, carries its crumbs and the way on', () => {
        const input = twoWays();
        const middle = routeSteps(input, [])
            .flatMap(step => step.options)
            .find(o => o.account === MIDDLE)!;
        const steps = routeSteps(input, prefixWith([], middle));
        const top = stepPage(steps, 0, input.labelOf)!;
        expect(top.question).toBe(`Who signs for ${input.labelOf(TARGET)}?`);
        expect(top.taken).toEqual({ key: MIDDLE, type: 0 });
        expect(top.next).toEqual({ level: 1, signer: OTHER, for: MIDDLE });
        const below = stepPage(steps, 1, input.labelOf)!;
        expect(below.crumbs.map(crumb => crumb.account)).toEqual([TARGET, MIDDLE]);
        expect(below.next).toBeNull();
    });

    it('a pick replaces the step and what follows; the option already taken is no pick', () => {
        const input = twoWays();
        const steps = routeSteps(input, []);
        const phone = steps[0].options.find(o => o.account === PHONE)!;
        const middle = steps[0].options.find(o => o.account === MIDDLE)!;
        expect(pickAt(steps, 0, phone)).toBeNull();
        expect(pickAt(steps, 0, middle)).toEqual([middle.types[0].hop]);
    });

    it('the own key that cannot sign this call stands among the unavailable, with its reason', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any')] },
            leaves: [
                [PHONE, 'in-app'],
                [TARGET, 'in-app'],
            ],
            snapshot: { coldkeySwap: { [TARGET]: 'disputed' } },
        });
        const own = routeSteps(input, [])[0].options.find(option => option.kind === 'own-key');
        expect(own?.selectable).toBe(false);
        expect(own?.reason).toBeTruthy();
    });

    it('a delegate its type refuses says so in the call’s verb', () => {
        const input = {
            ...build({ proxies: { [TARGET]: [relation(PHONE, 'Staking')] }, intent: transfer }),
            verb: 'send TAO',
        };
        const option = chooserOptionsOf(input.fold, input)[0];
        expect(option.reason).toBe('Staking proxy can’t send TAO.');
    });
});

describe('the words of a row and of the outcome', () => {
    const hop = (proxyType: string, delay = 0) => ({
        kind: 'proxy' as const,
        real: TARGET,
        delegate: PHONE,
        proxyType,
        delay,
    });
    const option = (types: ReturnType<typeof hop>[], kind: 'delegate' | 'signatory' = 'delegate') =>
        ({
            kind,
            types: types.map(entry => ({ proxyType: entry.proxyType, hop: entry })),
        }) as never;

    it('a delegate says its link, a signatory and the own key nothing', () => {
        expect(optionNote(option([hop('Any')]), false)).toBe('Any proxy');
        expect(optionNote(option([hop('Any', 7_200)]), false)).toBe('Any proxy · delay 7,200 blk');
        expect(optionNote(option([hop('Staking'), hop('Any')]), false)).toBe('Staking, Any proxy');
        expect(optionNote(option([hop('Staking'), hop('Any')]), true)).toBeNull();
        expect(optionNote(option([], 'signatory'), false)).toBeNull();
    });

    const route = (stages: object[], hops: object[] = [], modes: string[] = []) =>
        ({ stages, hops, modes }) as never;
    const msHop = (multisig: string) => ({ kind: 'multisig', multisig, signatory: PHONE });
    const labelOf = (account: string) => (account === MIDDLE ? 'Council' : 'Vault');

    it('says how the route signs from its first stage', () => {
        const two = () => ({ threshold: 2, of: 3 });
        expect(routeOutcome(route([]), two, labelOf)).toBeNull();
        expect(routeOutcome(route([{ kind: 'submit' }]), two, labelOf)?.words).toBe('Signs now');
        expect(
            routeOutcome(
                route([{ kind: 'announce' }], [hop('Any', 7_200)], ['announce']),
                two,
                labelOf
            )
        ).toMatchObject({ words: 'Waits 7,200 blk · holds a deposit', waits: true, deposit: true });
        expect(
            routeOutcome(
                route([{ kind: 'open-multisig' }], [msHop(OTHER)], ['collect']),
                two,
                labelOf
            )?.words
        ).toBe('Waits for 1 more approval · holds a deposit');
        expect(
            routeOutcome(
                route(
                    [{ kind: 'open-step' }],
                    [msHop(OTHER), msHop(MIDDLE)],
                    ['collect', 'collect']
                ),
                () => ({ threshold: 3, of: 3 }),
                labelOf
            )
        ).toMatchObject({
            words: 'Waits for 2 more approvals on Council · holds a deposit',
            secondOperation: MIDDLE,
        });
        expect(
            routeOutcome(
                route(
                    [{ kind: 'open-multisig', announcement: {} }],
                    [msHop(OTHER), hop('Any', 100)],
                    ['collect', 'announce']
                ),
                () => null,
                labelOf
            )?.words
        ).toBe('Waits for approvals, then 100 blk · holds a deposit');
        expect(routeOutcome(route([{ kind: 'approve-multisig' }]), two, labelOf)).toMatchObject({
            words: 'Adds an approval',
            deposit: false,
        });
    });
});

describe('the list face counts what the steps count', () => {
    it('adds the branches no chain goes through, each with its reason and topic', () => {
        const unread = key('unread');
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(MIDDLE, 'Any')], [MIDDLE]: [] },
        });
        const withUnread = {
            ...input,
            fold: foldRoutes({
                routes: input.routes,
                truncated: false,
                snapshot: snapshotOf({
                    target: TARGET,
                    known: [PHONE],
                    proxies: {
                        [TARGET]: [
                            relation(PHONE, 'Any'),
                            relation(MIDDLE, 'Any'),
                            relation(unread, 'Any'),
                        ],
                        [MIDDLE]: [],
                    },
                    unread: [unread],
                }),
                multisigs: new Map(),
            }),
        };
        const view = listRows(withUnread, []);
        expect(view.available.map(row => row.accounts)).toEqual([[TARGET, PHONE]]);
        const branches = view.unavailable.filter(row => row.at === null);
        expect(branches.map(row => [row.accounts[1], row.help, row.retry])).toEqual([
            [MIDDLE, 'route-dead-end', false],
            [unread, 'route-not-checked', true],
        ]);
        expect(branches[0].collapsed).toEqual({ first: TARGET, last: MIDDLE, between: 0 });
    });
});

describe('the default and the primary button', () => {
    it('opens the toggle on without a default, else on the default alone', () => {
        const input = build({ proxies: { [TARGET]: [relation(PHONE, 'Any')] } });
        const chain = input.routes[0];
        const stored = { v: 2 as const, prefix: chain.hops, updatedAt: 1 };
        expect(toggleAtOpen(chain, null)).toBe(true);
        expect(toggleAtOpen(chain, stored)).toBe(true);
        expect(matchesDefault(chain, stored)).toBe(true);
        expect(toggleAtOpen(chain, { ...stored, prefix: [relation(OTHER, 'Any')] as never })).toBe(
            false
        );
        expect(prefixToKeep([], chain)).toEqual(chain.hops);
    });

    it('a default shorter than its chain says where it stops', () => {
        const input = build({
            proxies: { [TARGET]: [relation(MIDDLE, 'Any')], [MIDDLE]: [relation(PHONE, 'Any')] },
        });
        const chain = input.routes[0];
        expect(partialCaption(chain.hops.slice(0, 1), chain, input.labelOf)).toBe(
            `Up to ${input.labelOf(MIDDLE)}; the rest is picked each time`
        );
        expect(partialCaption(chain.hops, chain, input.labelOf)).toBeNull();
        expect(partialCaption([], chain, input.labelOf)).toBeNull();
    });

    it('names the primary by what it does', () => {
        const signing = {
            host: 'signing' as const,
            signable: true,
            toggleShown: true,
            hasStored: true,
        };
        expect(primaryAction({ ...signing, toggle: true, matches: true }).label).toBe('Use');
        expect(primaryAction({ ...signing, toggle: true, matches: false })).toMatchObject({
            label: 'Use and save',
            writes: true,
        });
        expect(primaryAction({ ...signing, toggle: false, matches: true })).toMatchObject({
            label: 'Use, remove default',
            writes: true,
        });
        expect(primaryAction({ ...signing, toggle: false, matches: false }).label).toBe('Use once');
        expect(
            primaryAction({ ...signing, toggleShown: false, toggle: true, matches: false })
        ).toMatchObject({ label: 'Use', writes: false });
        const account = { host: 'account' as const, signable: true, toggleShown: true };
        expect(
            primaryAction({ ...account, toggle: true, matches: true, hasStored: true }).disabled
        ).toBe(true);
        expect(
            primaryAction({ ...account, toggle: true, matches: false, hasStored: false })
        ).toMatchObject({
            label: 'Save default',
            disabled: false,
            writes: true,
        });
        expect(
            primaryAction({ ...account, toggle: false, matches: true, hasStored: true })
        ).toMatchObject({
            label: 'Remove default',
            destructive: true,
        });
    });

    it('opens on the host’s pick, else the default that signs, else nothing picked', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(MIDDLE, 'Any')] },
            leaves: [
                [PHONE, 'in-app'],
                [MIDDLE, 'in-app'],
            ],
        });
        const [first, second] = input.routes;
        const stored = { v: 2 as const, prefix: second.hops, updatedAt: 1 };
        expect(seedPrefix({ routes: input.routes, chosen: first.hops, stored })).toEqual(
            first.hops
        );
        expect(seedPrefix({ routes: input.routes, chosen: null, stored })).toEqual(second.hops);
        expect(seedPrefix({ routes: input.routes, chosen: null, stored: null })).toEqual([]);
        const gone = [relation(OTHER, 'Any')] as never;
        expect(seedPrefix({ routes: input.routes, chosen: gone, stored: null })).toEqual([]);
    });
});

describe('Account details judges routes without a call', () => {
    const refusedAt = (at: string, reason = 'filtered') =>
        ({
            block: { kind: 'refused', stage: 0, verdict: { allowed: false, reason, at } },
        }) as never;

    it('admits a chain refused only by the stand-in call itself', () => {
        expect(admitsWithoutCall(refusedAt('Proxy.proxy › System.remark'))).toBe(true);
        expect(admitsWithoutCall(refusedAt('Proxy.proxy › Proxy.proxy'))).toBe(false);
        expect(admitsWithoutCall(refusedAt('Proxy.proxy › System.remark', 'deprecated-type'))).toBe(
            false
        );
        expect(admitsWithoutCall({ block: null } as never)).toBe(false);
    });

    it('takes the routes from a plan whichever way it answered', () => {
        const fold = { account: TARGET, edges: [] } as never;
        expect(
            chooserRoutesOf({ ok: true, plan: { routes: [], fold, truncated: false } } as never)
        ).toEqual({ routes: [], fold, whole: true });
        expect(
            chooserRoutesOf({ ok: true, plan: { routes: [], fold, truncated: true } } as never)
        ).toEqual({ routes: [], fold, whole: false });
        // A refusal other than "no route" does not say whether the search was whole.
        expect(
            chooserRoutesOf({ ok: false, refusal: { kind: 'direct' }, routes: [], fold } as never)
        ).toEqual({ routes: [], fold, whole: false });
        const refused = (refusal: string) =>
            chooserRoutesOf({
                ok: false,
                refusal: { kind: 'resolve', refusal },
                routes: [],
                fold,
            } as never)?.whole;
        // "No route": the search ran to its end and found none — a gone default is gone.
        expect(refused('no-route')).toBe(true);
        expect(refused('search-truncated')).toBe(false);
        expect(chooserRoutesOf({ ok: false, refusal: { kind: 'direct' } } as never)).toBeNull();
    });
});

describe('floors, admitted chains and seeds', () => {
    it('a floor locks the levels above it and names the account it fixed', () => {
        const input = build({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any')],
                [MIDDLE]: [relation(PHONE, 'Any'), relation(OTHER, 'Any')],
            },
            leaves: [
                [PHONE, 'in-app'],
                [OTHER, 'in-app'],
            ],
        });
        const first = routeSteps(input, [])[0].options[0];
        const steps = routeSteps(input, prefixWith([], first), 1);
        expect(steps.map(step => step.locked)).toEqual([true, false]);
        expect(firstShownLevel(steps, 1)).toBe(1);
        const page = stepPage(steps, null, input.labelOf, { floor: 1 })!;
        expect(page.level).toBe(1);
        expect(page.fixed).toBe(MIDDLE);
        expect(pickAt(steps, 0, first)).toBeNull();
    });

    it('marks the option the stored default takes', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(MIDDLE, 'Any')] },
            leaves: [
                [PHONE, 'in-app'],
                [MIDDLE, 'in-app'],
            ],
        });
        const steps = routeSteps(input, []);
        const second = input.routes[1];
        const page = stepPage(steps, 0, input.labelOf, { defaultRoute: second })!;
        expect(page.defaultKey).toBe(
            second.hops[0].kind === 'proxy' ? second.hops[0].delegate : null
        );
    });

    it('a default shorter than the level shown marks nothing there, and never breaks', () => {
        // M holds a key; the long way goes on through O to P.
        const input = build({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any')],
                [MIDDLE]: [relation(OTHER, 'Any')],
                [OTHER]: [relation(PHONE, 'Any')],
            },
            leaves: [
                [MIDDLE, 'in-app'],
                [PHONE, 'in-app'],
            ],
        });
        const steps = routeSteps(input, input.routes.find(route => route.hops.length === 3)!.hops);
        expect(steps.length).toBeGreaterThanOrEqual(3);
        const short = input.routes.find(route => route.hops.length === 1)!;
        expect(
            stepPage(steps, steps.length - 1, input.labelOf, { defaultRoute: short })
        ).not.toBeNull();
    });

    it('a chain refused only by the stand-in call is live where the host admits it', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
            intent: { moduleName: 'System', callName: 'remark', args: { remark: '0x' } },
        });
        expect(completedChain(input.routes, [])).toBeNull();
        const admitted = { ...input, admit: admitsWithoutCall };
        expect(completedChain(input.routes, [], undefined, admitsWithoutCall)).toBe(0);
        expect(routeSteps(admitted, [])[0].options[0].selectable).toBe(true);
        expect(flatRouteView(admitted, []).available).toHaveLength(1);
    });

    it('a site’s own key comes before a held repeat; a repeat before nothing', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Any')] },
            leaves: [
                [PHONE, 'in-app'],
                [TARGET, 'in-app'],
            ],
        });
        const routed = input.routes.find(route => route.hops.length > 0)!;
        const base = { routes: input.routes, chosen: null, stored: null };
        expect(seedPrefix({ ...base, repeat: routed.hops })).toEqual(routed.hops);
        expect(seedPrefix({ ...base, repeat: routed.hops, ownKey: true })).toEqual([]);
        // A stored default the site's request does not take never wins over the own key.
        const stored = { v: 2 as const, prefix: routed.hops, updatedAt: 1 };
        expect(seedPrefix({ ...base, stored, ownKey: true })).toEqual([]);
    });

    it('Account details removes a default only from a shown toggle', () => {
        const account = { host: 'account' as const, signable: true, hasStored: true };
        expect(
            primaryAction({ ...account, toggleShown: false, toggle: false, matches: false })
        ).toMatchObject({ label: 'Save default', disabled: true, writes: false });
    });
});

describe('signing takes only a path picked whole', () => {
    const input = build({
        proxies: { [TARGET]: [relation(MIDDLE, 'Any')], [MIDDLE]: [relation(PHONE, 'Any')] },
    });
    const exact = { ...input, exact: true };
    const chain = input.routes[0];

    it('completes nothing for the person, and no level with one way passes by itself', () => {
        // Without `exact` the one way at each level is walked and ticked down to the key.
        expect(routeSteps(input, []).map(step => step.takenKey !== null)).toEqual([true, true]);
        expect(routeSteps(exact, []).map(step => step.takenKey !== null)).toEqual([false]);
        expect(
            routeSteps(exact, chain.hops.slice(0, 1)).map(step => step.takenKey !== null)
        ).toEqual([true, false]);
    });

    it('ticks a row of the list only for a path picked whole', () => {
        const ticked = (prefix: typeof chain.hops) =>
            flatRouteView(exact, prefix).available.filter(row => row.selected);
        expect(ticked([])).toEqual([]);
        expect(ticked(chain.hops.slice(0, 1))).toEqual([]);
        expect(ticked(chain.hops).map(row => row.at)).toEqual([0]);
    });

    it('has a chain only once the path reaches an account with a key here', () => {
        expect(completedChain(input.routes, chain.hops.slice(0, 1))).toBe(0);
        expect(
            completedChain(input.routes, chain.hops.slice(0, 1), undefined, undefined, true)
        ).toBeNull();
        expect(completedChain(input.routes, chain.hops, undefined, undefined, true)).toBe(0);
    });
});

describe('a kept default, judged on Account details and removed without a route', () => {
    const input = build({
        proxies: { [TARGET]: [relation(MIDDLE, 'Any')], [MIDDLE]: [relation(PHONE, 'Any')] },
    });
    const chain = input.routes[0];
    const stored = { v: 2 as const, prefix: chain.hops, mode: 'immediate' as const, updatedAt: 1 };
    const whole = { routes: input.routes, whole: true };

    it('signs, stands blocked, is gone only on a whole read, and is unread without one', () => {
        expect(defaultStanding({ stored: null, read: whole, ownKeyHere: true })).toBe('none');
        expect(defaultStanding({ stored, read: whole, ownKeyHere: true })).toBe('signs');
        const blocked = { ...chain, block: { kind: 'busy' } } as never;
        expect(
            defaultStanding({ stored, read: { routes: [blocked], whole: true }, ownKeyHere: true })
        ).toBe('blocked');
        const elsewhere = {
            v: 2 as const,
            prefix: [relation(OTHER, 'Any')] as never,
            updatedAt: 1,
        };
        expect(defaultStanding({ stored: elsewhere, read: whole, ownKeyHere: true })).toBe('gone');
        expect(
            defaultStanding({
                stored: elsewhere,
                read: { routes: input.routes, whole: false },
                ownKeyHere: true,
            })
        ).toBe('unread');
        expect(defaultStanding({ stored, read: null, ownKeyHere: true })).toBe('unread');
    });

    it('the own key as the default without its key here says so, read or not', () => {
        const own = { v: 2 as const, prefix: [], mode: 'own-key' as const, updatedAt: 1 };
        expect(defaultStanding({ stored: own, read: null, ownKeyHere: false })).toBe('no-key');
    });

    it('Account details removes a kept default when nothing on the read can be saved', () => {
        const account = {
            host: 'account' as const,
            signable: false,
            toggleShown: false,
            toggle: false,
            matches: false,
            hasStored: true,
            nothingToSave: true,
        };
        const primary = primaryAction(account);
        expect(primary).toMatchObject({ label: 'Remove default', destructive: true, writes: true });
        expect(
            draftResult({ route: null, primary, prefix: [], current: null, toggle: false })
        ).toEqual({ prefix: [], route: null, changed: false, keep: { action: 'forget' } });
        // Without a kept default there is nothing to remove, and nothing to save.
        expect(primaryAction({ ...account, hasStored: false })).toMatchObject({
            label: 'Save default',
            disabled: true,
        });
        // Signing never removes without a route.
        expect(
            draftResult({
                route: null,
                primary: { label: 'Use', disabled: false, destructive: false, writes: false },
                prefix: [],
                current: null,
                toggle: false,
            })
        ).toBeNull();
    });
});

describe('the list holds one branch per account path', () => {
    it('a delegate dead under two types is one row, as it is one option', () => {
        const input = build({
            proxies: {
                [TARGET]: [
                    relation(PHONE, 'Any'),
                    relation(MIDDLE, 'Staking'),
                    relation(MIDDLE, 'Any'),
                ],
                [MIDDLE]: [],
            },
        });
        const branches = listRows(input, []).unavailable.filter(row => row.at === null);
        expect(branches.map(row => row.accounts)).toEqual([[TARGET, MIDDLE]]);
    });

    it('a route of one step says its link; a longer one keeps it for its opened path', () => {
        const input = build({
            proxies: {
                [TARGET]: [relation(PHONE, 'Any'), relation(MIDDLE, 'Any')],
                [MIDDLE]: [relation(PHONE, 'Any')],
            },
        });
        const rows = listRows(input, []).available;
        expect(rows.find(row => row.hops.length === 1)?.linkWords).toBe('Any proxy');
        expect(rows.find(row => row.hops.length === 2)?.linkWords).toBeNull();
    });

    it('the default keeps its pill where it cannot sign now', () => {
        const input = build({
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
            intent: transfer,
        });
        const route = input.routes[0];
        const stored = { v: 2 as const, prefix: route.hops, updatedAt: 1 };
        const rows = listRows(input, [], { stored });
        expect(rows.unavailable.find(row => row.at === 0)?.isDefault).toBe(true);
    });
});

describe('what the primary hands the host', () => {
    const input = build({
        proxies: { [TARGET]: [relation(PHONE, 'Any'), relation(MIDDLE, 'Any')] },
        leaves: [
            [PHONE, 'in-app'],
            [MIDDLE, 'in-app'],
        ],
    });
    const route = input.routes[0];
    const use = { label: 'Use', disabled: false, destructive: false, writes: false };

    it('is a new pick only where it differs from what the host signs with', () => {
        expect(
            draftResult({
                route,
                primary: use,
                prefix: route.hops,
                current: route.hops,
                toggle: true,
            })?.changed
        ).toBe(false);
        expect(
            draftResult({ route, primary: use, prefix: route.hops, current: null, toggle: true })
                ?.changed
        ).toBe(true);
        expect(
            draftResult({ route, primary: use, prefix: route.hops, current: [], toggle: true })
                ?.changed
        ).toBe(true);
    });

    it('is a pick when the default that armed the host is forgotten, the same route kept', () => {
        const removes = {
            label: 'Use, remove default',
            disabled: false,
            destructive: false,
            writes: true,
        };
        expect(
            draftResult({
                route,
                primary: removes,
                prefix: route.hops,
                current: route.hops,
                toggle: false,
            })
        ).toMatchObject({ changed: true, keep: { action: 'forget' } });
    });

    it('saves with its prefix, forgets outright, or writes nothing', () => {
        const writes = { ...use, writes: true };
        expect(
            draftResult({ route, primary: writes, prefix: [], current: null, toggle: true })?.keep
        ).toEqual({
            action: 'save',
            prefix: route.hops,
        });
        expect(
            draftResult({ route, primary: writes, prefix: [], current: null, toggle: false })?.keep
        ).toEqual({
            action: 'forget',
        });
        expect(
            draftResult({ route, primary: use, prefix: [], current: null, toggle: true })?.keep
        ).toBeNull();
        expect(
            draftResult({
                route,
                primary: { ...use, disabled: true },
                prefix: [],
                current: null,
                toggle: true,
            })
        ).toBeNull();
    });

    it('shows the toggle for a signable route that opens no second operation', () => {
        expect(toggleShownFor(null)).toBe(false);
        expect(toggleShownFor({ stages: [{ kind: 'submit' }] } as never)).toBe(true);
        expect(toggleShownFor({ stages: [{ kind: 'open-step' }] } as never)).toBe(false);
    });

    it('names the proxy types of two routes through the same accounts', () => {
        const typed = build({
            proxies: { [TARGET]: [relation(PHONE, 'Staking'), relation(PHONE, 'Any')] },
        });
        const rows = listRows(typed, []).available;
        expect(rows).toHaveLength(2);
        expect(rows.map(row => row.linkWords).sort()).toEqual(['Any proxy', 'Staking proxy']);
    });
});
