import type { TransactionMethod } from '@/src/types/wallet';
import { devAccountAddress } from '../dev-accounts';
import { publicKeyOf, type ProxyRelation, type PublicKeyHex } from '../proxy-relations';
import { otherSignatories, routeStages } from '../route-calls';
import type { RouteHop } from '../route-preferences';
import {
    leafPaysRoute,
    preferenceStanding,
    resolveRoutes,
    routeModeOf,
    type LeafKind,
    type ResolveInput,
    type ResolvedRoute,
} from '../route-resolver';
import type { MultisigDefinition, RouteSnapshot } from '../route-snapshot';
import { deriveMultisigAddress } from '../wallet-recovery';
import { blake2AsHex } from '@polkadot/util-crypto';
import {
    encode,
    filterTable,
    hashOf,
    key,
    read,
    relation,
    snapshotOf,
} from './fixtures/proxy-test-kit';

jest.mock('@react-native-async-storage/async-storage', () => ({
    __esModule: true,
    default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined) },
}));

const t479 = filterTable('479');

const TARGET = key('target');
const PHONE = key('phone key');
const LEDGER = key('ledger key');
const MIDDLE = key('middle');
const STRANGER = key('stranger');
const COSIGNER = key('cosigner');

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

function multisigOf(signatories: PublicKeyHex[], threshold: number) {
    const address = publicKeyOf(deriveMultisigAddress(signatories, threshold));
    return { address, definition: { signatories, threshold } as MultisigDefinition };
}

function resolve(input: {
    proxies?: Record<PublicKeyHex, ProxyRelation[]>;
    snapshot?: Partial<Parameters<typeof snapshotOf>[0]>;
    multisigs?: [PublicKeyHex, MultisigDefinition][];
    leaves?: [PublicKeyHex, LeafKind][];
    intent?: TransactionMethod;
    target?: PublicKeyHex;
    extra?: Partial<ResolveInput>;
}) {
    const target = input.target ?? TARGET;
    const leaves = input.leaves ?? [[PHONE, 'in-app']];
    // Every account the walk can meet was read, as collectRouteSnapshot leaves it.
    const known = [
        ...leaves.map(([leaf]) => leaf),
        ...(input.multisigs ?? []).flatMap(([address, definition]) => [
            address,
            ...definition.signatories,
        ]),
    ];
    const snapshot: RouteSnapshot = snapshotOf({
        target,
        known,
        proxies: input.proxies,
        ...input.snapshot,
    });
    return resolveRoutes({
        target,
        intent: input.intent ?? addStake,
        snapshot,
        table: t479,
        constants: { maxSignatories: 100, maxPending: 75, maxProxies: 20 },
        multisigs: new Map(input.multisigs ?? []),
        leaves: new Map(leaves),
        preference: null,
        read,
        hashOf,
        ...input.extra,
    });
}

function routesOf(resolution: ReturnType<typeof resolve>): readonly ResolvedRoute[] {
    if (!resolution.ok) throw new Error(`refused: ${resolution.refusal}`);
    return resolution.routes;
}

const describeHops = (route: ResolvedRoute) =>
    route.hops
        .map(hop =>
            hop.kind === 'proxy'
                ? `proxy:${hop.proxyType}:${hop.delay}`
                : `multisig:${hop.signatory.slice(0, 8)}`
        )
        .join(' / ');

describe('resolveRoutes: finding the ways to sign', () => {
    it('own key: a single route with no hops, the intent signed as it is', () => {
        const [route, ...rest] = routesOf(resolve({ target: PHONE }));
        expect(rest).toEqual([]);
        expect(route.hops).toEqual([]);
        expect(route.leaf).toBe(PHONE);
        expect(route.block).toBeNull();
        expect(route.stages).toHaveLength(1);
        expect(route.stages[0]).toMatchObject({ kind: 'submit', signer: PHONE });
        expect(route.stages[0].call).toMatchObject({
            pallet: 'SubtensorModule',
            call: 'add_stake',
        });
    });

    it('own key with a proxy of its own: the key itself first, the proxy route after it', () => {
        const routes = routesOf(
            resolve({
                target: PHONE,
                proxies: { [PHONE]: [relation(LEDGER, 'Staking')] },
                leaves: [
                    [PHONE, 'in-app'],
                    [LEDGER, 'ledger'],
                ],
            })
        );
        expect(routes.map(route => [route.leaf, route.leafKind, route.hops.length])).toEqual([
            [PHONE, 'in-app', 0],
            [LEDGER, 'ledger', 1],
        ]);
    });

    it('a delay-0 proxy: one stage, proxy(real, type, intent) signed by the delegate', () => {
        const resolution = resolve({ proxies: { [TARGET]: [relation(PHONE, 'Staking')] } });
        const [route] = routesOf(resolution);
        expect(route.hops).toEqual([
            { kind: 'proxy', real: TARGET, delegate: PHONE, proxyType: 'Staking', delay: 0 },
        ]);
        expect(route.modes).toEqual(['immediate']);
        expect(route.stages).toHaveLength(1);
        expect(route.stages[0].signer).toBe(PHONE);
        expect(route.stages[0].call).toMatchObject({ pallet: 'Proxy', call: 'proxy' });
        expect(route.block).toBeNull();
        expect(resolution.ok && resolution.defaultIndex).toBe(0);
    });

    it('a route the type does not allow is listed, blocked by the chain verdict, and never the default', () => {
        const resolution = resolve({
            intent: transfer,
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
        });
        const [route] = routesOf(resolution);
        expect(route.block).toEqual({
            kind: 'refused',
            stage: 0,
            verdict: {
                allowed: false,
                reason: 'filtered',
                at: 'Proxy.proxy › Balances.transfer_keep_alive',
            },
        });
        expect(resolution.ok && resolution.defaultIndex).toBeNull();
    });

    it('no relation reaches a local key: no-route; nothing searched past the budget: search-truncated', () => {
        expect(resolve({ proxies: { [TARGET]: [relation(STRANGER, 'Any')] } })).toEqual({
            ok: false,
            refusal: 'no-route',
        });
        expect(resolve({ snapshot: { truncated: true } })).toEqual({
            ok: false,
            refusal: 'search-truncated',
        });
    });

    it('a found route on a truncated search is still offered, marked truncated', () => {
        const resolution = resolve({
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
            snapshot: { truncated: true },
        });
        expect(resolution).toMatchObject({ ok: true, truncated: true, defaultIndex: 0 });
    });

    it('fails closed without a filter table, or with one from another runtime or chain', () => {
        expect(resolve({ extra: { table: null } })).toEqual({
            ok: false,
            refusal: 'filters-unavailable',
        });
        expect(resolve({ snapshot: { specVersion: 478 } })).toEqual({
            ok: false,
            refusal: 'table-spec-mismatch',
        });
        // Any runtime is judged by the same rules; a table from another one is not used.
        expect(
            resolve({
                snapshot: { specVersion: 480 },
                proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
                extra: { table: { ...t479, specVersion: 480 } },
            })
        ).toMatchObject({ ok: true });
        expect(resolve({ snapshot: { genesisHash: `0x${'00'.repeat(32)}` } })).toEqual({
            ok: false,
            refusal: 'table-spec-mismatch',
        });
    });

    it('several relations with one delegate and type: the shortest delay is the one used', () => {
        const [route] = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(PHONE, 'Staking', 9), relation(PHONE, 'Staking', 0)],
                },
            })
        );
        expect(route.hops[0]).toMatchObject({ delay: 0 });
        expect(route.modes).toEqual(['immediate']);
    });
});

