import type { ExistingStep } from '../route-calls';
import type { TransactionMethod } from '@/src/types/wallet';
import { readProxyConstants, type ProxyConstants } from '../proxy-constants';
import { publicKeyOf, type ProxyRelation, type PublicKeyHex } from '../proxy-relations';
import { reservableRao, routeCosts, spendableRao, type AccountBalance } from '../route-costs';
import { resolveRoutes, type ResolvedRoute } from '../route-resolver';
import type { MultisigDefinition, RouteSnapshot } from '../route-snapshot';
import { createSubtensorStorageCodec } from '../subtensor-storage-codec';
import { deriveMultisigAddress, derivePureAddress } from '../wallet-recovery';
import { filterTable, hashOf, key, read, relation, snapshotOf } from './fixtures/proxy-test-kit';
import { subtensorMetadata479 } from './fixtures/subtensor-metadata';

import { executionFunding, type CostLine } from '../route-costs';
const constants = readProxyConstants(createSubtensorStorageCodec(subtensorMetadata479()));
const t479 = filterTable('479');

const TARGET = key('target');
const PHONE = key('phone key');
const MIDDLE = key('middle');
const COSIGNER = key('cosigner');
const STRANGER = key('stranger');

const addStake: TransactionMethod = {
    moduleName: 'SubtensorModule',
    callName: 'add_stake',
    args: { hotkey: STRANGER, netuid: '1', amount_staked: '1000' },
};

const rich: AccountBalance = { free: 10_000_000_000n, reserved: 0n, frozen: 0n };

function routeFor(input: {
    target?: PublicKeyHex;
    intent?: TransactionMethod;
    snapshot: RouteSnapshot;
    multisigs?: [PublicKeyHex, MultisigDefinition][];
    existing?: ExistingStep;
}): ResolvedRoute {
    const resolution = resolveRoutes({
        ...(input.existing ? { existing: input.existing } : {}),
        target: input.target ?? TARGET,
        intent: input.intent ?? addStake,
        snapshot: input.snapshot,
        table: t479,
        constants,
        multisigs: new Map(input.multisigs ?? []),
        leaves: new Map([[PHONE, 'in-app']]),
        preference: null,
        read,
        hashOf,
    });
    if (!resolution.ok || resolution.defaultIndex === null) throw new Error('no route');
    return resolution.routes[resolution.defaultIndex];
}

function costs(
    route: ResolvedRoute,
    snapshot: RouteSnapshot,
    balances: Record<PublicKeyHex, AccountBalance>,
    intent: TransactionMethod = addStake,
    fees?: bigint[],
    intentSpendRao = 0n
) {
    // The route prices its own intent: the one the test meant.
    expect(route.intent).toEqual(read(intent));
    return routeCosts({
        route,
        stageFees: fees ?? route.stages.map(() => 1_000n),
        constants,
        snapshot,
        balances: new Map(Object.entries(balances)),
        intentSpendRao,
    });
}

describe('multisig execution: ordered admission and gross inner funding', () => {
    const evaluate = (input: {
        balance: AccountBalance;
        debit: bigint;
        fee?: bigint;
        reserve?: bigint;
        refund?: bigint;
        depositor?: PublicKeyHex;
        extra?: readonly CostLine[];
    }) =>
        executionFunding({
            analysis: {
                supported: true,
                debits: new Map([[TARGET, input.debit]]),
                debitOnly: !input.reserve,
            },
            balances: new Map([
                [TARGET, input.balance],
                [PHONE, rich],
            ]),
            operation: {
                callHash: 'hash',
                when: { height: 1, index: 1 },
                approvals: [PHONE],
                depositor: input.depositor ?? TARGET,
                depositRao: input.refund ?? 0n,
            },
            existentialDeposit: 500n,
            costs: {
                intentRunsNow: true,
                lines: [
                    {
                        id: 'fee',
                        phase: 'current',
                        account: TARGET,
                        kind: 'fee',
                        stage: 0,
                        rao: input.fee ?? 0n,
                    },
                    ...(input.reserve
                        ? [
                              {
                                  account: TARGET,
                                  id: 'reserve',
                                  phase: 'current' as const,
                                  kind: 'proxy-deposit' as const,
                                  stage: 0,
                                  rao: input.reserve,
                              },
                          ]
                        : []),
                    ...(input.extra ?? []),
                ],
                blocks: [],
                warnings: [],
                byAccount: new Map(),
            },
        });
    it('checks exact and one-rao-short boundaries without floating point', () => {
        const debit = 2n ** 63n + 71n;
        expect(
            evaluate({ balance: { free: debit + 500n, reserved: 0n, frozen: 0n }, debit })
        ).toEqual({ kind: 'sufficient' });
        expect(
            evaluate({ balance: { free: debit + 499n, reserved: 0n, frozen: 0n }, debit })
        ).toEqual({ kind: 'shortfall', account: TARGET, rao: 1n });
    });
    it('charges current fees before a same-payer depositor refund, once', () => {
        const balance = { free: 600n, reserved: 1000n, frozen: 0n };
        expect(evaluate({ balance, fee: 100n, refund: 1000n, debit: 1000n })).toEqual({
            kind: 'sufficient',
        });
        expect(evaluate({ balance, fee: 101n, refund: 1000n, debit: 1n })).toEqual({
            kind: 'shortfall',
            account: TARGET,
            rao: 1n,
        });
        expect(evaluate({ balance, fee: 100n, refund: 1000n, debit: 1001n })).toEqual({
            kind: 'shortfall',
            account: TARGET,
            rao: 1n,
        });
    });
    it('recomputes frozen minus remaining reserved after the actual outer unreserve', () => {
        const balance = { free: 1000n, reserved: 1000n, frozen: 1500n };
        expect(evaluate({ balance, refund: 1000n, debit: 500n })).toEqual({ kind: 'sufficient' });
        expect(evaluate({ balance, refund: 1000n, debit: 501n })).toEqual({
            kind: 'shortfall',
            account: TARGET,
            rao: 1n,
        });
        expect(
            evaluate({
                balance: { free: 500n, reserved: 100n, frozen: 0n },
                refund: 900n,
                debit: 101n,
            })
        ).toEqual({ kind: 'shortfall', account: TARGET, rao: 1n });
    });
    it('does not borrow another depositor refund or later credits', () => {
        expect(
            evaluate({
                balance: { free: 500n, reserved: 0n, frozen: 0n },
                depositor: PHONE,
                refund: 10000n,
                debit: 1n,
                extra: [
                    {
                        id: 'refund',
                        phase: 'current',
                        account: TARGET,
                        kind: 'refund',
                        stage: 0,
                        rao: 10000n,
                    },
                ],
            })
        ).toEqual({ kind: 'shortfall', account: TARGET, rao: 1n });
    });
    it('combines reserves and debits against the same conservative free-balance floor', () => {
        const balance = { free: 2500n, reserved: 0n, frozen: 0n };
        expect(evaluate({ balance, reserve: 1000n, debit: 1800n })).toEqual({
            kind: 'shortfall',
            account: TARGET,
            rao: 800n,
        });
        expect(
            evaluate({ balance: { ...balance, free: 3300n }, reserve: 1000n, debit: 1800n })
        ).toEqual({ kind: 'sufficient' });
        expect(
            evaluate({ balance: { ...balance, free: 3299n }, reserve: 1000n, debit: 1800n })
        ).toEqual({ kind: 'shortfall', account: TARGET, rao: 1n });
    });

    it('keeps unknown balances, unpriced deposits and unsupported calls distinct from shortfall', () => {
        const base = {
            analysis: {
                supported: true as const,
                debits: new Map([[TARGET, 1n]]),
                debitOnly: true,
            },
            balances: new Map([[PHONE, rich]]),
            operation: {
                callHash: 'hash',
                when: { height: 1, index: 1 },
                approvals: [PHONE],
                depositor: PHONE,
                depositRao: 0n,
            },
            existentialDeposit: 500n,
            costs: {
                intentRunsNow: true,
                lines: [],
                blocks: [],
                warnings: [],
                byAccount: new Map(),
            },
        };
        expect(executionFunding(base)).toEqual({ kind: 'unknown' });
        expect(
            executionFunding({
                ...base,
                analysis: { supported: false, call: 'Balances.transfer_all' },
            })
        ).toEqual({ kind: 'unsupported', call: 'Balances.transfer_all' });
        expect(
            executionFunding({
                ...base,
                costs: {
                    ...base.costs,
                    blocks: [{ kind: 'unpriced-deposit', call: 'Multisig.as_multi' }],
                },
            })
        ).toEqual({ kind: 'unsupported', call: 'Multisig.as_multi' });
    });
});

