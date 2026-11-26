/**
 * The one dispatch step: what a call dispatches and as whom — the evaluator judges it
 * (its own tests pin that), and the accounts a call acts for and the pures it removes are found
 * by it, through every proxy, multisig and derivative.
 */
import {
    derivativeAccount,
    DESCRIBING,
    killedAccounts,
    proxyFeeConsentsIn,
    proxyRealsIn,
    removedRelations,
    unwrapDispatch,
} from '../call-dispatch';
import { publicKeyOf, type PublicKeyHex } from '../proxy-relations';
import type { CallStructure, CallValue } from '../subtensor-call-decoder';
import { deriveMultisigAddress } from '../wallet-recovery';
import { key } from './fixtures/proxy-test-kit';

import { callFunding } from '../call-dispatch';
const ME = key('dispatch me');
const REAL = key('dispatch real');
const OTHER = key('dispatch other');

const account = (publicKey: PublicKeyHex): CallValue => ({ kind: 'account', publicKey });
const int = (value: number | bigint): CallValue => ({ kind: 'int', value: BigInt(value) });
const inner = (call: CallStructure): CallValue => ({ kind: 'call', call });
const call = (pallet: string, name: string, args: [string, CallValue][] = []): CallStructure => ({
    pallet,
    palletIndex: 0,
    call: name,
    callIndex: 0,
    args: args.map(([argName, value]) => ({ name: argName, value })),
});
const kill = call('Proxy', 'kill_pure');
const proxy = (real: PublicKeyHex, wrapped: CallStructure) =>
    call('Proxy', 'proxy', [
        ['real', account(real)],
        ['force_proxy_type', { kind: 'none' }],
        ['call', inner(wrapped)],
    ]);
const asMulti = (others: PublicKeyHex[], wrapped: CallStructure) =>
    call('Multisig', 'as_multi', [
        ['threshold', int(2)],
        ['other_signatories', { kind: 'list', items: others.map(account) }],
        ['maybe_timepoint', { kind: 'none' }],
        ['call', inner(wrapped)],
    ]);

describe('a dispatch step', () => {
    it('names what each wrapper runs, and as whom', () => {
        expect(unwrapDispatch(proxy(REAL, kill), ME, DESCRIBING)).toMatchObject({
            kind: 'proxy',
            real: REAL,
            delegate: ME,
            force: null,
        });
        const multisig = publicKeyOf(deriveMultisigAddress([ME, OTHER], 2));
        expect(unwrapDispatch(asMulti([OTHER], kill), ME, DESCRIBING)).toMatchObject({
            kind: 'multisig',
            multisig,
            threshold: 2,
        });
        expect(
            unwrapDispatch(
                call('Utility', 'as_derivative', [
                    ['index', int(3)],
                    ['call', inner(kill)],
                ]),
                ME,
                DESCRIBING
            )
        ).toMatchObject({ kind: 'derivative', account: derivativeAccount(ME, 3) });
        expect(
            unwrapDispatch(call('Sudo', 'sudo', [['call', inner(kill)]]), ME, DESCRIBING)
        ).toEqual({ kind: 'root-only' });
        expect(unwrapDispatch(call('Proxy', 'proxy', []), ME, DESCRIBING)).toEqual({
            kind: 'invalid',
            fault: 'unknown-argument',
        });
        // A call carrying a call it does not unwrap: not seen into.
        expect(
            unwrapDispatch(call('Scheduler', 'schedule', [['call', inner(kill)]]), ME, DESCRIBING)
        ).toEqual({ kind: 'opaque' });
        expect(unwrapDispatch(call('System', 'remark'), ME, DESCRIBING)).toEqual({ kind: 'leaf' });
    });

    it('keeps a batch item that is not a call in its place, for the rules to refuse there', () => {
        const step = unwrapDispatch(
            call('Utility', 'batch', [['calls', { kind: 'list', items: [inner(kill), int(1)] }]]),
            ME,
            DESCRIBING
        );
        expect(step).toEqual({ kind: 'batch', mode: 'batch', items: [kill, null] });
    });
});