describe('resolveRoutes: composition and its limits', () => {
    it('proxy of a proxy: two hops, the leaf signs proxy(middle, proxy(target, intent))', () => {
        const [route] = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Staking')],
                    [MIDDLE]: [relation(PHONE, 'NonTransfer')],
                },
            })
        );
        expect(route.accounts).toEqual([TARGET, MIDDLE, PHONE]);
        expect(route.block).toBeNull();
        const outer = route.stages[0].call;
        expect(outer).toMatchObject({ pallet: 'Proxy', call: 'proxy' });
        const real = outer.args.find(arg => arg.name === 'real')!.value;
        expect(real).toMatchObject({ kind: 'variant', name: 'Id', value: { publicKey: MIDDLE } });
    });

    it('a proxied signatory via Any: the leaf signs proxy(signatory, Any, as_multi(...)) for the multisig', () => {
        const { address, definition } = multisigOf([MIDDLE, COSIGNER], 2);
        const [route] = routesOf(
            resolve({
                target: address,
                multisigs: [[address, definition]],
                proxies: { [MIDDLE]: [relation(PHONE, 'Any')] },
            })
        );
        expect(route.modes).toEqual(['collect', 'immediate']);
        expect(route.block).toBeNull();
        expect(route.stages.map(stage => stage.kind)).toEqual(['open-multisig']);
        const call = route.stages[0].call;
        expect(call).toMatchObject({ pallet: 'Proxy', call: 'proxy' });
        const inner = call.args.find(arg => arg.name === 'call')!.value;
        expect(inner).toMatchObject({
            kind: 'call',
            call: { pallet: 'Multisig', call: 'as_multi' },
        });
    });

    it('a proxied signatory via a narrow type is blocked: Multisig is under Any only', () => {
        const { address, definition } = multisigOf([MIDDLE, COSIGNER], 2);
        const [route] = routesOf(
            resolve({
                target: address,
                multisigs: [[address, definition]],
                proxies: { [MIDDLE]: [relation(PHONE, 'NonCritical')] },
            })
        );
        expect(route.block).toMatchObject({ kind: 'refused', verdict: { reason: 'filtered' } });
    });

    it('a 1-of-N multisig dispatches at once with as_multi_threshold_1', () => {
        const { address, definition } = multisigOf([PHONE, COSIGNER], 1);
        const [route] = routesOf(resolve({ target: address, multisigs: [[address, definition]] }));
        expect(route.modes).toEqual(['immediate']);
        expect(route.stages[0]).toMatchObject({
            kind: 'submit',
            call: { pallet: 'Multisig', call: 'as_multi_threshold_1' },
        });
    });

    it('a definition that does not derive to the target opens no route', () => {
        const { address } = multisigOf([PHONE, COSIGNER], 2);
        expect(
            resolve({
                target: address,
                multisigs: [[address, { signatories: [PHONE, STRANGER], threshold: 2 }]],
            })
        ).toEqual({ ok: false, refusal: 'no-route' });
    });

    it('two collecting multisigs open a new operation in no route (§10.2)', () => {
        const inner = multisigOf([PHONE, COSIGNER], 2);
        const outer = multisigOf([inner.address, STRANGER], 2);
        const [route] = routesOf(
            resolve({
                target: outer.address,
                multisigs: [
                    [outer.address, outer.definition],
                    [inner.address, inner.definition],
                ],
            })
        );
        expect(route.block).toEqual({ kind: 'collect-in-collect' });
        expect(route.stages).toEqual([]);
    });

    it('a signatory multisig casts a step on an open operation through its own', () => {
        const inner = multisigOf([PHONE, COSIGNER], 2);
        const outer = multisigOf([inner.address, STRANGER], 2);
        const step = (kind: 'multisig-approve' | 'multisig-cancel') => ({
            kind,
            multisig: outer.address,
            callHash: hashOf(addStake),
            timepoint: { height: 5, index: 1 },
            callKnown: true,
        });
        for (const [kind, inside] of [
            ['multisig-approve', 'approve_as_multi'],
            ['multisig-cancel', 'cancel_as_multi'],
        ] as const) {
            const [route] = routesOf(
                resolve({
                    target: outer.address,
                    multisigs: [
                        [outer.address, outer.definition],
                        [inner.address, inner.definition],
                    ],
                    extra: { existing: step(kind) },
                })
            );
            expect(route.block).toBeNull();
            expect(route.stages).toHaveLength(1);
            // The signatory multisig's own operation opens, the step riding inside it.
            expect(route.stages[0]).toMatchObject({
                kind: 'open-step',
                method: {
                    moduleName: 'Multisig',
                    callName: 'as_multi',
                    args: { call: { moduleName: 'Multisig', callName: inside } },
                },
            });
        }
    });

    it('the second-operation door never opens to execute, a third collect, or a step that is not first', () => {
        const inner = multisigOf([PHONE, COSIGNER], 2);
        const outer = multisigOf([inner.address, STRANGER], 2);
        const multisigs = [
            [outer.address, outer.definition],
            [inner.address, inner.definition],
        ] as [string, typeof outer.definition][];
        // Executing dispatches the call now: only approve and cancel ride a second collect.
        const executing = routesOf(
            resolve({
                target: outer.address,
                multisigs,
                extra: {
                    existing: {
                        kind: 'multisig-execute',
                        multisig: outer.address,
                        callHash: hashOf(addStake),
                        timepoint: { height: 5, index: 1 },
                        maxWeight: { ref_time: '1000', proof_size: '10' },
                    },
                },
            })
        );
        expect(executing[0].block).toEqual({ kind: 'collect-in-collect' });
        // A step whose multisig is not the route's first collect is no second-operation shape.
        const misplaced = routesOf(
            resolve({
                target: outer.address,
                multisigs,
                extra: {
                    existing: {
                        kind: 'multisig-approve',
                        multisig: inner.address,
                        callHash: hashOf(addStake),
                        timepoint: { height: 5, index: 1 },
                        callKnown: true,
                    },
                },
            })
        );
        expect(misplaced[0].block).toEqual({ kind: 'collect-in-collect' });
        // Three collecting multisigs stay blocked with the door open.
        const third = multisigOf([outer.address, STRANGER], 2);
        const deep = routesOf(
            resolve({
                target: third.address,
                multisigs: [...multisigs, [third.address, third.definition]],
                extra: {
                    existing: {
                        kind: 'multisig-approve',
                        multisig: third.address,
                        callHash: hashOf(addStake),
                        timepoint: { height: 5, index: 1 },
                        callKnown: true,
                    },
                },
            })
        );
        expect(deep.some(route => route.block?.kind === 'collect-in-collect')).toBe(true);
        expect(deep.some(route => route.block === null && route.hops.length > 2)).toBe(false);
    });

    it('a multisig announcing as a delayed delegate is signed; announcing a multisig call is not', () => {
        const ms = multisigOf([PHONE, COSIGNER], 2);
        // The target's delegate is the multisig, with a delay: it opens `as_multi(announce)`.
        const [first] = routesOf(
            resolve({
                multisigs: [[ms.address, ms.definition]],
                proxies: { [TARGET]: [relation(ms.address, 'Any', 5)] },
            })
        );
        expect(first.modes).toEqual(['announce', 'collect']);
        expect(first.block).toBeNull();
        // A signatory reached through a delayed proxy: the announced call would be the multisig's.
        const outer = multisigOf([MIDDLE, COSIGNER], 2);
        const [second] = routesOf(
            resolve({
                target: outer.address,
                multisigs: [[outer.address, outer.definition]],
                proxies: { [MIDDLE]: [relation(PHONE, 'Any', 5)] },
            })
        );
        expect(second.modes).toEqual(['collect', 'announce']);
        expect(second.block).toEqual({ kind: 'announce-outside-collect' });
    });

    it('a multisig reached through an immediate proxy announces as a delayed delegate', () => {
        const ms = multisigOf([PHONE, COSIGNER], 2);
        // TARGET ← MIDDLE (delayed), MIDDLE ← the multisig (immediate), the multisig ← its signatory.
        const [route] = routesOf(
            resolve({
                multisigs: [[ms.address, ms.definition]],
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Any', 5)],
                    [MIDDLE]: [relation(ms.address, 'Any')],
                },
            })
        );
        expect(route.modes).toEqual(['announce', 'immediate', 'collect']);
        expect(route.block).toBeNull();
        expect(route.stages.map(stage => stage.kind)).toEqual([
            'open-multisig',
            'execute-announced',
        ]);
        expect(route.stages[0].announcement).toMatchObject({ real: TARGET, delegate: MIDDLE });
    });

    it('a collect that also announces ranks after a plain collect of the same shape', () => {
        const plain = multisigOf([PHONE, COSIGNER], 2);
        const delayed = multisigOf([PHONE, STRANGER], 2);
        const routes = routesOf(
            resolve({
                multisigs: [
                    [plain.address, plain.definition],
                    [delayed.address, delayed.definition],
                ],
                proxies: {
                    [TARGET]: [relation(delayed.address, 'Any', 5), relation(plain.address, 'Any')],
                },
            })
        );
        expect(routes.map(route => route.modes)).toEqual([
            ['immediate', 'collect'],
            ['announce', 'collect'],
        ]);
    });

    it.each(['reject_announcement', 'remove_announcement', 'proxy_announced'])(
        '%s is never sent through a delayed proxy',
        callName => {
            const [route] = routesOf(
                resolve({
                    intent: {
                        moduleName: 'Proxy',
                        callName,
                        args:
                            callName === 'proxy_announced'
                                ? {
                                      delegate: MIDDLE,
                                      real: STRANGER,
                                      force_proxy_type: null,
                                      call: transfer,
                                  }
                                : callName === 'reject_announcement'
                                  ? { delegate: MIDDLE, call_hash: `0x${'11'.repeat(32)}` }
                                  : { real: STRANGER, call_hash: `0x${'11'.repeat(32)}` },
                    },
                    proxies: { [TARGET]: [relation(PHONE, 'Any', 5)] },
                })
            );
            expect(route.block).toEqual({ kind: 'veto-would-wait' });
        }
    );

    it('an operation announcing inside its call is held to its delegate’s list: a duplicate, a full one', () => {
        const ms = multisigOf([PHONE, COSIGNER], 2);
        const hash = `0x${'55'.repeat(32)}`;
        const intent: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'announce',
            args: { real: TARGET, call_hash: hash },
        };
        const blockOf = (
            announcements: { real: PublicKeyHex; callHash: string; height: number }[]
        ) =>
            routesOf(
                resolve({
                    target: ms.address,
                    intent,
                    multisigs: [[ms.address, ms.definition]],
                    proxies: { [TARGET]: [relation(ms.address, 'Any', 5)] },
                    snapshot: {
                        announcements: new Map([[ms.address, { announcements, depositRao: 0n }]]),
                    },
                    extra: {
                        existing: {
                            kind: 'multisig-execute',
                            multisig: ms.address,
                            callHash: hashOf(intent),
                            timepoint: { height: 5, index: 1 },
                            maxWeight: { ref_time: '1000', proof_size: '10' },
                        },
                    },
                })
            )[0].block;
        expect(blockOf([])).toBeNull();
        expect(blockOf([{ real: TARGET, callHash: hash, height: 1 }])).toEqual({
            kind: 'already-announced',
            delegate: ms.address,
        });
        const full = Array.from({ length: 75 }, (_, at) => ({
            real: STRANGER,
            callHash: `0x${at.toString(16).padStart(64, '0')}`,
            height: 1,
        }));
        expect(blockOf(full)).toEqual({ kind: 'too-many-announcements', delegate: ms.address });
    });

    it('two delayed proxies in one route are blocked', () => {
        const [route] = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Any', 3)],
                    [MIDDLE]: [relation(PHONE, 'Any', 3)],
                },
            })
        );
        expect(route.block).toEqual({ kind: 'announce-twice' });
    });

    it('cycles end: no account is passed twice, and the walk terminates', () => {
        const routes = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Any')],
                    [MIDDLE]: [relation(TARGET, 'Any'), relation(PHONE, 'Any')],
                    [PHONE]: [relation(MIDDLE, 'Any')],
                },
            })
        );
        expect(routes.map(route => route.accounts)).toEqual([[TARGET, MIDDLE, PHONE]]);
        for (const route of routes) {
            expect(new Set(route.accounts).size).toBe(route.accounts.length);
        }
    });

    it('a route never comes back through its own target, even when the target is a local key', () => {
        const routes = routesOf(
            resolve({
                target: PHONE,
                proxies: {
                    [PHONE]: [relation(MIDDLE, 'Any')],
                    [MIDDLE]: [relation(PHONE, 'Any')],
                },
            })
        );
        expect(routes.map(route => route.accounts)).toEqual([[PHONE]]);
    });

    it('depth: at most four hops; a fifth is never walked', () => {
        const chain = [TARGET, key('h1'), key('h2'), key('h3'), key('h4'), key('h5')];
        const proxies = Object.fromEntries(
            chain.slice(0, -1).map((real, at) => [real, [relation(chain[at + 1], 'Any')]])
        );
        expect(resolve({ proxies, leaves: [[chain[4], 'in-app']] })).toMatchObject({ ok: true });
        expect(resolve({ proxies, leaves: [[chain[5], 'in-app']] })).toEqual({
            ok: false,
            refusal: 'no-route',
        });
        expect(resolve({ proxies, leaves: [[chain[4], 'in-app']], extra: { maxHops: 3 } })).toEqual(
            { ok: false, refusal: 'no-route' }
        );
        // No artificial Ledger depth: what the device renders and
        // how long its review takes is its owner's concern — a Ledger leaf reaches as deep
        // as any key in the app.
        expect(resolve({ proxies, leaves: [[chain[4], 'ledger']] })).toMatchObject({ ok: true });
    });
});