describe('removal deposits, exact both ways', () => {
    const currentConstants = {
        ...constants,
        proxyDepositBase: 100n,
        proxyDepositFactor: 10n,
        announcementDepositBase: 100n,
        announcementDepositFactor: 10n,
        existentialDeposit: 500n,
    };
    const remove: TransactionMethod = {
        moduleName: 'Proxy',
        callName: 'remove_proxy',
        args: { delegate: MIDDLE, proxy_type: 'Any', delay: 0 },
    };
    const price = (
        intent: TransactionMethod,
        snapshot: RouteSnapshot,
        balances: Record<PublicKeyHex, AccountBalance> = { [PHONE]: rich, [MIDDLE]: rich }
    ) => {
        const route = routeFor({ target: PHONE, snapshot, intent });
        return routeCosts({
            route,
            stageFees: [0n],
            constants: currentConstants,
            snapshot,
            balances: new Map(Object.entries(balances)),
            intentSpendRao: 0n,
        });
    };
    it('reserves positive difference once, equality zero, refunds later, last entry zero', () => {
        const initial = snapshotOf({
            target: PHONE,
            proxies: { [PHONE]: [relation(MIDDLE, 'Any'), relation(STRANGER, 'Any')] },
        });
        for (const stored of [100n, 110n, 130n]) {
            const snapshot = {
                ...initial,
                proxies: new Map(initial.proxies).set(PHONE, {
                    relations: initial.proxies.get(PHONE)!.relations,
                    depositRao: stored,
                }),
            };
            const result = price(remove, snapshot);
            expect(result.lines.filter(line => line.kind === 'proxy-deposit')).toMatchObject(
                stored < 110n ? [{ account: PHONE, kind: 'proxy-deposit', stage: 0, rao: 10n }] : []
            );
            expect(result.lines.filter(line => line.kind === 'refund')).toMatchObject(
                stored > 110n ? [{ account: PHONE, kind: 'refund', stage: 0, rao: 20n }] : []
            );
        }
        const last = {
            ...initial,
            proxies: new Map(initial.proxies).set(PHONE, {
                relations: [relation(MIDDLE, 'Any')],
                depositRao: 3n,
            }),
        };
        expect(price(remove, last).lines).toMatchObject([
            { account: PHONE, kind: 'refund', stage: 0, rao: 3n },
        ]);
    });
    it('uses the actual exact relation, including type/delay, and checks the positive delta boundary', () => {
        const initial = snapshotOf({
            target: PHONE,
            proxies: {
                [PHONE]: [
                    relation(MIDDLE, 'Any'),
                    relation(MIDDLE, 'Any', 5),
                    relation(STRANGER, 'Any'),
                ],
            },
        });
        const snapshot = {
            ...initial,
            proxies: new Map(initial.proxies).set(PHONE, {
                relations: initial.proxies.get(PHONE)!.relations,
                depositRao: 100n,
            }),
        };
        expect(
            price(remove, snapshot, { [PHONE]: { free: 520n, reserved: 0n, frozen: 0n } }).blocks
        ).toEqual([]);
        expect(
            price(remove, snapshot, { [PHONE]: { free: 519n, reserved: 0n, frozen: 0n } }).blocks
        ).toEqual([{ kind: 'shortfall', account: PHONE, rao: 1n }]);
        expect(price(remove, snapshot).lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'proxy-deposit',
                stage: 0,
                rao: 20n,
            })
        );
    });
    it('rejection charges the delegate and removes all matching entries, not just one', () => {
        const hash = hashOf(addStake);
        const otherHash = hashOf(remove);
        const reject: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'reject_announcement',
            args: { delegate: MIDDLE, call_hash: hash },
        };
        const initial = snapshotOf({
            target: PHONE,
            announcements: new Map([
                [
                    MIDDLE,
                    {
                        announcements: [
                            { real: PHONE, callHash: hash, height: 1 },
                            { real: PHONE, callHash: hash, height: 2 },
                            { real: PHONE, callHash: otherHash, height: 3 },
                        ],
                        depositRao: 100n,
                    },
                ],
            ]),
        });
        expect(price(reject, initial).lines).toMatchObject([
            { account: MIDDLE, kind: 'announcement-deposit', stage: 0, rao: 10n },
        ]);
        expect(
            price(reject, initial, {
                [PHONE]: rich,
                [MIDDLE]: { free: 509n, reserved: 0n, frozen: 0n },
            }).blocks
        ).toEqual([{ kind: 'shortfall', account: MIDDLE, rao: 1n }]);
        for (const stored of [110n, 130n]) {
            const snapshot = {
                ...initial,
                announcements: new Map(initial.announcements).set(MIDDLE, {
                    ...initial.announcements.get(MIDDLE)!,
                    depositRao: stored,
                }),
            };
            expect(price(reject, snapshot).lines).toMatchObject(
                stored === 110n ? [] : [{ account: MIDDLE, kind: 'refund', stage: 0, rao: 20n }]
            );
        }
        const last = {
            ...initial,
            announcements: new Map(initial.announcements).set(MIDDLE, {
                announcements: [{ real: PHONE, callHash: hash, height: 1 }],
                depositRao: 3n,
            }),
        };
        expect(price(reject, last).lines).toMatchObject([
            { account: MIDDLE, kind: 'refund', stage: 0, rao: 3n },
        ]);
    });

    it('withdrawal uses the delegate list and announced execution removes only mature matches', () => {
        const hash = hashOf(addStake);
        const otherHash = hashOf(remove);
        const initial = snapshotOf({
            target: PHONE,
            blockNumber: 100,
            proxies: { [TARGET]: [relation(PHONE, 'Any', 5)] },
            announcements: new Map([
                [
                    PHONE,
                    {
                        announcements: [
                            { real: TARGET, callHash: hash, height: 1 },
                            { real: TARGET, callHash: hash, height: 98 },
                            { real: TARGET, callHash: otherHash, height: 1 },
                        ],
                        depositRao: 100n,
                    },
                ],
            ]),
        });
        const withdraw: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'remove_announcement',
            args: { real: TARGET, call_hash: hash },
        };
        expect(price(withdraw, initial).lines).toMatchObject([
            { account: PHONE, kind: 'announcement-deposit', stage: 0, rao: 10n },
        ]);
        const intent: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: PHONE, real: TARGET, force_proxy_type: 'Any', call: addStake },
        };
        const existing = {
            kind: 'announced' as const,
            real: TARGET,
            delegate: PHONE,
            callHash: hash,
        };
        const route = routeFor({ target: PHONE, snapshot: initial, intent, existing });
        const result = routeCosts({
            route,
            stageFees: [0n],
            constants: currentConstants,
            snapshot: initial,
            balances: new Map([[PHONE, rich]]),
            intentSpendRao: 0n,
        });
        expect(result.lines).toMatchObject([
            { account: PHONE, kind: 'announcement-deposit', stage: 0, rao: 20n },
        ]);
        const unknownIdentity = {
            ...route.intent,
            args: route.intent.args.map(arg =>
                arg.value.kind === 'call'
                    ? {
                          ...arg,
                          value: { ...arg.value, call: { ...arg.value.call, callHash: undefined } },
                      }
                    : arg
            ),
        };
        const refused = routeCosts({
            route: { ...route, intent: unknownIdentity },
            stageFees: [0n],
            constants: currentConstants,
            snapshot: initial,
            balances: new Map([[PHONE, rich]]),
            intentSpendRao: 0n,
        });
        expect(refused.blocks).toContainEqual({
            kind: 'unpriced-deposit',
            call: 'Proxy.proxy_announced',
        });
    });

    it('does not extend the announcement warning-only exception to removal reserve deltas', () => {
        const hash = hashOf(addStake);
        const intent: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'reject_announcement',
            args: { delegate: MIDDLE, call_hash: hash },
        };
        const snapshot = snapshotOf({
            target: PHONE,
            announcements: new Map([
                [
                    MIDDLE,
                    {
                        announcements: [
                            { real: PHONE, callHash: hash, height: 1 },
                            { real: PHONE, callHash: hashOf(remove), height: 2 },
                        ],
                        depositRao: 100n,
                    },
                ],
            ]),
        });
        const direct = routeFor({ target: PHONE, snapshot, intent });
        const result = routeCosts({
            route: { ...direct, modes: ['collect'] },
            stageFees: [0n],
            constants: currentConstants,
            snapshot,
            balances: new Map([
                [PHONE, rich],
                [MIDDLE, { free: 509n, reserved: 0n, frozen: 0n }],
            ]),
            intentSpendRao: 0n,
        });
        expect(result.warnings).toEqual([]);
        expect(result.blocks).toEqual([{ kind: 'shortfall', account: MIDDLE, rao: 1n }]);
        expect(
            executionFunding({
                analysis: { supported: true, debits: new Map(), debitOnly: false },
                costs: result,
                balances: new Map([
                    [PHONE, rich],
                    [MIDDLE, { free: 509n, reserved: 0n, frozen: 0n }],
                ]),
                operation: {
                    callHash: hash,
                    when: { height: 1, index: 1 },
                    depositRao: 0n,
                    depositor: PHONE,
                    approvals: [PHONE],
                },
                existentialDeposit: 500n,
            })
        ).toEqual({ kind: 'shortfall', account: MIDDLE, rao: 1n });
    });
});

