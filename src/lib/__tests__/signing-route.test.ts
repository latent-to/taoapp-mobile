/**
 * The route a Send or a Swap signs by: how a route dispatches, the choices beside it with
 * their reasons, and what a swap spends — in rao, from the calls it signs.
 */
import type { PublicKeyHex } from '../proxy-relations';
import type { RouteHop } from '../route-preferences';
import type { ResolvedRoute, RouteBlock } from '../route-resolver';
import type { RouteCosts } from '../route-costs';
import { swapStandInCall, type SwapCallPlan } from '../swap/snapshot';
import type { CallStructure, CallValue } from '../subtensor-call-decoder';
import {
    executionFundingIssue,
    siteRouteFlowRefusal,
    SWAP_LATE_REFUSAL,
    plannedRouteKey,
    routeAmountLimitRao,
    routeWaitsSentence,
    routeAnnounceWait,
    siteRouteWaitsSentence,
    routedRefusalRetryable,
    routedRefusalSentence,
    routedRefusalWord,
    routedTransferMaxRao,
    signingRouteBlockReason,
    signingRouteChoices,
    signingRouteKey,
    signingRouteModeOf,
    swapIntentSpendRao,
    swapLateFillsInPart,
    swapLateWord,
    swapRunsSafelyLate,
    siteCallLateVerdict,
    SITE_STEP_REFUSAL,
    callTouchesShield,
    callRemovesControl,
    stakeCallRunsSafelyLate,
    routedSendMaxRao,
    routedSpendLimit,
    routeAmountWaits,
    siteRoutedCallRefusal,
} from '../signing-route';
import { SHIELD_ROUTED_REFUSAL, SITE_CONTROL_REFUSAL } from '../walletconnect/site-signers';

const T = `0x${'11'.repeat(32)}` as PublicKeyHex;
const P = `0x${'22'.repeat(32)}` as PublicKeyHex;
const M = `0x${'33'.repeat(32)}` as PublicKeyHex;
const names: Record<string, string> = { [T]: 'Treasury', [P]: 'Phone', [M]: 'Board' };
const labelOf = (key: PublicKeyHex) => names[key] ?? 'someone';

const proxyHop: RouteHop = { kind: 'proxy', real: T, delegate: P, proxyType: 'Staking', delay: 0 };
const route = (
    hops: readonly RouteHop[],
    modes: ResolvedRoute['modes'],
    block: RouteBlock | null = null
): ResolvedRoute =>
    ({
        blockHash: '0xb',
        hops,
        leaf: hops.length === 0 ? T : P,
        leafKind: 'in-app',
        modes,
        accounts: hops.length === 0 ? [T] : [T, P],
        announceBypass: false,
        stages: [],
        block,
    }) as unknown as ResolvedRoute;

describe('the reviewed execution funding line', () => {
    it('keeps the pending read plain and clears a sufficient result', () => {
        expect(executionFundingIssue(null, labelOf)).toEqual({
            word: 'Checking available TAO…',
            cause: 'wait',
            helpTopic: 'pending-execution-funding',
        });
        expect(executionFundingIssue({ kind: 'sufficient' }, labelOf)).toBeNull();
    });
    it('classifies every refused funding result as a blocker with its existing words', () => {
        const label = jest.fn(() => 'Treasury');
        expect(executionFundingIssue({ kind: 'shortfall', account: T, rao: 1n }, label)).toEqual({
            word: 'Not enough TAO on Treasury',
            cause: 'blocker',
            helpTopic: 'pending-execution-funding',
        });
        expect(label).toHaveBeenCalledWith(T);
        expect(executionFundingIssue({ kind: 'unknown' }, label)).toEqual({
            word: 'Could not verify available TAO. Refresh and review again.',
            cause: 'blocker',
            helpTopic: 'pending-execution-funding',
        });
        expect(executionFundingIssue({ kind: 'unsupported', call: 'Opaque.call' }, label)).toEqual({
            word: 'This call’s TAO requirements cannot be checked.',
            cause: 'blocker',
            helpTopic: 'pending-execution-funding',
        });
    });
});

describe('how a route reaches the chain', () => {
    it('is the own key without hops, and otherwise at once, after a delay or by approvals', () => {
        expect(signingRouteModeOf(route([], []))).toBe('own-key');
        expect(signingRouteModeOf(route([proxyHop], ['immediate']))).toBe('immediate');
        expect(signingRouteModeOf(route([proxyHop], ['announce']))).toBe('announce');
        expect(
            signingRouteModeOf(
                route(
                    [proxyHop, { kind: 'multisig', multisig: P, signatory: M }],
                    ['immediate', 'collect']
                )
            )
        ).toBe('collect');
    });
});