describe('resolveRoutes: a delayed proxy announces, then executes', () => {
    const resolution = () =>
        resolve({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Staking', 10)],
                [MIDDLE]: [relation(PHONE, 'NonTransfer')],
            },
        });

    it('announce(real, hash) wrapped by the hops beyond, then proxy_announced from the leaf itself', () => {
        const [route] = routesOf(resolution());
        expect(route.modes).toEqual(['announce', 'immediate']);
        expect(route.block).toBeNull();
        expect(route.stages.map(stage => [stage.kind, stage.signer])).toEqual([
            ['announce', PHONE],
            ['execute-announced', PHONE],
        ]);
        // Stage 1: proxy(MIDDLE, NonTransfer, announce(TARGET, hash(add_stake))).
        const announce = route.stages[0].call;
        expect(announce).toMatchObject({ pallet: 'Proxy', call: 'proxy' });
        const inner = announce.args.find(arg => arg.name === 'call')!.value;
        expect(inner).toMatchObject({ kind: 'call', call: { pallet: 'Proxy', call: 'announce' } });
        const hash =
            inner.kind === 'call'
                ? inner.call.args.find(arg => arg.name === 'call_hash')!.value
                : null;
        expect(hash).toEqual({ kind: 'bytes', hex: hashOf(addStake) });
        // Stage 2: proxy_announced(MIDDLE, TARGET, Staking, add_stake), the exact announced call.
        const executed = route.stages[1].call;
        expect(executed).toMatchObject({ pallet: 'Proxy', call: 'proxy_announced' });
        expect(executed.args.find(arg => arg.name === 'call')!.value).toMatchObject({
            kind: 'call',
            call: { pallet: 'SubtensorModule', call: 'add_stake' },
        });
    });

    it('the announced call is judged by the delayed relation only — the §3.3 bypass', () => {
        // A transfer under a NonTransfer hop beyond: that hop only sees the announce, never the transfer.
        const bypass = (delayedType: string) =>
            routesOf(
                resolve({
                    intent: transfer,
                    proxies: {
                        [TARGET]: [relation(MIDDLE, delayedType, 10)],
                        [MIDDLE]: [relation(PHONE, 'NonTransfer')],
                    },
                })
            )[0];
        expect(bypass('Any').block).toBeNull();
        // The delayed relation's own filter still decides, at the execute stage.
        expect(bypass('Staking').block).toMatchObject({
            kind: 'refused',
            stage: 1,
            verdict: {
                reason: 'filtered',
                at: 'Proxy.proxy_announced › Balances.transfer_keep_alive',
            },
        });
    });

    it('the hops beyond must still allow the announce call itself', () => {
        const [route] = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Any', 10)],
                    [MIDDLE]: [relation(PHONE, 'Staking')],
                },
            })
        );
        expect(route.block).toMatchObject({
            kind: 'refused',
            stage: 0,
            verdict: { reason: 'filtered', at: 'Proxy.proxy › Proxy.announce' },
        });
    });
});

