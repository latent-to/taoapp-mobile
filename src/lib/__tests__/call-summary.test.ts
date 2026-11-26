/**
 * What a call does, as its face says it: each call it ends in, how they are put
 * together, and the chain it runs down — every layer, the announced link included.
 */
import { argValueText } from '@/src/components/call/call-format';
import {
    callAt,
    containerWords,
    COUNTERPART_WORDS,
    summarizeCall,
    summaryHeadline,
    summaryTitle,
} from '../call-summary';
import { publicKeyOf, type PublicKeyHex } from '../proxy-relations';
import type { CallStructure, CallValue } from '../subtensor-call-decoder';
import { deriveMultisigAddress } from '../wallet-recovery';
import { key } from './fixtures/proxy-test-kit';

const TESTNET = key('summary testnet');
const ROBIN = key('summary robin');
const R1 = key('summary r1');
const Z = key('summary z');
const OTHER = key('summary other');

const account = (publicKey: PublicKeyHex): CallValue => ({ kind: 'account', publicKey });
const id = (publicKey: PublicKeyHex): CallValue => ({
    kind: 'variant',
    name: 'Id',
    index: 0,
    value: account(publicKey),
});
const int = (value: bigint | number): CallValue => ({ kind: 'int', value: BigInt(value) });
const inner = (call: CallStructure): CallValue => ({ kind: 'call', call });
const call = (pallet: string, name: string, args: [string, CallValue][] = []): CallStructure => ({
    pallet,
    palletIndex: 0,
    call: name,
    callIndex: 0,
    args: args.map(([argName, value]) => ({ name: argName, value })),
});
const proxy = (real: PublicKeyHex, wrapped: CallStructure) =>
    call('Proxy', 'proxy', [
        ['real', id(real)],
        ['force_proxy_type', { kind: 'none' }],
        ['call', inner(wrapped)],
    ]);
const transfer = (to: PublicKeyHex, rao: bigint) =>
    call('Balances', 'transfer_keep_alive', [
        ['dest', id(to)],
        ['value', int(rao)],
    ]);
const batch = (mode: string, calls: CallStructure[]) =>
    call('Utility', mode, [['calls', { kind: 'list', items: calls.map(inner) }]]);

const relations: Record<string, { proxyType: string; delay: number }> = {
    [`${R1}:${ROBIN}`]: { proxyType: 'Any', delay: 0 },
    [`${Z}:${R1}`]: { proxyType: 'SmallTransfer', delay: 0 },
};
const relationOf = (real: PublicKeyHex, delegate: PublicKeyHex) =>
    relations[`${real}:${delegate}`] ?? null;