describe('the routes beside the one in use', () => {
    it('lists every route with its reason, the own key keyed empty, a flow refusing its own', () => {
        const filtered: RouteBlock = {
            kind: 'refused',
            stage: 0,
            verdict: { allowed: false, reason: 'filtered', at: 'Balances.transfer_keep_alive' },
        };
        const choices = signingRouteChoices(
            [
                route([], []),
                route([proxyHop], ['immediate'], filtered),
                route([{ ...proxyHop, delay: 7_200 }], ['announce']),
            ],
            labelOf,
            candidate => (candidate.modes.includes('announce') ? SWAP_LATE_REFUSAL : null)
        );
        expect(choices.map(choice => [choice.key === '', choice.mode, choice.reason])).toEqual([
            [true, 'own-key', null],
            [false, 'immediate', 'Its proxy type does not allow this.'],
            [false, 'announce', SWAP_LATE_REFUSAL],
        ]);
        expect(choices[1].key).toBe(signingRouteKey([proxyHop]));
    });

    it('names the route a plan stands on: its hops, the own key, or none on a refusal', () => {
        expect(plannedRouteKey(null)).toBeNull();
        expect(
            plannedRouteKey({
                ok: true,
                plan: { route: route([proxyHop], ['immediate']) },
            } as never)
        ).toBe(signingRouteKey([proxyHop]));
        expect(plannedRouteKey({ ok: false, refusal: { kind: 'direct' } })).toBe('');
        expect(plannedRouteKey({ ok: false, refusal: { kind: 'no-signable-route' } })).toBeNull();
    });
});

describe('why a route cannot be taken', () => {
    const refused = (reason: string, extra: object = {}): RouteBlock =>
        ({
            kind: 'refused',
            stage: 0,
            verdict: { allowed: false, reason, at: 'x', ...extra },
        }) as RouteBlock;

    it('says the type forbids it, it needs an announcement, or the relation is gone', () => {
        expect(signingRouteBlockReason(refused('filtered'), labelOf)).toBe(
            'Its proxy type does not allow this.'
        );
        expect(signingRouteBlockReason(refused('unannounced'), labelOf)).toBe(
            'It must be announced first.'
        );
        expect(signingRouteBlockReason(refused('not-a-proxy'), labelOf)).toBe('The proxy is gone.');
    });

    it('names a SmallTransfer limit exactly, in τ (§7.9.4)', () => {
        expect(signingRouteBlockReason(refused('filtered', { limit: 500_000_000n }), labelOf)).toBe(
            'Its proxy type moves less than 0.5 τ at a time.'
        );
    });

    it('names the delegate an announcement blocks on', () => {
        expect(signingRouteBlockReason({ kind: 'already-announced', delegate: P }, labelOf)).toBe(
            'Phone has already announced this very call.'
        );
        expect(
            signingRouteBlockReason({ kind: 'too-many-announcements', delegate: P }, labelOf)
        ).toBe('Phone has too many announcements open.');
    });

    it('has a sentence for every block and every refusal reason', () => {
        const blocks: RouteBlock[] = [
            { kind: 'collect-in-collect' },
            { kind: 'announce-outside-collect' },
            { kind: 'veto-would-wait' },
            { kind: 'announce-twice' },
            { kind: 'shield-under-route' },
            { kind: 'unbuildable' },
            { kind: 'payer-unknown', stage: 0 },
            ...[
                'filtered',
                'deprecated-type',
                'not-a-proxy',
                'unannounced',
                'superset',
                'any-only',
                'nested-batch',
                'safe-mode',
                'root-only',
                'invalid-call',
                'state-unknown',
                'coldkey-swap',
                'unknown-call',
                'unknown-argument',
                'unknown-type',
                'too-deep',
            ].map(reason => refused(reason)),
        ];
        for (const block of blocks) {
            const sentence = signingRouteBlockReason(block, labelOf);
            expect(sentence).toMatch(/^[A-Z].*\.$/);
        }
    });
});

describe('what a swap spends from free TAO, in rao', () => {
    const stake = (amountRao: bigint, netuid = 5): SwapCallPlan => ({
        call: 'addStakeLimit',
        hotkey: 'h',
        netuid,
        amountRao,
        limitPriceRao: '1',
        allowPartial: false,
    });

    it('is the sum of the amounts its stakes take, exactly as signed', () => {
        // A BigInt oracle: amounts past 2^53 and odd rao, summed with no float in between.
        const amounts = [9_007_199_254_740_993n, 1n, 123_456_789_012_345_678n];
        const oracle = amounts.reduce((sum, amount) => sum + amount, 0n);
        expect(
            swapIntentSpendRao([
                stake(amounts[0]),
                { call: 'addStake', hotkey: 'h', netuid: 0, amountRao: amounts[1] },
                stake(amounts[2]),
            ])
        ).toBe(oracle);
    });

    it('is nothing for a sale or a move: those spend stake, not free TAO', () => {
        expect(
            swapIntentSpendRao([
                { call: 'removeStake', hotkey: 'h', netuid: 0, amountRao: 5n },
                {
                    call: 'moveStake',
                    originHotkey: 'a',
                    destinationHotkey: 'b',
                    originNetuid: 3,
                    destinationNetuid: 3,
                    amountRao: 7n,
                },
            ])
        ).toBe(0n);
    });
});