describe('resolveRoutes: guards, the shield and the fee payer', () => {
    it('a coldkey swap announced on any account of the route blocks it', () => {
        const [route] = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Any')],
                    [MIDDLE]: [relation(PHONE, 'Any')],
                },
                snapshot: { coldkeySwap: { [MIDDLE]: 'announced' } },
            })
        );
        // MIDDLE dispatches the inner proxy call: the swap refuses it there.
        expect(route.block).toEqual({
            kind: 'refused',
            stage: 0,
            verdict: {
                allowed: false,
                reason: 'coldkey-swap',
                at: 'Proxy.proxy › Proxy.proxy',
                origin: MIDDLE,
            },
        });
    });

    it('an account on the route whose guard was not read blocks it, never passes', () => {
        const [route] = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Any')],
                    [MIDDLE]: [relation(PHONE, 'Any')],
                },
                snapshot: { unread: [PHONE] },
            })
        );
        expect(route.block).toMatchObject({
            kind: 'refused',
            verdict: { reason: 'state-unknown' },
        });
    });

    it('safe mode stops a proxy route and lets a multisig route through', () => {
        const ms = multisigOf([PHONE, COSIGNER], 1);
        const proxied = routesOf(
            resolve({
                proxies: { [TARGET]: [relation(PHONE, 'Any')] },
                snapshot: { safeModeUntil: 100 },
                intent: { moduleName: 'System', callName: 'remark', args: { remark: '0x01' } },
            })
        );
        expect(proxied[0].block).toMatchObject({ verdict: { reason: 'safe-mode' } });
        const multisig = routesOf(
            resolve({
                target: ms.address,
                multisigs: [[ms.address, ms.definition]],
                snapshot: { safeModeUntil: 100 },
                intent: { moduleName: 'System', callName: 'remark', args: { remark: '0x01' } },
            })
        );
        expect(multisig[0].block).toBeNull();
    });

    it('the shield is never sent through a route, and is signed as is by its own key', () => {
        const shield: TransactionMethod = {
            moduleName: 'MevShield',
            callName: 'submit_encrypted',
            args: { ciphertext: `0x${'ab'.repeat(40)}` },
        };
        const [proxied] = routesOf(
            resolve({ intent: shield, proxies: { [TARGET]: [relation(PHONE, 'Any')] } })
        );
        expect(proxied.block).toEqual({ kind: 'shield-under-route' });
        const [own] = routesOf(resolve({ intent: shield, target: PHONE }));
        expect(own.block).toBeNull();
    });

    it("each stage names who pays: a consenting real pays for its delegate's proxy call", () => {
        const [route] = routesOf(
            resolve({
                proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
                snapshot: { consents: [`${TARGET}:${PHONE}`] },
            })
        );
        expect(route.stages[0].fee).toEqual({
            payer: TARGET,
            tipDropped: true,
            rule: 'real-consent',
        });
    });

    it('the execute stage of an announcement is always paid by the leaf that submits it', () => {
        const [route] = routesOf(
            resolve({
                proxies: { [TARGET]: [relation(PHONE, 'Any', 4)] },
                snapshot: { consents: [`${TARGET}:${PHONE}`] },
            })
        );
        expect(route.stages.map(stage => stage.fee.payer)).toEqual([PHONE, PHONE]);
    });
});