describe('the accounts a call would remove for good', () => {
    it('each kill_pure as the account it is dispatched as', () => {
        expect(killedAccounts(kill, ME)).toEqual([ME]);
        expect(killedAccounts(proxy(REAL, kill), ME)).toEqual([REAL]);
        expect(
            killedAccounts(
                call('Utility', 'batch_all', [
                    [
                        'calls',
                        {
                            kind: 'list',
                            items: [inner(proxy(REAL, kill)), inner(call('System', 'remark'))],
                        },
                    ],
                ]),
                ME
            )
        ).toEqual([REAL]);
        expect(killedAccounts(call('System', 'remark'), ME)).toEqual([]);
    });

    it('through a multisig and a derivative too: never checked on the wrong account', () => {
        const multisig = publicKeyOf(deriveMultisigAddress([ME, OTHER], 2));
        expect(killedAccounts(asMulti([OTHER], kill), ME)).toEqual([multisig]);
        expect(
            killedAccounts(
                call('Utility', 'as_derivative', [
                    ['index', int(0)],
                    ['call', inner(kill)],
                ]),
                ME
            )
        ).toEqual([derivativeAccount(ME, 0)]);
    });

    it('inside a layer it cannot follow, still found — as that layer’s account', () => {
        expect(
            killedAccounts(call('Scheduler', 'schedule', [['call', inner(proxy(REAL, kill))]]), ME)
        ).toEqual([ME]);
        expect(killedAccounts(call('Proxy', 'proxy', [['call', inner(kill)]]), ME)).toEqual([ME]);
    });
});

describe('the accounts a call acts for through a proxy', () => {
    it('every real it dispatches through, and every one it announces for', () => {
        const announce = call('Proxy', 'announce', [
            ['real', account(OTHER)],
            ['call_hash', { kind: 'bytes', hex: `0x${'11'.repeat(32)}` }],
        ]);
        expect(
            proxyRealsIn(proxy(REAL, proxy(OTHER, call('System', 'remark'))), ME, DESCRIBING)
        ).toEqual([REAL, OTHER]);
        expect(proxyRealsIn(asMulti([OTHER], proxy(REAL, announce)), ME, DESCRIBING)).toEqual([
            REAL,
            OTHER,
        ]);
        expect(proxyRealsIn(call('System', 'remark'), ME, DESCRIBING)).toEqual([]);
    });
});

describe('the fee consents a call’s own proxies may move its fee by', () => {
    it('one pair per proxy: its real with the account that dispatches it', () => {
        const remark = call('System', 'remark');
        expect(proxyFeeConsentsIn(proxy(REAL, proxy(OTHER, remark)), ME, DESCRIBING)).toEqual([
            { real: REAL, delegate: ME },
            { real: OTHER, delegate: REAL },
        ]);
        // A batch of many proxies reads one pair each, never every real against every other.
        const batch = call('Utility', 'batch', [
            [
                'calls',
                { kind: 'list', items: [inner(proxy(REAL, remark)), inner(proxy(OTHER, remark))] },
            ],
        ]);
        expect(proxyFeeConsentsIn(batch, ME, DESCRIBING)).toEqual([
            { real: REAL, delegate: ME },
            { real: OTHER, delegate: ME },
        ]);
        // `proxy_announced` never moves the fee: no consent to read.
        const announced = call('Proxy', 'proxy_announced', [
            ['delegate', account(OTHER)],
            ['real', account(REAL)],
            ['force_proxy_type', { kind: 'none' }],
            ['call', inner(remark)],
        ]);
        expect(proxyFeeConsentsIn(announced, ME, DESCRIBING)).toEqual([]);
    });
});

describe('the relations a call ends', () => {
    const removal = call('Proxy', 'remove_proxy', [
        ['delegate', account(OTHER)],
        ['proxy_type', { kind: 'variant', name: 'Staking', index: 2, value: null }],
        ['delay', int(0)],
    ]);

    it('names each removal with the account it is dispatched as, through a multisig and a proxy', () => {
        const multisig = publicKeyOf(deriveMultisigAddress([ME, OTHER], 2));
        expect(removedRelations(asMulti([OTHER], proxy(REAL, removal)), ME)).toEqual([
            { real: REAL, delegate: OTHER, proxyType: 'Staking', delay: 0 },
        ]);
        expect(removedRelations(asMulti([OTHER], removal), ME)).toEqual([
            { real: multisig, delegate: OTHER, proxyType: 'Staking', delay: 0 },
        ]);
    });

    it('names nothing it cannot read, and nothing a call does not remove', () => {
        expect(removedRelations(call('Proxy', 'remove_proxy', []), ME)).toEqual([]);
        expect(removedRelations(proxy(REAL, kill), ME)).toEqual([]);
    });
});