describe('a swap that may run late', () => {
    it('is one whose every call keeps its price limit, or moves no price', () => {
        expect(
            swapRunsSafelyLate([
                {
                    call: 'addStakeLimit',
                    hotkey: 'h',
                    netuid: 5,
                    amountRao: 1n,
                    limitPriceRao: '9',
                    allowPartial: false,
                },
                { call: 'addStake', hotkey: 'h', netuid: 0, amountRao: 1n },
                { call: 'removeStakeFullLimit', hotkey: 'h', netuid: 5, limitPriceRao: '9' },
                {
                    call: 'moveStake',
                    originHotkey: 'a',
                    destinationHotkey: 'b',
                    originNetuid: 4,
                    destinationNetuid: 4,
                    amountRao: 1n,
                },
            ])
        ).toBe(true);
    });

    it('is not one that may fill in part, or trade a pool without a limit', () => {
        expect(
            swapRunsSafelyLate([
                {
                    call: 'removeStakeLimit',
                    hotkey: 'h',
                    netuid: 5,
                    amountRao: 1n,
                    limitPriceRao: '9',
                    allowPartial: true,
                },
            ])
        ).toBe(false);
        expect(
            swapRunsSafelyLate([{ call: 'addStake', hotkey: 'h', netuid: 5, amountRao: 1n }])
        ).toBe(false);
        expect(swapRunsSafelyLate([])).toBe(false);
        // The sentinel of no limit is no price limit at all.
        expect(
            swapRunsSafelyLate([
                { call: 'removeStakeFullLimit', hotkey: 'h', netuid: 5, limitPriceRao: '0' },
            ])
        ).toBe(false);
    });
});

describe('a buy with no amount yet, through a route that waits', () => {
    const standIn = (allowPartial: boolean) =>
        swapStandInCall({ chainCall: 'addStakeLimit', hotkey: 'h', netuid: 5, allowPartial });

    it('is judged by the rule that judges the real call', () => {
        expect(swapRunsSafelyLate([standIn(false)])).toBe(true);
        expect(swapRunsSafelyLate([standIn(true)])).toBe(false);
        expect(
            swapRunsSafelyLate([
                swapStandInCall({
                    chainCall: 'addStake',
                    hotkey: 'h',
                    netuid: 5,
                    allowPartial: false,
                }),
            ])
        ).toBe(false);
        // Root moves no price, so a plain stake there may wait.
        expect(
            swapRunsSafelyLate([
                swapStandInCall({
                    chainCall: 'addStake',
                    hotkey: 'h',
                    netuid: 0,
                    allowPartial: true,
                }),
            ])
        ).toBe(true);
    });

    // A trade with no calls yet is not refused, and partial fill is cured from the settings:
    // the form's own decisions, drawn in swap-form.test.ts ("a route that waits").

    it('is cured in the settings only when it is partial fill that refuses it', () => {
        expect(swapLateFillsInPart([standIn(true)])).toBe(true);
        expect(swapLateFillsInPart([standIn(false)])).toBe(false);
        expect(
            swapLateFillsInPart([{ call: 'addStake', hotkey: 'h', netuid: 5, amountRao: 1n }])
        ).toBe(false);
    });

    it('says what refuses it, from the very call', () => {
        expect(swapLateWord([standIn(true)])).toBe('Turn off partial fill');
        expect(swapLateWord([{ call: 'addStake', hotkey: 'h', netuid: 5, amountRao: 1n }])).toBe(
            'No price limit here'
        );
        expect(
            swapLateWord([
                { call: 'removeStakeFullLimit', hotkey: 'h', netuid: 5, limitPriceRao: '0' },
            ])
        ).toBe('No price limit here');
    });
});

describe('the most a routed transfer may send', () => {
    /** Each account's need, and the amount the plan itself was made for. */
    const costs = (byAccount: [PublicKeyHex, bigint][], sent = 0n): RouteCosts => ({
        intentRunsNow: true,
        lines:
            sent > 0n
                ? [
                      {
                          id: 'amount',
                          phase: 'current',
                          account: T,
                          kind: 'intent-spend',
                          stage: 0,
                          rao: sent,
                      },
                  ]
                : [],
        byAccount: new Map(
            byAccount.map(([key, need]) => [
                key,
                {
                    need,
                    currentNeed: need,
                    currentIntentSpend: key === T ? sent : 0n,
                    currentNonAmountNeed: need - (key === T ? sent : 0n),
                    spendable: 0n,
                    shortfall: 0n,
                },
            ])
        ),
        blocks: [],
        warnings: [],
    });

    it('is all the target can spend when its proxy pays the fee', () => {
        expect(routedTransferMaxRao(costs([[P, 100n]]), T, 1_000n)).toBe(1_000n);
        expect(
            routedTransferMaxRao(
                costs(
                    [
                        [T, 400n],
                        [P, 100n],
                    ],
                    400n
                ),
                T,
                1_000n
            )
        ).toBe(1_000n);
    });

    it('keeps back what the target pays besides the amount, and never goes below zero', () => {
        // The target consented to pay its proxy's fee: 30 rao besides the 400 sent.
        expect(routedTransferMaxRao(costs([[T, 430n]], 400n), T, 1_000n)).toBe(970n);
        expect(routedTransferMaxRao(costs([[T, 2_000n]]), T, 1_000n)).toBe(0n);
    });

    it('counts the plan’s own amount, not one typed since it was made', () => {
        // Planned for 400 with a 30 rao fee on the target; the field reads 900 meanwhile.
        expect(routedTransferMaxRao(costs([[T, 430n]], 400n), T, 1_000n)).toBe(970n);
    });
});