describe('resolveRoutes: one total order (§10.11) and the remembered route', () => {
    it('falls back to the deterministic default when a remembered dev leaf is gone', () => {
        const alice = publicKeyOf(devAccountAddress('alice'));
        const proxies = {
            [TARGET]: [relation(MIDDLE, 'Any'), relation(PHONE, 'Any'), relation(PHONE, 'Staking')],
            [MIDDLE]: [relation(alice, 'Any')],
        };
        const remembered: RouteHop[] = [
            { kind: 'proxy', real: TARGET, delegate: MIDDLE, proxyType: 'Any', delay: 0 },
            { kind: 'proxy', real: MIDDLE, delegate: alice, proxyType: 'Any', delay: 0 },
        ];
        const extra = { preference: { v: 2 as const, prefix: remembered, updatedAt: 1 } };
        const shown = resolve({
            proxies,
            leaves: [
                [PHONE, 'in-app'],
                [alice, 'in-app'],
            ],
            extra,
        });
        if (!shown.ok || shown.defaultIndex === null) throw new Error('no default');
        expect(shown.routes[shown.defaultIndex].hops).toEqual(remembered);
        expect(shown.defaultIndex).toBe(2);

        for (const order of [proxies[TARGET], [...proxies[TARGET]].reverse()]) {
            const hidden = resolve({ proxies: { ...proxies, [TARGET]: order }, extra });
            if (!hidden.ok || hidden.defaultIndex === null) throw new Error('no default');
            expect(hidden.routes.some(route => route.leaf === alice)).toBe(false);
            expect(hidden.defaultIndex).toBe(0);
            expect(hidden.routes[hidden.defaultIndex].hops).toEqual([
                { kind: 'proxy', real: TARGET, delegate: PHONE, proxyType: 'Staking', delay: 0 },
            ]);
            expect(hidden).toEqual(resolve({ proxies: { ...proxies, [TARGET]: order } }));
        }
    });

    it('has no route when the hidden dev leaf was the only way to sign', () => {
        const alice = publicKeyOf(devAccountAddress('alice'));
        const proxies = { [TARGET]: [relation(alice, 'Any')] };
        const extra = {
            preference: {
                v: 2 as const,
                prefix: [
                    {
                        kind: 'proxy' as const,
                        real: TARGET,
                        delegate: alice,
                        proxyType: 'Any',
                        delay: 0,
                    },
                ],
                updatedAt: 1,
            },
        };
        const shown = resolve({ proxies, leaves: [[alice, 'in-app']], extra });
        expect(routesOf(shown).map(route => route.leaf)).toEqual([alice]);
        expect(shown.ok && shown.defaultIndex).toBe(0);
        expect(resolve({ proxies, leaves: [], extra })).toEqual({ ok: false, refusal: 'no-route' });
    });

    it('fewer hops first, then the narrower type, whatever order the chain lists them in', () => {
        const relations = [
            relation(PHONE, 'Any'),
            relation(PHONE, 'NonCritical'),
            relation(PHONE, 'NonTransfer'),
            relation(PHONE, 'NonFungible'),
            relation(PHONE, 'Owner'),
            relation(PHONE, 'Staking'),
            relation(PHONE, 'SubnetLeaseBeneficiary'),
            relation(PHONE, 'Senate'),
            relation(MIDDLE, 'Staking'),
        ];
        const expected = [
            'proxy:Staking:0',
            'proxy:Owner:0',
            'proxy:SubnetLeaseBeneficiary:0',
            'proxy:NonFungible:0',
            'proxy:NonTransfer:0',
            'proxy:NonCritical:0',
            'proxy:Any:0',
            'proxy:Senate:0',
            'proxy:Staking:0 / proxy:Any:0',
        ];
        for (const order of [relations, [...relations].reverse()]) {
            const routes = routesOf(
                resolve({
                    proxies: { [TARGET]: order, [MIDDLE]: [relation(PHONE, 'Any')] },
                })
            );
            expect(routes.map(describeHops)).toEqual(expected);
        }
    });

    it('a multisig hop orders before a proxy hop at the same position', () => {
        const ms = multisigOf([PHONE, COSIGNER], 1);
        const routes = routesOf(
            resolve({
                target: ms.address,
                multisigs: [[ms.address, ms.definition]],
                proxies: { [ms.address]: [relation(PHONE, 'Staking')] },
            })
        );
        expect(routes.map(route => route.hops[0].kind)).toEqual(['multisig', 'proxy']);
    });

    it('at equal types the gentler mode comes first, then the keys in order', () => {
        const [a, b] = [key('delegate a'), key('delegate b')].sort();
        const routes = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [
                        relation(b, 'Staking'),
                        relation(a, 'Staking', 5),
                        relation(a, 'Staking'),
                    ],
                },
                leaves: [
                    [a, 'in-app'],
                    [b, 'in-app'],
                ],
            })
        );
        expect(routes.map(route => [route.leaf, route.modes[0]])).toEqual([
            [a, 'immediate'],
            [b, 'immediate'],
        ]);
        const delayed = routesOf(
            resolve({
                proxies: { [TARGET]: [relation(a, 'Staking', 5), relation(b, 'Staking')] },
                leaves: [
                    [a, 'in-app'],
                    [b, 'in-app'],
                ],
            })
        );
        expect(delayed.map(route => [route.leaf, route.modes[0]])).toEqual([
            [b, 'immediate'],
            [a, 'announce'],
        ]);
    });

    it('the default is the first route that can sign, even after blocked ones', () => {
        const resolution = resolve({
            intent: transfer,
            proxies: { [TARGET]: [relation(PHONE, 'Staking'), relation(PHONE, 'Any')] },
        });
        const routes = routesOf(resolution);
        expect(routes.map(describeHops)).toEqual(['proxy:Staking:0', 'proxy:Any:0']);
        expect(resolution.ok && resolution.defaultIndex).toBe(1);
    });

    it('a remembered route that still matches and can sign becomes the default', () => {
        const remembered: RouteHop[] = [
            { kind: 'proxy', real: TARGET, delegate: PHONE, proxyType: 'Any', delay: 0 },
        ];
        const resolution = resolve({
            proxies: { [TARGET]: [relation(PHONE, 'Staking'), relation(PHONE, 'Any')] },
            extra: { preference: { v: 2, prefix: remembered, updatedAt: 1 } },
        });
        expect(resolution.ok && resolution.defaultIndex).toBe(1);
    });

    it('a remembered prefix survives a delay drift, and dies with its relation', () => {
        // The chain dispatches a (delegate, type) pair by its shortest delay, so the prefix
        // ignores delay: re-added with another one, the default stands.
        const drifted = {
            v: 2 as const,
            prefix: [
                {
                    kind: 'proxy' as const,
                    real: TARGET,
                    delegate: PHONE,
                    proxyType: 'Any',
                    delay: 3,
                },
            ],
            updatedAt: 1,
        };
        const kept = resolve({
            proxies: { [TARGET]: [relation(PHONE, 'Staking'), relation(PHONE, 'Any')] },
            extra: { preference: drifted },
        });
        expect(kept.ok && kept.defaultIndex).toBe(1);
        // A prefix naming a relation the chain no longer holds is ignored.
        const gone = {
            v: 2 as const,
            prefix: [
                {
                    kind: 'proxy' as const,
                    real: TARGET,
                    delegate: PHONE,
                    proxyType: 'NonTransfer',
                    delay: 0,
                },
            ],
            updatedAt: 1,
        };
        const changed = resolve({
            proxies: { [TARGET]: [relation(PHONE, 'Staking'), relation(PHONE, 'Any')] },
            extra: { preference: gone },
        });
        expect(changed.ok && changed.defaultIndex).toBe(0);
        const refused = resolve({
            intent: transfer,
            proxies: { [TARGET]: [relation(PHONE, 'Staking'), relation(PHONE, 'Any')] },
            extra: {
                preference: {
                    v: 2,
                    prefix: [
                        {
                            kind: 'proxy',
                            real: TARGET,
                            delegate: PHONE,
                            proxyType: 'Staking',
                            delay: 0,
                        },
                    ],
                    updatedAt: 1,
                },
            },
        });
        expect(refused.ok && refused.defaultIndex).toBe(1);
    });

    it('a set face holds: a completion with another face is not the default', () => {
        const prefix: RouteHop[] = [
            { kind: 'proxy', real: TARGET, delegate: PHONE, proxyType: 'Any', delay: 0 },
        ];
        const proxies = {
            [TARGET]: [relation(PHONE, 'Staking'), relation(PHONE, 'Any', 10)],
        };
        // The prefix alone (a migrated v1) still matches the announcing chain…
        const byPrefix = resolve({
            proxies,
            extra: { preference: { v: 2, prefix, updatedAt: 1 } },
        });
        expect(byPrefix.ok && byPrefix.defaultIndex).toBe(1);
        // …but one set as signs-now does not follow it into waiting.
        const faced = resolve({
            proxies,
            extra: { preference: { v: 2, prefix, mode: 'immediate', updatedAt: 1 } },
        });
        expect(faced.ok && faced.defaultIndex).toBe(0);
        if (!faced.ok) throw new Error('refused');
        expect(
            preferenceStanding(faced.routes, { v: 2, prefix, mode: 'immediate', updatedAt: 1 })
        ).toBe('changed');
        expect(preferenceStanding(faced.routes, { v: 2, prefix, updatedAt: 1 })).toBe('kept');
        expect(
            preferenceStanding(faced.routes, {
                v: 2,
                prefix: [
                    { kind: 'proxy', real: TARGET, delegate: MIDDLE, proxyType: 'Any', delay: 0 },
                ],
                updatedAt: 1,
            })
        ).toBe('gone');
    });

    it('a prefix blocked only for this call is kept: intent rules override, never kill', () => {
        // The Staking default judged by a transfer: its chain stands, refused for the call.
        const prefix: RouteHop[] = [
            { kind: 'proxy', real: TARGET, delegate: PHONE, proxyType: 'Staking', delay: 0 },
        ];
        const judged = resolve({
            intent: transfer,
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
            leaves: [
                [PHONE, 'in-app'],
                [TARGET, 'in-app'],
            ],
        });
        if (!judged.ok) throw new Error('refused');
        expect(preferenceStanding(judged.routes, { v: 2, prefix, updatedAt: 1 })).toBe('kept');
    });

    it('routeModeOf: the one word a route leads with', () => {
        const mode = (hops: number, modes: ('immediate' | 'announce' | 'collect')[]) =>
            routeModeOf({
                hops: Array.from({ length: hops }, () => ({
                    kind: 'proxy' as const,
                    real: TARGET,
                    delegate: PHONE,
                    proxyType: 'Any',
                    delay: 0,
                })),
                modes,
            });
        expect(mode(0, [])).toBe('own-key');
        expect(mode(2, ['announce', 'collect'])).toBe('collect');
        expect(mode(1, ['announce'])).toBe('announce');
        expect(mode(2, ['immediate', 'immediate'])).toBe('immediate');
    });
});