describe("the runtime's own proxy and multisig constants (479)", () => {
    it('reads every deposit and cap from metadata, exact', () => {
        expect(constants).toEqual<ProxyConstants>({
            proxyDepositBase: 60_000_000n,
            proxyDepositFactor: 33_000_000n,
            announcementDepositBase: 36_000_000n,
            announcementDepositFactor: 68_000_000n,
            multisigDepositBase: 132_000_000n,
            multisigDepositFactor: 32_000_000n,
            existentialDeposit: 500n,
            maxProxies: 20,
            maxPending: 75,
            maxSignatories: 100,
        });
    });

    it('refuses a runtime without one of them', () => {
        expect(() =>
            readProxyConstants({
                constant: () => {
                    throw new Error('No constant');
                },
            })
        ).toThrow('No constant');
        expect(() => readProxyConstants({ constant: () => 'x' })).toThrow('not an amount');
    });
});

describe('spendableRao: free above max(frozen − reserved, ED)', () => {
    it.each([
        [{ free: 1_000n, reserved: 0n, frozen: 0n }, 500n],
        [{ free: 1_000n, reserved: 0n, frozen: 800n }, 200n],
        [{ free: 1_000n, reserved: 600n, frozen: 800n }, 500n],
        [{ free: 1_000n, reserved: 900n, frozen: 800n }, 500n],
        [{ free: 400n, reserved: 0n, frozen: 0n }, 0n],
        [{ free: 1_000n, reserved: 0n, frozen: 5_000n }, 0n],
    ])('%o → %s', (balance, expected) => {
        expect(spendableRao(balance, 500n)).toBe(expected);
    });
});