describe('routedSpendLimit: Send’s and Swap’s one rule', () => {
    const amountPlan = (
        kind: ResolvedRoute['stages'][number]['kind'],
        intentRunsNow = false,
        resolved = route([], [])
    ) => ({
        route: { ...resolved, stages: [{ kind } as never] },
        costs: { intentRunsNow } as RouteCosts,
    });

    it.each(['open-multisig', 'open-step', 'approve-multisig'] as const)(
        'defers the amount on a current accepted %s plan',
        kind => expect(routeAmountWaits(amountPlan(kind))).toBe(true)
    );

    it('keeps ordinary announcement, direct and threshold-1 amounts fully funded', () => {
        const announced = route([{ ...proxyHop, delay: 7_200 }], ['announce']);
        const thresholdOne = route(
            [{ kind: 'multisig', multisig: T, signatory: P }],
            ['immediate']
        );
        // Announcing does not run the intent now, but it is outside multisig preparation.
        expect(routeAmountWaits(amountPlan('announce', false, announced))).toBe(false);
        expect(routeAmountWaits(amountPlan('submit', true))).toBe(false);
        expect(routeAmountWaits(amountPlan('submit', true, thresholdOne))).toBe(false);
        // The stage boundary stands even if only the future-intent flag were supplied wrong.
        expect(routeAmountWaits(amountPlan('submit', false))).toBe(false);
        expect(routeAmountWaits(amountPlan('submit', false, thresholdOne))).toBe(false);
    });

    it('grants nothing for a missing, unknown or immediate preparation result', () => {
        expect(routeAmountWaits(null)).toBe(false);
        expect(routeAmountWaits(amountPlan('open-multisig', true))).toBe(false);
        const unknown = { ...amountPlan('open-multisig'), costs: {} as RouteCosts };
        expect(routeAmountWaits(unknown)).toBe(false);
        expect(routeAmountWaits({ ...amountPlan('open-multisig'), route: route([], []) })).toBe(
            false
        );
    });

    const planned = (need: bigint, sent: bigint, spendable: bigint): RouteCosts => ({
        intentRunsNow: true,
        lines: [{ account: T, kind: 'intent-spend', rao: sent } as never],
        byAccount: new Map([
            [
                T,
                {
                    need,
                    currentNeed: need,
                    currentIntentSpend: sent,
                    currentNonAmountNeed: need - sent,
                    spendable,
                    shortfall: 0n,
                },
            ],
        ]),
        blocks: [],
        warnings: [],
    });

    it('takes the balance the plan read, less what the target pays besides', () => {
        const limit = routedSpendLimit({
            plan: { costs: planned(430n, 400n, 1_000n) },
            refusal: null,
            target: T,
            // The page's balance is not the one the plan judged by.
            spendableRao: 5_000n,
        });
        expect(limit).toMatchObject({ spendMaxRao: 970n, maxRao: 970n });
    });

    it('reads the costs a refusal still counted, and nothing before any are read', () => {
        const refusal = {
            kind: 'costs',
            blocks: [],
            costs: planned(0n, 0n, 800n),
        } as never;
        expect(routedSpendLimit({ plan: null, refusal, target: T, spendableRao: 1n }).maxRao).toBe(
            800n
        );
        expect(
            routedSpendLimit({ plan: null, refusal: null, target: T, spendableRao: 1_000n })
        ).toMatchObject({ costs: undefined, spendMaxRao: null, maxRao: null });
    });

    describe('a target this route charges nothing', () => {
        const uncharged = (targetSpendable?: bigint): RouteCosts => ({
            intentRunsNow: true,
            lines: [],
            byAccount: new Map(),
            blocks: [],
            warnings: [],
            ...(targetSpendable === undefined ? {} : { targetSpendable }),
        });

        it('still keeps what must stay on it', () => {
            // The page counted the whole free balance; the route knows the 500 rao stay.
            const limit = routedSpendLimit({
                plan: { costs: uncharged(1_000n - 500n) },
                refusal: null,
                target: T,
                spendableRao: 1_000n,
            });
            expect(limit.maxRao).toBe(500n);
            expect(limit.costs?.byAccount.get(T)).toBeUndefined();
        });

        it('does not fall through to the page when it can spend nothing', () => {
            const limit = routedSpendLimit({
                plan: { costs: uncharged(0n) },
                refusal: null,
                target: T,
                spendableRao: 1_000n,
            });
            expect(limit.maxRao).toBe(0n);
        });

        it('takes the page only when the route read no balance of it', () => {
            const limit = routedSpendLimit({
                plan: { costs: uncharged() },
                refusal: null,
                target: T,
                spendableRao: 1_000n,
            });
            expect(limit.maxRao).toBe(1_000n);
        });
    });

    it('stays strictly under a SmallTransfer limit', () => {
        expect(
            routedSpendLimit({
                plan: { costs: planned(0n, 0n, 1_000n) },
                refusal: null,
                target: T,
                spendableRao: 1_000n,
                routeLimitRao: 500n,
            }).maxRao
        ).toBe(499n);
    });

    // Send's and Swap's MAX through a route are this rule's answer, drawn on each page:
    // send-screen.test.ts ("waits for how the new account sends…") and swap-form.test.ts
    // ("fills what the one routed spend limit says…").
});