describe('route-calls: the calls a route signs', () => {
    it("a multisig's other signatories go in ascending order, without the one signing", () => {
        const signatories = [key('z'), key('a'), PHONE, key('m')];
        const others = otherSignatories({ signatories, threshold: 2 }, PHONE);
        expect(others).toEqual([...others].sort());
        expect(others).not.toContain(PHONE);
        expect(others).toHaveLength(3);
    });

    it('a delayed route signs exactly the calls composed by hand, and announces their hash', () => {
        const [route] = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Staking', 10)],
                    [MIDDLE]: [relation(PHONE, 'NonTransfer')],
                },
            })
        );
        const announce: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: {
                real: MIDDLE,
                force_proxy_type: 'NonTransfer',
                call: {
                    moduleName: 'Proxy',
                    callName: 'announce',
                    args: { real: TARGET, call_hash: blake2AsHex(encode(addStake), 256) },
                },
            },
        };
        const execute: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: MIDDLE, real: TARGET, force_proxy_type: 'Staking', call: addStake },
        };
        expect(route.stages.map(stage => encode(stage.method))).toEqual([
            encode(announce),
            encode(execute),
        ]);
        expect(route.stages[0].announcement).toEqual({
            real: TARGET,
            delegate: MIDDLE,
            callHash: blake2AsHex(encode(addStake), 256),
        });
    });

    it('a multisig opening carries sorted, unique other signatories and a fresh zero weight', () => {
        const [low, high] = [key('signatory low'), key('signatory high')].sort();
        const stages = routeStages({
            intent: addStake,
            hops: [{ kind: 'multisig', multisig: key('ms'), signatory: PHONE }],
            leaf: PHONE,
            multisigs: new Map([
                [
                    key('ms'),
                    {
                        signatories: [high, PHONE, low, high.toUpperCase().replace('0X', '0x')],
                        threshold: 2,
                    },
                ],
            ]),
            hashOf,
        });
        expect(stages[0].method.args).toMatchObject({ other_signatories: [low, high] });
        const again = routeStages({
            intent: addStake,
            hops: [{ kind: 'multisig', multisig: key('ms'), signatory: PHONE }],
            leaf: PHONE,
            multisigs: new Map([[key('ms'), { signatories: [high, PHONE, low], threshold: 2 }]]),
            hashOf,
        });
        expect(again[0].method.args.max_weight).not.toBe(stages[0].method.args.max_weight);
    });
});

describe('resolveRoutes: budgets, bindings and announcements (doubt review)', () => {
    it('a snapshot of another account, or of fewer hops, is never stretched', () => {
        expect(
            resolveRoutes({
                target: TARGET,
                intent: addStake,
                snapshot: snapshotOf({ target: MIDDLE }),
                table: t479,
                constants: { maxSignatories: 100, maxPending: 75, maxProxies: 20 },
                multisigs: new Map(),
                leaves: new Map([[PHONE, 'in-app']]),
                preference: null,
                read,
                hashOf,
            })
        ).toEqual({ ok: false, refusal: 'snapshot-mismatch' });
        const twoHops = {
            [TARGET]: [relation(MIDDLE, 'Any')],
            [MIDDLE]: [relation(PHONE, 'Any')],
        };
        expect(resolve({ proxies: twoHops })).toMatchObject({ ok: true });
        expect(resolve({ proxies: twoHops, snapshot: { maxHops: 1 } })).toEqual({
            ok: false,
            refusal: 'no-route',
        });
    });

    it('an intent this runtime cannot encode is refused, not thrown', () => {
        expect(
            resolve({
                target: PHONE,
                intent: { moduleName: 'Nothing', callName: 'at_all', args: {} },
            })
        ).toEqual({ ok: false, refusal: 'intent-unreadable' });
    });

    it('stops at its route budget, keeping the shortest routes, and says so', () => {
        const fan = Array.from({ length: 12 }, (_, at) => key(`fan ${at}`));
        const resolution = resolve({
            proxies: {
                [TARGET]: [relation(PHONE, 'Any'), ...fan.map(account => relation(account, 'Any'))],
                ...Object.fromEntries(fan.map(account => [account, [relation(PHONE, 'Any')]])),
            },
            extra: { maxRoutes: 3 },
        });
        expect(resolution).toMatchObject({ ok: true, truncated: true });
        const routes = routesOf(resolution);
        expect(routes).toHaveLength(3);
        expect(routes[0].hops).toHaveLength(1);
    });

    it('a call already announced by that delegate, or a full announcement list, blocks the route', () => {
        const hash = blake2AsHex(encode(addStake), 256);
        const announcing = (pending: { real: PublicKeyHex; callHash: string; height: number }[]) =>
            resolve({
                proxies: { [TARGET]: [relation(PHONE, 'Any', 5)] },
                snapshot: {
                    announcements: new Map([[PHONE, { announcements: pending, depositRao: 1n }]]),
                },
            });
        expect(
            routesOf(announcing([{ real: TARGET, callHash: hash, height: 1 }]))[0].block
        ).toEqual({
            kind: 'already-announced',
            delegate: PHONE,
        });
        // The same hash against another real is another announcement.
        expect(
            routesOf(announcing([{ real: STRANGER, callHash: hash, height: 1 }]))[0].block
        ).toBeNull();
        const full = Array.from({ length: 75 }, (_, at) => ({
            real: STRANGER,
            callHash: `0x${at.toString(16).padStart(64, '0')}`,
            height: at,
        }));
        expect(routesOf(announcing(full))[0].block).toEqual({
            kind: 'too-many-announcements',
            delegate: PHONE,
        });
    });

    it('marks the routes whose announced call escapes the hops beyond it (§3.3)', () => {
        const [beyond] = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Any', 5)],
                    [MIDDLE]: [relation(PHONE, 'NonTransfer')],
                },
            })
        );
        expect(beyond.announceBypass).toBe(true);
        const [direct] = routesOf(resolve({ proxies: { [TARGET]: [relation(PHONE, 'Any', 5)] } }));
        expect(direct.announceBypass).toBe(false);
    });

    it('a coldkey-pays intent whose hotkey owner was not read has no known payer', () => {
        const weights: TransactionMethod = {
            moduleName: 'SubtensorModule',
            callName: 'set_weights',
            args: { netuid: 1, dests: [0], weights: [1], version_key: '0' },
        };
        const [route] = routesOf(resolve({ target: PHONE, intent: weights }));
        expect(route.block).toEqual({ kind: 'payer-unknown', stage: 0 });
        const [owned] = routesOf(
            resolve({ target: PHONE, intent: weights, extra: { hotkeyOwner: () => STRANGER } })
        );
        expect(owned.stages[0].fee).toMatchObject({ payer: STRANGER, rule: 'coldkey-owner' });
    });

    it('a definition listing a signatory twice still derives, and signs with each other signatory once', () => {
        const ms = multisigOf([PHONE, COSIGNER], 2);
        const [route] = routesOf(
            resolve({
                target: ms.address,
                multisigs: [
                    [ms.address, { signatories: [PHONE, COSIGNER, COSIGNER], threshold: 2 }],
                ],
            })
        );
        expect(route.block).toBeNull();
        expect(route.stages[0].method.args).toMatchObject({ other_signatories: [COSIGNER] });
    });
});