describe('routeCosts: every cost on the account that dispatches it (§10.3)', () => {
    it('own key: the fee on the signer, nothing else', () => {
        const snapshot = snapshotOf({ target: PHONE });
        const route = routeFor({ target: PHONE, snapshot });
        const result = costs(route, snapshot, { [PHONE]: rich });
        expect(result.lines).toMatchObject([
            { account: PHONE, kind: 'fee', stage: 0, rao: 1_000n },
        ]);
        expect(result.blocks).toEqual([]);
    });

    it("a consenting real's fee lands on the real, never on the delegate", () => {
        const snapshot = snapshotOf({
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
            consents: [`${TARGET}:${PHONE}`],
        });
        const route = routeFor({ snapshot });
        const result = costs(route, snapshot, { [TARGET]: rich });
        expect(result.lines).toMatchObject([
            { account: TARGET, kind: 'fee', stage: 0, rao: 1_000n },
        ]);
        expect(result.blocks).toEqual([]);
    });

    it("a drained consenting real blocks the route on the real's shortfall, no fallback to the signer", () => {
        const snapshot = snapshotOf({
            proxies: { [TARGET]: [relation(PHONE, 'Staking')] },
            consents: [`${TARGET}:${PHONE}`],
        });
        const route = routeFor({ snapshot });
        const result = costs(route, snapshot, {
            [TARGET]: { free: 900n, reserved: 0n, frozen: 0n },
            [PHONE]: rich,
        });
        expect(result.blocks).toEqual([{ kind: 'shortfall', account: TARGET, rao: 600n }]);
        expect(result.byAccount.get(PHONE)).toBeUndefined();
    });

    it('knows what a target it charges nothing can spend, without giving it a cost row', () => {
        const snapshot = snapshotOf({ proxies: { [TARGET]: [relation(PHONE, 'Staking')] } });
        const route = routeFor({ snapshot });
        const held = { free: 10_000n, reserved: 0n, frozen: 0n };
        const result = costs(route, snapshot, { [TARGET]: held, [PHONE]: rich });
        expect(result.byAccount.get(TARGET)).toBeUndefined();
        expect(result.targetSpendable).toBe(spendableRao(held, constants.existentialDeposit));
        expect(costs(route, snapshot, { [PHONE]: rich }).targetSpendable).toBeUndefined();
    });

    it('a delayed proxy: the announcement deposit grows on the announcing delegate, by the stored deposit', () => {
        const announcements = new Map([
            [
                MIDDLE,
                {
                    announcements: [
                        { real: STRANGER, callHash: `0x${'01'.repeat(32)}`, height: 1 },
                    ],
                    depositRao: 104_000_000n,
                },
            ],
        ]);
        const snapshot = snapshotOf({
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Staking', 10)],
                [MIDDLE]: [relation(PHONE, 'NonTransfer')],
            },
            announcements,
        });
        const route = routeFor({ snapshot });
        const result = costs(route, snapshot, { [MIDDLE]: rich, [PHONE]: rich });
        // base + factor × 2 − what the one announcement already holds.
        expect(result.lines).toContainEqual(
            expect.objectContaining({
                account: MIDDLE,
                kind: 'announcement-deposit',
                stage: 0,
                rao: 36_000_000n + 68_000_000n * 2n - 104_000_000n,
            })
        );
        expect(result.lines.filter(line => line.kind === 'fee').map(line => line.account)).toEqual([
            PHONE,
            PHONE,
        ]);
    });

    it('keeps a plain announcement refund current and separates later changes on the same delegate', () => {
        const previousHash = hashOf(addStake);
        const reject: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'reject_announcement',
            args: { delegate: PHONE, call_hash: previousHash },
        };
        const snapshot = snapshotOf({
            proxies: { [TARGET]: [relation(PHONE, 'Any', 5)] },
            announcements: new Map([
                [
                    PHONE,
                    {
                        announcements: [{ real: TARGET, callHash: previousHash, height: 1 }],
                        depositRao: 200n,
                    },
                ],
            ]),
        });
        const remark: TransactionMethod = {
            moduleName: 'System',
            callName: 'remark',
            args: { remark: '0x01' },
        };
        const price = (intent: TransactionMethod, free = 2500n) => {
            const resolved = routeFor({ snapshot, intent: remark });
            // The plain announcement is reachable. The combined refund case isolates pricing:
            // WAIT_SENSITIVE deliberately refuses a delayed rejection in the resolver.
            const route = { ...resolved, intent: read(intent) };
            expect(route.stages.map(stage => stage.kind)).toEqual([
                'announce',
                'execute-announced',
            ]);
            return routeCosts({
                route,
                snapshot,
                constants: {
                    ...constants,
                    announcementDepositBase: 100n,
                    announcementDepositFactor: 10n,
                },
                balances: new Map([[PHONE, { free, reserved: 0n, frozen: 0n }]]),
                stageFees: [1000n, 1000n],
                intentSpendRao: 0n,
            });
        };
        const plain = price(remark);
        expect(plain.lines.filter(line => line.kind === 'refund')).toMatchObject([
            { account: PHONE, kind: 'refund', stage: 0, phase: 'current', rao: 80n },
        ]);
        const both = price(reject);
        expect(both.lines.filter(line => line.kind === 'refund')).toMatchObject([
            { account: PHONE, kind: 'refund', stage: 0, phase: 'current', rao: 80n },
            { account: PHONE, kind: 'refund', stage: 1, phase: 'future', rao: 10n },
        ]);
        expect(price(reject, 2499n).blocks).toEqual([
            { kind: 'shortfall', account: PHONE, rao: 1n },
        ]);
        for (const result of [plain, both]) {
            expect(result.blocks).toEqual([]);
            expect(result.byAccount.get(PHONE)).toMatchObject({
                need: 2000n,
                currentNeed: 1000n,
                currentNonAmountNeed: 1000n,
                spendable: 2000n,
            });
        }
    });

    it('a first announcement reserves base + factor', () => {
        const snapshot = snapshotOf({ proxies: { [TARGET]: [relation(PHONE, 'Any', 3)] } });
        const route = routeFor({ snapshot });
        expect(costs(route, snapshot, { [PHONE]: rich }).lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'announcement-deposit',
                stage: 0,
                rao: 104_000_000n,
            })
        );
    });

    it('opening a multisig reserves base + factor × threshold on the signatory that dispatches it, even proxied', () => {
        const signatories = [MIDDLE, COSIGNER, STRANGER];
        const multisig = publicKeyOf(deriveMultisigAddress(signatories, 2));
        const snapshot = snapshotOf({
            target: multisig,
            known: signatories,
            proxies: { [MIDDLE]: [relation(PHONE, 'Any')] },
        });
        const route = routeFor({
            target: multisig,
            snapshot,
            multisigs: [[multisig, { signatories, threshold: 2 }]],
        });
        const result = costs(route, snapshot, { [MIDDLE]: rich, [PHONE]: rich });
        expect(result.lines).toMatchObject([
            { account: PHONE, kind: 'fee', stage: 0, rao: 1_000n },
            {
                account: MIDDLE,
                kind: 'multisig-deposit',
                stage: 0,
                rao: 132_000_000n + 64_000_000n,
            },
        ]);
    });

    it('a second operation: one new deposit, the signatory multisig’s, on its own dispatcher', () => {
        const innerSignatories = [PHONE, COSIGNER];
        const inner = publicKeyOf(deriveMultisigAddress(innerSignatories, 2));
        const outerSignatories = [inner, STRANGER];
        const outer = publicKeyOf(deriveMultisigAddress(outerSignatories, 2));
        const addProxy: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'add_proxy',
            args: { delegate: STRANGER, proxy_type: 'Staking', delay: 0 },
        };
        const snapshot = snapshotOf({
            target: outer,
            known: [outer, inner, ...innerSignatories],
        });
        const route = routeFor({
            target: outer,
            intent: addProxy,
            snapshot,
            multisigs: [
                [outer, { signatories: outerSignatories, threshold: 2 }],
                [inner, { signatories: innerSignatories, threshold: 2 }],
            ],
            existing: {
                kind: 'multisig-approve',
                multisig: outer,
                callHash: hashOf(addProxy),
                timepoint: { height: 5, index: 1 },
                callKnown: true,
            },
        });
        expect(route.stages.map(stage => stage.kind)).toEqual(['open-step']);
        const result = costs(
            route,
            snapshot,
            { [PHONE]: rich, [outer]: { free: 0n, reserved: 0n, frozen: 0n } },
            addProxy
        );
        // The deposit is the opened operation's — the inner multisig's threshold, reserved on
        // its dispatcher; the step's own operation took its deposit when it was opened. The
        // approval does not run the intent, but its future proxy deposit remains priced.
        expect(result.lines).toMatchObject([
            { account: PHONE, kind: 'fee', stage: 0, rao: 1_000n },
            {
                account: PHONE,
                kind: 'multisig-deposit',
                stage: 0,
                rao: 132_000_000n + 32_000_000n * 2n,
                phase: 'current',
            },
            { account: outer, kind: 'proxy-deposit', phase: 'future', stage: 0, rao: 93_000_000n },
        ]);
        expect(result.blocks).toEqual([]);
        expect(result.warnings).toMatchObject([
            { account: outer, reason: 'future', rao: 93_000_000n },
        ]);
    });

    it('add_proxy as the intent: the target pays the growth of its own proxy deposit; MaxProxies caps it', () => {
        const addProxy: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'add_proxy',
            args: { delegate: STRANGER, proxy_type: 'Staking', delay: 0 },
        };
        const proxies: Record<PublicKeyHex, ProxyRelation[]> = {
            [TARGET]: [relation(PHONE, 'Any')],
        };
        const snapshot = snapshotOf({ proxies });
        const route = routeFor({ snapshot, intent: addProxy });
        const result = costs(route, snapshot, { [TARGET]: rich, [PHONE]: rich }, addProxy);
        expect(result.lines).toContainEqual(
            expect.objectContaining({
                account: TARGET,
                kind: 'proxy-deposit',
                stage: 0,
                rao: 33_000_000n,
            })
        );
        const crowded = snapshotOf({
            proxies: {
                [TARGET]: [
                    relation(PHONE, 'Any'),
                    ...Array.from({ length: 19 }, (_, at) => relation(key(`d${at}`), 'Staking')),
                ],
            },
        });
        expect(
            costs(route, crowded, { [TARGET]: rich, [PHONE]: rich }, addProxy).blocks
        ).toContainEqual({ kind: 'too-many-proxies', account: TARGET });
    });

    it('create_pure as the intent reserves base + factor on the spawner', () => {
        const createPure: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'create_pure',
            args: { proxy_type: 'Any', delay: 0, index: 0 },
        };
        const snapshot = snapshotOf({ target: PHONE });
        const route = routeFor({ target: PHONE, snapshot, intent: createPure });
        expect(costs(route, snapshot, { [PHONE]: rich }, createPure).lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'pure-deposit',
                stage: 0,
                rao: 93_000_000n,
            })
        );
    });

    it("the intent's own spend lands on the target, in the stage that carries it", () => {
        const snapshot = snapshotOf({ proxies: { [TARGET]: [relation(PHONE, 'Any', 3)] } });
        const route = routeFor({ snapshot });
        const result = costs(
            route,
            snapshot,
            { [TARGET]: rich, [PHONE]: rich },
            addStake,
            undefined,
            7n
        );
        expect(result.lines).toContainEqual(
            expect.objectContaining({
                account: TARGET,
                kind: 'intent-spend',
                stage: 1,
                rao: 7n,
            })
        );
    });

    it('an account that pays something with an unread balance blocks, never assumed enough', () => {
        const snapshot = snapshotOf({ proxies: { [TARGET]: [relation(PHONE, 'Staking')] } });
        const route = routeFor({ snapshot });
        expect(costs(route, snapshot, {}).blocks).toEqual([
            { kind: 'balance-unknown', account: PHONE },
        ]);
    });

    it('totals every line of one account against what it can spend', () => {
        const snapshot = snapshotOf({ proxies: { [TARGET]: [relation(PHONE, 'Any', 3)] } });
        const route = routeFor({ snapshot });
        const result = costs(
            route,
            snapshot,
            { [PHONE]: { free: 104_000_000n + 2_000n + 500n, reserved: 0n, frozen: 0n } },
            addStake,
            [1_000n, 1_000n]
        );
        expect(result.byAccount.get(PHONE)).toMatchObject({
            need: 104_002_000n,
            spendable: 104_002_000n,
            shortfall: 0n,
        });
        expect(result.blocks).toEqual([]);
        const short = costs(
            route,
            snapshot,
            { [PHONE]: { free: 104_000_000n + 2_000n + 499n, reserved: 0n, frozen: 0n } },
            addStake,
            [1_000n, 1_000n]
        );
        expect(short.blocks).toEqual([{ kind: 'shortfall', account: PHONE, rao: 1n }]);
    });

    it('one fee per stage, or nothing is priced', () => {
        const snapshot = snapshotOf({ target: PHONE });
        const route = routeFor({ target: PHONE, snapshot });
        expect(() => costs(route, snapshot, { [PHONE]: rich }, addStake, [])).toThrow(
            'One fee per stage'
        );
    });
});