describe('what a route says about itself', () => {
    it('says what a waiting route signs first, with an announcement’s delay', () => {
        expect(
            routeWaitsSentence({ hops: [proxyHop], stages: [{ kind: 'submit' }] } as never)
        ).toBeNull();
        expect(
            routeWaitsSentence({
                hops: [{ kind: 'multisig', multisig: P, signatory: M }],
                stages: [{ kind: 'open-multisig' }],
            } as never)
        ).toBe('Opens an operation for the signatories to approve.');
        // The second-operation door: the operation opened is the signatory multisig's own, a second one.
        expect(
            routeWaitsSentence({
                hops: [
                    { kind: 'multisig', multisig: P, signatory: M },
                    { kind: 'multisig', multisig: M, signatory: P },
                ],
                stages: [{ kind: 'open-step' }],
            } as never)
        ).toBe('Opens a second operation for the signatories to approve.');
        expect(
            routeWaitsSentence({
                hops: [{ ...proxyHop, delay: 7_200 }],
                stages: [{ kind: 'announce' }],
            } as never)
        ).toBe('Announces it; run it from Pending after 1 day.');
        expect(
            routeWaitsSentence({
                hops: [
                    { ...proxyHop, delay: 7_200 },
                    { kind: 'multisig', multisig: P, signatory: M },
                ],
                stages: [
                    { kind: 'open-multisig', announcement: {} },
                    { kind: 'execute-announced' },
                ],
            } as never)
        ).toBe(
            'Opens an operation; once approved, it is announced. Run it from Pending after 1 day.'
        );
    });

    it('says a site’s waiting route in one line', () => {
        expect(
            siteRouteWaitsSentence({
                hops: [{ kind: 'multisig', multisig: P, signatory: M }],
                stages: [{ kind: 'open-multisig' }],
            } as never)
        ).toBe('This route waits for approvals: TAOApp can start it.');
        expect(
            siteRouteWaitsSentence({
                hops: [{ ...proxyHop, delay: 7_200 }],
                stages: [{ kind: 'announce' }],
            } as never)
        ).toBe('This route waits 1 day: TAOApp can start it.');
        // A multisig announcing as a delegate: approvals, then the delay.
        expect(
            siteRouteWaitsSentence({
                hops: [
                    { ...proxyHop, delay: 7_200 },
                    { kind: 'multisig', multisig: P, signatory: M },
                ],
                stages: [
                    { kind: 'open-multisig', announcement: {} },
                    { kind: 'execute-announced' },
                ],
            } as never)
        ).toBe('This route waits for approvals, then 1 day: TAOApp can start it.');
    });

    it('says a blocked route in its own list’s words, anything else as routes do', () => {
        const limited = {
            kind: 'blocked' as const,
            block: {
                kind: 'refused' as const,
                stage: 0,
                verdict: {
                    allowed: false as const,
                    reason: 'filtered' as const,
                    at: 'value',
                    limit: 500_000_000n,
                },
            },
        };
        expect(routedRefusalSentence(limited, labelOf)).toBe(
            'Its proxy type moves less than 0.5 τ at a time.'
        );
        expect(routedRefusalSentence({ kind: 'in-flight' }, labelOf)).toBe(
            'The last transaction from this account is still being checked on chain. Try again shortly.'
        );
        // A stake transfer's limit is in alpha.
        expect(
            routedRefusalSentence(
                {
                    ...limited,
                    block: {
                        ...limited.block,
                        // The unit travels with the verdict: the path a refusal names is not the argument.
                        verdict: { ...limited.block.verdict, at: '0.1', limitUnit: 'alpha' },
                    },
                },
                labelOf
            )
        ).toBe('Its proxy type moves less than 0.5 α at a time.');
    });

    it('offers to read again only where that may change the answer', () => {
        expect(routedRefusalRetryable({ kind: 'fee-unknown', stage: 0 })).toBe(true);
        expect(routedRefusalRetryable({ kind: 'resolve', refusal: 'filters-unavailable' })).toBe(
            true
        );
        expect(routedRefusalRetryable({ kind: 'resolve', refusal: 'no-route' })).toBe(false);
        expect(routedRefusalRetryable({ kind: 'already-pending', multisig: P })).toBe(false);
        expect(
            routedRefusalRetryable({
                kind: 'blocked',
                block: {
                    kind: 'refused',
                    stage: 0,
                    verdict: { allowed: false, reason: 'filtered', at: 'x' },
                },
            })
        ).toBe(false);
        expect(
            routedRefusalRetryable({
                kind: 'costs',
                blocks: [{ kind: 'balance-unknown', account: T }],
            })
        ).toBe(true);
    });
});

describe('the amount limit a transfer stays under', () => {
    const small: RouteBlock = {
        kind: 'refused',
        stage: 0,
        verdict: { allowed: false, reason: 'filtered', at: 'value', limit: 500_000_000n },
    };
    const broadHop: RouteHop = { ...proxyHop, proxyType: 'Any' };
    const smallRoute = route([proxyHop], ['immediate'], small);
    const broadRoute = route([broadHop], ['immediate']);

    it('is the plan’s own when it signs', () => {
        expect(
            routeAmountLimitRao(
                { ok: true, plan: { amountLimitRao: 7n } } as never,
                signingRouteKey([proxyHop])
            )
        ).toBe(7n);
    });

    it('is the route in use’s, never another route’s', () => {
        const refused = {
            ok: false as const,
            refusal: { kind: 'costs' as const, blocks: [] },
            routes: [smallRoute, broadRoute],
        };
        // The broad route is in use and short of TAO: the narrow one's limit does not count.
        expect(routeAmountLimitRao(refused, signingRouteKey([broadHop]))).toBeNull();
        expect(routeAmountLimitRao(refused, signingRouteKey([proxyHop]))).toBe(500_000_000n);
    });

    it('is the strictest of the refusals when no route can sign', () => {
        expect(
            routeAmountLimitRao(
                {
                    ok: false,
                    refusal: { kind: 'no-signable-route' },
                    routes: [smallRoute, route([broadHop], ['immediate'], small)],
                },
                null
            )
        ).toBe(500_000_000n);
        expect(routeAmountLimitRao(null, null)).toBeNull();
    });
});