describe('resolveRoutes: doubt review, cycle 2', () => {
    it('a proxy_announced the intent carries is refused: only the route’s own execute stage is mature', () => {
        const foreign: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: MIDDLE, real: STRANGER, force_proxy_type: null, call: addStake },
        };
        const [own] = routesOf(
            resolve({
                target: PHONE,
                intent: foreign,
                proxies: { [STRANGER]: [relation(MIDDLE, 'Any', 3)] },
            })
        );
        expect(own.block).toMatchObject({ kind: 'refused', verdict: { reason: 'unannounced' } });
    });

    it('inside the route’s own execute stage, only its own announcement is mature', () => {
        const foreign: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: MIDDLE, real: STRANGER, force_proxy_type: null, call: addStake },
        };
        // At the top it is refused before it is judged (`veto-would-wait`); in a batch, judged.
        const [route] = routesOf(
            resolve({
                intent: { moduleName: 'Utility', callName: 'batch', args: { calls: [foreign] } },
                proxies: {
                    [TARGET]: [relation(PHONE, 'Any', 3)],
                    [STRANGER]: [relation(MIDDLE, 'Any', 3)],
                },
            })
        );
        expect(route.stages.map(stage => stage.kind)).toEqual(['announce', 'execute-announced']);
        expect(route.block).toMatchObject({ kind: 'refused', stage: 1 });
        expect(route.block?.kind === 'refused' && route.block.verdict).toMatchObject({
            allowed: false,
            reason: 'unannounced',
        });
    });

    it('within one class the immediate route comes before the delayed one, whatever the keys', () => {
        const [a, b] = [key('class a'), key('class b')].sort();
        const routes = routesOf(
            resolve({
                proxies: { [TARGET]: [relation(a, 'Staking', 5), relation(b, 'Transfer', 0)] },
                leaves: [
                    [a, 'in-app'],
                    [b, 'in-app'],
                ],
            })
        );
        expect(routes.map(describeHops)).toEqual(['proxy:Transfer:0', 'proxy:Staking:5']);
    });

    it('the route budget counts signable routes: blocked ones never hide the rest', () => {
        const resolution = resolve({
            intent: transfer,
            proxies: {
                [TARGET]: [
                    ...Array.from({ length: 5 }, (_, at) =>
                        relation(key(`narrow ${at}`), 'Staking')
                    ),
                    relation(MIDDLE, 'Any'),
                ],
                [MIDDLE]: [relation(PHONE, 'Any')],
                ...Object.fromEntries(
                    Array.from({ length: 5 }, (_, at) => [
                        key(`narrow ${at}`),
                        [relation(PHONE, 'Any')],
                    ])
                ),
            },
            extra: { maxRoutes: 1 },
        });
        expect(resolution.ok && resolution.defaultIndex).not.toBeNull();
        const routes = routesOf(resolution);
        expect(routes[resolution.ok ? resolution.defaultIndex! : 0].block).toBeNull();
    });

    it('a dead definition — threshold above its signatories — opens no route', () => {
        // Derived with the same threshold, so only the threshold check can refuse it.
        const ms = multisigOf([PHONE, COSIGNER], 3);
        expect(
            resolve({
                target: ms.address,
                multisigs: [[ms.address, { signatories: [PHONE, COSIGNER], threshold: 3 }]],
            })
        ).toEqual({ ok: false, refusal: 'no-route' });
    });
});

describe('resolveRoutes: doubt review, cycle 3', () => {
    it('a budget stop keeps the first routes in rank order, not in the order the chain lists them', () => {
        const resolution = resolve({
            proxies: {
                [TARGET]: [
                    relation(PHONE, 'Any'),
                    relation(PHONE, 'NonCritical'),
                    relation(PHONE, 'Staking'),
                ],
            },
            extra: { maxRoutes: 1 },
        });
        expect(resolution).toMatchObject({ ok: true, truncated: true });
        expect(routesOf(resolution).map(describeHops)).toEqual(['proxy:Staking:0']);
    });

    it('a definition the snapshot did not walk opens no route', () => {
        const ms = multisigOf([PHONE, COSIGNER], 1);
        expect(
            resolve({
                target: ms.address,
                multisigs: [[ms.address, ms.definition]],
                snapshot: { walked: [] },
            })
        ).toEqual({ ok: false, refusal: 'no-route' });
    });

    it('a route carries its block and its intent', () => {
        const [route] = routesOf(resolve({ proxies: { [TARGET]: [relation(PHONE, 'Staking')] } }));
        expect(route.blockHash).toBe(`0x${'ab'.repeat(32)}`);
        expect(route.intent).toMatchObject({ pallet: 'SubtensorModule', call: 'add_stake' });
    });
});