describe('execution funding: actual origins and explicit coverage', () => {
    const transfer = (amount: bigint) =>
        call('Balances', 'transfer_keep_alive', [
            ['dest', account(OTHER)],
            ['value', int(amount)],
        ]);
    const batch = (...items: CallStructure[]) =>
        call('Utility', 'batch_all', [['calls', { kind: 'list', items: items.map(inner) }]]);
    const analyze = (node: CallStructure) => callFunding(node, ME, DESCRIBING);
    const debits = (node: CallStructure) => {
        const result = analyze(node);
        expect(result.supported).toBe(true);
        return result.supported ? result.debits : new Map();
    };
    it('aggregates every debit by its real payer, with exact integers beyond Number precision', () => {
        const huge = 2n ** 63n + 17n;
        expect(
            debits(batch(proxy(REAL, transfer(huge)), transfer(2n), proxy(REAL, transfer(3n))))
        ).toEqual(
            new Map([
                [REAL, huge + 3n],
                [ME, 2n],
            ])
        );
        expect(
            debits(
                call('Utility', 'as_derivative', [
                    ['index', int(4)],
                    ['call', inner(transfer(7n))],
                ])
            )
        ).toEqual(new Map([[derivativeAccount(ME, 4), 7n]]));
        const one = call('Multisig', 'as_multi_threshold_1', [
            ['other_signatories', { kind: 'list', items: [account(OTHER)] }],
            ['call', inner(transfer(9n))],
        ]);
        expect(debits(one)).toEqual(
            new Map([[publicKeyOf(deriveMultisigAddress([ME, OTHER], 1)), 9n]])
        );
    });
    it('uses the signed TAO amount for stake/basket, never limit_price or an AMM fee again', () => {
        const stake = call('SubtensorModule', 'add_stake_limit', [
            ['hotkey', account(OTHER)],
            ['netuid', int(1)],
            ['amount_staked', int(123n)],
            ['limit_price', int(987n)],
            ['allow_partial', { kind: 'bool', value: true }],
        ]);
        const basket = call('SubtensorModule', 'stake_into_basket', [
            ['hotkey', account(OTHER)],
            ['amount_staked', int(456n)],
        ]);
        expect(debits(batch(stake, basket))).toEqual(new Map([[ME, 579n]]));
    });
    it('counts a later debit after stake proceeds or an incoming self transfer without crediting either', () => {
        const sale = call('SubtensorModule', 'remove_stake', [
            ['hotkey', account(OTHER)],
            ['netuid', int(1)],
            ['amount_unstaked', int(999n)],
        ]);
        const incoming = proxy(
            REAL,
            call('Balances', 'transfer_allow_death', [
                ['dest', account(ME)],
                ['value', int(100n)],
            ])
        );
        expect(debits(batch(sale, incoming, transfer(80n)))).toEqual(
            new Map([
                [REAL, 100n],
                [ME, 80n],
            ])
        );
    });
    it('checks both if_else branches from the same pre-main state: exact per-payer maximum, not sum', () => {
        // Main may debit 40 then fail atomically; with_storage_layer rolls its storage
        // back before the 90-rao fallback. The bound for this exact branch is 90, not 40.
        const main = batch(transfer(40n), proxy(REAL, transfer(70n)));
        const fallback = batch(transfer(90n), proxy(REAL, transfer(20n)));
        const choice = call('Utility', 'if_else', [
            ['main', inner(main)],
            ['fallback', inner(fallback)],
        ]);
        expect(debits(choice)).toEqual(
            new Map([
                [ME, 90n],
                [REAL, 70n],
            ])
        );
        expect(debits(batch(choice, transfer(3n)))).toEqual(
            new Map([
                [ME, 93n],
                [REAL, 70n],
            ])
        );
        const reserve = call('Proxy', 'remove_proxies');
        expect(
            analyze(
                call('Utility', 'if_else', [
                    ['main', inner(transfer(1n))],
                    ['fallback', inner(reserve)],
                ])
            )
        ).toMatchObject({ supported: false });
    });
    it('never equates unknown, malformed, opaque, hidden or stateful multisig dispatch with zero', () => {
        let deep = transfer(1n);
        for (let n = 0; n < 40; n++) deep = proxy(REAL, deep);
        for (const node of [
            call('Balances', 'transfer_all', [['dest', account(OTHER)]]),
            call('Balances', 'transfer_keep_alive', [['dest', account(OTHER)]]),
            call('Balances', 'transfer_keep_alive', [
                ['dest', account(OTHER)],
                ['value', int(-1n)],
            ]),
            call('Unknown', 'thing'),
            call('MevShield', 'submit_encrypted'),
            asMulti([OTHER], transfer(1n)),
            call('Scheduler', 'schedule', [['call', inner(transfer(1n))]]),
            deep,
            call('Utility', 'batch', [
                ['calls', { kind: 'list', items: [inner(transfer(3n)), int(1)] }],
            ]),
        ])
            expect(analyze(node)).toMatchObject({ supported: false });
    });
});