describe('a site call through a route that waits', () => {
    const int = (value: number | bigint) => ({ kind: 'int' as const, value: BigInt(value) });
    const bool = (value: boolean) => ({ kind: 'bool' as const, value });
    const call = (
        pallet: string,
        name: string,
        args: Record<string, CallValue> = {}
    ): CallStructure => ({
        pallet,
        palletIndex: 0,
        call: name,
        callIndex: 0,
        args: Object.entries(args).map(([argName, value]) => ({ name: argName, value })),
    });
    const sub = (name: string, args: Record<string, CallValue> = {}) =>
        call('SubtensorModule', name, args);
    const wrap = (pallet: string, name: string, inner: CallStructure[]) =>
        call(pallet, name, {
            calls: { kind: 'list', items: inner.map(item => ({ kind: 'call', call: item })) },
        });

    it.each(['lock_stake', 'move_lock', 'set_perpetual_lock'])(
        'holds %s alone and in batches only on waiting routes',
        name => {
            const lock = sub(name, {
                netuid: int(1),
                ...(name === 'lock_stake'
                    ? { hotkey: { kind: 'account' as const, publicKey: P }, amount: int(1) }
                    : name === 'move_lock'
                      ? { destination_hotkey: { kind: 'account' as const, publicKey: P } }
                      : { enabled: bool(false) }),
            });
            const calls = [
                lock,
                ...['batch', 'batch_all', 'force_batch'].map(mode =>
                    wrap('Utility', mode, [call('System', 'remark'), lock])
                ),
            ];
            for (const structure of calls) {
                expect(siteCallLateVerdict(structure)).toBe('hold');
                for (const waiting of [
                    route([{ ...proxyHop, delay: 10 }], ['announce']),
                    route([{ kind: 'multisig', multisig: T, signatory: P }], ['collect']),
                ]) {
                    expect(siteRouteFlowRefusal(waiting, structure, true)).toBe(SITE_STEP_REFUSAL);
                }
                expect(siteRouteFlowRefusal(route([], []), structure, true)).toBeNull();
                expect(
                    siteRouteFlowRefusal(route([proxyHop], ['immediate']), structure, true)
                ).toBeNull();
            }
        }
    );

    it('starts what moves no price, or carries a real price limit and fills whole', () => {
        expect(siteCallLateVerdict(call('Balances', 'transfer_keep_alive'))).toBe('safe');
        expect(siteCallLateVerdict(sub('add_stake', { netuid: int(0) }))).toBe('safe');
        expect(
            siteCallLateVerdict(
                sub('move_stake', { origin_netuid: int(5), destination_netuid: int(5) })
            )
        ).toBe('safe');
        expect(
            siteCallLateVerdict(
                sub('add_stake_limit', {
                    netuid: int(5),
                    limit_price: int(1_000),
                    allow_partial: bool(false),
                })
            )
        ).toBe('safe');
        expect(
            siteCallLateVerdict(
                sub('remove_stake_full_limit', {
                    netuid: int(5),
                    limit_price: { kind: 'some', value: int(1_000) },
                })
            )
        ).toBe('safe');
    });

    it('refuses a trade at any price, partial fills, and stake calls it does not know', () => {
        expect(siteCallLateVerdict(sub('add_stake', { netuid: int(5) }))).toBe('late');
        expect(
            siteCallLateVerdict(
                sub('move_stake', { origin_netuid: int(5), destination_netuid: int(6) })
            )
        ).toBe('late');
        for (const limit of [int(0), int((1n << 64n) - 1n)]) {
            expect(
                siteCallLateVerdict(
                    sub('add_stake_limit', {
                        netuid: int(5),
                        limit_price: limit,
                        allow_partial: bool(false),
                    })
                )
            ).toBe('late');
        }
        expect(
            siteCallLateVerdict(
                sub('remove_stake_limit', {
                    netuid: int(5),
                    limit_price: int(1_000),
                    allow_partial: bool(true),
                })
            )
        ).toBe('late');
        expect(
            siteCallLateVerdict(
                sub('remove_stake_full_limit', { netuid: int(5), limit_price: { kind: 'none' } })
            )
        ).toBe('late');
        // Not known to this rule, or not readable for what it moves: held back.
        expect(siteCallLateVerdict(sub('unstake_all', {}))).toBe('hold');
        expect(siteCallLateVerdict(sub('burned_register', {}))).toBe('hold');
        expect(siteCallLateVerdict(sub('claim_root', {}))).toBe('hold');
        expect(siteCallLateVerdict(call('LimitOrders', 'place_order'))).toBe('hold');
        expect(siteCallLateVerdict(call('EVM', 'call'))).toBe('hold');
        // Runs a stored call of any kind whenever it is finalized.
        expect(siteCallLateVerdict(call('Crowdloan', 'finalize'))).toBe('hold');
        // add_collateral buys at its limit, fill or kill.
        expect(
            siteCallLateVerdict(sub('add_collateral', { netuid: int(5), limit_price: int(7) }))
        ).toBe('safe');
        expect(
            siteCallLateVerdict(
                sub('add_collateral', { netuid: int(5), limit_price: int((1n << 64n) - 1n) })
            )
        ).toBe('late');
    });

    it('judges wrappers by what they carry, and refuses the site’s own steps', () => {
        const safe = sub('add_stake', { netuid: int(0) });
        const late = sub('add_stake', { netuid: int(5) });
        expect(siteCallLateVerdict(wrap('Utility', 'batch_all', [safe, safe]))).toBe('safe');
        expect(siteCallLateVerdict(wrap('Utility', 'batch', [safe, late]))).toBe('late');
        expect(
            siteCallLateVerdict(call('Proxy', 'proxy', { call: { kind: 'call', call: late } }))
        ).toBe('late');
        expect(siteCallLateVerdict(call('Proxy', 'announce'))).toBe('hold');
        expect(siteCallLateVerdict(call('Multisig', 'approve_as_multi'))).toBe('hold');
        expect(
            siteCallLateVerdict(wrap('Utility', 'batch', [late, call('Proxy', 'announce')]))
        ).toBe('hold');
        // A wrapper that carries nothing readable is not safe.
        expect(siteCallLateVerdict(call('Utility', 'batch'))).toBe('hold');
    });

    it('holds back a call carried by anything not known to run it at once', () => {
        const late = sub('add_stake', { netuid: int(5) });
        const safe = sub('add_stake', { netuid: int(0) });
        expect(
            siteCallLateVerdict(
                call('Utility', 'as_derivative', {
                    index: int(0),
                    call: { kind: 'call', call: safe },
                })
            )
        ).toBe('hold');
        expect(
            siteCallLateVerdict(
                call('Utility', 'if_else', {
                    main: { kind: 'call', call: late },
                    fallback: { kind: 'call', call: safe },
                })
            )
        ).toBe('hold');
        expect(
            siteCallLateVerdict(
                call('Crowdloan', 'create', {
                    call: { kind: 'some', value: { kind: 'call', call: late } },
                })
            )
        ).toBe('hold');
    });

    it('finds a call that removes an account’s control, anywhere in it (§10.4)', () => {
        const variant = (name: string) => ({
            kind: 'variant' as const,
            name,
            index: 0,
            value: null,
        });
        expect(callRemovesControl(call('Proxy', 'remove_proxies'))).toBe(true);
        expect(callRemovesControl(call('Proxy', 'kill_pure'))).toBe(true);
        expect(
            callRemovesControl(call('Proxy', 'remove_proxy', { proxy_type: variant('Any') }))
        ).toBe(true);
        expect(
            callRemovesControl(call('Proxy', 'remove_proxy', { proxy_type: variant('Staking') }))
        ).toBe(false);
        expect(
            callRemovesControl(
                wrap('Utility', 'batch', [sub('add_stake'), call('Proxy', 'kill_pure')])
            )
        ).toBe(true);
        expect(callRemovesControl(wrap('Utility', 'batch', [sub('add_stake')]))).toBe(false);
    });

    it('refuses a site’s routed call that could cost any account its control, a multisig’s too', () => {
        // The site path asks no more about the signer: a multisig's other signatory would run it
        // unchecked, so the call alone decides.
        const kill = call('Proxy', 'kill_pure');
        const throughPure = call('Proxy', 'proxy', { call: { kind: 'call', call: kill } });
        expect(siteRoutedCallRefusal(throughPure)).toBe(SITE_CONTROL_REFUSAL);
        expect(
            siteRoutedCallRefusal(wrap('Utility', 'batch', [call('Proxy', 'remove_proxies')]))
        ).toBe(SITE_CONTROL_REFUSAL);
        // The shield is said first: it is refused before anything else is judged.
        expect(
            siteRoutedCallRefusal(
                wrap('Utility', 'batch', [call('MevShield', 'submit_encrypted'), kill])
            )
        ).toBe(SHIELD_ROUTED_REFUSAL);
        expect(siteRoutedCallRefusal(call('MevShield', 'submit_encrypted'))).toBe(
            SHIELD_ROUTED_REFUSAL
        );
        expect(siteRoutedCallRefusal(wrap('Utility', 'batch', [sub('add_stake')]))).toBeNull();
    });

    it('finds MEV Shield anywhere in a call', () => {
        const shield = call('MevShield', 'submit_encrypted');
        expect(callTouchesShield(shield)).toBe(true);
        expect(callTouchesShield(wrap('Utility', 'batch', [sub('add_stake'), shield]))).toBe(true);
        expect(
            callTouchesShield(call('Proxy', 'proxy', { call: { kind: 'call', call: shield } }))
        ).toBe(true);
        expect(callTouchesShield(wrap('Utility', 'batch', [sub('add_stake')]))).toBe(false);
    });

    it('keeps the swap rule: the same per-call terms', () => {
        expect(stakeCallRunsSafelyLate({ call: 'add_stake', netuid: 0 })).toBe(true);
        expect(
            stakeCallRunsSafelyLate({
                call: 'move_stake_limit',
                limitPrice: '7',
                allowPartial: false,
            })
        ).toBe(true);
        expect(stakeCallRunsSafelyLate({ call: 'move_stake_limit', limitPrice: '7' })).toBe(false);
    });
});