describe('route layers and the leaf-pays envelope', () => {
    it('each stage names its wrappers, outermost first, as the chain will report them', () => {
        const nested = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Staking')],
                    [MIDDLE]: [relation(PHONE, 'NonTransfer')],
                },
            })
        )[0];
        expect(nested.stages.map(stage => stage.layers)).toEqual([['proxy', 'proxy']]);

        const collecting = multisigOf([MIDDLE, COSIGNER], 2);
        const opened = routesOf(
            resolve({
                target: collecting.address,
                multisigs: [[collecting.address, collecting.definition]],
                proxies: { [MIDDLE]: [relation(PHONE, 'Any')] },
            })
        )[0];
        expect(opened.stages.map(stage => stage.layers)).toEqual([['proxy', 'multisig-open']]);

        const instant = multisigOf([PHONE, COSIGNER], 1);
        const once = routesOf(
            resolve({ target: instant.address, multisigs: [[instant.address, instant.definition]] })
        )[0];
        expect(once.stages.map(stage => stage.layers)).toEqual([['multisig']]);

        const delayed = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Staking', 10)],
                    [MIDDLE]: [relation(PHONE, 'NonTransfer')],
                },
            })
        )[0];
        expect(delayed.stages.map(stage => [stage.kind, stage.layers])).toEqual([
            ['announce', ['proxy', 'announce']],
            ['execute-announced', ['proxy']],
        ]);

        // An immediate hop before the delayed one rides in the execution, not the announcement.
        const beforeDelay = routesOf(
            resolve({
                proxies: {
                    [TARGET]: [relation(MIDDLE, 'Staking')],
                    [MIDDLE]: [relation(PHONE, 'Any', 10)],
                },
            })
        )[0];
        expect(beforeDelay.modes).toEqual(['immediate', 'announce']);
        expect(beforeDelay.stages.map(stage => [stage.kind, stage.layers])).toEqual([
            ['announce', ['announce']],
            ['execute-announced', ['proxy', 'proxy']],
        ]);

        const own = routesOf(resolve({ target: PHONE }))[0];
        expect(own.stages.map(stage => stage.layers)).toEqual([[]]);
    });

    const consenting = () =>
        resolve({
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
            snapshot: { consents: [`${TARGET}:${PHONE}`] },
        });
    /** The same inputs `consenting` hands the resolver, to judge its envelope again. */
    const inputOf = (): ResolveInput => ({
        target: TARGET,
        intent: addStake,
        snapshot: snapshotOf({
            target: TARGET,
            known: [PHONE],
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
            consents: [`${TARGET}:${PHONE}`],
        }),
        table: t479,
        constants: { maxSignatories: 100, maxPending: 75, maxProxies: 20 },
        multisigs: new Map(),
        leaves: new Map([[PHONE, 'in-app']]),
        preference: null,
        read,
        hashOf,
    });

    it('the envelope moves the fee to the leaf and is judged again, its proxy call unchanged', () => {
        const [route] = routesOf(consenting());
        expect(route.stages[0].fee).toMatchObject({ payer: TARGET, rule: 'real-consent' });
        const enveloped = leafPaysRoute(route, inputOf());
        expect(enveloped).not.toBeNull();
        expect(enveloped!.block).toBeNull();
        expect(enveloped!.stages[0]).toMatchObject({
            kind: 'submit',
            layers: ['envelope', 'proxy'],
            fee: { payer: PHONE, rule: 'signer', tipDropped: false },
            call: { pallet: 'Utility', call: 'batch' },
        });
        expect(enveloped!.stages[0].method).toEqual({
            moduleName: 'Utility',
            callName: 'batch',
            args: { calls: [route.stages[0].method] },
        });
        expect(encode(enveloped!.stages[0].method)).not.toBe(encode(route.stages[0].method));
    });

    it('an announcement executed counts in the envelope as in the stage it wraps', () => {
        // TARGET, a delegate of STRANGER with a delay, executes its own mature announcement
        // through PHONE, its proxy, whose fees TARGET consented to pay.
        const executed: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: TARGET, real: STRANGER, force_proxy_type: 'Any', call: addStake },
        };
        const input: ResolveInput = {
            ...inputOf(),
            intent: executed,
            snapshot: snapshotOf({
                target: TARGET,
                known: [PHONE, STRANGER],
                proxies: {
                    [TARGET]: [relation(PHONE, 'Any')],
                    [STRANGER]: [relation(TARGET, 'Any', 10)],
                },
                consents: [`${TARGET}:${PHONE}`],
                announcements: new Map([
                    [
                        TARGET,
                        {
                            announcements: [
                                { real: STRANGER, callHash: hashOf(addStake), height: 1 },
                            ],
                            depositRao: 1n,
                        },
                    ],
                ]),
                blockNumber: 100,
            }),
            existing: {
                kind: 'announced',
                real: STRANGER,
                delegate: TARGET,
                callHash: hashOf(addStake),
            },
        };
        const resolution = resolveRoutes(input);
        const route = routesOf(resolution).find(candidate => candidate.hops.length === 1)!;
        expect(route.block).toBeNull();
        const enveloped = leafPaysRoute(route, input);
        expect(enveloped).not.toBeNull();
        expect(enveloped!.block).toBeNull();
    });

    it('only a top-level proxy a real pays for has an envelope', () => {
        const [paidByLeaf] = routesOf(
            resolve({ proxies: { [TARGET]: [relation(PHONE, 'Staking')] } })
        );
        expect(leafPaysRoute(paidByLeaf, inputOf())).toBeNull();
        const instant = multisigOf([PHONE, COSIGNER], 1);
        const [multisig] = routesOf(
            resolve({ target: instant.address, multisigs: [[instant.address, instant.definition]] })
        );
        expect(leafPaysRoute(multisig, inputOf())).toBeNull();
        const [blocked] = routesOf(
            resolve({
                proxies: { [TARGET]: [relation(PHONE, 'NonTransfer')] },
                snapshot: { consents: [`${TARGET}:${PHONE}`] },
                intent: transfer,
            })
        );
        expect(blocked.block).not.toBeNull();
        expect(leafPaysRoute(blocked, inputOf())).toBeNull();
    });

    it('an envelope the chain would refuse is listed blocked, never signable', () => {
        const [route] = routesOf(consenting());
        const input = inputOf();
        const paused = {
            ...input,
            snapshot: {
                ...input.snapshot,
                guards: { ...input.snapshot.guards, safeModeUntil: 99 },
            },
        };
        expect(leafPaysRoute(route, paused)).toMatchObject({
            block: { kind: 'refused', stage: 0, verdict: { reason: 'safe-mode' } },
        });
    });
});

describe('resolveRoutes: acting on a step already on chain', () => {
    // PHONE, a delegate of TARGET with a delay, announced add_stake: executed by PHONE itself.
    const executed: TransactionMethod = {
        moduleName: 'Proxy',
        callName: 'proxy_announced',
        args: { delegate: PHONE, real: TARGET, force_proxy_type: 'Staking', call: addStake },
    };
    const executing = (height: number, blockNumber: number, callHash: string = hashOf(addStake)) =>
        resolve({
            target: PHONE,
            intent: executed,
            proxies: { [TARGET]: [relation(PHONE, 'Staking', 10)] },
            snapshot: {
                announcements: new Map([
                    [
                        PHONE,
                        {
                            announcements: [{ real: TARGET, callHash, height }],
                            depositRao: 1n,
                        },
                    ],
                ]),
                blockNumber,
            },
            extra: {
                existing: {
                    kind: 'announced',
                    real: TARGET,
                    delegate: PHONE,
                    callHash: hashOf(addStake),
                },
            },
        });

    it('executes a mature announcement as the account’s own call, in one stage', () => {
        const [route] = routesOf(executing(100, 110));
        expect(route.hops).toEqual([]);
        expect(route.block).toBeNull();
        expect(route.stages.map(stage => stage.kind)).toEqual(['submit']);
    });

    it('refuses one still waiting its delay, or not on chain under that hash', () => {
        for (const resolution of [executing(100, 109), executing(100, 200, hashOf(transfer))]) {
            const [route] = routesOf(resolution);
            expect(route.block).toMatchObject({
                kind: 'refused',
                verdict: { allowed: false, reason: 'unannounced' },
            });
        }
    });

    it('approves, executes or cancels an open operation through the multisig hop', () => {
        const { address, definition } = multisigOf([PHONE, COSIGNER], 2);
        const step = (kind: 'multisig-approve' | 'multisig-cancel') => ({
            kind,
            multisig: address,
            callHash: hashOf(addStake),
            timepoint: { height: 5, index: 1 },
            callKnown: true,
        });
        for (const [existing, call, stageKind] of [
            [step('multisig-approve'), 'approve_as_multi', 'approve-multisig'],
            [step('multisig-cancel'), 'cancel_as_multi', 'submit'],
            [
                {
                    kind: 'multisig-execute' as const,
                    multisig: address,
                    callHash: hashOf(addStake),
                    timepoint: { height: 5, index: 1 },
                    maxWeight: { ref_time: '1000', proof_size: '10' },
                },
                'as_multi',
                'submit',
            ],
        ] as const) {
            const [route] = routesOf(
                resolve({
                    target: address,
                    multisigs: [[address, definition]],
                    extra: { existing },
                })
            );
            expect(route.block).toBeNull();
            expect(route.stages).toHaveLength(1);
            expect(route.stages[0]).toMatchObject({
                kind: stageKind,
                call: { pallet: 'Multisig', call },
            });
        }
    });
});