describe('the summary of a call', () => {
    it('one transfer down a chain: every layer, the announced link first', () => {
        const summary = summarizeCall(proxy(R1, proxy(Z, transfer(OTHER, 70_000_000n))), ROBIN, {
            relationOf,
            announced: { delegate: TESTNET, way: { proxyType: 'Any', delay: 20 } },
        });
        expect(summary.container).toBe('single');
        expect(summary.complete).toBe(true);
        expect(summary.leaves).toEqual([
            {
                pallet: 'Balances',
                call: 'transfer_keep_alive',
                runsAs: Z,
                amount: { rao: 70_000_000n, unit: 'τ' },
                counterpart: { role: 'to', account: OTHER },
                netuid: null,
                deferred: null,
                fallback: false,
                described: true,
            },
        ]);
        // Testnet → Any·announced → Robin → Any → R1 → SmallTransfer → Z, as RouteLine takes it.
        expect(summary.path!.accounts).toEqual([Z, R1, ROBIN, TESTNET]);
        expect(
            summary.path!.hops.map(hop =>
                hop.kind === 'proxy' ? `${hop.proxyType}:${hop.delay}` : 'multisig'
            )
        ).toEqual(['SmallTransfer:0', 'Any:0', 'Any:20']);
        expect(summaryTitle(summary)).toBe('Send 0.07 τ');
    });

    it('a relation not read is named "proxy"; a multisig is its own link', () => {
        const multisig = publicKeyOf(deriveMultisigAddress([ROBIN, OTHER], 2));
        const summary = summarizeCall(
            call('Multisig', 'as_multi', [
                ['threshold', int(2)],
                ['other_signatories', { kind: 'list', items: [account(OTHER)] }],
                ['maybe_timepoint', { kind: 'none' }],
                ['call', inner(proxy(Z, transfer(OTHER, 1n)))],
            ]),
            ROBIN
        );
        expect(summary.path!.accounts).toEqual([Z, multisig, ROBIN]);
        expect(
            summary.path!.hops.map(hop => (hop.kind === 'proxy' ? hop.proxyType : hop.kind))
        ).toEqual(['proxy', 'multisig']);
    });

    it('a batch: its kind, a leaf each, each as the account it runs as', () => {
        const summary = summarizeCall(
            batch('batch_all', [transfer(OTHER, 1n), proxy(Z, transfer(OTHER, 2n))]),
            ROBIN
        );
        expect(summary.container).toBe('batch_all');
        expect(summary.containerCalls).toBe(2);
        expect(summary.leaves.map(leaf => leaf.runsAs)).toEqual([ROBIN, Z]);
        expect(summary.path).toBeNull();
        expect(summaryTitle(summary)).toBe('2 calls');
        expect(containerWords(summary.container, 2)).toBe('2 calls · All or nothing');
        expect(containerWords('batch', 3)).toBe('3 calls · Stops at first failure');
        expect(containerWords('force_batch', 3)).toBe('3 calls · Continues on failure');
    });

    it('if_else: the fallback is told apart — never two calls that both run', () => {
        const summary = summarizeCall(
            call('Utility', 'if_else', [
                ['main', inner(transfer(OTHER, 5n))],
                [
                    'fallback',
                    inner(call('System', 'remark', [['remark', { kind: 'bytes', hex: '0x' }]])),
                ],
            ]),
            ROBIN
        );
        expect(summary.container).toBe('if_else');
        expect(summary.leaves.map(leaf => leaf.fallback)).toEqual([false, true]);
        expect(summaryTitle(summary)).toBe('2 calls');
    });

    it('a stake: its validator, its subnet, its alpha', () => {
        const [leaf] = summarizeCall(
            call('SubtensorModule', 'remove_stake', [
                ['hotkey', account(OTHER)],
                ['netuid', int(12)],
                ['amount_unstaked', int(2_500_000_000n)],
            ]),
            ROBIN
        ).leaves;
        expect(leaf).toMatchObject({
            counterpart: { role: 'validator', account: OTHER },
            netuid: 12,
            amount: { rao: 2_500_000_000n, unit: 'α' },
        });
    });

    it('what only starts later is said so; what it cannot read is named, not described', () => {
        const announce = summarizeCall(
            call('Proxy', 'announce', [
                ['real', id(R1)],
                ['call_hash', { kind: 'bytes', hex: `0x${'11'.repeat(32)}` }],
            ]),
            ROBIN
        );
        expect(announce.leaves[0].deferred).toBe('announce');
        // Its subject is not on the face: the call is read out whole below it.
        expect(announce.complete).toBe(false);
        const opaque = summarizeCall(
            call('Scheduler', 'schedule', [['call', inner(transfer(OTHER, 1n))]]),
            ROBIN
        );
        expect(opaque.leaves).toMatchObject([{ pallet: 'Scheduler', described: false }]);
        expect(opaque.complete).toBe(false);
        expect(summarizeCall(call('System', 'remark'), ROBIN).complete).toBe(false);
    });

    it('a decoded argument reads by the same unit table', () => {
        expect(
            argValueText({ pallet: 'SubtensorModule', call: 'remove_stake' }, {
                name: 'amount_unstaked',
                value: '1500000000',
            } as never)
        ).toBe('1.5 α');
        expect(
            argValueText({ pallet: 'Balances', call: 'transfer_keep_alive' }, {
                name: 'value',
                value: '1000000000000',
            } as never)
        ).toBe('1,000 τ');
        expect(
            argValueText({ pallet: 'System', call: 'remark' }, {
                name: 'value',
                value: '1',
            } as never)
        ).toBe('1');
    });

    it('a lock says its alpha, its validator and its subnet; a move its validator', () => {
        const lock = summarizeCall(
            call('SubtensorModule', 'lock_stake', [
                ['hotkey', account(R1)],
                ['netuid', int(7)],
                ['amount', int(1_000_000_000n)],
            ]),
            ROBIN
        );
        expect(lock.leaves[0]).toMatchObject({
            described: true,
            amount: { rao: 1_000_000_000n, unit: 'α' },
            counterpart: { role: 'validator', account: R1 },
            netuid: 7,
        });
        const move = summarizeCall(
            call('SubtensorModule', 'move_lock', [
                ['destination_hotkey', account(R1)],
                ['netuid', int(7)],
            ]),
            ROBIN
        );
        expect(move.leaves[0]).toMatchObject({
            described: true,
            counterpart: { role: 'validator', account: R1 },
            netuid: 7,
        });
        // The unit is the call's: `amount` is α in these, τ in a burn stake, unknown elsewhere.
        for (const name of ['lock_stake', 'recycle_alpha', 'burn_alpha', 'swap_basket']) {
            expect(
                argValueText({ pallet: 'SubtensorModule', call: name }, {
                    name: 'amount',
                    value: '1000000000',
                } as never)
            ).toBe('1 α');
        }
        expect(
            argValueText({ pallet: 'SubtensorModule', call: 'add_stake_burn' }, {
                name: 'amount',
                value: '1000000000',
            } as never)
        ).toBe('1 τ');
        expect(
            argValueText({ pallet: 'SubtensorModule', call: 'move_gamma' }, {
                name: 'amount',
                value: '1000000000',
            } as never)
        ).toBe('1,000,000,000');
    });

    it('a call with any argument the face does not show is not described', () => {
        const stake = summarizeCall(
            call('SubtensorModule', 'transfer_stake', [
                ['destination_coldkey', account(OTHER)],
                ['hotkey', account(R1)],
                ['origin_netuid', int(1)],
                ['destination_netuid', int(2)],
                ['alpha_amount', int(5n)],
            ]),
            ROBIN
        );
        expect(stake.leaves[0]).toMatchObject({ described: false, counterpart: null });
        expect(stake.complete).toBe(false);
        const limited = summarizeCall(
            call('SubtensorModule', 'add_stake_limit', [
                ['hotkey', account(R1)],
                ['netuid', int(1)],
                ['amount_staked', int(5n)],
                ['limit_price', int(1n)],
                ['allow_partial', { kind: 'bool', value: true }],
            ]),
            ROBIN
        );
        expect(limited.complete).toBe(false);
        // Its amount still reads by its unit.
        expect(limited.leaves[0].amount).toEqual({ rao: 5n, unit: 'τ' });
    });

    it('a cancellation is said as one, and never complete', () => {
        const summary = summarizeCall(call('Multisig', 'cancel_as_multi', []), ROBIN);
        expect(summary.leaves[0].deferred).toBe('cancel');
        expect(summary.complete).toBe(false);
    });

    it('a forced type takes only a relation of that type; an announced link starts at its delegate', () => {
        const forced = call('Proxy', 'proxy', [
            ['real', id(R1)],
            [
                'force_proxy_type',
                {
                    kind: 'some',
                    value: { kind: 'variant', name: 'Transfer', index: 1, value: null },
                },
            ],
            ['call', inner(transfer(OTHER, 1n))],
        ]);
        const seen: (string | null)[] = [];
        summarizeCall(forced, ROBIN, {
            relationOf: (_real, _delegate, force) => {
                seen.push(force);
                return null;
            },
        });
        expect(seen).toEqual(['Transfer']);
        const announced = call('Proxy', 'proxy_announced', [
            ['delegate', id(TESTNET)],
            ['real', id(R1)],
            ['force_proxy_type', { kind: 'none' }],
            ['call', inner(transfer(OTHER, 1n))],
        ]);
        expect(summarizeCall(announced, Z).path!.accounts).toEqual([R1, TESTNET]);
    });

    it('a batch is never complete: its addresses are read out whole below it', () => {
        const summary = summarizeCall(batch('batch_all', [transfer(OTHER, 1n)]), ROBIN);
        expect(summary.complete).toBe(false);
        expect(summary.root).toBe(ROBIN);
    });

    it('a call opened in a multisig of two or more is said to wait for approvals', () => {
        const summary = summarizeCall(
            call('Multisig', 'as_multi', [
                ['threshold', int(2)],
                ['other_signatories', { kind: 'list', items: [account(OTHER)] }],
                ['maybe_timepoint', { kind: 'none' }],
                ['call', inner(transfer(Z, 5n))],
            ]),
            ROBIN
        );
        expect(summary.leaves[0].deferred).toBe('awaits-approvals');
        expect(summary.complete).toBe(false);
        const one = summarizeCall(
            call('Multisig', 'as_multi_threshold_1', [
                ['other_signatories', { kind: 'list', items: [account(OTHER)] }],
                ['call', inner(transfer(Z, 5n))],
            ]),
            ROBIN
        );
        expect(one.leaves[0].deferred).toBeNull();
    });

    it('someone else’s announcement executed down a chain ends the line where it is executed', () => {
        const nested = proxy(
            R1,
            call('Proxy', 'proxy_announced', [
                ['delegate', id(TESTNET)],
                ['real', id(Z)],
                ['force_proxy_type', { kind: 'none' }],
                ['call', inner(transfer(OTHER, 1n))],
            ])
        );
        const summary = summarizeCall(nested, ROBIN);
        expect(summary.path!.accounts).toEqual([R1, ROBIN]);
        expect(summary.complete).toBe(false);
    });

    it('the body: where the path ends in the decoded call, the wrappers it draws left out', () => {
        // Proxy → proxy → transfer: the transfer, two calls down.
        expect(
            summarizeCall(proxy(R1, proxy(Z, transfer(OTHER, 1n))), ROBIN, { relationOf }).bodyTrail
        ).toEqual([0, 0]);
        // A multisig over a proxy: past both.
        expect(
            summarizeCall(
                call('Multisig', 'as_multi', [
                    ['threshold', int(2)],
                    ['other_signatories', { kind: 'list', items: [account(OTHER)] }],
                    ['maybe_timepoint', { kind: 'none' }],
                    ['call', inner(proxy(Z, transfer(OTHER, 1n)))],
                ]),
                ROBIN
            ).bodyTrail
        ).toEqual([0, 0]);
        // An announced call: its first link is no wrapper in the bytes.
        expect(
            summarizeCall(transfer(OTHER, 1n), R1, {
                announced: { delegate: TESTNET, way: { proxyType: 'Any', delay: 20 } },
            }).bodyTrail
        ).toEqual([]);
        // Someone else's announcement down a chain: the line ends at it, so it is read out.
        const foreign = proxy(
            R1,
            call('Proxy', 'proxy_announced', [
                ['delegate', id(TESTNET)],
                ['real', id(Z)],
                ['force_proxy_type', { kind: 'none' }],
                ['call', inner(transfer(OTHER, 1n))],
            ])
        );
        expect(summarizeCall(foreign, ROBIN).bodyTrail).toEqual([0]);
        // A batch under a proxy: the batch, its calls under it.
        expect(
            summarizeCall(proxy(Z, batch('batch_all', [transfer(OTHER, 1n)])), ROBIN).bodyTrail
        ).toEqual([0]);
        // No path, nothing left out.
        expect(summarizeCall(transfer(OTHER, 1n), ROBIN).bodyTrail).toEqual([]);
    });

    it('a call that only starts what runs later says so, and names whom it acts for', () => {
        const announce = call('Proxy', 'announce', [
            ['real', id(R1)],
            ['call_hash', { kind: 'bytes', hex: `0x${'11'.repeat(32)}` } as CallValue],
        ]);
        const summary = summarizeCall(announce, ROBIN);
        expect(summaryTitle(summary)).toBe('Announce a call');
        expect(summary.leaves[0].counterpart).toEqual({ role: 'real', account: R1 });
        // Naming its side does not make it described: its hash is still not on the face.
        expect(summary.leaves[0].described).toBe(false);
        const reject = call('Proxy', 'reject_announcement', [
            ['delegate', id(TESTNET)],
            ['call_hash', { kind: 'bytes', hex: `0x${'11'.repeat(32)}` } as CallValue],
        ]);
        expect(summarizeCall(reject, ROBIN).leaves[0].counterpart).toEqual({
            role: 'delegate',
            account: TESTNET,
        });
        // Every role has its own words.
        expect(Object.values(COUNTERPART_WORDS).map(words => words.subject)).toEqual([
            'to',
            'with',
            'as',
            'by',
        ]);
    });

    it('a stake call not known whole still says its validator and subnet', () => {
        const limited = call('SubtensorModule', 'add_stake_limit', [
            ['hotkey', account(Z)],
            ['netuid', int(3)],
            ['amount_staked', int(700_000_000n)],
            ['limit_price', int(1n)],
            ['allow_partial', { kind: 'bool', value: false }],
        ]);
        const [leaf] = summarizeCall(limited, ROBIN).leaves;
        expect(leaf.counterpart).toEqual({ role: 'validator', account: Z });
        expect(leaf.netuid).toBe(3);
        expect(leaf.amount).toEqual({ rao: 700_000_000n, unit: 'τ' });
        expect(leaf.described).toBe(false);
        // A hotkey of a call not named stays unread: it can be the caller's own.
        const register = call('SubtensorModule', 'burned_register', [
            ['netuid', int(3)],
            ['hotkey', account(Z)],
        ]);
        expect(summarizeCall(register, ROBIN).leaves[0].counterpart).toBeNull();
    });

    it('the headline sets the amount apart; the title joins them', () => {
        const summary = summarizeCall(transfer(OTHER, 70_000_000n), ROBIN);
        expect(summaryHeadline(summary)).toEqual({ title: 'Send', amount: '0.07 τ' });
        expect(summaryTitle(summary)).toBe('Send 0.07 τ');
        expect(
            summaryHeadline(
                summarizeCall(batch('batch_all', [transfer(OTHER, 1n), transfer(Z, 1n)]), ROBIN)
            )
        ).toEqual({ title: '2 calls', amount: null });
    });

    it('a trail leads down the decoded tree; one that does not fit leads to the root', () => {
        const leaf = { pallet: 'Balances', call: 'transfer_keep_alive', args: [], inner: [] };
        const root = {
            pallet: 'Proxy',
            call: 'proxy',
            args: [],
            inner: [{ pallet: 'Proxy', call: 'proxy', args: [], inner: [leaf] }],
        };
        expect(callAt(root, [0, 0])).toBe(leaf);
        expect(callAt(root, [])).toBe(root);
        expect(callAt(root, [0, 3])).toBe(root);
    });

    it('a whole number is read with its thousands grouped, a lone one or in a structure', () => {
        expect(
            argValueText(
                { pallet: 'Proxy', call: 'announce' },
                { name: 'height', value: '6907655' }
            )
        ).toBe('6,907,655');
        expect(
            argValueText({ pallet: 'Proxy', call: 'announce' }, { name: 'index', value: '0' })
        ).toBe('0');
        expect(
            argValueText(
                { pallet: 'Multisig', call: 'approve_as_multi' },
                { name: 'when', value: 'height: 8279644, index: 8' }
            )
        ).toBe('height: 8,279,644, index: 8');
        // The last field before a bracket too; a text keeps its digits as written.
        expect(
            argValueText(
                { pallet: 'Swap', call: 'swap' },
                { name: 'limit', value: 'Limit(price: 12345)' }
            )
        ).toBe('Limit(price: 12,345)');
        expect(
            argValueText(
                { pallet: 'System', call: 'remark' },
                { name: 'remark', value: '“a: 12345, b”' }
            )
        ).toBe('“a: 12345, b”');
        // Hex keeps its digits as they are.
        expect(
            argValueText(
                { pallet: 'System', call: 'remark' },
                { name: 'remark', value: '0x12345678' }
            )
        ).toBe('0x12345678');
    });

    it('a fallback is in the title; a fork under a fork is layered', () => {
        const withFallback = summarizeCall(
            call('Utility', 'if_else', [
                ['main', inner(transfer(OTHER, 1n))],
                ['fallback', inner(transfer(Z, 2n))],
            ]),
            ROBIN
        );
        expect(summaryTitle(withFallback)).toBe('2 calls');
        const layered = summarizeCall(
            batch('batch_all', [proxy(R1, batch('batch', [transfer(OTHER, 1n)])), transfer(Z, 1n)]),
            ROBIN
        );
        expect(layered.layered).toBe(true);
    });

    it('an approval of an open operation may run now; a title says what is asked', () => {
        const approving = summarizeCall(
            call('Multisig', 'as_multi', [
                ['threshold', int(2)],
                ['other_signatories', { kind: 'list', items: [account(OTHER)] }],
                [
                    'maybe_timepoint',
                    {
                        kind: 'some',
                        value: { kind: 'struct', fields: { height: int(7), index: int(1) } },
                    },
                ],
                ['call', inner(transfer(Z, 5n))],
            ]),
            ROBIN
        );
        expect(approving.leaves[0]).toMatchObject({
            deferred: 'may-run',
            counterpart: { role: 'to', account: Z },
        });
        expect(summaryTitle(approving)).toBe('Approve: Send 0.000000005 τ');
        const opening = summarizeCall(
            call('Multisig', 'as_multi', [
                ['threshold', int(2)],
                ['other_signatories', { kind: 'list', items: [account(OTHER)] }],
                ['maybe_timepoint', { kind: 'none' }],
                ['call', inner(transfer(Z, 5n))],
            ]),
            ROBIN
        );
        expect(summaryTitle(opening)).toBe('Start approval: Send 0.000000005 τ');
    });

    it('an opening anywhere on the way waits, though an approval wraps it', () => {
        const opening = call('Multisig', 'as_multi', [
            ['threshold', int(2)],
            ['other_signatories', { kind: 'list', items: [account(R1)] }],
            ['maybe_timepoint', { kind: 'none' }],
            ['call', inner(transfer(Z, 5n))],
        ]);
        const approving = call('Multisig', 'as_multi', [
            ['threshold', int(2)],
            ['other_signatories', { kind: 'list', items: [account(OTHER)] }],
            [
                'maybe_timepoint',
                {
                    kind: 'some',
                    value: { kind: 'struct', fields: { height: int(7), index: int(1) } },
                },
            ],
            ['call', inner(opening)],
        ]);
        expect(summarizeCall(approving, ROBIN).leaves[0].deferred).toBe('awaits-approvals');
        const both = summarizeCall(batch('batch_all', [approving, approving]), ROBIN);
        expect(summaryTitle(both)).toBe('Start approval: 2 calls');
    });
});