describe('routedSendMaxRao', () => {
    it('stays strictly under a SmallTransfer limit, also before the plan has figures', () => {
        expect(routedSendMaxRao({ routedMaxRao: 900n, routeLimitRao: 500n })).toBe(499n);
        expect(routedSendMaxRao({ routedMaxRao: 300n, routeLimitRao: 500n })).toBe(300n);
        // Refused for an amount past the limit: no figures, MAX still under the limit.
        expect(routedSendMaxRao({ routedMaxRao: null, routeLimitRao: 500n })).toBe(499n);
        expect(routedSendMaxRao({ routedMaxRao: 300n, routeLimitRao: null })).toBe(300n);
        expect(routedSendMaxRao({ routedMaxRao: null, routeLimitRao: null })).toBeNull();
        // Without figures, never above what the account itself holds.
        expect(
            routedSendMaxRao({ routedMaxRao: null, routeLimitRao: 500n, spendableRao: 200n })
        ).toBe(200n);
        expect(
            routedSendMaxRao({ routedMaxRao: null, routeLimitRao: 500n, spendableRao: 900n })
        ).toBe(499n);
    });
});

describe('no route can sign: the reason of the route the line shows', () => {
    const filtered = {
        kind: 'refused',
        stage: 0,
        verdict: { allowed: false, reason: 'filtered', at: 'Balances.transfer_keep_alive' },
    } as const;
    const unannounced = {
        kind: 'refused',
        stage: 0,
        verdict: { allowed: false, reason: 'unannounced', at: 'Proxy.proxy' },
    } as const;
    const route = (block: unknown, hops = 1) => ({ block, hops: Array(hops).fill({}) }) as never;

    it('says why the first route through another account cannot sign', () => {
        const refusal = { kind: 'no-signable-route' } as const;
        expect(
            routedRefusalSentence(refusal, labelOf, [route(filtered), route(unannounced, 2)])
        ).toBe('Its proxy type does not allow this.');
        // The account's own key first in the list is not what the line shows.
        expect(
            routedRefusalSentence(refusal, labelOf, [route(unannounced, 0), route(filtered)])
        ).toBe('Its proxy type does not allow this.');
        expect(routedRefusalSentence(refusal, labelOf)).toBe(
            'No route from this phone allows this.'
        );
    });
});