it('classifies audited app-generated zero-initial-free-TAO leaves without promising stake sufficiency', () => {
    const fields = (names: string[]): [string, CallValue][] =>
        names.map(name => [name, { kind: 'bytes', hex: '0x' }]);
    const leaves = [
        call('SubtensorModule', 'remove_stake_full_limit', [
            ['hotkey', account(OTHER)],
            ['netuid', int(1)],
            ['limit_price', { kind: 'none' }],
        ]),
        call('SubtensorModule', 'move_stake_limit', [
            ['origin_hotkey', account(ME)],
            ['destination_hotkey', account(OTHER)],
            ['origin_netuid', int(1)],
            ['destination_netuid', int(2)],
            ['alpha_amount', int(2n ** 64n - 1n)],
            ['limit_price', int(7n)],
            ['allow_partial', { kind: 'bool', value: false }],
        ]),
        call('SubtensorModule', 'swap_stake', [
            ['hotkey', account(OTHER)],
            ['origin_netuid', int(1)],
            ['destination_netuid', int(2)],
            ['alpha_amount', int(3n)],
        ]),
        call('SubtensorModule', 'claim_root', [['subnets', { kind: 'list', items: [] }]]),
        call('SubtensorModule', 'claim_root_with_hotkey', [['hotkey', account(OTHER)]]),
        call('SubtensorModule', 'lock_stake', [
            ['hotkey', account(OTHER)],
            ['netuid', int(1)],
            ['amount', int(2n ** 64n - 1n)],
        ]),
        call('SubtensorModule', 'move_lock', [
            ['destination_hotkey', account(OTHER)],
            ['netuid', int(1)],
        ]),
        call('SubtensorModule', 'set_perpetual_lock', [
            ['netuid', int(1)],
            ['enabled', { kind: 'bool', value: true }],
        ]),
        call(
            'SubtensorModule',
            'set_identity',
            fields(['name', 'url', 'github_repo', 'image', 'discord', 'description', 'additional'])
        ),
        call('SubtensorModule', 'set_subnet_identity', [
            ['netuid', int(1)],
            ...fields([
                'subnet_name',
                'github_repo',
                'subnet_contact',
                'subnet_url',
                'discord',
                'description',
                'logo_url',
                'additional',
            ]),
        ]),
        call('Proxy', 'set_real_pays_fee', [
            ['delegate', account(OTHER)],
            ['pays_fee', { kind: 'bool', value: true }],
        ]),
        call('System', 'remark', [['remark', { kind: 'bytes', hex: '0x' }]]),
    ];
    for (const leaf of leaves) {
        const result = callFunding(leaf, ME, DESCRIBING);
        expect(result.supported).toBe(true);
        if (result.supported) expect(result.debits.size).toBe(0);
    }
    expect(callFunding(call('SubtensorModule', 'set_identity', []), ME, DESCRIBING)).toMatchObject({
        supported: false,
    });
});

it.each(['batch', 'batch_all', 'force_batch'])(
    'keeps lock changes at zero TAO inside Utility.%s',
    mode => {
        const locks = [
            call('SubtensorModule', 'move_lock', [
                ['destination_hotkey', account(OTHER)],
                ['netuid', int(1)],
            ]),
            call('SubtensorModule', 'lock_stake', [
                ['hotkey', account(OTHER)],
                ['netuid', int(1)],
                ['amount', int(2n ** 64n - 1n)],
            ]),
            call('SubtensorModule', 'set_perpetual_lock', [
                ['netuid', int(1)],
                ['enabled', { kind: 'bool', value: false }],
            ]),
        ];
        expect(
            callFunding(
                call('Utility', mode, [['calls', { kind: 'list', items: locks.map(inner) }]]),
                ME,
                DESCRIBING
            )
        ).toEqual({ supported: true, debits: new Map(), debitOnly: false });
    }
);

it('does not treat malformed lock changes as audited zero-debit leaves', () => {
    for (const node of [
        call('SubtensorModule', 'lock_stake', [
            ['hotkey', account(OTHER)],
            ['netuid', int(1)],
            ['amount', int(-1)],
        ]),
        call('SubtensorModule', 'move_lock', [['netuid', int(1)]]),
        call('SubtensorModule', 'set_perpetual_lock', [
            ['netuid', int(1)],
            ['enabled', int(1)],
        ]),
    ]) {
        expect(callFunding(node, ME, DESCRIBING)).toMatchObject({ supported: false });
    }
});