describe('routeCosts: the doubt review cases', () => {
    it('the deposit lands on the collecting hop’s signatory, not the first multisig’s', () => {
        // TARGET is 1-of-2 (S1, X); S1 is 2-of-2 (PHONE, Y): PHONE dispatches the opening as_multi.
        const Y = key('y');
        const X = key('x');
        const s1 = publicKeyOf(deriveMultisigAddress([PHONE, Y], 2));
        const target = publicKeyOf(deriveMultisigAddress([s1, X], 1));
        const snapshot = snapshotOf({ target, known: [s1, X, PHONE, Y] });
        const route = routeFor({
            target,
            snapshot,
            multisigs: [
                [target, { signatories: [s1, X], threshold: 1 }],
                [s1, { signatories: [PHONE, Y], threshold: 2 }],
            ],
        });
        expect(route.modes).toEqual(['immediate', 'collect']);
        const result = costs(route, snapshot, { [PHONE]: rich });
        expect(result.lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'multisig-deposit',
                stage: 0,
                rao: 132_000_000n + 64_000_000n,
            })
        );
        expect(result.lines.some(line => line.account === s1)).toBe(false);
    });

    it('a rotation batch needs the deposit at its peak, add before remove, and MaxProxies there', () => {
        const rotate: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'batch_all',
            args: {
                calls: [
                    {
                        moduleName: 'Proxy',
                        callName: 'add_proxy',
                        args: { delegate: STRANGER, proxy_type: 'Any', delay: 0 },
                    },
                    {
                        moduleName: 'Proxy',
                        callName: 'remove_proxy',
                        args: { delegate: MIDDLE, proxy_type: 'Any', delay: 0 },
                    },
                ],
            },
        };
        const ownList = snapshotOf({
            target: PHONE,
            proxies: { [PHONE]: [relation(MIDDLE, 'Any')] },
        });
        const route = routeFor({ target: PHONE, snapshot: ownList, intent: rotate });
        // One relation now, two at the peak: base + 2 × factor − (base + factor) = factor.
        expect(costs(route, ownList, { [PHONE]: rich }, rotate).lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'proxy-deposit',
                stage: 0,
                rao: 33_000_000n,
            })
        );
        const crowded = snapshotOf({
            target: PHONE,
            proxies: {
                [PHONE]: Array.from({ length: 20 }, (_, at) => relation(key(`d${at}`), 'Staking')),
            },
        });
        expect(costs(route, crowded, { [PHONE]: rich }, rotate).blocks).toContainEqual({
            kind: 'too-many-proxies',
            account: PHONE,
        });
    });

    it('a removal returns what the list no longer holds, never counted as a need', () => {
        const removeOne: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'remove_proxy',
            args: { delegate: STRANGER, proxy_type: 'Staking', delay: 0 },
        };
        // Two relations now (base + 2 × factor), one after (base + factor): factor comes back.
        const two = snapshotOf({
            target: PHONE,
            proxies: { [PHONE]: [relation(MIDDLE, 'Any'), relation(STRANGER, 'Staking')] },
        });
        const route = routeFor({ target: PHONE, snapshot: two, intent: removeOne });
        const result = costs(route, two, { [PHONE]: rich }, removeOne);
        expect(result.lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'refund',
                stage: 0,
                rao: 33_000_000n,
            })
        );
        // A refund is given back: the account needs only its fee.
        const fee = result.lines.find(line => line.kind === 'fee')?.rao ?? 0n;
        expect(result.byAccount.get(PHONE)?.need).toBe(fee);

        // The last relation gone: the whole deposit, base included (`deposit(0) = 0`).
        const one = snapshotOf({
            target: PHONE,
            proxies: { [PHONE]: [relation(STRANGER, 'Staking')] },
        });
        const last = routeFor({ target: PHONE, snapshot: one, intent: removeOne });
        expect(costs(last, one, { [PHONE]: rich }, removeOne).lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'refund',
                stage: 0,
                rao: 93_000_000n,
            })
        );
    });

    it('remove_proxies and a batch removing several return the whole deposit', () => {
        const three = snapshotOf({
            target: PHONE,
            proxies: {
                [PHONE]: [
                    relation(MIDDLE, 'Any'),
                    relation(STRANGER, 'Staking'),
                    relation(COSIGNER, 'Transfer'),
                ],
            },
        });
        const removeAll: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'remove_proxies',
            args: {},
        };
        const all = routeFor({ target: PHONE, snapshot: three, intent: removeAll });
        expect(
            costs(all, three, { [PHONE]: rich }, removeAll).lines.find(
                line => line.kind === 'refund'
            )?.rao
        ).toBe(60_000_000n + 3n * 33_000_000n);
        const removeTwo: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'batch_all',
            args: {
                calls: [
                    {
                        moduleName: 'Proxy',
                        callName: 'remove_proxy',
                        args: { delegate: STRANGER, proxy_type: 'Staking', delay: 0 },
                    },
                    {
                        moduleName: 'Proxy',
                        callName: 'remove_proxy',
                        args: { delegate: COSIGNER, proxy_type: 'Transfer', delay: 0 },
                    },
                ],
            },
        };
        const two = routeFor({ target: PHONE, snapshot: three, intent: removeTwo });
        // Three relations held, one kept: two factors come back.
        expect(
            costs(two, three, { [PHONE]: rich }, removeTwo).lines.find(
                line => line.kind === 'refund'
            )?.rao
        ).toBe(2n * 33_000_000n);
    });

    it('a kill returns the pure’s deposit to its spawner', () => {
        // Only the pure those very parameters created may kill itself: derive it.
        const PURE = publicKeyOf(
            derivePureAddress({
                spawner: PHONE,
                proxyTypeIndex: 0,
                index: 0,
                height: 10,
                extIndex: 1,
            })
        );
        const kill: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'kill_pure',
            args: { spawner: PHONE, proxy_type: 'Any', index: 0, height: 10, ext_index: 1 },
        };
        const pure = snapshotOf({ target: PURE, proxies: { [PURE]: [relation(PHONE, 'Any')] } });
        const route = routeFor({ target: PURE, snapshot: pure, intent: kill });
        const lines = costs(route, pure, { [PHONE]: rich, [PURE]: rich }, kill).lines;
        expect(lines).toContainEqual(
            expect.objectContaining({
                account: PHONE,
                kind: 'refund',
                stage: 0,
                rao: 93_000_000n,
            })
        );
    });

    it('a rotation that adds and removes one returns nothing', () => {
        const rotate: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'batch_all',
            args: {
                calls: [
                    {
                        moduleName: 'Proxy',
                        callName: 'add_proxy',
                        args: { delegate: STRANGER, proxy_type: 'Any', delay: 0 },
                    },
                    {
                        moduleName: 'Proxy',
                        callName: 'remove_proxy',
                        args: { delegate: MIDDLE, proxy_type: 'Any', delay: 0 },
                    },
                ],
            },
        };
        const ownList = snapshotOf({
            target: PHONE,
            proxies: { [PHONE]: [relation(MIDDLE, 'Any')] },
        });
        const route = routeFor({ target: PHONE, snapshot: ownList, intent: rotate });
        expect(
            costs(route, ownList, { [PHONE]: rich }, rotate).lines.some(
                line => line.kind === 'refund'
            )
        ).toBe(false);
    });

    it('a blocked route is never priced', () => {
        const snapshot = snapshotOf({ target: PHONE });
        const route = routeFor({ target: PHONE, snapshot });
        expect(() =>
            routeCosts({
                route: { ...route, block: { kind: 'unbuildable' } },
                stageFees: [1n],
                constants,
                snapshot,
                balances: new Map(),
                intentSpendRao: 0n,
            })
        ).toThrow('A blocked route is not priced');
    });
});