describe('how long an announcing route waits', () => {
    const proxy = (delay: number): RouteHop => ({
        kind: 'proxy',
        real: 'T',
        delegate: 'P',
        proxyType: 'Staking',
        delay,
    });

    it('an announcing route says its wait on its later fee, any other none', () => {
        expect(
            routeAnnounceWait({ hops: [proxy(7_200)], stages: [{ kind: 'announce' }] } as never)
        ).toBe('1 day');
        expect(
            routeAnnounceWait({ hops: [proxy(0)], stages: [{ kind: 'submit' }] } as never)
        ).toBeNull();
    });
});

describe('siteRouteFlowRefusal: what a site request cuts', () => {
    const immediate = {
        hops: [
            {
                kind: 'proxy' as const,
                real: '0x' + '11'.repeat(32),
                delegate: '0x' + '22'.repeat(32),
                proxyType: 'Any',
                delay: 0,
            },
        ],
        modes: ['immediate' as const],
        leafKind: 'in-app' as const,
    };
    it('an instant route needs the site to accept a signed transaction back', () => {
        expect(siteRouteFlowRefusal(immediate as never, null, false)).toContain('did not ask');
        expect(siteRouteFlowRefusal(immediate as never, null, true)).toBeNull();
    });
    it('the own key is never cut by wST, and a Ledger leaf goes like any other', () => {
        const own = { hops: [], modes: [], leafKind: 'in-app' } as never;
        expect(siteRouteFlowRefusal(own, null, false)).toBeNull();
        const ledger = { ...immediate, leafKind: 'ledger' as const };
        expect(siteRouteFlowRefusal(ledger as never, null, true)).toBeNull();
        expect(siteRouteFlowRefusal(ledger as never, null, false)).toContain('did not ask');
    });
    it('every routed mode requires wST before judging the call', () => {
        for (const mode of ['immediate', 'collect', 'announce'] as const) {
            expect(
                siteRouteFlowRefusal({ ...immediate, modes: [mode] } as never, null, false)
            ).toContain('did not ask');
        }
    });
    it('a waiting route is held to the late rule, unreadable calls included', () => {
        const waiting = { ...immediate, modes: ['collect' as const] };
        expect(siteRouteFlowRefusal(waiting as never, null, true)).toContain(
            'must keep its price limit'
        );
    });
});

describe("a route's refusal as the slider's word", () => {
    const labelOf = (account: PublicKeyHex) => (account === P ? 'Testnet' : 'Other');

    it('names the account short of TAO, not the route', () => {
        expect(
            routedRefusalWord(
                { kind: 'costs', blocks: [{ kind: 'shortfall', account: P, rao: 5n }] } as never,
                labelOf
            )
        ).toBe('Not enough TAO on Testnet');
    });
});