describe('routeCosts: doubt review, cycle 2', () => {
    it('a deposit holds the account to the reserve rule: free stays at or above frozen and ED', () => {
        // frozen above ED with something reserved: the fee rule sees 1 000 000 more room.
        const balance = { free: 105_000_000n, reserved: 1_000_000n, frozen: 2_000_000n };
        expect(spendableRao(balance, 500n)).toBe(104_000_000n);
        expect(reservableRao(balance, 500n)).toBe(103_000_000n);
        expect(reservableRao({ ...balance, reserved: 5_000_000n }, 500n)).toBe(103_000_000n);
        expect(spendableRao({ ...balance, reserved: 5_000_000n }, 500n)).toBe(104_999_500n);
        const snapshot = snapshotOf({ proxies: { [TARGET]: [relation(PHONE, 'Any', 3)] } });
        const route = routeFor({ snapshot });
        const tight = { free: 104_002_000n + 2_000_000n, reserved: 5_000_000n, frozen: 2_000_000n };
        // 104 000 000 deposit + 2 000 fees: the fee rule would pass, the reserve rule does not.
        expect(spendableRao(tight, 500n) >= 104_002_000n).toBe(true);
        expect(
            costs(route, snapshot, { [PHONE]: tight }, addStake, [1_000n, 1_000n]).blocks
        ).toEqual([]);
        const short = { ...tight, free: tight.free - 1n };
        expect(
            costs(route, snapshot, { [PHONE]: short }, addStake, [1_000n, 1_000n]).blocks
        ).toEqual([{ kind: 'shortfall', account: PHONE, rao: 1n }]);
    });

    it('a deposit the intent takes where this table cannot price it blocks', () => {
        const announce: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'announce',
            args: { real: STRANGER, call_hash: `0x${'44'.repeat(32)}` },
        };
        const snapshot = snapshotOf({
            target: PHONE,
            proxies: { [STRANGER]: [relation(PHONE, 'Any')] },
        });
        const route = routeFor({ target: PHONE, snapshot, intent: announce });
        expect(costs(route, snapshot, { [PHONE]: rich }, announce).blocks).toContainEqual({
            kind: 'unpriced-deposit',
            call: 'Proxy.announce',
        });
        const nested: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'batch_all',
            args: {
                calls: [
                    {
                        moduleName: 'Proxy',
                        callName: 'proxy',
                        args: {
                            real: STRANGER,
                            force_proxy_type: 'Any',
                            call: {
                                moduleName: 'Proxy',
                                callName: 'add_proxy',
                                args: { delegate: MIDDLE, proxy_type: 'Staking', delay: 0 },
                            },
                        },
                    },
                ],
            },
        };
        const nestedRoute = routeFor({ target: PHONE, snapshot, intent: nested });
        expect(costs(nestedRoute, snapshot, { [PHONE]: rich }, nested).blocks).toContainEqual({
            kind: 'unpriced-deposit',
            call: 'Proxy.add_proxy',
        });
    });
});

describe('routeCosts: doubt review, cycle 3', () => {
    it('a preimage noted by the intent is a hold this table does not price', () => {
        const note: TransactionMethod = {
            moduleName: 'Preimage',
            callName: 'note_preimage',
            args: { bytes: '0x0102' },
        };
        const snapshot = snapshotOf({ target: PHONE });
        const route = routeFor({ target: PHONE, snapshot, intent: note });
        expect(costs(route, snapshot, { [PHONE]: rich }, note).blocks).toContainEqual({
            kind: 'unpriced-deposit',
            call: 'Preimage.note_preimage',
        });
    });

    it('a route is priced only on the block it was judged on', () => {
        const snapshot = snapshotOf({ target: PHONE });
        const route = routeFor({ target: PHONE, snapshot });
        expect(() =>
            routeCosts({
                route: { ...route, blockHash: `0x${'cd'.repeat(32)}` },
                stageFees: [1n],
                constants,
                snapshot,
                balances: new Map([[PHONE, rich]]),
                intentSpendRao: 0n,
            })
        ).toThrow('another block');
    });
});

describe('routeCosts: a step already on chain', () => {
    it('executing a mature announcement takes no announcement deposit', () => {
        const executed: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy_announced',
            args: { delegate: PHONE, real: TARGET, force_proxy_type: 'Staking', call: addStake },
        };
        const snapshot = snapshotOf({
            target: PHONE,
            known: [PHONE, TARGET],
            proxies: { [TARGET]: [relation(PHONE, 'Staking', 10)] },
            announcements: new Map([
                [
                    PHONE,
                    {
                        announcements: [{ real: TARGET, callHash: hashOf(addStake), height: 1 }],
                        depositRao: 1n,
                    },
                ],
            ]),
            blockNumber: 100,
        });
        const route = routeFor({
            target: PHONE,
            intent: executed,
            snapshot,
            existing: {
                kind: 'announced',
                real: TARGET,
                delegate: PHONE,
                callHash: hashOf(addStake),
            },
        });
        expect(route.block).toBeNull();
        const priced = costs(route, snapshot, { [PHONE]: rich, [TARGET]: rich }, executed);
        expect(priced.lines.map(line => line.kind)).not.toContain('announcement-deposit');
    });
});

describe('routeCosts: a routed swap in its shield envelope', () => {
    it('charges the wrapper to whoever signs it, and checks that account with the rest', () => {
        const snapshot = snapshotOf({ proxies: { [TARGET]: [relation(PHONE, 'Staking')] } });
        const route = routeFor({ snapshot });
        const envelope = { account: PHONE, kind: 'envelope-fee' as const, stage: 0, rao: 400n };
        const result = routeCosts({
            route,
            stageFees: [1_000n],
            constants,
            snapshot,
            balances: new Map([
                [TARGET, rich],
                // The signing key holds just its fee, not the wrapper too.
                [PHONE, { free: constants.existentialDeposit + 1_000n, reserved: 0n, frozen: 0n }],
            ]),
            intentSpendRao: 0n,
            extraLines: [envelope],
        });
        expect(result.lines).toContainEqual(expect.objectContaining(envelope));
        expect(result.byAccount.get(PHONE)?.need).toBe(1_400n);
        expect(result.blocks).toEqual([{ kind: 'shortfall', account: PHONE, rao: 400n }]);
    });
});

describe('multisig preparation: current costs and future requirements', () => {
    const signatories = [PHONE, COSIGNER];
    const M = publicKeyOf(deriveMultisigAddress(signatories, 2));
    const definition: [PublicKeyHex, MultisigDefinition] = [M, { signatories, threshold: 2 }];
    const empty: AccountBalance = { free: 0n, reserved: 0n, frozen: 0n };
    const openingNeed = 196_001_000n;
    const pure: TransactionMethod = {
        moduleName: 'Proxy',
        callName: 'create_pure',
        args: { proxy_type: 'Any', delay: 0, index: 0 },
    };
    const approval = (intent: TransactionMethod): ExistingStep => ({
        kind: 'multisig-approve',
        multisig: M,
        callHash: hashOf(intent),
        timepoint: { height: 5, index: 1 },
        callKnown: true,
    });
    const makeRoute = (intent = addStake, existing?: ExistingStep, provided?: RouteSnapshot) => {
        const snapshot = provided ?? snapshotOf({ target: M, known: [M, ...signatories] });
        return {
            snapshot,
            route: routeFor({
                target: M,
                intent,
                snapshot,
                multisigs: [definition],
                ...(existing ? { existing } : {}),
            }),
        };
    };

    it('opens with an empty target, keeps full MAX requirements, and blocks a one-rao current shortage', () => {
        const { route, snapshot } = makeRoute();
        const signer = { ...empty, free: openingNeed + constants.existentialDeposit };
        const result = costs(
            route,
            snapshot,
            { [PHONE]: signer, [M]: empty },
            addStake,
            [1000n],
            123n
        );
        expect(result.intentRunsNow).toBe(false);
        expect(result.blocks).toEqual([]);
        expect(result.byAccount.get(M)).toEqual({
            need: 123n,
            currentNeed: 0n,
            currentIntentSpend: 0n,
            currentNonAmountNeed: 0n,
            spendable: 0n,
            shortfall: 123n,
        });
        expect(result.byAccount.get(PHONE)?.currentNonAmountNeed).toBe(openingNeed);
        expect(result.warnings).toMatchObject([
            {
                account: M,
                rao: 123n,
                reason: 'future',
                source: { kind: 'intent-spend', stage: 0, phase: 'future' },
            },
        ]);
        expect(
            costs(
                route,
                snapshot,
                { [PHONE]: { ...signer, free: signer.free - 1n }, [M]: empty },
                addStake,
                [1000n],
                123n
            ).blocks
        ).toEqual([{ kind: 'shortfall', account: PHONE, rao: 1n }]);
        expect(costs(route, snapshot, { [PHONE]: signer }, addStake, [1000n], 123n).blocks).toEqual(
            [{ kind: 'balance-unknown', account: M }]
        );
    });

    it.each(['open', 'approve'] as const)(
        '%s prices a future pure deposit and retains structural guards',
        mode => {
            const { route, snapshot } = makeRoute(
                pure,
                mode === 'approve' ? approval(pure) : undefined
            );
            const result = costs(route, snapshot, { [PHONE]: rich, [M]: empty }, pure);
            expect(result.blocks).toEqual([]);
            expect(result.warnings).toMatchObject([
                {
                    account: M,
                    reason: 'future',
                    rao: 93_000_000n,
                    source: { kind: 'pure-deposit', stage: 0, phase: 'future' },
                },
            ]);
            const unsupported = read({
                moduleName: 'Preimage',
                callName: 'note_preimage',
                args: { bytes: '0x00' },
            });
            expect(
                routeCosts({
                    route: { ...route, intent: unsupported },
                    snapshot,
                    constants,
                    balances: new Map([
                        [PHONE, rich],
                        [M, empty],
                    ]),
                    stageFees: [1000n],
                    intentSpendRao: 0n,
                }).blocks
            ).toContainEqual({ kind: 'unpriced-deposit', call: 'Preimage.note_preimage' });
        }
    );

    it('a future rejection reserve on the fee payer does not apply the reserve rule to the current fee', () => {
        const hash = hashOf(addStake);
        const reject: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'reject_announcement',
            args: { delegate: PHONE, call_hash: hash },
        };
        const snapshot = snapshotOf({
            target: M,
            known: [M, ...signatories],
            announcements: new Map([
                [
                    PHONE,
                    {
                        announcements: [
                            { real: M, callHash: hash, height: 1 },
                            { real: STRANGER, callHash: hash, height: 1 },
                        ],
                        depositRao: 100n,
                    },
                ],
            ]),
        });
        const { route } = makeRoute(reject, approval(reject), snapshot);
        const balance = { free: 1500n, reserved: 1000n, frozen: 1500n };
        const input = {
            route,
            snapshot,
            constants: {
                ...constants,
                announcementDepositBase: 100n,
                announcementDepositFactor: 10n,
            },
            balances: new Map([[PHONE, balance]]),
            stageFees: [1000n],
            intentSpendRao: 0n,
        };
        const result = routeCosts(input);
        expect(result.blocks).toEqual([]);
        expect(result.byAccount.get(PHONE)).toMatchObject({
            need: 1010n,
            currentNeed: 1000n,
            currentIntentSpend: 0n,
            currentNonAmountNeed: 1000n,
        });
        expect(result.warnings).toMatchObject([
            {
                account: PHONE,
                rao: 1010n,
                reason: 'future',
                source: { kind: 'announcement-deposit', phase: 'future', rao: 10n },
            },
        ]);
        expect(routeCosts({ ...input, stageFees: [1001n] }).blocks).toEqual([
            { kind: 'shortfall', account: PHONE, rao: 1n },
        ]);
    });

    it('future removal growth uses exact remaining entries and the stored snapshot deposit', () => {
        const remove: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'remove_proxy',
            args: { delegate: STRANGER, proxy_type: 'Any', delay: 0 },
        };
        const initial = snapshotOf({
            target: M,
            known: [M, ...signatories],
            proxies: { [M]: [relation(STRANGER, 'Any'), relation(MIDDLE, 'Any')] },
        });
        const snapshot = { ...initial, proxies: new Map(initial.proxies) };
        snapshot.proxies.set(M, { ...snapshot.proxies.get(M)!, depositRao: 100n });
        const { route } = makeRoute(remove, approval(remove), snapshot);
        const result = routeCosts({
            route,
            snapshot,
            constants: { ...constants, proxyDepositBase: 100n, proxyDepositFactor: 10n },
            balances: new Map([
                [PHONE, rich],
                [M, empty],
            ]),
            stageFees: [1000n],
            intentSpendRao: 0n,
        });
        expect(result.blocks).toEqual([]);
        expect(result.warnings).toMatchObject([
            {
                account: M,
                rao: 10n,
                reason: 'future',
                source: { kind: 'proxy-deposit', phase: 'future' },
            },
        ]);
    });

    it('allocates later fees and amounts once rather than repeating an account total', () => {
        const initial = snapshotOf({
            target: TARGET,
            known: [M, ...signatories],
            proxies: { [TARGET]: [relation(M, 'Any', 5)] },
        });
        const route = routeFor({ snapshot: initial, multisigs: [definition] });
        const result = costs(
            route,
            initial,
            {
                [PHONE]: { ...empty, free: openingNeed + constants.existentialDeposit },
                [M]: empty,
                [TARGET]: empty,
            },
            addStake,
            [1000n, 77n],
            50n
        );
        expect(result.blocks).toEqual([]);
        expect(result.warnings.find(warning => warning.account === PHONE)).toMatchObject({
            rao: 77n,
            source: { kind: 'fee', stage: 1, phase: 'future' },
        });
        for (const [account, cost] of result.byAccount) {
            expect(
                result.warnings
                    .filter(warning => warning.account === account)
                    .reduce((sum, warning) => sum + warning.rao, 0n)
            ).toBe(cost.shortfall);
        }
    });

    it('allocates repeated future deposit sources without duplicating the aggregate shortfall', () => {
        const intent: TransactionMethod = {
            moduleName: 'Utility',
            callName: 'batch_all',
            args: { calls: [pure, { ...pure, args: { ...pure.args, index: 1 } }] },
        };
        const { route, snapshot } = makeRoute(intent);
        const result = costs(
            route,
            snapshot,
            { [PHONE]: rich, [M]: { ...empty, free: 580n } },
            intent,
            [1000n],
            50n
        );
        expect(result.blocks).toEqual([]);
        expect(result.warnings.map(warning => warning.rao)).toEqual([
            92_999_920n,
            93_000_000n,
            50n,
        ]);
        expect(new Set(result.warnings.map(warning => warning.source.id)).size).toBe(3);
        expect(result.warnings.reduce((sum, warning) => sum + warning.rao, 0n)).toBe(
            result.byAccount.get(M)?.shortfall
        );
    });

    it('threshold one submits immediately and cannot borrow future-funding preparation policy', () => {
        const one = publicKeyOf(deriveMultisigAddress(signatories, 1));
        const snapshot = snapshotOf({ target: one, known: [one, PHONE] });
        const route = routeFor({
            target: one,
            snapshot,
            multisigs: [[one, { signatories, threshold: 1 }]],
        });
        expect(route.stages[0].kind).toBe('submit');
        const result = costs(
            route,
            snapshot,
            { [PHONE]: rich, [one]: empty },
            addStake,
            [1000n],
            1n
        );
        expect(result.intentRunsNow).toBe(true);
        expect(result.blocks).toEqual([{ kind: 'shortfall', account: one, rao: 1n }]);
        expect(result.warnings).toEqual([]);
        expect(result.byAccount.get(one)).toMatchObject({
            currentNeed: 1n,
            currentIntentSpend: 1n,
            currentNonAmountNeed: 0n,
        });
    });

    it('current non-amount share excludes an immediate amount; direct and plain announcement still block', () => {
        const snapshot = snapshotOf({ target: PHONE });
        const route = routeFor({ target: PHONE, snapshot });
        const result = costs(route, snapshot, { [PHONE]: rich }, addStake, [1000n], 321n);
        expect(result.intentRunsNow).toBe(true);
        expect(result.byAccount.get(PHONE)).toMatchObject({
            need: 1321n,
            currentNeed: 1321n,
            currentIntentSpend: 321n,
            currentNonAmountNeed: 1000n,
        });
        const delayedSnapshot = snapshotOf({ proxies: { [TARGET]: [relation(PHONE, 'Any', 5)] } });
        const delayed = routeFor({ snapshot: delayedSnapshot });
        const pending = costs(
            delayed,
            delayedSnapshot,
            { [PHONE]: rich, [TARGET]: empty },
            addStake,
            [1000n, 1000n],
            1n
        );
        expect(pending.intentRunsNow).toBe(false);
        expect(pending.blocks).toContainEqual({ kind: 'shortfall', account: TARGET, rao: 1n });
        expect(pending.warnings).toEqual([]);
    });
});

describe('routeCosts: a multisig announcing as a delayed delegate', () => {
    const signatories = [PHONE, COSIGNER];
    const M = publicKeyOf(deriveMultisigAddress(signatories, 2));
    const definition: [PublicKeyHex, MultisigDefinition] = [M, { signatories, threshold: 2 }];
    const empty: AccountBalance = { free: 0n, reserved: 0n, frozen: 0n };
    const announceOf = (real: PublicKeyHex): TransactionMethod => ({
        moduleName: 'Proxy',
        callName: 'announce',
        args: { real, call_hash: hashOf(addStake) },
    });

    it('opening: the deposit lands on the multisig, a warning when it is short; the intent runs in the execute stage', () => {
        const snapshot = snapshotOf({
            known: [M, ...signatories],
            proxies: { [TARGET]: [relation(M, 'Any', 5)] },
        });
        const route = routeFor({ snapshot, multisigs: [definition] });
        expect(route.stages.map(stage => stage.kind)).toEqual([
            'open-multisig',
            'execute-announced',
        ]);
        const result = costs(
            route,
            snapshot,
            { [PHONE]: rich, [M]: empty },
            addStake,
            undefined,
            5n
        );
        expect(result.lines).toContainEqual(
            expect.objectContaining({
                account: M,
                kind: 'announcement-deposit',
                stage: 0,
                rao: 104_000_000n,
            })
        );
        expect(result.lines).toContainEqual(
            expect.objectContaining({
                account: TARGET,
                kind: 'intent-spend',
                stage: 1,
                rao: 5n,
            })
        );
        expect(result.blocks.filter(block => block.kind === 'shortfall')).toEqual([]);
        expect(result.warnings).toMatchObject([
            {
                kind: 'shortfall',
                account: M,
                rao: 104_000_000n,
                source: { account: M, kind: 'announcement-deposit', stage: 0 },
            },
        ]);
    });

    const execute: ExistingStep = {
        kind: 'multisig-execute',
        multisig: M,
        callHash: hashOf(announceOf(TARGET)),
        timepoint: { height: 5, index: 1 },
        maxWeight: { ref_time: '1000', proof_size: '10' },
    };

    it('executing its operation prices the announcement on the multisig, never as unpriced', () => {
        const intent = announceOf(TARGET);
        const snapshot = snapshotOf({
            target: M,
            known: [M, ...signatories],
            proxies: { [TARGET]: [relation(M, 'Any', 5)] },
        });
        const route = routeFor({
            target: M,
            intent,
            snapshot,
            multisigs: [definition],
            existing: execute,
        });
        // Not this route's own announcement: no stage carries it, so no preimage marks it as
        // made on this phone (decision 2).
        expect(route.stages.every(stage => stage.announcement === undefined)).toBe(true);
        const result = costs(route, snapshot, { [PHONE]: rich, [M]: empty }, intent);
        expect(result.lines).toContainEqual(
            expect.objectContaining({
                account: M,
                kind: 'announcement-deposit',
                stage: 0,
                rao: 104_000_000n,
            })
        );
        expect(result.blocks).toEqual([]);
        expect(result.warnings).toMatchObject([
            {
                kind: 'shortfall',
                account: M,
                rao: 104_000_000n,
                source: { account: M, kind: 'announcement-deposit', stage: 0 },
            },
        ]);
        const funding = (debit: bigint, priced = result) =>
            executionFunding({
                analysis: { supported: true, debits: new Map([[M, debit]]), debitOnly: false },
                costs: priced,
                balances: new Map([
                    [PHONE, rich],
                    [M, empty],
                ]),
                operation: {
                    callHash: execute.callHash,
                    when: execute.timepoint,
                    depositRao: 0n,
                    depositor: PHONE,
                    approvals: [PHONE],
                },
                existentialDeposit: constants.existentialDeposit,
            });
        expect(funding(0n)).toEqual({ kind: 'sufficient' });
        expect(
            funding(0n, {
                ...result,
                warnings: result.warnings.map(warning => ({
                    ...warning,
                    reason: 'future' as const,
                })),
            })
        ).toMatchObject({ kind: 'shortfall', account: M });
        expect(
            funding(0n, {
                ...result,
                warnings: result.warnings.map(warning => ({
                    ...warning,
                    source: { ...warning.source, id: warning.source.id + ':another' },
                })),
            })
        ).toMatchObject({ kind: 'shortfall', account: M });
        expect(funding(1n)).toMatchObject({ kind: 'shortfall', account: M });
    });

    it('through an immediate proxy, the announcing delegate pays it (decision 4)', () => {
        const intent: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: MIDDLE, force_proxy_type: null, call: announceOf(TARGET) },
        };
        const snapshot = snapshotOf({
            target: M,
            known: [M, MIDDLE, ...signatories],
            proxies: {
                [TARGET]: [relation(MIDDLE, 'Any', 5)],
                [MIDDLE]: [relation(M, 'Any')],
            },
        });
        const route = routeFor({
            target: M,
            intent,
            snapshot,
            multisigs: [definition],
            existing: { ...execute, callHash: hashOf(intent) },
        });
        const result = costs(route, snapshot, { [PHONE]: rich, [MIDDLE]: rich }, intent);
        expect(
            result.lines.filter(line => line.kind === 'announcement-deposit').map(l => l.account)
        ).toEqual([MIDDLE]);
        expect(result.blocks).toEqual([]);
    });

    it('executing its operation is read as an announcement started, through any proxy', () => {
        const direct = announceOf(TARGET);
        const proxied: TransactionMethod = {
            moduleName: 'Proxy',
            callName: 'proxy',
            args: { real: MIDDLE, force_proxy_type: null, call: direct },
        };
        const snapshot = snapshotOf({
            target: M,
            known: [M, MIDDLE, ...signatories],
            proxies: {
                [TARGET]: [relation(M, 'Any', 5), relation(MIDDLE, 'Any', 5)],
                [MIDDLE]: [relation(M, 'Any')],
            },
        });
        const layersOf = (intent: TransactionMethod) =>
            routeFor({
                target: M,
                intent,
                snapshot,
                multisigs: [definition],
                existing: { ...execute, callHash: hashOf(intent) },
            }).stages.map(stage => stage.layers);
        expect(layersOf(direct)).toEqual([['multisig', 'announce']]);
        expect(layersOf(proxied)).toEqual([['multisig', 'proxy', 'announce']]);
    });

    it('approving it prices the future deposit without charging it now', () => {
        const intent = announceOf(TARGET);
        const snapshot = snapshotOf({
            target: M,
            known: [M, ...signatories],
            proxies: { [TARGET]: [relation(M, 'Any', 5)] },
        });
        const route = routeFor({
            target: M,
            intent,
            snapshot,
            multisigs: [definition],
            existing: {
                kind: 'multisig-approve',
                multisig: M,
                callHash: hashOf(intent),
                timepoint: { height: 5, index: 1 },
                callKnown: true,
            },
        });
        const result = costs(route, snapshot, { [PHONE]: rich, [M]: empty }, intent);
        expect(result.lines.map(line => line.kind)).toEqual(['fee', 'announcement-deposit']);
        expect(result.lines[1].phase).toBe('future');
        expect(result.warnings).toMatchObject([
            { reason: 'future', account: M, rao: 104_000_000n },
        ]);
        expect(result.blocks).toEqual([]);
    });
});
